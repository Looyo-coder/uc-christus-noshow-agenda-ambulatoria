import assert from "node:assert/strict";
import { registerHooks, stripTypeScriptTypes } from "node:module";
import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";
import test from "node:test";
import type { Server } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";

const sourceDirectoryUrl = pathToFileURL(resolve("src") + sep).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.endsWith(".js") && context.parentURL?.startsWith(sourceDirectoryUrl)) {
      return nextResolve(`${specifier.slice(0, -3)}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url.startsWith(sourceDirectoryUrl) && url.endsWith(".ts")) {
      return {
        format: "module",
        shortCircuit: true,
        source: stripTypeScriptTypes(readFileSync(fileURLToPath(url), "utf8"), { mode: "strip" }),
      };
    }
    return nextLoad(url, context);
  },
});

// @ts-expect-error Node strips the TypeScript server at runtime after registering the hooks.
const { createNoShowServer } = await import("../src/api/server.ts");
// @ts-expect-error Node strips the TypeScript repository at runtime after registering the hooks.
const { RepositorioNoShowEnMemoria } = await import("../src/application/noshowService.ts");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function listen(server: Server): Promise<void> {
  return new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", resolveListen);
  });
}

function close(server: Server): Promise<void> {
  return new Promise((resolveClose, rejectClose) => {
    server.close((error) => {
      if (error) {
        rejectClose(error);
      } else {
        resolveClose();
      }
    });
  });
}

function assertSecurityHeaders(headers: { get(name: string): string | null }): void {
  assert.equal(headers.get("x-content-type-options"), "nosniff");
  assert.equal(headers.get("x-frame-options"), "DENY");
  assert.equal(headers.get("referrer-policy"), "no-referrer");
  assert.equal(headers.get("cache-control"), "no-store");
}

test("HTTP API responds with security headers and preserves R5 offers over an ephemeral server", async () => {
  const referencia = new Date("2026-12-16T12:00:00.000Z");
  const repositorio = new RepositorioNoShowEnMemoria({
    citas: [
      {
        citaId: "CIT-0001",
        pacienteId: "PAC-999",
        centroId: "CEN-01",
        especialidadCodigo: "3",
        boxId: "BOX-01",
        fechaHora: new Date("2026-12-17T15:00:00.000Z"),
        duracionMin: 30,
        estado: "cancelada",
        cupoLiberado: true,
        cupoRecuperado: false,
      },
    ],
    listaEspera: [
      {
        pacienteId: "PAC-022",
        centroId: "CEN-01",
        especialidadCodigo: "3",
        prioridad: "Alta",
        fechaIngreso: new Date("2026-11-28T00:00:00.000Z"),
        activa: true,
      },
      {
        pacienteId: "PAC-014",
        centroId: "CEN-01",
        especialidadCodigo: "3",
        prioridad: "Alta",
        fechaIngreso: new Date("2026-12-01T00:00:00.000Z"),
        activa: true,
      },
    ],
  });
  const server = createNoShowServer(
    repositorio,
    { now: () => new Date(referencia.getTime()) },
    { packageDir: "" },
  );

  await listen(server);
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const healthResponse = await fetch(`${baseUrl}/health`);
    assert.equal(healthResponse.status, 200);
    assertSecurityHeaders(healthResponse.headers);
    const health: unknown = await healthResponse.json();
    assert.ok(isRecord(health));
    assert.equal(health.estado, "ok");
    assert.equal(health.packageLoaded, false);
    assert.equal(typeof health.fechaReferencia, "string");

    const rootResponse = await fetch(baseUrl);
    assert.equal(rootResponse.status, 200);
    assert.match(rootResponse.headers.get("content-type") ?? "", /^text\/html\b/i);
    assertSecurityHeaders(rootResponse.headers);
    assert.match(await rootResponse.text(), /<!doctype html>/i);

    const citasResponse = await fetch(`${baseUrl}/citas`);
    assert.equal(citasResponse.status, 200);
    const citasPayload: unknown = await citasResponse.json();
    assert.ok(isRecord(citasPayload));
    assert.ok(isArray(citasPayload.citas));
    assert.equal(citasPayload.citas.length, 1);
    const cita = citasPayload.citas[0];
    assert.ok(isRecord(cita));
    assert.equal(cita.citaId, "CIT-0001");
    assert.equal(cita.cupoLiberado, true);

    const metricasResponse = await fetch(`${baseUrl}/metricas`);
    assert.equal(metricasResponse.status, 200);
    const metricas: unknown = await metricasResponse.json();
    assert.ok(isRecord(metricas));
    assert.equal(typeof metricas.cuposLiberados, "number");
    assert.equal(typeof metricas.cuposRecuperados, "number");
    assert.equal(typeof metricas.pacientesConRiesgoInasistencia, "number");
    assert.ok(isRecord(metricas.ofertasPorEstado));
    for (const respuesta of ["pendiente", "acepta", "rechaza", "sin_respuesta"]) {
      assert.equal(typeof metricas.ofertasPorEstado[respuesta], "number");
    }

    const candidatesUrl = `${baseUrl}/citas/CIT-0001/candidatos`;
    const initialCandidatesResponse = await fetch(candidatesUrl);
    assert.equal(initialCandidatesResponse.status, 200);
    const initialCandidates: unknown = await initialCandidatesResponse.json();
    assert.ok(isRecord(initialCandidates));
    assert.ok(isRecord(initialCandidates.siguienteCandidato));
    assert.equal(initialCandidates.siguienteCandidato.pacienteId, "PAC-022");

    const pendingOfferResponse = await fetch(`${baseUrl}/citas/CIT-0001/ofertas`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pacienteId: "PAC-022", respuesta: "pendiente" }),
    });
    assert.equal(pendingOfferResponse.status, 201);

    const noResponseOfferResponse = await fetch(`${baseUrl}/citas/CIT-0001/ofertas`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pacienteId: "PAC-022", respuesta: "sin_respuesta" }),
    });
    assert.equal(noResponseOfferResponse.status, 201);

    const candidatesAfterNoResponse = await fetch(candidatesUrl);
    assert.equal(candidatesAfterNoResponse.status, 200);
    const candidatesAfterNoResponsePayload: unknown = await candidatesAfterNoResponse.json();
    assert.ok(isRecord(candidatesAfterNoResponsePayload));
    assert.ok(isRecord(candidatesAfterNoResponsePayload.siguienteCandidato));
    assert.equal(candidatesAfterNoResponsePayload.siguienteCandidato.pacienteId, "PAC-014");
    assert.ok(isArray(candidatesAfterNoResponsePayload.ofertas));
    assert.equal(candidatesAfterNoResponsePayload.ofertas.length, 2);
    const pendingOffer = candidatesAfterNoResponsePayload.ofertas[0];
    const noResponseOffer = candidatesAfterNoResponsePayload.ofertas[1];
    assert.ok(isRecord(pendingOffer));
    assert.ok(isRecord(noResponseOffer));
    assert.equal(pendingOffer.pacienteId, "PAC-022");
    assert.equal(pendingOffer.respuesta, "pendiente");
    assert.equal(noResponseOffer.pacienteId, "PAC-022");
    assert.equal(noResponseOffer.respuesta, "sin_respuesta");

    const missingRouteResponse = await fetch(`${baseUrl}/ruta-inexistente`);
    assert.equal(missingRouteResponse.status, 404);
    assert.deepEqual(await missingRouteResponse.json(), { error: "RUTA_NO_ENCONTRADA" });

    const oversizedResponse = await fetch(`${baseUrl}/citas/CIT-0001/estado`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ estado: "confirmada", padding: "x".repeat(65 * 1_024) }),
    });
    assert.equal(oversizedResponse.status, 413);
    assert.deepEqual(await oversizedResponse.json(), { error: "CUERPO_DEMASIADO_GRANDE" });
  } finally {
    await close(server);
  }
});
