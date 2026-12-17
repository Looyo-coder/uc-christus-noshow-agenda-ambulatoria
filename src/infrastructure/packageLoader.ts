import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";

export type PackageCsvFileName =
  | "centros.csv"
  | "agenda.csv"
  | "lista_espera.csv"
  | "historial_asistencia.csv";

export type PackageLoaderErrorCode =
  | "INVALID_INPUT"
  | "INVALID_CSV"
  | "MISSING_FILE"
  | "INVALID_DIRECTORY"
  | "UNSAFE_PATH";

export interface PackageLoaderError {
  readonly code: PackageLoaderErrorCode;
  readonly message: string;
  readonly fileName?: PackageCsvFileName;
  readonly row?: number;
}

export type PackageResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: PackageLoaderError };

export interface PackageCentro {
  readonly centroId: "CEN-01" | "CEN-02";
  readonly nombre: string;
  readonly codigoDeis: string;
  readonly regionCodigo: string;
  readonly comunaCodigo: string;
}

export type PackageEstadoCita =
  | "agendada"
  | "confirmada"
  | "llego"
  | "atendida"
  | "cancelada"
  | "no_asistio";

export interface PackageCita {
  readonly citaId: string;
  readonly fechaHora: Date;
  readonly duracionMin: number;
  readonly profesionalId: string;
  readonly profesionalNombre: string | null;
  readonly especialidadCodigo: string;
  readonly boxId: string;
  readonly pacienteId: string;
  readonly tipoIdentificador: number;
  readonly especialidad: string;
  readonly tipoConsultaCodigo: string;
  readonly estado: PackageEstadoCita;
  readonly canceladaEn: Date | null;
  readonly cupoLiberado: boolean;
  readonly centroId: "CEN-01" | "CEN-02";
}

export type PackagePrioridadEspera = "Alta" | "Media" | "Baja";

export interface PackageEntradaListaEspera {
  readonly pacienteId: string;
  readonly tipoIdentificador: number;
  readonly especialidad: string;
  readonly especialidadCodigo: string;
  readonly prioridad: PackagePrioridadEspera;
  readonly fechaIngreso: Date;
  readonly centroId: "CEN-01" | "CEN-02";
  readonly activa: boolean;
}

export type PackageEstadoFinalHistorial = "asistio" | "no_asistio" | "cancelada";

export interface PackageRegistroAsistencia {
  readonly pacienteId: string;
  readonly fecha: Date;
  readonly estadoFinal: PackageEstadoFinalHistorial;
}

export interface PackageData {
  readonly centros: readonly PackageCentro[];
  readonly agenda: readonly PackageCita[];
  readonly listaEspera: readonly PackageEntradaListaEspera[];
  readonly historialAsistencia: readonly PackageRegistroAsistencia[];
}

interface CsvRecord {
  readonly rowNumber: number;
  readonly values: ReadonlyMap<string, string>;
}

interface CsvTable {
  readonly rows: readonly CsvRecord[];
}

interface FieldDefinition {
  readonly label: string;
  readonly aliases: readonly string[];
}

class PackageValidationFailure extends Error {
  readonly diagnostic: PackageLoaderError;

  constructor(diagnostic: PackageLoaderError) {
    super(diagnostic.message);
    this.name = "PackageValidationFailure";
    this.diagnostic = diagnostic;
  }
}

const CSV_FILES: readonly PackageCsvFileName[] = [
  "centros.csv",
  "agenda.csv",
  "lista_espera.csv",
  "historial_asistencia.csv",
];
const SPECIALTY_CODES: ReadonlySet<string> = new Set(["3", "12", "18", "30", "48", "53"]);
const APPOINTMENT_STATES: readonly PackageEstadoCita[] = [
  "agendada",
  "confirmada",
  "llego",
  "atendida",
  "cancelada",
  "no_asistio",
];
const WAITLIST_PRIORITIES: readonly PackagePrioridadEspera[] = ["Alta", "Media", "Baja"];
const HISTORY_STATES: readonly PackageEstadoFinalHistorial[] = [
  "asistio",
  "no_asistio",
  "cancelada",
];
const CENTER_DETAILS: Readonly<
  Record<PackageCentro["centroId"], { readonly nombre: string; readonly comunaCodigo: string }>
> = {
  "CEN-01": { nombre: "Providencia", comunaCodigo: "13123" },
  "CEN-02": { nombre: "Ñuñoa", comunaCodigo: "13120" },
};

function failure<T>(error: PackageLoaderError): PackageResult<T> {
  return { ok: false, error };
}

function safeParse<T>(operation: () => T, fallbackMessage: string): PackageResult<T> {
  try {
    return { ok: true, data: operation() };
  } catch (error: unknown) {
    if (error instanceof PackageValidationFailure) {
      return failure(error.diagnostic);
    }
    return failure({ code: "INVALID_INPUT", message: fallbackMessage });
  }
}

async function safeParseAsync<T>(
  operation: () => Promise<T>,
  fallbackMessage: string,
): Promise<PackageResult<T>> {
  try {
    return { ok: true, data: await operation() };
  } catch (error: unknown) {
    if (error instanceof PackageValidationFailure) {
      return failure(error.diagnostic);
    }
    return failure({ code: "INVALID_INPUT", message: fallbackMessage });
  }
}

function reject(
  fileName: PackageCsvFileName,
  row: number | undefined,
  message: string,
): never {
  throw new PackageValidationFailure({
    code: "INVALID_CSV",
    message,
    fileName,
    ...(row === undefined ? {} : { row }),
  });
}

function normalizeHeader(value: string): string {
  return value
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function parseCsvRecords(content: string, fileName: PackageCsvFileName): string[][] {
  if (typeof content !== "string") {
    reject(fileName, undefined, "El contenido CSV debe ser texto.");
  }

  const source = content.replace(/^\uFEFF/, "");
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let insideQuotes = false;
  let quoteClosed = false;

  const finishRecord = (): void => {
    const cells = [...record, field];
    if (record.length > 0 || cells.some((cell) => cell.trim().length > 0)) {
      records.push(cells);
    }
    record = [];
    field = "";
    quoteClosed = false;
  };

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === undefined) {
      continue;
    }

    if (insideQuotes) {
      if (character === '"') {
        if (source[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          insideQuotes = false;
          quoteClosed = true;
        }
      } else if (character === "\r" || character === "\n") {
        if (character === "\r" && source[index + 1] === "\n") {
          index += 1;
        }
        field += "\n";
      } else {
        field += character;
      }
      continue;
    }

    if (quoteClosed) {
      if (character === ",") {
        record.push(field);
        field = "";
        quoteClosed = false;
      } else if (character === "\r" || character === "\n") {
        if (character === "\r" && source[index + 1] === "\n") {
          index += 1;
        }
        finishRecord();
      } else if (character !== " " && character !== "\t") {
        reject(fileName, records.length + 1, "Hay contenido inesperado después de una comilla CSV.");
      }
      continue;
    }

    if (character === '"') {
      if (field.length !== 0) {
        reject(fileName, records.length + 1, "Comilla CSV inesperada dentro de un campo.");
      }
      insideQuotes = true;
    } else if (character === ",") {
      record.push(field);
      field = "";
    } else if (character === "\r" || character === "\n") {
      if (character === "\r" && source[index + 1] === "\n") {
        index += 1;
      }
      finishRecord();
    } else {
      field += character;
    }
  }

  if (insideQuotes) {
    reject(fileName, records.length + 1, "Campo CSV sin comilla de cierre.");
  }
  if (field.length > 0 || record.length > 0 || quoteClosed) {
    finishRecord();
  }
  return records;
}

function parseTable(
  content: string,
  fileName: PackageCsvFileName,
  requiredFields: readonly FieldDefinition[],
): CsvTable {
  const rawRecords = parseCsvRecords(content, fileName);
  const rawHeaders = rawRecords[0];
  if (rawHeaders === undefined || rawHeaders.length === 0) {
    reject(fileName, undefined, "Falta la fila de encabezados.");
  }

  const headers = rawHeaders.map((header) => normalizeHeader(header.trim()));
  if (headers.some((header) => header.length === 0) || new Set(headers).size !== headers.length) {
    reject(fileName, 1, "Hay encabezados vacíos o duplicados.");
  }
  for (const fieldDefinition of requiredFields) {
    const hasHeader = fieldDefinition.aliases.some((alias) =>
      headers.includes(normalizeHeader(alias)),
    );
    if (!hasHeader) {
      reject(fileName, 1, `Falta el encabezado obligatorio "${fieldDefinition.label}".`);
    }
  }

  const rows = rawRecords.slice(1).map((cells, index): CsvRecord => {
    const rowNumber = index + 2;
    if (cells.length !== headers.length) {
      reject(fileName, rowNumber, "La fila tiene una cantidad de columnas incorrecta.");
    }
    const values = new Map<string, string>();
    for (let columnIndex = 0; columnIndex < headers.length; columnIndex += 1) {
      const header = headers[columnIndex];
      const cell = cells[columnIndex];
      if (header === undefined || cell === undefined) {
        reject(fileName, rowNumber, "La fila CSV está incompleta.");
      }
      values.set(header, cell.trim());
    }
    return { rowNumber, values };
  });
  return { rows };
}

function value(row: CsvRecord, aliases: readonly string[]): string | undefined {
  for (const alias of aliases) {
    const candidate = row.values.get(normalizeHeader(alias));
    if (candidate !== undefined && candidate.length > 0) {
      return candidate;
    }
  }
  return undefined;
}

function required(
  row: CsvRecord,
  aliases: readonly string[],
  fileName: PackageCsvFileName,
  label: string,
): string {
  const candidate = value(row, aliases);
  if (candidate === undefined) {
    reject(fileName, row.rowNumber, `Falta el valor obligatorio "${label}".`);
  }
  return candidate;
}

function parseIdentifier(
  candidate: string,
  row: CsvRecord,
  fileName: PackageCsvFileName,
  label: string,
): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(candidate)) {
    reject(fileName, row.rowNumber, `El valor "${label}" tiene un formato inválido.`);
  }
  return candidate;
}

function parseText(
  candidate: string,
  row: CsvRecord,
  fileName: PackageCsvFileName,
  label: string,
): string {
  if (candidate.length === 0 || candidate.length > 200 || /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(candidate)) {
    reject(fileName, row.rowNumber, `El valor "${label}" está vacío o tiene un formato inválido.`);
  }
  return candidate;
}

function parseDate(
  candidate: string,
  row: CsvRecord,
  fileName: PackageCsvFileName,
  label: string,
): Date {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(
      candidate,
    );
  if (match === null) {
    reject(fileName, row.rowNumber, `La fecha "${label}" tiene un formato inválido.`);
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4] ?? "0");
  const minute = Number(match[5] ?? "0");
  const second = Number(match[6] ?? "0");
  const millisecond = Number((match[7] ?? "").padEnd(3, "0"));
  const dayMaximum = new Date(Date.UTC(year, month, 0)).getUTCDate();
  if (
    year < 1900
    || month < 1
    || month > 12
    || day < 1
    || day > dayMaximum
    || hour > 23
    || minute > 59
    || second > 59
  ) {
    reject(fileName, row.rowNumber, `La fecha "${label}" no existe.`);
  }

  const timezone = match[8];
  let parsed: Date;
  if (timezone !== undefined) {
    if (timezone.toUpperCase() !== "Z") {
      const digits = timezone.slice(1).replace(":", "");
      const offsetHour = Number(digits.slice(0, 2));
      const offsetMinute = Number(digits.slice(2, 4));
      if (offsetHour > 23 || offsetMinute > 59) {
        reject(fileName, row.rowNumber, `La zona horaria de "${label}" es inválida.`);
      }
    }
    const time = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")}.${String(millisecond).padStart(3, "0")}`;
    const normalizedZone =
      timezone.toUpperCase() === "Z"
        ? "Z"
        : `${timezone.slice(0, 3)}:${timezone.slice(-2)}`;
    parsed = new Date(`${match[1]}-${match[2]}-${match[3]}T${time}${normalizedZone}`);
  } else {
    parsed = new Date(year, month - 1, day, hour, minute, second, millisecond);
    if (
      parsed.getFullYear() !== year
      || parsed.getMonth() !== month - 1
      || parsed.getDate() !== day
      || parsed.getHours() !== hour
      || parsed.getMinutes() !== minute
      || parsed.getSeconds() !== second
    ) {
      reject(fileName, row.rowNumber, `La fecha "${label}" no existe en la zona horaria local.`);
    }
  }
  if (!Number.isFinite(parsed.getTime())) {
    reject(fileName, row.rowNumber, `La fecha "${label}" no es válida.`);
  }
  return parsed;
}

function parsePositiveInteger(
  candidate: string,
  row: CsvRecord,
  fileName: PackageCsvFileName,
  label: string,
): number {
  if (!/^\d+$/.test(candidate)) {
    reject(fileName, row.rowNumber, `"${label}" debe ser un entero positivo.`);
  }
  const parsed = Number(candidate);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    reject(fileName, row.rowNumber, `"${label}" debe ser un entero positivo.`);
  }
  return parsed;
}

function parseBoolean(
  candidate: string | undefined,
  defaultValue: boolean,
  row: CsvRecord,
  fileName: PackageCsvFileName,
  label: string,
): boolean {
  if (candidate === undefined) {
    return defaultValue;
  }
  const normalized = normalizeHeader(candidate);
  if (["true", "1", "si", "yes"].includes(normalized)) {
    return true;
  }
  if (["false", "0", "no"].includes(normalized)) {
    return false;
  }
  reject(fileName, row.rowNumber, `"${label}" debe ser un booleano válido.`);
}

function parseSpecialtyCode(
  candidate: string,
  row: CsvRecord,
  fileName: PackageCsvFileName,
): string {
  if (!SPECIALTY_CODES.has(candidate)) {
    reject(fileName, row.rowNumber, "Código de especialidad fuera de Norma Técnica N°231.");
  }
  return candidate;
}

function parseCenterId(
  candidate: string,
  row: CsvRecord,
  fileName: PackageCsvFileName,
): PackageCentro["centroId"] {
  if (candidate !== "CEN-01" && candidate !== "CEN-02") {
    reject(fileName, row.rowNumber, "El centro no pertenece al paquete de datos.");
  }
  return candidate;
}

function parseEnum<T extends string>(
  candidate: string,
  options: readonly T[],
  aliases: Readonly<Record<string, T>>,
  row: CsvRecord,
  fileName: PackageCsvFileName,
  label: string,
): T {
  const normalized = normalizeHeader(candidate);
  const alias = aliases[normalized];
  if (alias !== undefined) {
    return alias;
  }
  const option = options.find((item) => normalizeHeader(item) === normalized);
  if (option === undefined) {
    reject(fileName, row.rowNumber, `El valor "${label}" no está permitido.`);
  }
  return option;
}

const CENTER_FIELDS: readonly FieldDefinition[] = [
  { label: "centroId", aliases: ["centro_id", "centro_codigo", "codigo_centro", "id_centro"] },
  { label: "nombre", aliases: ["nombre", "nombre_centro"] },
  { label: "codigoDeis", aliases: ["codigo_deis", "deis", "centro_deis"] },
  { label: "regionCodigo", aliases: ["region_codigo", "codigo_region", "region"] },
  { label: "comunaCodigo", aliases: ["comuna_codigo", "codigo_comuna", "comuna"] },
];

const AGENDA_FIELDS: readonly FieldDefinition[] = [
  { label: "citaId", aliases: ["cita_id", "id_cita"] },
  { label: "fechaHora", aliases: ["fecha_hora", "fechahora", "hora_inicio", "fecha_atencion"] },
  { label: "duracionMin", aliases: ["duracion_min", "duracion_minutos", "duracion"] },
  { label: "profesionalId", aliases: ["profesional_id", "id_profesional", "profesional_codigo"] },
  { label: "especialidadCodigo", aliases: ["especialidad_codigo", "codigo_especialidad", "cod_especialidad"] },
  { label: "boxId", aliases: ["box_id", "id_box", "box_codigo"] },
  { label: "pacienteId", aliases: ["paciente_id", "id_paciente", "paciente_codigo"] },
  { label: "especialidad", aliases: ["especialidad", "nombre_especialidad"] },
  { label: "tipoConsultaCodigo", aliases: ["tipo_consulta_codigo", "codigo_tipo_consulta", "tipo_consulta"] },
];

const WAITLIST_FIELDS: readonly FieldDefinition[] = [
  { label: "pacienteId", aliases: ["paciente_id", "id_paciente", "paciente_codigo"] },
  { label: "especialidad", aliases: ["especialidad", "nombre_especialidad"] },
  { label: "especialidadCodigo", aliases: ["especialidad_codigo", "codigo_especialidad", "cod_especialidad"] },
  { label: "prioridad", aliases: ["prioridad"] },
  { label: "fechaIngreso", aliases: ["fecha_ingreso", "fecha_solicitud"] },
];

const HISTORY_FIELDS: readonly FieldDefinition[] = [
  { label: "pacienteId", aliases: ["paciente_id", "id_paciente", "paciente_codigo"] },
  { label: "fecha", aliases: ["fecha", "fecha_hora", "fecha_asistencia"] },
  { label: "estadoFinal", aliases: ["estado_final", "estado", "resultado"] },
];

export function parseCentrosCsv(csvContent: string): PackageResult<readonly PackageCentro[]> {
  return safeParse(() => {
    const table = parseTable(csvContent, "centros.csv", CENTER_FIELDS);
    if (table.rows.length !== 2) {
      reject("centros.csv", undefined, "Se esperan los dos centros definidos en el paquete.");
    }
    const ids = new Set<string>();
    const deisCodes = new Set<string>();
    const centers = table.rows.map((row): PackageCentro => {
      const centroId = parseCenterId(
        required(row, CENTER_FIELDS[0]!.aliases, "centros.csv", "centroId"),
        row,
        "centros.csv",
      );
      const expected = CENTER_DETAILS[centroId];
      const nombre = parseText(
        required(row, CENTER_FIELDS[1]!.aliases, "centros.csv", "nombre"),
        row,
        "centros.csv",
        "nombre",
      );
      const codigoDeis = parseIdentifier(
        required(row, CENTER_FIELDS[2]!.aliases, "centros.csv", "codigoDeis"),
        row,
        "centros.csv",
        "codigoDeis",
      );
      const regionCodigo = required(row, CENTER_FIELDS[3]!.aliases, "centros.csv", "regionCodigo");
      const comunaCodigo = required(row, CENTER_FIELDS[4]!.aliases, "centros.csv", "comunaCodigo");
      if (
        normalizeHeader(nombre) !== normalizeHeader(expected.nombre)
        || regionCodigo !== "13"
        || comunaCodigo !== expected.comunaCodigo
        || ids.has(centroId)
        || deisCodes.has(codigoDeis)
      ) {
        reject("centros.csv", row.rowNumber, "Centro duplicado o con datos territoriales inválidos.");
      }
      ids.add(centroId);
      deisCodes.add(codigoDeis);
      return { centroId, nombre, codigoDeis, regionCodigo, comunaCodigo };
    });
    if (!ids.has("CEN-01") || !ids.has("CEN-02")) {
      reject("centros.csv", undefined, "Falta CEN-01 o CEN-02.");
    }
    return centers;
  }, "No se pudo validar centros.csv.");
}

export function parseAgendaCsv(
  csvContent: string,
  defaultCentroId = "CEN-01",
): PackageResult<readonly PackageCita[]> {
  return safeParse(() => {
    if (defaultCentroId !== "CEN-01" && defaultCentroId !== "CEN-02") {
      return reject("agenda.csv", undefined, "El centro predeterminado no es válido.");
    }
    const table = parseTable(csvContent, "agenda.csv", AGENDA_FIELDS);
    const citaIds = new Set<string>();
    return table.rows.map((row): PackageCita => {
      const citaId = parseIdentifier(
        required(row, AGENDA_FIELDS[0]!.aliases, "agenda.csv", "citaId"),
        row,
        "agenda.csv",
        "citaId",
      );
      if (citaIds.has(citaId)) {
        reject("agenda.csv", row.rowNumber, "El identificador de cita está duplicado.");
      }
      citaIds.add(citaId);

      const fechaHora = parseDate(
        required(row, AGENDA_FIELDS[1]!.aliases, "agenda.csv", "fechaHora"),
        row,
        "agenda.csv",
        "fechaHora",
      );
      const duracionMin = parsePositiveInteger(
        required(row, AGENDA_FIELDS[2]!.aliases, "agenda.csv", "duracionMin"),
        row,
        "agenda.csv",
        "duracionMin",
      );
      const centroValue = value(row, ["centro_id", "centro_codigo", "codigo_centro"]);
      const centroId =
        centroValue === undefined
          ? defaultCentroId
          : parseCenterId(centroValue, row, "agenda.csv");
      const stateValue = value(row, ["estado", "estado_cita"]);
      const cancelValue = value(row, ["cancelada_en", "fecha_cancelacion"]);
      const tipoIdentificador = value(row, ["tipo_identificador"]);
      return {
        citaId,
        fechaHora,
        duracionMin,
        profesionalId: parseIdentifier(
          required(row, AGENDA_FIELDS[3]!.aliases, "agenda.csv", "profesionalId"),
          row,
          "agenda.csv",
          "profesionalId",
        ),
        profesionalNombre: value(row, ["profesional_nombre", "nombre_profesional"]) ?? null,
        especialidadCodigo: parseSpecialtyCode(
          required(row, AGENDA_FIELDS[4]!.aliases, "agenda.csv", "especialidadCodigo"),
          row,
          "agenda.csv",
        ),
        boxId: parseIdentifier(
          required(row, AGENDA_FIELDS[5]!.aliases, "agenda.csv", "boxId"),
          row,
          "agenda.csv",
          "boxId",
        ),
        pacienteId: parseIdentifier(
          required(row, AGENDA_FIELDS[6]!.aliases, "agenda.csv", "pacienteId"),
          row,
          "agenda.csv",
          "pacienteId",
        ),
        tipoIdentificador:
          tipoIdentificador === undefined
            ? 7
            : parsePositiveInteger(tipoIdentificador, row, "agenda.csv", "tipoIdentificador"),
        especialidad: parseText(
          required(row, AGENDA_FIELDS[7]!.aliases, "agenda.csv", "especialidad"),
          row,
          "agenda.csv",
          "especialidad",
        ),
        tipoConsultaCodigo: parseIdentifier(
          required(row, AGENDA_FIELDS[8]!.aliases, "agenda.csv", "tipoConsultaCodigo"),
          row,
          "agenda.csv",
          "tipoConsultaCodigo",
        ),
        estado:
          stateValue === undefined
            ? "agendada"
            : parseEnum(
                stateValue,
                APPOINTMENT_STATES,
                { noasistio: "no_asistio" },
                row,
                "agenda.csv",
                "estado",
              ),
        canceladaEn:
          cancelValue === undefined
            ? null
            : parseDate(cancelValue, row, "agenda.csv", "canceladaEn"),
        cupoLiberado: parseBoolean(
          value(row, ["cupo_liberado"]),
          false,
          row,
          "agenda.csv",
          "cupoLiberado",
        ),
        centroId,
      };
    });
  }, "No se pudo validar agenda.csv.");
}

export function parseListaEsperaCsv(
  csvContent: string,
): PackageResult<readonly PackageEntradaListaEspera[]> {
  return safeParse(() => {
    const table = parseTable(csvContent, "lista_espera.csv", WAITLIST_FIELDS);
    return table.rows.map((row): PackageEntradaListaEspera => {
      const centroValue = value(row, ["centro_id", "centro_codigo", "codigo_centro"]);
      const prioridad = parseEnum(
        required(row, WAITLIST_FIELDS[3]!.aliases, "lista_espera.csv", "prioridad"),
        WAITLIST_PRIORITIES,
        { alta: "Alta", media: "Media", baja: "Baja" },
        row,
        "lista_espera.csv",
        "prioridad",
      );
      return {
        pacienteId: parseIdentifier(
          required(row, WAITLIST_FIELDS[0]!.aliases, "lista_espera.csv", "pacienteId"),
          row,
          "lista_espera.csv",
          "pacienteId",
        ),
        tipoIdentificador:
          value(row, ["tipo_identificador"]) === undefined
            ? 7
            : parsePositiveInteger(
                value(row, ["tipo_identificador"])!,
                row,
                "lista_espera.csv",
                "tipoIdentificador",
              ),
        especialidad: parseText(
          required(row, WAITLIST_FIELDS[1]!.aliases, "lista_espera.csv", "especialidad"),
          row,
          "lista_espera.csv",
          "especialidad",
        ),
        especialidadCodigo: parseSpecialtyCode(
          required(row, WAITLIST_FIELDS[2]!.aliases, "lista_espera.csv", "especialidadCodigo"),
          row,
          "lista_espera.csv",
        ),
        prioridad,
        fechaIngreso: parseDate(
          required(row, WAITLIST_FIELDS[4]!.aliases, "lista_espera.csv", "fechaIngreso"),
          row,
          "lista_espera.csv",
          "fechaIngreso",
        ),
        centroId:
          centroValue === undefined
            ? "CEN-01"
            : parseCenterId(centroValue, row, "lista_espera.csv"),
        activa: parseBoolean(
          value(row, ["activa", "active"]),
          true,
          row,
          "lista_espera.csv",
          "activa",
        ),
      };
    });
  }, "No se pudo validar lista_espera.csv.");
}

export function parseHistorialAsistenciaCsv(
  csvContent: string,
): PackageResult<readonly PackageRegistroAsistencia[]> {
  return safeParse(() => {
    const table = parseTable(csvContent, "historial_asistencia.csv", HISTORY_FIELDS);
    return table.rows.map((row): PackageRegistroAsistencia => ({
      pacienteId: parseIdentifier(
        required(row, HISTORY_FIELDS[0]!.aliases, "historial_asistencia.csv", "pacienteId"),
        row,
        "historial_asistencia.csv",
        "pacienteId",
      ),
      fecha: parseDate(
        required(row, HISTORY_FIELDS[1]!.aliases, "historial_asistencia.csv", "fecha"),
        row,
        "historial_asistencia.csv",
        "fecha",
      ),
      estadoFinal: parseEnum(
        required(row, HISTORY_FIELDS[2]!.aliases, "historial_asistencia.csv", "estadoFinal"),
        HISTORY_STATES,
        { noasistio: "no_asistio", asistio: "asistio", cancelada: "cancelada" },
        row,
        "historial_asistencia.csv",
        "estadoFinal",
      ),
    }));
  }, "No se pudo validar historial_asistencia.csv.");
}

function pathIsWithinDirectory(directory: string, candidate: string): boolean {
  const pathFromDirectory = relative(directory, candidate);
  return (
    pathFromDirectory.length > 0
    && pathFromDirectory !== ".."
    && !pathFromDirectory.startsWith(`..${sep}`)
    && !isAbsolute(pathFromDirectory)
  );
}

function checkCenterReferences<T extends { readonly centroId: string }>(
  entries: readonly T[],
  knownCenters: ReadonlySet<string>,
  fileName: "agenda.csv" | "lista_espera.csv",
): void {
  if (entries.some((entry) => !knownCenters.has(entry.centroId))) {
    reject(fileName, undefined, "Hay registros asociados a un centro ausente de centros.csv.");
  }
}

export async function loadPackageFromDirectory(
  baseDir: string,
): Promise<PackageResult<PackageData>> {
  return safeParseAsync(async () => {
    if (typeof baseDir !== "string" || baseDir.trim().length === 0) {
      throw new PackageValidationFailure({
        code: "INVALID_DIRECTORY",
        message: "Se debe indicar un directorio válido para el paquete.",
      });
    }

    let packageDirectory: string;
    try {
      packageDirectory = await realpath(resolve(baseDir));
      const directoryInfo = await stat(packageDirectory);
      if (!directoryInfo.isDirectory()) {
        throw new PackageValidationFailure({
          code: "INVALID_DIRECTORY",
          message: "La ubicación del paquete no es un directorio.",
        });
      }
    } catch (error: unknown) {
      if (error instanceof PackageValidationFailure) {
        throw error;
      }
      throw new PackageValidationFailure({
        code: "INVALID_DIRECTORY",
        message: "El directorio del paquete no existe o no está disponible.",
      });
    }

    const contents = new Map<PackageCsvFileName, string>();
    for (const fileName of CSV_FILES) {
      let filePath: string;
      try {
        filePath = await realpath(resolve(packageDirectory, fileName));
      } catch {
        throw new PackageValidationFailure({
          code: "MISSING_FILE",
          message: `Falta el archivo requerido ${fileName}.`,
          fileName,
        });
      }
      if (!pathIsWithinDirectory(packageDirectory, filePath)) {
        throw new PackageValidationFailure({
          code: "UNSAFE_PATH",
          message: `El archivo ${fileName} está fuera del directorio del paquete.`,
          fileName,
        });
      }
      try {
        contents.set(fileName, await readFile(filePath, "utf8"));
      } catch {
        throw new PackageValidationFailure({
          code: "INVALID_INPUT",
          message: `No se pudo leer el archivo ${fileName}.`,
          fileName,
        });
      }
    }

    const centrosResult = parseCentrosCsv(contents.get("centros.csv") ?? "");
    if (!centrosResult.ok) {
      throw new PackageValidationFailure(centrosResult.error);
    }
    const agendaResult = parseAgendaCsv(contents.get("agenda.csv") ?? "");
    if (!agendaResult.ok) {
      throw new PackageValidationFailure(agendaResult.error);
    }
    const listaResult = parseListaEsperaCsv(contents.get("lista_espera.csv") ?? "");
    if (!listaResult.ok) {
      throw new PackageValidationFailure(listaResult.error);
    }
    const historialResult = parseHistorialAsistenciaCsv(
      contents.get("historial_asistencia.csv") ?? "",
    );
    if (!historialResult.ok) {
      throw new PackageValidationFailure(historialResult.error);
    }

    const knownCenters = new Set(centrosResult.data.map((center) => center.centroId));
    checkCenterReferences(agendaResult.data, knownCenters, "agenda.csv");
    checkCenterReferences(listaResult.data, knownCenters, "lista_espera.csv");
    return {
      centros: centrosResult.data,
      agenda: agendaResult.data,
      listaEspera: listaResult.data,
      historialAsistencia: historialResult.data,
    };
  }, "No se pudo cargar el paquete CSV.");
}
