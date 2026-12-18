export const DEFAULT_REFERENCE_DATE = "2026-12-16T12:00:00";

export type EstadoCita =
  | "agendada"
  | "confirmada"
  | "llego"
  | "atendida"
  | "cancelada"
  | "no_asistio";

export type PrioridadEspera = "Alta" | "Media" | "Baja";

export type RespuestaOferta = "pendiente" | "acepta" | "rechaza" | "sin_respuesta";

const TRANSICIONES_PERMITIDAS: Readonly<Record<EstadoCita, readonly EstadoCita[]>> = {
  agendada: ["confirmada", "cancelada", "no_asistio"],
  confirmada: ["llego", "cancelada", "no_asistio"],
  llego: ["atendida"],
  atendida: [],
  cancelada: [],
  no_asistio: [],
};

const PRIORIDAD_ORDEN: Readonly<Record<PrioridadEspera, number>> = {
  Alta: 0,
  Media: 1,
  Baja: 2,
};

const MINUTOS_PARA_LIBERAR_CUPO = 60;
const MILISEGUNDOS_POR_MINUTO = 60_000;
const DIAS_RIESGO_INASISTENCIA = 90;
const MILISEGUNDOS_POR_DIA = 24 * 60 * MILISEGUNDOS_POR_MINUTO;

export interface EntradaTransicionCita {
  readonly estado: EstadoCita;
  readonly fechaHora: Date;
}

export type ResultadoTransicionCita =
  | {
      readonly ok: true;
      readonly estado: EstadoCita;
      readonly cupoLiberado: boolean;
      readonly minutosAntesDeCita: number;
    }
  | {
      readonly ok: false;
      readonly codigo:
        | "TRANSICION_NO_PERMITIDA"
        | "FECHA_CITA_INVALIDA"
        | "FECHA_REFERENCIA_INVALIDA";
      readonly estadoActual: EstadoCita;
      readonly estadoSolicitado: EstadoCita;
    };

// R1/CA4: solo se permiten transiciones explícitas; los estados terminales no tienen salidas.
export function canTransitionAppointment(
  estadoActual: EstadoCita,
  estadoSolicitado: EstadoCita,
): boolean {
  return TRANSICIONES_PERMITIDAS[estadoActual].includes(estadoSolicitado);
}

export function transitionAppointment(
  cita: EntradaTransicionCita,
  estadoSolicitado: EstadoCita,
  fechaReferencia: Date = new Date(DEFAULT_REFERENCE_DATE),
): ResultadoTransicionCita {
  if (!Number.isFinite(cita.fechaHora.getTime())) {
    return {
      ok: false,
      codigo: "FECHA_CITA_INVALIDA",
      estadoActual: cita.estado,
      estadoSolicitado,
    };
  }
  if (!Number.isFinite(fechaReferencia.getTime())) {
    return {
      ok: false,
      codigo: "FECHA_REFERENCIA_INVALIDA",
      estadoActual: cita.estado,
      estadoSolicitado,
    };
  }
  if (!canTransitionAppointment(cita.estado, estadoSolicitado)) {
    return {
      ok: false,
      codigo: "TRANSICION_NO_PERMITIDA",
      estadoActual: cita.estado,
      estadoSolicitado,
    };
  }

  const minutosAntesDeCita =
    (cita.fechaHora.getTime() - fechaReferencia.getTime()) / MILISEGUNDOS_POR_MINUTO;
  return {
    ok: true,
    estado: estadoSolicitado,
    // R2/CA3: la cancelación libera el cupo desde el umbral inclusivo de 60 minutos.
    cupoLiberado:
      estadoSolicitado === "cancelada" && minutosAntesDeCita >= MINUTOS_PARA_LIBERAR_CUPO,
    minutosAntesDeCita,
  };
}

export interface EntradaListaEspera {
  readonly pacienteId: string;
  readonly centroId: string;
  readonly especialidadCodigo: string;
  readonly prioridad: PrioridadEspera;
  readonly fechaIngreso: Date;
  readonly activa: boolean;
}

export interface CitaProgramada {
  readonly citaId: string;
  readonly pacienteId: string;
  readonly centroId: string;
  readonly especialidadCodigo: string;
  readonly boxId: string;
  readonly fechaHora: Date;
  readonly duracionMin: number;
  readonly estado: EstadoCita;
}

export interface CupoDisponible {
  readonly citaId: string;
  readonly centroId: string;
  readonly especialidadCodigo: string;
  readonly boxId: string;
  readonly fechaHora: Date;
  readonly duracionMin: number;
}

export type MotivoExclusion =
  | "INACTIVA"
  | "CENTRO_DISTINTO"
  | "ESPECIALIDAD_DISTINTA"
  | "FECHA_INGRESO_INVALIDA"
  | "CITA_SOLAPADA"
  | "CONFLICTO_BOX"
  | "CUPO_INVALIDO";

export interface EvaluacionElegibilidad {
  readonly elegibles: readonly EntradaListaEspera[];
  readonly excluidos: readonly {
    readonly entrada: EntradaListaEspera;
    readonly motivo: MotivoExclusion;
  }[];
}

const ESTADOS_QUE_OCUPAN_CUPO: ReadonlySet<EstadoCita> = new Set([
  "agendada",
  "confirmada",
  "llego",
]);

function fechasSeSolapan(
  fechaInicioA: Date,
  duracionMinA: number,
  fechaInicioB: Date,
  duracionMinB: number,
): boolean {
  const inicioA = fechaInicioA.getTime();
  const inicioB = fechaInicioB.getTime();
  const finA = inicioA + duracionMinA * MILISEGUNDOS_POR_MINUTO;
  const finB = inicioB + duracionMinB * MILISEGUNDOS_POR_MINUTO;
  return inicioA < finB && inicioB < finA;
}

function compararTexto(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function compararListaEspera(a: EntradaListaEspera, b: EntradaListaEspera): number {
  return (
    PRIORIDAD_ORDEN[a.prioridad] - PRIORIDAD_ORDEN[b.prioridad]
    || a.fechaIngreso.getTime() - b.fechaIngreso.getTime()
    || compararTexto(a.pacienteId, b.pacienteId)
  );
}

export function evaluateWaitlist(
  entradas: readonly EntradaListaEspera[],
  cupo: CupoDisponible,
  citasExistentes: readonly CitaProgramada[],
): EvaluacionElegibilidad {
  const cupoValido =
    Number.isFinite(cupo.fechaHora.getTime())
    && Number.isFinite(cupo.duracionMin)
    && cupo.duracionMin > 0;
  const elegibles: EntradaListaEspera[] = [];
  const excluidos: Array<{
    entrada: EntradaListaEspera;
    motivo: MotivoExclusion;
  }> = [];

  for (const entrada of entradas) {
    let motivo: MotivoExclusion | undefined;
    if (!cupoValido) {
      motivo = "CUPO_INVALIDO";
    } else if (!entrada.activa) {
      motivo = "INACTIVA";
    } else if (entrada.centroId !== cupo.centroId) {
      motivo = "CENTRO_DISTINTO";
    } else if (entrada.especialidadCodigo !== cupo.especialidadCodigo) {
      motivo = "ESPECIALIDAD_DISTINTA";
    } else if (!Number.isFinite(entrada.fechaIngreso.getTime())) {
      motivo = "FECHA_INGRESO_INVALIDA";
    } else {
      for (const cita of citasExistentes) {
        if (
          cita.citaId === cupo.citaId
          || !ESTADOS_QUE_OCUPAN_CUPO.has(cita.estado)
          || !Number.isFinite(cita.fechaHora.getTime())
          || !Number.isFinite(cita.duracionMin)
          || cita.duracionMin <= 0
          || !fechasSeSolapan(cupo.fechaHora, cupo.duracionMin, cita.fechaHora, cita.duracionMin)
        ) {
          continue;
        }
        if (cita.boxId === cupo.boxId) {
          motivo = "CONFLICTO_BOX";
          break;
        }
        if (cita.pacienteId === entrada.pacienteId) {
          motivo = "CITA_SOLAPADA";
          break;
        }
      }
    }

    if (motivo === undefined) {
      elegibles.push(entrada);
    } else {
      excluidos.push({ entrada, motivo });
    }
  }

  // R3/R4/R6/CA1/CA2/CIT-0068/CIT-0088: prioridad, antigüedad y desempate estables.
  elegibles.sort(compararListaEspera);
  return {
    elegibles: Object.freeze(elegibles),
    excluidos: Object.freeze(excluidos.map((exclusion) => Object.freeze(exclusion))),
  };
}

export interface OfertaCupo {
  readonly pacienteId: string;
  readonly ofrecidaEn: Date;
  readonly respuesta: RespuestaOferta;
  readonly respondidaEn?: Date;
}

export function appendOffer(
  ofertasPrevias: readonly OfertaCupo[],
  nuevaOferta: OfertaCupo,
): readonly OfertaCupo[] {
  const ofertaCopiada: OfertaCupo = {
    pacienteId: nuevaOferta.pacienteId,
    ofrecidaEn: new Date(nuevaOferta.ofrecidaEn.getTime()),
    respuesta: nuevaOferta.respuesta,
    ...(nuevaOferta.respondidaEn === undefined
      ? {}
      : { respondidaEn: new Date(nuevaOferta.respondidaEn.getTime()) }),
  };
  return Object.freeze([
    ...ofertasPrevias,
    Object.freeze(ofertaCopiada),
  ]);
}

// Las ofertas recibidas corresponden al cupo evaluado y se conservan append-only (R5/CA2).
export function getNextEligibleCandidate(
  elegibles: readonly EntradaListaEspera[],
  ofertas: readonly OfertaCupo[],
  fechaReferencia: Date = new Date(DEFAULT_REFERENCE_DATE),
): EntradaListaEspera | null {
  const referenciaMs = fechaReferencia.getTime();
  if (!Number.isFinite(referenciaMs)) {
    return null;
  }

  const aceptaron = new Set(
    ofertas
      .filter((oferta) => oferta.respuesta === "acepta")
      .map((oferta) => oferta.pacienteId),
  );
  const rechazaron = new Set(
    ofertas
      .filter((oferta) => oferta.respuesta === "rechaza")
      .map((oferta) => oferta.pacienteId),
  );
  const sinRespuesta = new Set(
    ofertas
      .filter((oferta) => oferta.respuesta === "sin_respuesta")
      .map((oferta) => oferta.pacienteId),
  );
  // Sin TTL de oferta definido, solo una oferta pendiente y no respondida hasta la referencia bloquea.
  const ofertasPendientes = new Set(
    ofertas
      .filter(
        (oferta) =>
          oferta.respuesta === "pendiente"
          && oferta.respondidaEn === undefined
          && Number.isFinite(oferta.ofrecidaEn.getTime())
          && oferta.ofrecidaEn.getTime() <= referenciaMs,
      )
      .map((oferta) => oferta.pacienteId),
  );

  const ordenados = [...elegibles].sort(compararListaEspera);
  return (
    ordenados.find(
      (entrada) =>
        entrada.activa
        && !aceptaron.has(entrada.pacienteId)
        && !rechazaron.has(entrada.pacienteId)
        && !sinRespuesta.has(entrada.pacienteId)
        && !ofertasPendientes.has(entrada.pacienteId),
    ) ?? null
  );
}

export interface RegistroAsistencia {
  readonly fecha: Date;
  readonly estadoFinal: "asistio" | "no_asistio" | "cancelada";
}

export type ResultadoRiesgoInasistencia =
  | {
      readonly ok: true;
      readonly noAsistencias90Dias: number;
      readonly riesgoInasistencia: boolean;
      readonly desde: Date;
      readonly hasta: Date;
    }
  | {
      readonly ok: false;
      readonly codigo: "FECHA_REFERENCIA_INVALIDA";
    };

// R7/CA5: ambos extremos de la ventana móvil de 90 días son inclusivos.
export function calculateNoShowRisk(
  historial: readonly RegistroAsistencia[],
  fechaReferencia: Date = new Date(DEFAULT_REFERENCE_DATE),
): ResultadoRiesgoInasistencia {
  const hastaMs = fechaReferencia.getTime();
  if (!Number.isFinite(hastaMs)) {
    return { ok: false, codigo: "FECHA_REFERENCIA_INVALIDA" };
  }

  const desdeMs = hastaMs - DIAS_RIESGO_INASISTENCIA * MILISEGUNDOS_POR_DIA;
  const noAsistencias90Dias = historial.filter((registro) => {
    const fechaMs = registro.fecha.getTime();
    return (
      registro.estadoFinal === "no_asistio"
      && Number.isFinite(fechaMs)
      && fechaMs >= desdeMs
      && fechaMs <= hastaMs
    );
  }).length;

  return {
    ok: true,
    noAsistencias90Dias,
    riesgoInasistencia: noAsistencias90Dias >= 2,
    desde: new Date(desdeMs),
    hasta: new Date(hastaMs),
  };
}
