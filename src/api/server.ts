import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import {
  RELOJ_REFERENCIA_PAQUETE,
  RepositorioNoShowEnMemoria,
  cambiarEstadoCita,
  consultarCandidatosCupo,
  obtenerMetricasJefa,
  obtenerRiesgoPaciente,
  registrarOfertaCupo,
  type CitaNoShow,
  type EstadoInicialNoShow,
  type HistorialPaciente,
  type Reloj,
  type RepositorioNoShow,
} from "../application/noshowService.js";
import type { EstadoCita, RegistroAsistencia, RespuestaOferta } from "../domain/noshowEngine.js";
import { loadPackageFromDirectory, type PackageData } from "../infrastructure/packageLoader.js";

const MAX_BODY_BYTES = 64 * 1_024;
const ESTADOS_CITA: readonly EstadoCita[] = [
  "agendada",
  "confirmada",
  "llego",
  "atendida",
  "cancelada",
  "no_asistio",
];
const RESPUESTAS_OFERTA: readonly RespuestaOferta[] = [
  "pendiente",
  "acepta",
  "rechaza",
  "sin_respuesta",
];
const IDENTIFICADOR_VALIDO = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

type JsonRecord = Record<string, unknown>;

export interface NoShowServerOptions {
  readonly packageDir?: string;
}

interface NoShowServerContext {
  readonly repositorio: RepositorioNoShow;
  readonly packageLoaded: boolean;
}

type ResultadoCuerpoJson =
  | { readonly ok: true; readonly value: unknown }
  | {
      readonly ok: false;
      readonly status: 400 | 413;
      readonly code: "JSON_INVALIDO" | "CONTENT_TYPE_INVALIDO" | "CUERPO_DEMASIADO_GRANDE";
    };

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasExactKeys(value: JsonRecord, allowedKeys: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === allowedKeys.length && keys.every((key) => allowedKeys.includes(key));
}

function isEstadoCita(value: unknown): value is EstadoCita {
  return typeof value === "string" && ESTADOS_CITA.includes(value as EstadoCita);
}

function isRespuestaOferta(value: unknown): value is RespuestaOferta {
  return typeof value === "string" && RESPUESTAS_OFERTA.includes(value as RespuestaOferta);
}

function isIdentificador(value: string): boolean {
  return IDENTIFICADOR_VALIDO.test(value);
}

function createRepositoryFromPackage(data: PackageData): RepositorioNoShowEnMemoria {
  const citas: CitaNoShow[] = data.agenda.map((cita) => ({
    citaId: cita.citaId,
    pacienteId: cita.pacienteId,
    centroId: cita.centroId,
    especialidadCodigo: cita.especialidadCodigo,
    boxId: cita.boxId,
    fechaHora: cita.fechaHora,
    duracionMin: cita.duracionMin,
    estado: cita.estado,
    cupoLiberado: cita.cupoLiberado,
    cupoRecuperado: false,
  }));
  const registrosPorPaciente = new Map<string, RegistroAsistencia[]>();
  for (const registro of data.historialAsistencia) {
    const registros = registrosPorPaciente.get(registro.pacienteId) ?? [];
    registros.push({ fecha: registro.fecha, estadoFinal: registro.estadoFinal });
    registrosPorPaciente.set(registro.pacienteId, registros);
  }
  const historiales: HistorialPaciente[] = [...registrosPorPaciente].map(
    ([pacienteId, registros]) => ({ pacienteId, registros }),
  );
  const estadoInicial: EstadoInicialNoShow = {
    citas,
    listaEspera: data.listaEspera,
    historiales,
  };
  return new RepositorioNoShowEnMemoria(estadoInicial);
}

function initializeServerContext(
  fallbackRepository: RepositorioNoShow,
  packageDir: string | undefined,
): Promise<NoShowServerContext> {
  if (packageDir === undefined || packageDir.length === 0) {
    return Promise.resolve({ repositorio: fallbackRepository, packageLoaded: false });
  }

  return loadPackageFromDirectory(packageDir)
    .then((result): NoShowServerContext => {
      if (!result.ok) {
        console.warn(
          `No se pudo cargar el paquete CSV (${result.error.code}); se usará el repositorio en memoria.`,
        );
        return { repositorio: fallbackRepository, packageLoaded: false };
      }
      return {
        repositorio: createRepositoryFromPackage(result.data),
        packageLoaded: true,
      };
    })
    .catch((): NoShowServerContext => {
      console.error("Fallo al inicializar el paquete CSV; se usará el repositorio en memoria.");
      return { repositorio: fallbackRepository, packageLoaded: false };
    });
}

function isWithinDirectory(directory: string, candidate: string): boolean {
  const pathFromDirectory = relative(directory, candidate);
  return (
    pathFromDirectory === ""
    || (
      !isAbsolute(pathFromDirectory)
      && pathFromDirectory !== ".."
      && !pathFromDirectory.startsWith(`..${sep}`)
    )
  );
}

function hasErrorCode(error: unknown, code: string): boolean {
  return (
    typeof error === "object"
    && error !== null
    && "code" in error
    && error.code === code
  );
}

function applySecurityHeaders(response: ServerResponse): void {
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("X-Frame-Options", "DENY");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Cache-Control", "no-store");
}

async function serveUi(response: ServerResponse): Promise<void> {
  try {
    const projectRoot = await realpath(process.cwd());
    const uiDirectory = resolve(projectRoot, "src", "ui");
    const actualUiDirectory = await realpath(uiDirectory);
    if (
      relative(actualUiDirectory, uiDirectory) !== ""
      || relative(uiDirectory, actualUiDirectory) !== ""
    ) {
      sendJson(response, 404, { error: "UI_NO_ENCONTRADA" });
      return;
    }

    const actualUiFile = await realpath(resolve(uiDirectory, "index.html"));
    if (!isWithinDirectory(actualUiDirectory, actualUiFile)) {
      sendJson(response, 404, { error: "UI_NO_ENCONTRADA" });
      return;
    }

    const html = await readFile(actualUiFile);
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    applySecurityHeaders(response);
    response.writeHead(200);
    response.end(html);
  } catch (error: unknown) {
    if (hasErrorCode(error, "ENOENT") || hasErrorCode(error, "ENOTDIR")) {
      sendJson(response, 404, { error: "UI_NO_ENCONTRADA" });
      return;
    }
    throw error;
  }
}

function sendJson(
  response: ServerResponse,
  statusCode: number,
  payload: unknown,
  extraHeaders: Readonly<Record<string, string>> = {},
): void {
  const serialized = JSON.stringify(payload);
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  for (const [name, value] of Object.entries(extraHeaders)) {
    response.setHeader(name, value);
  }
  applySecurityHeaders(response);
  response.writeHead(statusCode);
  response.end(serialized);
}

async function readJsonBody(request: IncomingMessage): Promise<ResultadoCuerpoJson> {
  const contentType = request.headers["content-type"]?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    return { ok: false, status: 400, code: "CONTENT_TYPE_INVALIDO" };
  }

  const contentLength = request.headers["content-length"];
  if (contentLength !== undefined) {
    const declaredSize = Number(contentLength);
    if (!Number.isSafeInteger(declaredSize) || declaredSize < 0) {
      return { ok: false, status: 400, code: "JSON_INVALIDO" };
    }
    if (declaredSize > MAX_BODY_BYTES) {
      return { ok: false, status: 413, code: "CUERPO_DEMASIADO_GRANDE" };
    }
  }

  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of request as AsyncIterable<unknown>) {
      const buffer = Buffer.isBuffer(chunk)
        ? chunk
        : typeof chunk === "string"
          ? Buffer.from(chunk)
          : chunk instanceof Uint8Array
            ? Buffer.from(chunk)
            : undefined;
      if (buffer === undefined) {
        return { ok: false, status: 400, code: "JSON_INVALIDO" };
      }
      size += buffer.byteLength;
      if (size > MAX_BODY_BYTES) {
        return { ok: false, status: 413, code: "CUERPO_DEMASIADO_GRANDE" };
      }
      chunks.push(buffer);
    }
  } catch {
    return { ok: false, status: 400, code: "JSON_INVALIDO" };
  }

  if (size === 0) {
    return { ok: false, status: 400, code: "JSON_INVALIDO" };
  }
  try {
    const value: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    return { ok: true, value };
  } catch {
    return { ok: false, status: 400, code: "JSON_INVALIDO" };
  }
}

function parsePath(request: IncomingMessage): { readonly segments: string[] } | { readonly error: string } {
  try {
    const url = new URL(request.url ?? "/", "http://localhost");
    if (url.search.length > 0) {
      return { error: "PARAMETROS_NO_ADMITIDOS" };
    }
    const rawSegments = url.pathname === "/" ? [] : url.pathname.slice(1).split("/");
    if (rawSegments.some((segment) => segment.length === 0)) {
      return { error: "RUTA_INVALIDA" };
    }
    return { segments: rawSegments.map((segment) => decodeURIComponent(segment)) };
  } catch {
    return { error: "RUTA_INVALIDA" };
  }
}

function sendMethodNotAllowed(response: ServerResponse, allow: string): void {
  sendJson(
    response,
    405,
    { error: "METODO_NO_ADMITIDO" },
    { Allow: allow },
  );
}

function statusForServiceError(error: string): number {
  if (error === "CITA_NO_ENCONTRADA") {
    return 404;
  }
  if (
    error === "TRANSICION_NO_PERMITIDA"
    || error === "PACIENTE_NO_ES_SIGUIENTE_CANDIDATO"
    || error === "CUPO_NO_LIBERADO"
    || error === "CUPO_YA_RECUPERADO"
    || error === "OFERTA_PENDIENTE_EXISTENTE"
  ) {
    return 409;
  }
  return 400;
}

async function routeRequest(
  request: IncomingMessage,
  response: ServerResponse,
  repositorio: RepositorioNoShow,
  reloj: Reloj,
  packageLoaded: boolean,
): Promise<void> {
  const parsedPath = parsePath(request);
  if ("error" in parsedPath) {
    sendJson(response, 400, { error: parsedPath.error });
    return;
  }

  const { segments } = parsedPath;
  const method = request.method ?? "";

  if (segments.length === 0 || (segments.length === 1 && segments[0] === "ui")) {
    if (method !== "GET") {
      sendMethodNotAllowed(response, "GET");
      return;
    }
    await serveUi(response);
    return;
  }

  if (segments.length === 1 && segments[0] === "health") {
    if (method !== "GET") {
      sendMethodNotAllowed(response, "GET");
      return;
    }
    const fechaReferencia = reloj.now();
    if (!Number.isFinite(fechaReferencia.getTime())) {
      sendJson(response, 503, { error: "RELOJ_NO_DISPONIBLE", packageLoaded });
      return;
    }
    sendJson(response, 200, {
      estado: "ok",
      fechaReferencia: fechaReferencia.toISOString(),
      packageLoaded,
    });
    return;
  }

  if (segments.length === 1 && segments[0] === "citas") {
    if (method !== "GET") {
      sendMethodNotAllowed(response, "GET");
      return;
    }
    sendJson(response, 200, { citas: repositorio.listarCitas() });
    return;
  }

  if (
    segments.length === 3
    && segments[0] === "citas"
    && (segments[2] === "estado" || segments[2] === "candidatos" || segments[2] === "ofertas")
  ) {
    const citaId = segments[1] ?? "";
    if (!isIdentificador(citaId)) {
      sendJson(response, 400, { error: "PARAMETRO_INVALIDO" });
      return;
    }
    const action = segments[2];

    if (action === "estado") {
      if (method !== "POST") {
        sendMethodNotAllowed(response, "POST");
        return;
      }
      const body = await readJsonBody(request);
      if (!body.ok) {
        sendJson(response, body.status, { error: body.code });
        return;
      }
      if (!isRecord(body.value) || !hasExactKeys(body.value, ["estado"]) || !isEstadoCita(body.value.estado)) {
        sendJson(response, 400, { error: "CUERPO_INVALIDO" });
        return;
      }

      const resultado = cambiarEstadoCita(repositorio, citaId, body.value.estado, reloj);
      if (!resultado.ok) {
        sendJson(response, statusForServiceError(resultado.error), { error: resultado.error });
        return;
      }
      sendJson(response, 200, {
        ok: true,
        cita: resultado.cita,
        cupoLiberado: resultado.cita.cupoLiberado,
      });
      return;
    }

    if (action === "candidatos") {
      if (method !== "GET") {
        sendMethodNotAllowed(response, "GET");
        return;
      }
      const resultado = consultarCandidatosCupo(repositorio, citaId, reloj);
      if (!resultado.ok) {
        sendJson(response, statusForServiceError(resultado.error), { error: resultado.error });
        return;
      }
      sendJson(response, 200, {
        elegibles: resultado.elegibilidad.elegibles,
        excluidos: resultado.elegibilidad.excluidos,
        siguienteCandidato: resultado.siguienteCandidato,
        ofertas: repositorio.listarOfertasCita(citaId),
      });
      return;
    }

    if (method !== "POST") {
      sendMethodNotAllowed(response, "POST");
      return;
    }
    const body = await readJsonBody(request);
    if (!body.ok) {
      sendJson(response, body.status, { error: body.code });
      return;
    }
    if (
      !isRecord(body.value)
      || !hasExactKeys(body.value, ["pacienteId", "respuesta"])
      || typeof body.value.pacienteId !== "string"
      || !isIdentificador(body.value.pacienteId)
      || !isRespuestaOferta(body.value.respuesta)
    ) {
      sendJson(response, 400, { error: "CUERPO_INVALIDO" });
      return;
    }

    const resultado = registrarOfertaCupo(
      repositorio,
      citaId,
      body.value.pacienteId,
      body.value.respuesta,
      reloj,
    );
    if (!resultado.ok) {
      sendJson(response, statusForServiceError(resultado.error), { error: resultado.error });
      return;
    }
    sendJson(response, 201, {
      ok: true,
      oferta: resultado.oferta,
      ofertas: resultado.ofertas,
      siguienteCandidato: resultado.siguienteCandidato,
      cita: resultado.cita,
    });
    return;
  }

  if (
    segments.length === 3
    && segments[0] === "pacientes"
    && segments[2] === "riesgo"
  ) {
    const pacienteId = segments[1] ?? "";
    if (!isIdentificador(pacienteId)) {
      sendJson(response, 400, { error: "PARAMETRO_INVALIDO" });
      return;
    }
    if (method !== "GET") {
      sendMethodNotAllowed(response, "GET");
      return;
    }
    const resultado = obtenerRiesgoPaciente(repositorio, pacienteId, reloj);
    if (!resultado.ok) {
      sendJson(response, statusForServiceError(resultado.error), { error: resultado.error });
      return;
    }
    sendJson(response, 200, {
      pacienteId: resultado.pacienteId,
      ...resultado.evaluacion,
    });
    return;
  }

  if (segments.length === 1 && segments[0] === "metricas") {
    if (method !== "GET") {
      sendMethodNotAllowed(response, "GET");
      return;
    }
    const resultado = obtenerMetricasJefa(repositorio, reloj);
    if (!resultado.ok) {
      sendJson(response, statusForServiceError(resultado.error), { error: resultado.error });
      return;
    }
    sendJson(response, 200, resultado.metricas);
    return;
  }

  sendJson(response, 404, { error: "RUTA_NO_ENCONTRADA" });
}

export function createNoShowServer(
  repositorio: RepositorioNoShow = new RepositorioNoShowEnMemoria(),
  reloj: Reloj = RELOJ_REFERENCIA_PAQUETE,
  options: NoShowServerOptions = {},
): Server {
  const packageDir = options.packageDir ?? process.env.NOSHOW_PACKAGE_DIR;
  const serverContext = initializeServerContext(repositorio, packageDir);
  return createServer((request, response) => {
    void serverContext.then(({ repositorio: activeRepository, packageLoaded }) =>
      routeRequest(request, response, activeRepository, reloj, packageLoaded),
    ).catch(() => {
      if (!response.headersSent) {
        sendJson(response, 500, { error: "Error interno controlado." });
      } else {
        response.destroy();
      }
    });
  });
}

function isDirectCliExecution(): boolean {
  const entryPoint = process.argv[1];
  return entryPoint !== undefined && /(^|[\\/])server\.(?:ts|js)$/.test(entryPoint);
}

function parsePort(rawPort: string | undefined): number | undefined {
  if (rawPort === undefined || rawPort.length === 0) {
    return 3000;
  }
  const port = Number(rawPort);
  return Number.isInteger(port) && port >= 0 && port <= 65_535 ? port : undefined;
}

function startCliServer(): void {
  const port = parsePort(process.env.PORT);
  const host = process.env.HOST ?? "127.0.0.1";
  if (port === undefined) {
    console.error("No se pudo iniciar el servidor: PORT debe ser un entero entre 0 y 65535.");
    process.exitCode = 1;
    return;
  }

  const server = createNoShowServer();
  server.once("error", () => {
    console.error("No se pudo iniciar el servidor HTTP.");
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const address = server.address();
    const activePort = typeof address === "object" && address !== null ? address.port : port;
    console.info(`Servidor No-show escuchando en ${host}:${activePort}.`);
  });
}

if (isDirectCliExecution()) {
  startCliServer();
}
