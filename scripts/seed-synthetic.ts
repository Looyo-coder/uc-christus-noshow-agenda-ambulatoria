import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

type EstadoCita =
  | "agendada"
  | "confirmada"
  | "llego"
  | "atendida"
  | "cancelada"
  | "no_asistio";

type Prioridad = "Alta" | "Media" | "Baja";

interface Especialidad {
  readonly codigo: string;
  readonly nombre: string;
}

interface CitaSintetica {
  readonly citaId: string;
  readonly fechaHora: string;
  readonly duracionMin: number;
  readonly profesionalId: string;
  readonly especialidad: Especialidad;
  readonly boxId: string;
  readonly pacienteId: string;
  readonly tipoConsultaCodigo: string;
  readonly estado: EstadoCita;
  readonly canceladaEn: string;
  readonly cupoLiberado: boolean;
  readonly centroId: "CEN-01" | "CEN-02";
}

interface EntradaEsperaSintetica {
  readonly pacienteId: string;
  readonly especialidad: Especialidad;
  readonly prioridad: Prioridad;
  readonly fechaIngreso: string;
  readonly centroId: "CEN-01" | "CEN-02";
  readonly activa: boolean;
}

interface CambioCita {
  readonly estado: EstadoCita;
  readonly canceladaEn?: string;
  readonly cupoLiberado: boolean;
}

const ESPECIALIDADES: readonly Especialidad[] = [
  { codigo: "3", nombre: "Cardiología sintética" },
  { codigo: "12", nombre: "Especialidad sintética 12" },
  { codigo: "18", nombre: "Especialidad sintética 18" },
  { codigo: "30", nombre: "Especialidad sintética 30" },
  { codigo: "48", nombre: "Especialidad sintética 48" },
  { codigo: "53", nombre: "Especialidad sintética 53" },
];

const CAMBIOS_CITA: Readonly<Record<number, CambioCita>> = {
  0: { estado: "confirmada", cupoLiberado: false },
  1: { estado: "llego", cupoLiberado: false },
  2: { estado: "atendida", cupoLiberado: false },
  21: { estado: "no_asistio", cupoLiberado: false },
  30: {
    estado: "cancelada",
    canceladaEn: "2026-12-16T12:30:00-03:00",
    cupoLiberado: false,
  },
  31: {
    estado: "cancelada",
    canceladaEn: "2026-12-16T11:00:00-03:00",
    cupoLiberado: true,
  },
};

const MARCADOR_NOMBRE = ".noshow-synthetic-manifest.json";
const MARCADOR_CONTENIDO = `${JSON.stringify({
  generator: "noshow-seed-synthetic",
  version: 1,
  syntheticOnly: true,
  counts: { centros: 2, agenda: 153, listaEspera: 40, historialAsistencia: 396 },
}, null, 2)}\n`;

function csvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function toCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  return [headers, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\n") + "\n";
}

function formatId(prefix: string, value: number): string {
  return `${prefix}${String(value).padStart(3, "0")}`;
}

function crearCitas(): CitaSintetica[] {
  return Array.from({ length: 153 }, (_, index): CitaSintetica => {
    const dia = Math.floor(index / 51);
    const indiceDia = index % 51;
    const bloque = Math.floor(indiceDia / 3);
    const numeroBox = indiceDia % 3;
    const hora = String(8 + Math.floor(bloque / 2)).padStart(2, "0");
    const minuto = bloque % 2 === 0 ? "00" : "30";
    const centroId = numeroBox === 2 ? "CEN-02" : "CEN-01";
    const especialidad =
      index === 30 || index === 31
        ? ESPECIALIDADES[0]!
        : ESPECIALIDADES[(bloque + dia) % ESPECIALIDADES.length] ?? ESPECIALIDADES[0]!;
    const cambio = CAMBIOS_CITA[index];

    return {
      citaId: formatId("CIT-SYN-", index + 1),
      fechaHora: `2026-12-${String(16 + dia).padStart(2, "0")}T${hora}:${minuto}:00-03:00`,
      duracionMin: 30,
      profesionalId: `PROF-SYN-${centroId.slice(-2)}-${especialidad.codigo}-${numeroBox + 1}`,
      especialidad,
      boxId: `BOX-${centroId.slice(-2)}-${numeroBox + 1}`,
      pacienteId:
        index === 32
          ? "PAC-WAIT-SYN-007"
          : formatId("PAC-SYN-APT-", ((index * 37) % 120) + 1),
      tipoConsultaCodigo: "12",
      estado: cambio?.estado ?? "agendada",
      canceladaEn: cambio?.canceladaEn ?? "",
      cupoLiberado: cambio?.cupoLiberado ?? false,
      centroId,
    };
  });
}

function crearListaEspera(): EntradaEsperaSintetica[] {
  const cardinal = ESPECIALIDADES[0]!;
  const otherSpecialty = ESPECIALIDADES[2]!;
  const entries: EntradaEsperaSintetica[] = [
    {
      pacienteId: "PAC-022",
      especialidad: cardinal,
      prioridad: "Alta",
      fechaIngreso: "2026-11-28T09:00:00-03:00",
      centroId: "CEN-01",
      activa: true,
    },
    {
      pacienteId: "PAC-014",
      especialidad: cardinal,
      prioridad: "Alta",
      fechaIngreso: "2026-12-01T09:00:00-03:00",
      centroId: "CEN-01",
      activa: true,
    },
    {
      pacienteId: "PAC-031",
      especialidad: cardinal,
      prioridad: "Media",
      fechaIngreso: "2026-11-20T09:00:00-03:00",
      centroId: "CEN-01",
      activa: true,
    },
    {
      pacienteId: "PAC-052",
      especialidad: cardinal,
      prioridad: "Baja",
      fechaIngreso: "2026-12-02T09:00:00-03:00",
      centroId: "CEN-01",
      activa: true,
    },
    {
      pacienteId: "PAC-WAIT-SYN-005",
      especialidad: cardinal,
      prioridad: "Alta",
      fechaIngreso: "2026-11-15T09:00:00-03:00",
      centroId: "CEN-02",
      activa: true,
    },
    {
      pacienteId: "PAC-WAIT-SYN-006",
      especialidad: otherSpecialty,
      prioridad: "Alta",
      fechaIngreso: "2026-11-16T09:00:00-03:00",
      centroId: "CEN-01",
      activa: true,
    },
    {
      pacienteId: "PAC-WAIT-SYN-007",
      especialidad: cardinal,
      prioridad: "Baja",
      fechaIngreso: "2026-12-03T09:00:00-03:00",
      centroId: "CEN-01",
      activa: true,
    },
    {
      pacienteId: "PAC-WAIT-SYN-008",
      especialidad: cardinal,
      prioridad: "Baja",
      fechaIngreso: "2026-12-04T09:00:00-03:00",
      centroId: "CEN-01",
      activa: false,
    },
  ];

  for (let index = entries.length; index < 40; index += 1) {
    entries.push({
      pacienteId: formatId("PAC-WAIT-SYN-", index + 1),
      especialidad: cardinal,
      prioridad: index === 8 ? "Media" : "Baja",
      fechaIngreso: `2026-12-${String(5 + (index % 10)).padStart(2, "0")}T09:00:00-03:00`,
      centroId: "CEN-01",
      activa: true,
    });
  }

  return entries;
}

function crearHistorial(): string[][] {
  const rows: string[][] = [
    ["PAC-052", "2026-10-05T09:00:00-03:00", "no_asistio"],
    ["PAC-052", "2026-11-20T09:00:00-03:00", "no_asistio"],
  ];
  const estados = ["asistio", "no_asistio", "cancelada"] as const;

  for (let index = 0; index < 394; index += 1) {
    const date = new Date(Date.UTC(2026, 5, 1 + (index % 180)));
    const dateString = date.toISOString().slice(0, 10);
    const estado = estados[index % estados.length] ?? "asistio";
    rows.push([
      formatId("PAC-HIST-SYN-", (index % 120) + 1),
      `${dateString}T09:00:00-03:00`,
      estado,
    ]);
  }

  return rows;
}

function validarCitasSinChoqueDeBox(citas: readonly CitaSintetica[]): void {
  const slots = new Set<string>();
  for (const cita of citas) {
    const slot = `${cita.centroId}/${cita.boxId}/${cita.fechaHora}`;
    if (slots.has(slot)) {
      throw new Error("El generador produjo un conflicto de box.");
    }
    slots.add(slot);
  }
}

function crearCasosBorde(): string {
  return `${JSON.stringify({
    syntheticOnly: true,
    referenceDate: "2026-12-16T12:00:00-03:00",
    expectedCounts: { centros: 2, agenda: 153, listaEspera: 40, historialAsistencia: 396 },
    cases: {
      R1: { validPath: ["agendada", "confirmada", "llego", "atendida"] },
      R2: { releasedCancellation: "CIT-SYN-032", under60Minutes: "CIT-SYN-031", noShow: "CIT-SYN-022" },
      R3_CA1: { releasedSlot: "CIT-SYN-032", firstCandidates: ["PAC-022", "PAC-014", "PAC-031"] },
      R4: { wrongCenter: "PAC-WAIT-SYN-005", wrongSpecialty: "PAC-WAIT-SYN-006", overlappingAppointment: "PAC-WAIT-SYN-007" },
      R5_CA2: {
        rejectedOffer: { pacienteId: "PAC-022", respuesta: "rechaza" },
        unansweredOffer: { pacienteId: "PAC-022", respuesta: "sin_respuesta" },
        nextCandidate: "PAC-014",
        history: "append-only",
      },
      R6: { appointmentsUseDistinctBoxesAtEachSharedStartTime: true },
      R7_CA5: { pacienteId: "PAC-052", noShowDates: ["2026-10-05", "2026-11-20"], expectedRisk: true },
      CA3: { appointmentId: "CIT-SYN-031", minutesBefore: 30, expectedReleased: false },
      CA4: { appointmentId: "CIT-SYN-003", from: "atendida", to: "no_asistio", expected: "rejected" },
    },
  }, null, 2)}\n`;
}

function parseOutputDirectory(args: readonly string[]): string {
  const flagIndex = args.indexOf("--out-dir");
  const directory = args[flagIndex + 1];
  if (flagIndex < 0 || directory === undefined || args.length !== 2) {
    throw new Error("Uso: seed-synthetic.ts --out-dir <directorio-de-salida>");
  }
  return resolve(directory);
}

export async function generateSyntheticPackage(outputDirectory: string): Promise<void> {
  const directory = resolve(outputDirectory);
  await mkdir(directory, { recursive: true });

  const entries = await readdir(directory);
  if (entries.length > 0) {
    if (!entries.includes(MARCADOR_NOMBRE)) {
      throw new Error("El directorio de salida contiene archivos ajenos; no se sobrescribió.");
    }
    const existingMarker = await readFile(resolve(directory, MARCADOR_NOMBRE), "utf8");
    if (existingMarker !== MARCADOR_CONTENIDO) {
      throw new Error("El directorio tiene un marcador sintético distinto; no se sobrescribió.");
    }
  } else {
    await writeFile(resolve(directory, MARCADOR_NOMBRE), MARCADOR_CONTENIDO, { flag: "wx" });
  }

  const citas = crearCitas();
  const listaEspera = crearListaEspera();
  const historial = crearHistorial();
  validarCitasSinChoqueDeBox(citas);
  if (listaEspera.length !== 40 || historial.length !== 396) {
    throw new Error("Los conteos generados no coinciden con el paquete sintético esperado.");
  }

  const centrosCsv = toCsv(
    ["centro_id", "nombre", "codigo_deis", "region_codigo", "comuna_codigo"],
    [
      ["CEN-01", "Centro Ficticio Norte", "SYNDEIS001", "13", "13123"],
      ["CEN-02", "Centro Ficticio Sur", "SYNDEIS002", "13", "13120"],
    ],
  );
  const agendaCsv = toCsv(
    [
      "cita_id",
      "fecha_hora",
      "duracion_min",
      "profesional_id",
      "especialidad_codigo",
      "box_id",
      "paciente_id",
      "especialidad",
      "tipo_consulta_codigo",
      "estado",
      "cancelada_en",
      "cupo_liberado",
      "centro_id",
    ],
    citas.map((cita) => [
      cita.citaId,
      cita.fechaHora,
      String(cita.duracionMin),
      cita.profesionalId,
      cita.especialidad.codigo,
      cita.boxId,
      cita.pacienteId,
      cita.especialidad.nombre,
      cita.tipoConsultaCodigo,
      cita.estado,
      cita.canceladaEn,
      String(cita.cupoLiberado),
      cita.centroId,
    ]),
  );
  const listaCsv = toCsv(
    [
      "paciente_id",
      "especialidad",
      "especialidad_codigo",
      "prioridad",
      "fecha_ingreso",
      "centro_id",
      "activa",
    ],
    listaEspera.map((entrada) => [
      entrada.pacienteId,
      entrada.especialidad.nombre,
      entrada.especialidad.codigo,
      entrada.prioridad,
      entrada.fechaIngreso,
      entrada.centroId,
      String(entrada.activa),
    ]),
  );
  const historialCsv = toCsv(["paciente_id", "fecha", "estado_final"], historial);
  const casosJson = crearCasosBorde();

  await writeFile(resolve(directory, "centros.csv"), centrosCsv, "utf8");
  await writeFile(resolve(directory, "agenda.csv"), agendaCsv, "utf8");
  await writeFile(resolve(directory, "lista_espera.csv"), listaCsv, "utf8");
  await writeFile(resolve(directory, "historial_asistencia.csv"), historialCsv, "utf8");
  await writeFile(resolve(directory, "casos-borde.json"), casosJson, "utf8");

  console.info("Paquete sintético generado: centros=2, agenda=153, lista_espera=40, historial_asistencia=396.");
}

const scriptPath = process.argv[1] ?? "";
if (/(^|[\\/])seed-synthetic\.ts$/.test(scriptPath)) {
  void generateSyntheticPackage(parseOutputDirectory(process.argv.slice(2)));
}
