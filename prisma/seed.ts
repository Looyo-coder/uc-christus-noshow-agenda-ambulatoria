import "dotenv/config";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { Prisma, PrismaClient } from "@prisma/client";

export const FECHA_REFERENCIA_PAQUETE = new Date("2026-12-16T12:00:00");

const CENTRO_AGENDA_ID = "CEN-01";
const CODIGOS_ESPECIALIDAD = new Set(["3", "12", "18", "30", "48", "53"]);
const ESTADOS_CITA = [
  "agendada",
  "confirmada",
  "llego",
  "atendida",
  "cancelada",
  "no_asistio",
] as const;
const PRIORIDADES = ["Alta", "Media", "Baja"] as const;
const ESTADOS_HISTORIAL = ["asistio", "no_asistio", "cancelada"] as const;

type EstadoCita = (typeof ESTADOS_CITA)[number];
type PrioridadEspera = (typeof PRIORIDADES)[number];
type EstadoFinalHistorial = (typeof ESTADOS_HISTORIAL)[number];
type CsvRow = Record<string, string>;

interface CentroInput {
  centroId: string;
  nombre: string;
  codigoDeis: string;
  regionCodigo: string;
  comunaCodigo: string;
}

interface CitaInput {
  citaId: string;
  fechaHora: Date;
  duracionMin: number;
  profesionalId: string;
  profesionalNombre: string | null;
  especialidadCodigo: string;
  boxId: string;
  pacienteId: string;
  tipoIdentificador: number;
  especialidad: string;
  tipoConsultaCodigo: string;
  estado: EstadoCita;
  canceladaEn: Date | null;
  cupoLiberado: boolean;
}

interface ListaEsperaInput {
  id: string;
  pacienteId: string;
  tipoIdentificador: number;
  especialidad: string;
  especialidadCodigo: string;
  prioridad: PrioridadEspera;
  fechaIngreso: Date;
  centroId: string;
  activa: boolean;
}

interface HistorialInput {
  id: string;
  pacienteId: string;
  fecha: Date;
  estadoFinal: EstadoFinalHistorial;
}

class SeedInputError extends Error {}

const prisma = new PrismaClient();

function normalizeHeader(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parseCsv(content: string, fileName: string): CsvRow[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < content.length; index += 1) {
    const character = content[index];
    if (character === undefined) {
      continue;
    }

    if (quoted) {
      if (character === '"') {
        if (content[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }
      continue;
    }

    if (character === '"' && field.length === 0) {
      quoted = true;
    } else if (character === ",") {
      row.push(field);
      field = "";
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && content[index + 1] === "\n") {
        index += 1;
      }
      row.push(field);
      field = "";
      if (row.some((cell) => cell.trim().length > 0)) {
        rows.push(row);
      }
      row = [];
    } else if (character === '"') {
      throw new SeedInputError(`${fileName}: comilla CSV inesperada en fila ${rows.length + 1}.`);
    } else {
      field += character;
    }
  }

  if (quoted) {
    throw new SeedInputError(`${fileName}: campo CSV sin comilla de cierre.`);
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    if (row.some((cell) => cell.trim().length > 0)) {
      rows.push(row);
    }
  }

  const rawHeaders = rows.shift();
  if (rawHeaders === undefined || rawHeaders.length === 0) {
    throw new SeedInputError(`${fileName}: falta la fila de encabezados.`);
  }

  const headers = rawHeaders.map((header) => normalizeHeader(header.replace(/^\uFEFF/, "").trim()));
  if (headers.some((header) => header.length === 0) || new Set(headers).size !== headers.length) {
    throw new SeedInputError(`${fileName}: encabezados vacíos o duplicados.`);
  }

  return rows.map((cells, rowIndex) => {
    if (cells.length !== headers.length) {
      throw new SeedInputError(
        `${fileName}: la fila ${rowIndex + 2} tiene ${cells.length} columnas; se esperaban ${headers.length}.`,
      );
    }
    const result: CsvRow = {};
    for (let columnIndex = 0; columnIndex < headers.length; columnIndex += 1) {
      const header = headers[columnIndex];
      const cell = cells[columnIndex];
      if (header === undefined || cell === undefined) {
        throw new SeedInputError(`${fileName}: fila ${rowIndex + 2} incompleta.`);
      }
      result[header] = cell.trim();
    }
    return result;
  });
}

async function loadCsv(fileName: string): Promise<CsvRow[]> {
  const filePath = resolve(process.cwd(), fileName);
  let content: string;
  try {
    content = await readFile(filePath, "utf8");
  } catch {
    throw new SeedInputError(`No se pudo leer ${fileName} desde la raíz del proyecto.`);
  }
  return parseCsv(content, fileName);
}

function value(row: CsvRow, aliases: readonly string[]): string | undefined {
  for (const alias of aliases) {
    const result = row[normalizeHeader(alias)];
    if (result !== undefined && result.trim().length > 0) {
      return result.trim();
    }
  }
  return undefined;
}

function required(
  row: CsvRow,
  aliases: readonly string[],
  fileName: string,
  rowNumber: number,
  label: string,
): string {
  const result = value(row, aliases);
  if (result === undefined) {
    throw new SeedInputError(`${fileName}: falta "${label}" en fila ${rowNumber}.`);
  }
  return result;
}

function parseDate(
  raw: string,
  fileName: string,
  rowNumber: number,
  label: string,
): Date {
  const result = new Date(raw.trim().replace(" ", "T"));
  if (Number.isNaN(result.getTime())) {
    throw new SeedInputError(`${fileName}: fecha inválida para "${label}" en fila ${rowNumber}.`);
  }
  return result;
}

function parsePositiveInteger(
  raw: string,
  fileName: string,
  rowNumber: number,
  label: string,
): number {
  const result = Number(raw);
  if (!Number.isSafeInteger(result) || result <= 0) {
    throw new SeedInputError(`${fileName}: "${label}" debe ser un entero positivo en fila ${rowNumber}.`);
  }
  return result;
}

function parseBoolean(
  raw: string | undefined,
  defaultValue: boolean,
  fileName: string,
  rowNumber: number,
  label: string,
): boolean {
  if (raw === undefined) {
    return defaultValue;
  }
  const normalized = normalizeHeader(raw);
  if (["true", "1", "si", "yes"].includes(normalized)) {
    return true;
  }
  if (["false", "0", "no"].includes(normalized)) {
    return false;
  }
  throw new SeedInputError(`${fileName}: booleano inválido para "${label}" en fila ${rowNumber}.`);
}

function parseEnum<const T extends readonly string[]>(
  raw: string,
  values: T,
  fileName: string,
  rowNumber: number,
  label: string,
  aliases: Readonly<Record<string, T[number]>> = {},
): T[number] {
  const normalized = normalizeHeader(raw);
  const alias = aliases[normalized];
  if (alias !== undefined) {
    return alias;
  }
  const result = values.find((candidate) => normalizeHeader(candidate) === normalized);
  if (result === undefined) {
    throw new SeedInputError(`${fileName}: valor inválido para "${label}" en fila ${rowNumber}.`);
  }
  return result;
}

function parseSpecialtyCode(raw: string, fileName: string, rowNumber: number): string {
  const result = raw.trim();
  if (!CODIGOS_ESPECIALIDAD.has(result)) {
    throw new SeedInputError(
      `${fileName}: código de especialidad fuera de Norma Técnica N°231 en fila ${rowNumber}.`,
    );
  }
  return result;
}

function deterministicUuid(namespace: string, identity: string): string {
  const bytes = createHash("sha1").update(`noshow-seed:${namespace}:${identity}`).digest().subarray(0, 16);
  const version = bytes[6];
  const variant = bytes[8];
  if (version === undefined || variant === undefined) {
    throw new Error("No se pudo generar el identificador determinista.");
  }
  bytes[6] = (version & 0x0f) | 0x50;
  bytes[8] = (variant & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function assertRowCount(rows: readonly CsvRow[], expected: number, fileName: string): void {
  if (rows.length !== expected) {
    throw new SeedInputError(`${fileName}: se esperaban ${expected} registros y se encontraron ${rows.length}.`);
  }
}

function parseCentros(rows: readonly CsvRow[]): CentroInput[] {
  const fileName = "centros.csv";
  assertRowCount(rows, 2, fileName);
  const expectedCenters = new Map([
    ["CEN-01", { nombre: "Providencia", comunaCodigo: "13123" }],
    ["CEN-02", { nombre: "Ñuñoa", comunaCodigo: "13120" }],
  ]);
  const codigoDeisSeen = new Set<string>();
  const centroIdsSeen = new Set<string>();

  return rows.map((row, index) => {
    const rowNumber = index + 2;
    const centroId = required(row, ["centro_id", "centro_codigo", "codigo_centro", "id_centro"], fileName, rowNumber, "centroId");
    const nombre = required(row, ["nombre", "nombre_centro"], fileName, rowNumber, "nombre");
    const codigoDeis = required(row, ["codigo_deis", "deis", "centro_deis"], fileName, rowNumber, "codigoDeis");
    const regionCodigo = required(row, ["region_codigo", "codigo_region", "region"], fileName, rowNumber, "regionCodigo");
    const comunaCodigo = required(row, ["comuna_codigo", "codigo_comuna", "comuna"], fileName, rowNumber, "comunaCodigo");
    const expected = expectedCenters.get(centroId);
    if (
      expected === undefined
      || normalizeHeader(nombre) !== normalizeHeader(expected.nombre)
      || comunaCodigo !== expected.comunaCodigo
      || regionCodigo !== "13"
      || centroIdsSeen.has(centroId)
      || codigoDeisSeen.has(codigoDeis)
    ) {
      throw new SeedInputError(`${fileName}: centro o códigos territoriales inesperados en fila ${rowNumber}.`);
    }
    codigoDeisSeen.add(codigoDeis);
    centroIdsSeen.add(centroId);
    return { centroId, nombre, codigoDeis, regionCodigo, comunaCodigo };
  });
}

function parseCitas(rows: readonly CsvRow[]): CitaInput[] {
  const fileName = "agenda.csv";
  assertRowCount(rows, 153, fileName);
  const earliest = new Date("2026-12-16T09:00:00").getTime();
  const latest = new Date("2026-12-18T15:00:00").getTime();

  return rows.map((row, index) => {
    const rowNumber = index + 2;
    const fechaHora = parseDate(
      required(row, ["fecha_hora", "fechaHora", "hora_inicio", "fecha_atencion"], fileName, rowNumber, "fechaHora"),
      fileName,
      rowNumber,
      "fechaHora",
    );
    if (fechaHora.getTime() < earliest || fechaHora.getTime() > latest) {
      throw new SeedInputError(`${fileName}: fecha fuera del rango del paquete en fila ${rowNumber}.`);
    }
    const rawState = value(row, ["estado", "estado_cita"]);
    const rawCanceladaEn = value(row, ["cancelada_en", "fecha_cancelacion"]);
    const rawCupoLiberado = value(row, ["cupo_liberado"]);
    const pacienteId = required(row, ["paciente_id", "id_paciente", "paciente_codigo"], fileName, rowNumber, "pacienteId");
    const rawTipoIdentificador = value(row, ["tipo_identificador"]);
    return {
      citaId: required(row, ["cita_id", "id_cita"], fileName, rowNumber, "citaId"),
      fechaHora,
      duracionMin: parsePositiveInteger(
        required(row, ["duracion_min", "duracion_minutos", "duracion"], fileName, rowNumber, "duracionMin"),
        fileName,
        rowNumber,
        "duracionMin",
      ),
      profesionalId: required(row, ["profesional_id", "id_profesional", "profesional_codigo"], fileName, rowNumber, "profesionalId"),
      profesionalNombre: value(row, ["profesional_nombre", "nombre_profesional"]) ?? null,
      especialidadCodigo: parseSpecialtyCode(
        required(row, ["especialidad_codigo", "codigo_especialidad", "cod_especialidad"], fileName, rowNumber, "especialidadCodigo"),
        fileName,
        rowNumber,
      ),
      boxId: required(row, ["box_id", "id_box", "box_codigo"], fileName, rowNumber, "boxId"),
      pacienteId,
      tipoIdentificador: rawTipoIdentificador === undefined
        ? 7
        : parsePositiveInteger(rawTipoIdentificador, fileName, rowNumber, "tipoIdentificador"),
      especialidad: required(row, ["especialidad", "nombre_especialidad"], fileName, rowNumber, "especialidad"),
      tipoConsultaCodigo: required(row, ["tipo_consulta_codigo", "codigo_tipo_consulta", "tipo_consulta"], fileName, rowNumber, "tipoConsultaCodigo"),
      estado: rawState === undefined
        ? "agendada"
        : parseEnum(rawState, ESTADOS_CITA, fileName, rowNumber, "estado", {
          noasistio: "no_asistio",
          llego: "llego",
        }),
      canceladaEn: rawCanceladaEn === undefined
        ? null
        : parseDate(rawCanceladaEn, fileName, rowNumber, "canceladaEn"),
      cupoLiberado: parseBoolean(rawCupoLiberado, false, fileName, rowNumber, "cupoLiberado"),
    };
  });
}

function parseListaEspera(rows: readonly CsvRow[], centers: readonly CentroInput[]): ListaEsperaInput[] {
  const fileName = "lista_espera.csv";
  assertRowCount(rows, 40, fileName);
  const centroIds = new Set(centers.map((center) => center.centroId));
  return rows.map((row, index) => {
    const rowNumber = index + 2;
    const pacienteId = required(row, ["paciente_id", "id_paciente", "paciente_codigo"], fileName, rowNumber, "pacienteId");
    const centroId = value(row, ["centro_id", "centro_codigo", "codigo_centro"]) ?? CENTRO_AGENDA_ID;
    if (!centroIds.has(centroId)) {
      throw new SeedInputError(`${fileName}: centro desconocido en fila ${rowNumber}.`);
    }
    const especialidadCodigo = parseSpecialtyCode(
      required(row, ["especialidad_codigo", "codigo_especialidad", "cod_especialidad"], fileName, rowNumber, "especialidadCodigo"),
      fileName,
      rowNumber,
    );
    const prioridad = parseEnum(
      required(row, ["prioridad"], fileName, rowNumber, "prioridad"),
      PRIORIDADES,
      fileName,
      rowNumber,
      "prioridad",
      { alta: "Alta", media: "Media", baja: "Baja" },
    );
    const dateText = required(row, ["fecha_ingreso", "fecha_solicitud"], fileName, rowNumber, "fechaIngreso");
    const fechaIngreso = parseDate(dateText, fileName, rowNumber, "fechaIngreso");
    const tipoIdentificador = value(row, ["tipo_identificador"]);
    return {
      id: deterministicUuid("lista-espera", `${rowNumber}:${pacienteId}:${dateText}:${especialidadCodigo}`),
      pacienteId,
      tipoIdentificador: tipoIdentificador === undefined
        ? 7
        : parsePositiveInteger(tipoIdentificador, fileName, rowNumber, "tipoIdentificador"),
      especialidad: required(row, ["especialidad", "nombre_especialidad"], fileName, rowNumber, "especialidad"),
      especialidadCodigo,
      prioridad,
      fechaIngreso,
      centroId,
      activa: true,
    };
  });
}

function parseHistorial(rows: readonly CsvRow[]): HistorialInput[] {
  const fileName = "historial_asistencia.csv";
  assertRowCount(rows, 396, fileName);
  return rows.map((row, index) => {
    const rowNumber = index + 2;
    const pacienteId = required(row, ["paciente_id", "id_paciente", "paciente_codigo"], fileName, rowNumber, "pacienteId");
    const dateText = required(row, ["fecha", "fecha_hora", "fecha_asistencia"], fileName, rowNumber, "fecha");
    const rawState = required(row, ["estado_final", "estado", "resultado"], fileName, rowNumber, "estadoFinal");
    return {
      id: deterministicUuid("historial-asistencia", `${rowNumber}:${pacienteId}:${dateText}:${rawState}`),
      pacienteId,
      fecha: parseDate(dateText, fileName, rowNumber, "fecha"),
      estadoFinal: parseEnum(
        rawState,
        ESTADOS_HISTORIAL,
        fileName,
        rowNumber,
        "estadoFinal",
        { asistio: "asistio", noasistio: "no_asistio", cancelada: "cancelada" },
      ),
    };
  });
}

async function ensurePaciente(
  tx: Prisma.TransactionClient,
  pacienteId: string,
  tipoIdentificador: number,
): Promise<void> {
  await tx.paciente.upsert({
    where: { pacienteId },
    create: { pacienteId, tipoIdentificador },
    update: { tipoIdentificador },
  });
}

async function runSeed(): Promise<void> {
  const centers = parseCentros(await loadCsv("centros.csv"));
  const appointments = parseCitas(await loadCsv("agenda.csv"));
  const waitingList = parseListaEspera(await loadCsv("lista_espera.csv"), centers);
  const history = parseHistorial(await loadCsv("historial_asistencia.csv"));

  await prisma.$transaction(async (tx) => {
    for (const center of centers) {
      const create: Prisma.CentroUncheckedCreateInput = center;
      const update: Prisma.CentroUncheckedUpdateInput = center;
      await tx.centro.upsert({
        where: { centroId: center.centroId },
        create,
        update,
      });
    }

    const professionals = new Map<string, { especialidadCodigo: string; nombre: string | null }>();
    const boxes = new Set<string>();
    const patients = new Map<string, number>();
    for (const appointment of appointments) {
      professionals.set(appointment.profesionalId, {
        especialidadCodigo: appointment.especialidadCodigo,
        nombre: appointment.profesionalNombre,
      });
      boxes.add(appointment.boxId);
      patients.set(appointment.pacienteId, appointment.tipoIdentificador);
    }
    for (const entry of waitingList) {
      patients.set(entry.pacienteId, entry.tipoIdentificador);
    }
    for (const event of history) {
      if (!patients.has(event.pacienteId)) {
        patients.set(event.pacienteId, 7);
      }
    }

    for (const [profesionalId, data] of professionals) {
      const create: Prisma.ProfesionalUncheckedCreateInput = {
        profesionalId,
        especialidadCodigo: data.especialidadCodigo,
        nombre: data.nombre,
      };
      const update: Prisma.ProfesionalUncheckedUpdateInput = {
        especialidadCodigo: data.especialidadCodigo,
        nombre: data.nombre,
      };
      await tx.profesional.upsert({
        where: { profesionalId },
        create,
        update,
      });
    }

    for (const boxId of boxes) {
      const create: Prisma.BoxUncheckedCreateInput = { boxId, centroId: CENTRO_AGENDA_ID };
      const update: Prisma.BoxUncheckedUpdateInput = { centroId: CENTRO_AGENDA_ID };
      await tx.box.upsert({ where: { boxId }, create, update });
    }

    for (const [pacienteId, tipoIdentificador] of patients) {
      await ensurePaciente(tx, pacienteId, tipoIdentificador);
    }

    for (const appointment of appointments) {
      const data: Prisma.CitaUncheckedCreateInput = {
        citaId: appointment.citaId,
        fechaHora: appointment.fechaHora,
        duracionMin: appointment.duracionMin,
        profesionalId: appointment.profesionalId,
        boxId: appointment.boxId,
        centroId: CENTRO_AGENDA_ID,
        especialidad: appointment.especialidad,
        especialidadCodigo: appointment.especialidadCodigo,
        tipoConsultaCodigo: appointment.tipoConsultaCodigo,
        pacienteId: appointment.pacienteId,
        estado: appointment.estado,
        canceladaEn: appointment.canceladaEn,
        cupoLiberado: appointment.cupoLiberado,
      };
      const update: Prisma.CitaUncheckedUpdateInput = {
        fechaHora: appointment.fechaHora,
        duracionMin: appointment.duracionMin,
        profesionalId: appointment.profesionalId,
        boxId: appointment.boxId,
        centroId: CENTRO_AGENDA_ID,
        especialidad: appointment.especialidad,
        especialidadCodigo: appointment.especialidadCodigo,
        tipoConsultaCodigo: appointment.tipoConsultaCodigo,
        pacienteId: appointment.pacienteId,
        estado: appointment.estado,
        canceladaEn: appointment.canceladaEn,
        cupoLiberado: appointment.cupoLiberado,
      };
      await tx.cita.upsert({ where: { citaId: appointment.citaId }, create: data, update });
    }

    const waitingData: Prisma.ListaEsperaCreateManyInput[] = waitingList.map((entry) => ({
      id: entry.id,
      pacienteId: entry.pacienteId,
      tipoIdentificador: entry.tipoIdentificador,
      especialidad: entry.especialidad,
      especialidadCodigo: entry.especialidadCodigo,
      prioridad: entry.prioridad,
      fechaIngreso: entry.fechaIngreso,
      centroId: entry.centroId,
      activa: entry.activa,
    }));
    await tx.listaEspera.createMany({ data: waitingData, skipDuplicates: true });

    const historyData: Prisma.HistorialAsistenciaCreateManyInput[] = history.map((event) => ({
      id: event.id,
      pacienteId: event.pacienteId,
      fecha: event.fecha,
      estadoFinal: event.estadoFinal,
    }));
    await tx.historialAsistencia.createMany({ data: historyData, skipDuplicates: true });
  }, { maxWait: 10_000, timeout: 120_000 });

  console.info(
    `Seed completo: ${centers.length} centros, ${appointments.length} citas, `
    + `${waitingList.length} registros de espera y ${history.length} eventos históricos. `
    + `Referencia: ${FECHA_REFERENCIA_PAQUETE.toISOString()}.`,
  );
}

async function main(): Promise<void> {
  try {
    await runSeed();
  } catch (error: unknown) {
    if (error instanceof SeedInputError) {
      console.error(error.message);
    } else {
      console.error("Falló el seed por un error de base de datos o ejecución; detalle omitido.");
    }
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

void main();
