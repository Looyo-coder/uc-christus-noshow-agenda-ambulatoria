import assert from "node:assert/strict";
import test from "node:test";
// @ts-expect-error Node.js runs the TypeScript source directly in this test.
import {
  appendOffer,
  calculateNoShowRisk,
  evaluateWaitlist,
  getNextEligibleCandidate,
  transitionAppointment,
  type CupoDisponible,
  type EntradaListaEspera,
} from "../src/domain/noshowEngine.ts";

const FECHA_REFERENCIA = new Date("2026-12-16T12:00:00");
const CODIGO_CARDIOLOGIA = "3";

function crearEntrada(
  pacienteId: string,
  prioridad: EntradaListaEspera["prioridad"],
  fechaIngreso: string,
  centroId = "CEN-01",
): EntradaListaEspera {
  return {
    pacienteId,
    prioridad,
    fechaIngreso: new Date(fechaIngreso),
    centroId,
    especialidadCodigo: CODIGO_CARDIOLOGIA,
    activa: true,
  };
}

function crearCupo(
  citaId: string,
  fechaHora: string,
  centroId = "CEN-01",
  boxId = "BOX-01",
): CupoDisponible {
  return {
    citaId,
    centroId,
    especialidadCodigo: CODIGO_CARDIOLOGIA,
    boxId,
    fechaHora: new Date(fechaHora),
    duracionMin: 30,
  };
}

test("CA1 ordena cardiología por prioridad y fecha de ingreso", () => {
  const cupo = crearCupo("CIT-0001", "2026-12-17T10:00:00");
  const entradas = [
    crearEntrada("PAC-014", "Alta", "2026-12-01T00:00:00"),
    crearEntrada("PAC-022", "Alta", "2026-11-28T00:00:00"),
    crearEntrada("PAC-031", "Media", "2026-11-20T00:00:00"),
  ];

  const resultado = evaluateWaitlist(entradas, cupo, []);

  assert.deepEqual(
    resultado.elegibles.map((entrada) => entrada.pacienteId),
    ["PAC-022", "PAC-014", "PAC-031"],
  );
});

test("CA2 conserva ofertas previas y pasa al siguiente candidato tras un rechazo", () => {
  const entradas = [
    crearEntrada("PAC-014", "Alta", "2026-12-01T00:00:00"),
    crearEntrada("PAC-022", "Alta", "2026-11-28T00:00:00"),
  ];
  const ofertasPrevias = [
    {
      pacienteId: "PAC-099",
      ofrecidaEn: new Date("2026-12-16T08:00:00"),
      respuesta: "sin_respuesta" as const,
    },
  ];
  const ofertasActualizadas = appendOffer(ofertasPrevias, {
    pacienteId: "PAC-022",
    ofrecidaEn: FECHA_REFERENCIA,
    respuesta: "rechaza",
    respondidaEn: FECHA_REFERENCIA,
  });

  assert.equal(ofertasPrevias.length, 1);
  assert.equal(ofertasActualizadas.length, 2);
  assert.equal(ofertasActualizadas[0]?.pacienteId, "PAC-099");
  assert.equal(ofertasActualizadas[1]?.respuesta, "rechaza");
  assert.equal(
    getNextEligibleCandidate(entradas, ofertasActualizadas, FECHA_REFERENCIA)?.pacienteId,
    "PAC-014",
  );
});

test("R5 pasa al siguiente candidato tras sin_respuesta y conserva las ofertas previas", () => {
  const entradas = [
    crearEntrada("PAC-014", "Alta", "2026-12-01T00:00:00"),
    crearEntrada("PAC-022", "Alta", "2026-11-28T00:00:00"),
  ];
  const ofertasPrevias = [
    {
      pacienteId: "PAC-099",
      ofrecidaEn: new Date("2026-12-16T08:00:00"),
      respuesta: "sin_respuesta" as const,
      respondidaEn: new Date("2026-12-16T08:00:00"),
    },
  ];
  const ofertasActualizadas = appendOffer(ofertasPrevias, {
    pacienteId: "PAC-022",
    ofrecidaEn: FECHA_REFERENCIA,
    respuesta: "sin_respuesta",
    respondidaEn: FECHA_REFERENCIA,
  });

  assert.equal(ofertasPrevias.length, 1);
  assert.equal(ofertasActualizadas.length, 2);
  assert.equal(ofertasActualizadas[0]?.pacienteId, "PAC-099");
  assert.equal(ofertasActualizadas[1]?.pacienteId, "PAC-022");
  assert.equal(ofertasActualizadas[1]?.respuesta, "sin_respuesta");
  assert.equal(
    getNextEligibleCandidate(entradas, ofertasActualizadas, FECHA_REFERENCIA)?.pacienteId,
    "PAC-014",
  );
});

test("CA3 libera solo cancelaciones con al menos 60 minutos de anticipación", () => {
  const cita = { estado: "agendada" as const, fechaHora: new Date("2026-12-17T10:00:00") };

  const canceladaCon30Min = transitionAppointment(
    cita,
    "cancelada",
    new Date("2026-12-17T09:30:00"),
  );
  const canceladaCon60Min = transitionAppointment(
    cita,
    "cancelada",
    new Date("2026-12-17T09:00:00"),
  );
  const noAsistio = transitionAppointment(
    cita,
    "no_asistio",
    new Date("2026-12-17T09:30:00"),
  );

  assert.ok(canceladaCon30Min.ok);
  assert.equal(canceladaCon30Min.cupoLiberado, false);
  assert.ok(canceladaCon60Min.ok);
  assert.equal(canceladaCon60Min.cupoLiberado, true);
  assert.ok(noAsistio.ok);
  assert.equal(noAsistio.cupoLiberado, false);
});

test("CA4 rechaza transiciones inválidas y estados terminales", () => {
  const cita = { estado: "atendida" as const, fechaHora: new Date("2026-12-17T10:00:00") };
  const desdeAtendida = transitionAppointment(cita, "no_asistio", FECHA_REFERENCIA);
  const saltoDeAgendada = transitionAppointment(
    { ...cita, estado: "agendada" },
    "llego",
    FECHA_REFERENCIA,
  );
  const desdeCancelada = transitionAppointment(
    { ...cita, estado: "cancelada" },
    "confirmada",
    FECHA_REFERENCIA,
  );

  assert.deepEqual(
    [desdeAtendida.ok, saltoDeAgendada.ok, desdeCancelada.ok],
    [false, false, false],
  );
});

test("CA5 marca riesgo con dos inasistencias en los últimos 90 días", () => {
  const resultado = calculateNoShowRisk(
    [
      { fecha: new Date("2026-10-05T00:00:00"), estadoFinal: "no_asistio" },
      { fecha: new Date("2026-11-20T00:00:00"), estadoFinal: "no_asistio" },
    ],
    FECHA_REFERENCIA,
  );

  assert.ok(resultado.ok);
  assert.equal(resultado.noAsistencias90Dias, 2);
  assert.equal(resultado.riesgoInasistencia, true);
});

test("CIT-0068 excluye a PAC-070 por pertenecer a CEN-02", () => {
  const resultado = evaluateWaitlist(
    [
      crearEntrada("PAC-070", "Alta", "2026-11-01T00:00:00", "CEN-02"),
      crearEntrada("PAC-071", "Media", "2026-11-02T00:00:00"),
    ],
    crearCupo("CIT-0068", "2026-12-17T10:00:00"),
    [],
  );

  assert.deepEqual(resultado.elegibles.map((entrada) => entrada.pacienteId), ["PAC-071"]);
  assert.equal(resultado.excluidos[0]?.motivo, "CENTRO_DISTINTO");
});

test("CIT-0088 salta a PAC-060 por choque con CIT-0086 y prioriza PAC-061", () => {
  const resultado = evaluateWaitlist(
    [
      crearEntrada("PAC-060", "Alta", "2026-11-01T00:00:00"),
      crearEntrada("PAC-061", "Media", "2026-11-02T00:00:00"),
    ],
    crearCupo("CIT-0088", "2026-12-17T11:00:00", "CEN-01", "BOX-08"),
    [
      {
        citaId: "CIT-0086",
        pacienteId: "PAC-060",
        centroId: "CEN-01",
        especialidadCodigo: CODIGO_CARDIOLOGIA,
        boxId: "BOX-06",
        fechaHora: new Date("2026-12-17T11:00:00"),
        duracionMin: 30,
        estado: "agendada",
      },
    ],
  );

  assert.deepEqual(resultado.elegibles.map((entrada) => entrada.pacienteId), ["PAC-061"]);
  assert.equal(resultado.excluidos[0]?.motivo, "CITA_SOLAPADA");
});
