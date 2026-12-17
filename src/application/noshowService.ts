import {
  DEFAULT_REFERENCE_DATE,
  appendOffer,
  calculateNoShowRisk,
  evaluateWaitlist,
  getNextEligibleCandidate,
  transitionAppointment,
  type CitaProgramada,
  type CupoDisponible,
  type EntradaListaEspera,
  type EvaluacionElegibilidad,
  type OfertaCupo,
  type RegistroAsistencia,
  type RespuestaOferta,
  type ResultadoRiesgoInasistencia,
  type EstadoCita,
} from "../domain/noshowEngine.js";

export interface CitaNoShow extends CitaProgramada {
  readonly cupoLiberado: boolean;
  readonly cupoRecuperado: boolean;
}

export interface HistorialPaciente {
  readonly pacienteId: string;
  readonly registros: readonly RegistroAsistencia[];
}

export interface EstadoInicialNoShow {
  readonly citas?: readonly CitaNoShow[];
  readonly listaEspera?: readonly EntradaListaEspera[];
  readonly ofertas?: Readonly<Record<string, readonly OfertaCupo[]>>;
  readonly historiales?: readonly HistorialPaciente[];
}

export interface RepositorioNoShow {
  obtenerCita(citaId: string): CitaNoShow | undefined;
  guardarCita(cita: CitaNoShow): void;
  listarCitas(): readonly CitaNoShow[];
  listarListaEspera(): readonly EntradaListaEspera[];
  listarOfertasCita(citaId: string): readonly OfertaCupo[];
  listarTodasLasOfertas(): readonly { readonly citaId: string; readonly oferta: OfertaCupo }[];
  agregarOferta(citaId: string, oferta: OfertaCupo): void;
  obtenerHistorialPaciente(pacienteId: string): readonly RegistroAsistencia[];
  listarHistoriales(): readonly HistorialPaciente[];
}

export interface Reloj {
  now(): Date;
}

export const RELOJ_REFERENCIA_PAQUETE: Reloj = Object.freeze({
  now: () => new Date(DEFAULT_REFERENCE_DATE),
});

function clonarCita(cita: CitaNoShow): CitaNoShow {
  return { ...cita, fechaHora: new Date(cita.fechaHora.getTime()) };
}

function clonarEntrada(entrada: EntradaListaEspera): EntradaListaEspera {
  return { ...entrada, fechaIngreso: new Date(entrada.fechaIngreso.getTime()) };
}

function clonarRegistro(registro: RegistroAsistencia): RegistroAsistencia {
  return { ...registro, fecha: new Date(registro.fecha.getTime()) };
}

function clonarOferta(oferta: OfertaCupo): OfertaCupo {
  return {
    pacienteId: oferta.pacienteId,
    ofrecidaEn: new Date(oferta.ofrecidaEn.getTime()),
    respuesta: oferta.respuesta,
    ...(oferta.respondidaEn === undefined
      ? {}
      : { respondidaEn: new Date(oferta.respondidaEn.getTime()) }),
  };
}

export class RepositorioNoShowEnMemoria implements RepositorioNoShow {
  private readonly citas = new Map<string, CitaNoShow>();
  private readonly listaEspera: EntradaListaEspera[];
  private readonly ofertas = new Map<string, readonly OfertaCupo[]>();
  private readonly historiales = new Map<string, readonly RegistroAsistencia[]>();

  constructor(estadoInicial: EstadoInicialNoShow = {}) {
    this.listaEspera = (estadoInicial.listaEspera ?? []).map(clonarEntrada);
    for (const cita of estadoInicial.citas ?? []) {
      this.citas.set(cita.citaId, clonarCita(cita));
    }
    for (const [citaId, ofertas] of Object.entries(estadoInicial.ofertas ?? {})) {
      this.ofertas.set(citaId, ofertas.map(clonarOferta));
    }
    for (const historial of estadoInicial.historiales ?? []) {
      this.historiales.set(historial.pacienteId, historial.registros.map(clonarRegistro));
    }
  }

  obtenerCita(citaId: string): CitaNoShow | undefined {
    const cita = this.citas.get(citaId);
    return cita === undefined ? undefined : clonarCita(cita);
  }

  guardarCita(cita: CitaNoShow): void {
    this.citas.set(cita.citaId, clonarCita(cita));
  }

  listarCitas(): readonly CitaNoShow[] {
    return Object.freeze([...this.citas.values()].map(clonarCita));
  }

  listarListaEspera(): readonly EntradaListaEspera[] {
    return Object.freeze(this.listaEspera.map(clonarEntrada));
  }

  listarOfertasCita(citaId: string): readonly OfertaCupo[] {
    return Object.freeze((this.ofertas.get(citaId) ?? []).map(clonarOferta));
  }

  listarTodasLasOfertas(): readonly { readonly citaId: string; readonly oferta: OfertaCupo }[] {
    const todas: Array<{ readonly citaId: string; readonly oferta: OfertaCupo }> = [];
    for (const [citaId, ofertas] of this.ofertas) {
      for (const oferta of ofertas) {
        todas.push({ citaId, oferta: clonarOferta(oferta) });
      }
    }
    return Object.freeze(todas);
  }

  agregarOferta(citaId: string, oferta: OfertaCupo): void {
    const anteriores = this.ofertas.get(citaId) ?? [];
    this.ofertas.set(citaId, appendOffer(anteriores, oferta));
  }

  obtenerHistorialPaciente(pacienteId: string): readonly RegistroAsistencia[] {
    return Object.freeze((this.historiales.get(pacienteId) ?? []).map(clonarRegistro));
  }

  listarHistoriales(): readonly HistorialPaciente[] {
    const historiales = [...this.historiales].map(([pacienteId, registros]) => ({
      pacienteId,
      registros: Object.freeze(registros.map(clonarRegistro)),
    }));
    return Object.freeze(historiales);
  }
}

export type ResultadoCambiarEstado =
  | { readonly ok: true; readonly cita: CitaNoShow }
  | {
      readonly ok: false;
      readonly error:
        | "CITA_NO_ENCONTRADA"
        | "TRANSICION_NO_PERMITIDA"
        | "FECHA_CITA_INVALIDA"
        | "FECHA_REFERENCIA_INVALIDA";
    };

export function cambiarEstadoCita(
  repositorio: RepositorioNoShow,
  citaId: string,
  estadoNuevo: EstadoCita,
  reloj: Reloj = RELOJ_REFERENCIA_PAQUETE,
): ResultadoCambiarEstado {
  const cita = repositorio.obtenerCita(citaId);
  if (cita === undefined) {
    return { ok: false, error: "CITA_NO_ENCONTRADA" };
  }

  const transicion = transitionAppointment(cita, estadoNuevo, new Date(reloj.now().getTime()));
  if (!transicion.ok) {
    return { ok: false, error: transicion.codigo };
  }

  const actualizada: CitaNoShow = {
    ...cita,
    estado: transicion.estado,
    cupoLiberado: transicion.cupoLiberado,
  };
  repositorio.guardarCita(actualizada);
  return { ok: true, cita: actualizada };
}

export type ResultadoConsultarCandidatos =
  | {
      readonly ok: true;
      readonly elegibilidad: EvaluacionElegibilidad;
      readonly siguienteCandidato: EntradaListaEspera | null;
    }
  | {
      readonly ok: false;
      readonly error: "CITA_NO_ENCONTRADA" | "FECHA_REFERENCIA_INVALIDA";
    };

function evaluarCandidatos(
  repositorio: RepositorioNoShow,
  cita: CitaNoShow,
  fechaReferencia: Date,
): ResultadoConsultarCandidatos {
  const cupo: CupoDisponible = {
    citaId: cita.citaId,
    centroId: cita.centroId,
    especialidadCodigo: cita.especialidadCodigo,
    boxId: cita.boxId,
    fechaHora: cita.fechaHora,
    duracionMin: cita.duracionMin,
  };
  const elegibilidad = evaluateWaitlist(
    repositorio.listarListaEspera(),
    cupo,
    repositorio.listarCitas(),
  );
  const siguienteCandidato = cita.cupoRecuperado
    ? null
    : getNextEligibleCandidate(
      elegibilidad.elegibles,
      repositorio.listarOfertasCita(cita.citaId),
      fechaReferencia,
    );
  return { ok: true, elegibilidad, siguienteCandidato };
}

export function consultarCandidatosCupo(
  repositorio: RepositorioNoShow,
  citaId: string,
  reloj: Reloj = RELOJ_REFERENCIA_PAQUETE,
): ResultadoConsultarCandidatos {
  const cita = repositorio.obtenerCita(citaId);
  if (cita === undefined) {
    return { ok: false, error: "CITA_NO_ENCONTRADA" };
  }
  const fechaReferencia = new Date(reloj.now().getTime());
  if (!Number.isFinite(fechaReferencia.getTime())) {
    return { ok: false, error: "FECHA_REFERENCIA_INVALIDA" };
  }
  return evaluarCandidatos(repositorio, cita, fechaReferencia);
}

export type ResultadoRegistrarOferta =
  | {
      readonly ok: true;
      readonly oferta: OfertaCupo;
      readonly ofertas: readonly OfertaCupo[];
      readonly siguienteCandidato: EntradaListaEspera | null;
      readonly cita: CitaNoShow;
    }
  | {
      readonly ok: false;
      readonly error:
        | "CITA_NO_ENCONTRADA"
        | "FECHA_REFERENCIA_INVALIDA"
        | "RESPUESTA_INVALIDA"
        | "CUPO_NO_LIBERADO"
        | "CUPO_YA_RECUPERADO"
        | "PACIENTE_NO_ES_SIGUIENTE_CANDIDATO"
        | "OFERTA_PENDIENTE_EXISTENTE";
    };

const RESPUESTAS_OFERTA: readonly RespuestaOferta[] = [
  "pendiente",
  "acepta",
  "rechaza",
  "sin_respuesta",
];

export function registrarOfertaCupo(
  repositorio: RepositorioNoShow,
  citaId: string,
  pacienteId: string,
  respuesta: RespuestaOferta,
  reloj: Reloj = RELOJ_REFERENCIA_PAQUETE,
): ResultadoRegistrarOferta {
  const cita = repositorio.obtenerCita(citaId);
  if (cita === undefined) {
    return { ok: false, error: "CITA_NO_ENCONTRADA" };
  }
  if (!RESPUESTAS_OFERTA.includes(respuesta)) {
    return { ok: false, error: "RESPUESTA_INVALIDA" };
  }
  if (cita.cupoRecuperado) {
    return { ok: false, error: "CUPO_YA_RECUPERADO" };
  }
  if (!cita.cupoLiberado) {
    return { ok: false, error: "CUPO_NO_LIBERADO" };
  }

  const fechaReferencia = new Date(reloj.now().getTime());
  if (!Number.isFinite(fechaReferencia.getTime())) {
    return { ok: false, error: "FECHA_REFERENCIA_INVALIDA" };
  }

  const ofertasPrevias = repositorio.listarOfertasCita(citaId);
  const ultimaOfertaPaciente = [...ofertasPrevias]
    .reverse()
    .find((oferta) => oferta.pacienteId === pacienteId);
  const tieneOfertaPendiente =
    ultimaOfertaPaciente?.respuesta === "pendiente"
    && ultimaOfertaPaciente.respondidaEn === undefined;
  if (respuesta === "pendiente" && tieneOfertaPendiente) {
    return { ok: false, error: "OFERTA_PENDIENTE_EXISTENTE" };
  }

  const evaluacion = evaluarCandidatos(repositorio, cita, fechaReferencia);
  if (!evaluacion.ok) {
    return evaluacion;
  }
  const esRespuestaDeOfertaPendiente = tieneOfertaPendiente && respuesta !== "pendiente";
  if (
    !esRespuestaDeOfertaPendiente
    && evaluacion.siguienteCandidato?.pacienteId !== pacienteId
  ) {
    return { ok: false, error: "PACIENTE_NO_ES_SIGUIENTE_CANDIDATO" };
  }

  const oferta: OfertaCupo = {
    pacienteId,
    ofrecidaEn: fechaReferencia,
    respuesta,
    ...(respuesta === "pendiente" ? {} : { respondidaEn: fechaReferencia }),
  };
  repositorio.agregarOferta(citaId, oferta);

  const citaActualizada: CitaNoShow = respuesta === "acepta"
    ? { ...cita, cupoRecuperado: true }
    : cita;
  if (respuesta === "acepta") {
    repositorio.guardarCita(citaActualizada);
  }

  const ofertasActualizadas = repositorio.listarOfertasCita(citaId);
  const siguienteEvaluacion = evaluarCandidatos(repositorio, citaActualizada, fechaReferencia);
  const siguienteCandidato =
    respuesta === "acepta" || !siguienteEvaluacion.ok
      ? null
      : siguienteEvaluacion.siguienteCandidato;
  return {
    ok: true,
    oferta,
    ofertas: ofertasActualizadas,
    siguienteCandidato,
    cita: citaActualizada,
  };
}

export type ResultadoRiesgoPaciente =
  | {
      readonly ok: true;
      readonly pacienteId: string;
      readonly evaluacion: ResultadoRiesgoInasistencia & { readonly ok: true };
    }
  | { readonly ok: false; readonly error: "FECHA_REFERENCIA_INVALIDA" };

export function obtenerRiesgoPaciente(
  repositorio: RepositorioNoShow,
  pacienteId: string,
  reloj: Reloj = RELOJ_REFERENCIA_PAQUETE,
): ResultadoRiesgoPaciente {
  const evaluacion = calculateNoShowRisk(
    repositorio.obtenerHistorialPaciente(pacienteId),
    new Date(reloj.now().getTime()),
  );
  if (!evaluacion.ok) {
    return { ok: false, error: evaluacion.codigo };
  }
  return { ok: true, pacienteId, evaluacion };
}

export interface MetricasJefa {
  readonly cuposLiberados: number;
  readonly cuposRecuperados: number;
  readonly ofertasPorEstado: Readonly<Record<RespuestaOferta, number>>;
  readonly pacientesConRiesgoInasistencia: number;
}

export type ResultadoMetricasJefa =
  | { readonly ok: true; readonly metricas: MetricasJefa }
  | { readonly ok: false; readonly error: "FECHA_REFERENCIA_INVALIDA" };

export function obtenerMetricasJefa(
  repositorio: RepositorioNoShow,
  reloj: Reloj = RELOJ_REFERENCIA_PAQUETE,
): ResultadoMetricasJefa {
  const fechaReferencia = new Date(reloj.now().getTime());
  if (!Number.isFinite(fechaReferencia.getTime())) {
    return { ok: false, error: "FECHA_REFERENCIA_INVALIDA" };
  }

  const citas = repositorio.listarCitas();
  const ofertasPorEstado: Record<RespuestaOferta, number> = {
    pendiente: 0,
    acepta: 0,
    rechaza: 0,
    sin_respuesta: 0,
  };
  for (const { oferta } of repositorio.listarTodasLasOfertas()) {
    ofertasPorEstado[oferta.respuesta] += 1;
  }

  const pacientesConRiesgo = repositorio.listarHistoriales().filter((historial) => {
    const evaluacion = calculateNoShowRisk(historial.registros, fechaReferencia);
    return evaluacion.ok && evaluacion.riesgoInasistencia;
  }).length;

  return {
    ok: true,
    metricas: {
      cuposLiberados: citas.filter((cita) => cita.cupoLiberado).length,
      cuposRecuperados: citas.filter((cita) => cita.cupoRecuperado).length,
      ofertasPorEstado: Object.freeze(ofertasPorEstado),
      pacientesConRiesgoInasistencia: pacientesConRiesgo,
    },
  };
}
