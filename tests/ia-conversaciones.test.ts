import { beforeEach, describe, expect, it } from "vitest";
import {
  RETENCION_CONVERSACIONES_DIAS,
  VENTANA_TURNOS_LLM,
  crearRepoConversacionesIA,
  olvidarConversacionesIAMemoria,
  ventanaUltimosTurnos,
} from "../src/lib/repos/ia-conversaciones.js";

function singleSinDb() {
  delete process.env.TENANT_MODE;
  delete process.env.TENANT_DATABASE_URL;
}

describe("ia-conversaciones (memoria): aislamiento por tenant y usuario, ventana y retención", () => {
  beforeEach(() => {
    singleSinDb();
    olvidarConversacionesIAMemoria();
  });

  it("crea conversación, agrega turnos y la recupera ordenada por fecha", async () => {
    const repo = crearRepoConversacionesIA();
    const t0 = new Date("2026-10-10T10:00:00.000Z");
    const t1 = new Date("2026-10-10T10:01:00.000Z");

    const conv = await repo.crearConversacion({
      tenantId: "t-1",
      userId: "user-a",
      titulo: "¿Qué vendí más?",
      ahora: t0,
    });
    expect(conv.id).toBeTruthy();
    expect(conv.titulo).toBe("¿Qué vendí más?");

    const ok = await repo.agregarTurno({
      tenantId: "t-1",
      userId: "user-a",
      conversacionId: conv.id,
      pregunta: "¿Qué vendí más?",
      respuesta: "Yerba Playadito.",
      herramienta: "top_productos",
      ahora: t1,
    });
    expect(ok).toBe(true);

    const leida = await repo.obtenerConversacion({
      tenantId: "t-1",
      userId: "user-a",
      conversacionId: conv.id,
      ahora: t1,
    });
    expect(leida?.mensajes).toHaveLength(2);
    expect(leida?.mensajes[0]).toMatchObject({ rol: "usuario", contenido: "¿Qué vendí más?" });
    expect(leida?.mensajes[1]).toMatchObject({
      rol: "asistente",
      contenido: "Yerba Playadito.",
      herramienta: "top_productos",
    });
  });

  it("aísla conversaciones por tenantId y por userId dentro del mismo tenant", async () => {
    const repo = crearRepoConversacionesIA();
    const ahora = new Date("2026-10-10T10:00:00.000Z");
    const convA = await repo.crearConversacion({
      tenantId: "t-1",
      userId: "user-a",
      titulo: "Stock de A",
      ahora,
    });
    await repo.agregarTurno({
      tenantId: "t-1",
      userId: "user-a",
      conversacionId: convA.id,
      pregunta: "Stock?",
      respuesta: "5 unidades.",
      ahora,
    });

    // Otro usuario del mismo tenant
    expect(
      await repo.listarConversaciones({ tenantId: "t-1", userId: "user-b", ahora }),
    ).toEqual([]);
    expect(
      await repo.obtenerConversacion({
        tenantId: "t-1",
        userId: "user-b",
        conversacionId: convA.id,
        ahora,
      }),
    ).toBeNull();
    expect(
      await repo.agregarTurno({
        tenantId: "t-1",
        userId: "user-b",
        conversacionId: convA.id,
        pregunta: "Intruso",
        respuesta: "No",
        ahora,
      }),
    ).toBe(false);

    // Mismo userId en otro tenant
    expect(
      await repo.obtenerConversacion({
        tenantId: "t-2",
        userId: "user-a",
        conversacionId: convA.id,
        ahora,
      }),
    ).toBeNull();
    expect(
      await repo.agregarTurno({
        tenantId: "t-2",
        userId: "user-a",
        conversacionId: convA.id,
        pregunta: "Intruso",
        respuesta: "No",
        ahora,
      }),
    ).toBe(false);
  });

  it("ventanaUltimosTurnos recorta a los últimos 8 turnos (16 mensajes) en orden cronológico", () => {
    const mensajes = Array.from({ length: 10 }, (_, idx) => {
      const n = idx + 1;
      return [
        { rol: "usuario" as const, contenido: `P${n}` },
        { rol: "asistente" as const, contenido: `R${n}` },
      ];
    }).flat();

    const ventana = ventanaUltimosTurnos(mensajes, VENTANA_TURNOS_LLM);
    expect(ventana).toHaveLength(16);
    expect(ventana[0]).toEqual({ rol: "usuario", contenido: "P3" });
    expect(ventana[ventana.length - 1]).toEqual({ rol: "asistente", contenido: "R10" });
  });

  it("excluye y purga conversaciones con más de 30 días de inactividad", async () => {
    const repo = crearRepoConversacionesIA();
    const vieja = new Date("2026-09-01T10:00:00.000Z");
    const reciente = new Date("2026-10-05T10:00:00.000Z");
    const hoy = new Date(vieja.getTime() + (RETENCION_CONVERSACIONES_DIAS + 1) * 86_400_000);

    const convVieja = await repo.crearConversacion({
      tenantId: "t-1",
      userId: "user-a",
      titulo: "Vieja",
      ahora: vieja,
    });
    const convReciente = await repo.crearConversacion({
      tenantId: "t-1",
      userId: "user-a",
      titulo: "Reciente",
      ahora: reciente,
    });

    const lista = await repo.listarConversaciones({ tenantId: "t-1", userId: "user-a", ahora: hoy });
    expect(lista.map((c) => c.id)).toEqual([convReciente.id]);
    expect(
      await repo.obtenerConversacion({
        tenantId: "t-1",
        userId: "user-a",
        conversacionId: convVieja.id,
        ahora: hoy,
      }),
    ).toBeNull();
    expect(
      await repo.agregarTurno({
        tenantId: "t-1",
        userId: "user-a",
        conversacionId: convVieja.id,
        pregunta: "Seguimiento",
        respuesta: "No",
        ahora: hoy,
      }),
    ).toBe(false);

    const purgadas = await repo.purgarExpiradas(hoy);
    expect(purgadas).toBe(1);
  });
});
