import { randomUUID } from "node:crypto";
import { inArray } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { aiConversations, aiMessages } from "../src/db/schema-ia.js";
import { getTenantDb } from "../src/lib/db.js";
import {
  RETENCION_CONVERSACIONES_DIAS,
  crearRepoConversacionesIA,
} from "../src/lib/repos/ia-conversaciones.js";
import { conTenant } from "../src/lib/tenant-mode.js";

const hayPG = Boolean(process.env.PG_TEST_URL_A);
const tenantA = randomUUID();
const tenantB = randomUUID();
const userA1 = `ia-s9-u1-${Date.now().toString(36)}`;
const userA2 = `ia-s9-u2-${Date.now().toString(36)}`;

const ENV_KEYS = ["TENANT_MODE", "TENANT_DATABASE_URL", "CONTROL_DATABASE_URL"] as const;
const envPrevio: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

async function borrarRastro() {
  for (const tenant of [tenantA, tenantB]) {
    await conTenant(tenant, async () => {
      const db = getTenantDb();
      await db.delete(aiMessages).where(inArray(aiMessages.tenantId, [tenantA, tenantB]));
      await db.delete(aiConversations).where(inArray(aiConversations.tenantId, [tenantA, tenantB]));
    });
  }
}

describe.skipIf(!hayPG)("IA-S9 conversaciones en Postgres compartido (TENANT_MODE=shared)", () => {
  beforeAll(async () => {
    for (const k of ENV_KEYS) envPrevio[k] = process.env[k];
    process.env.TENANT_MODE = "shared";
    process.env.TENANT_DATABASE_URL = process.env.PG_TEST_URL_A;
    delete process.env.CONTROL_DATABASE_URL;
    await borrarRastro();
  });

  beforeEach(async () => {
    await borrarRastro();
  });

  afterAll(async () => {
    await borrarRastro();
    for (const k of ENV_KEYS) {
      if (envPrevio[k] === undefined) delete process.env[k];
      else process.env[k] = envPrevio[k];
    }
  });

  it("persiste múltiples turnos, aísla por tenant y usuario, y purga conversaciones > 30 días", async () => {
    const ahora = new Date("2099-06-15T12:00:00.000Z");

    const convA1 = await conTenant(tenantA, () =>
      crearRepoConversacionesIA().crearConversacion({
        tenantId: tenantA,
        userId: userA1,
        titulo: "Caja de hoy",
        ahora,
      }),
    );

    const t1 = new Date(ahora.getTime() + 1000);
    const t2 = new Date(ahora.getTime() + 2000);
    await conTenant(tenantA, async () => {
      const repo = crearRepoConversacionesIA();
      expect(
        await repo.agregarTurno({
          tenantId: tenantA,
          userId: userA1,
          conversacionId: convA1.id,
          pregunta: "¿Cómo va la caja?",
          respuesta: "Tenés $50.000.",
          herramienta: "caja_dia",
          ahora: t1,
        }),
      ).toBe(true);
      expect(
        await repo.agregarTurno({
          tenantId: tenantA,
          userId: userA1,
          conversacionId: convA1.id,
          pregunta: "¿Y ayer?",
          respuesta: "Ayer fueron $42.000.",
          herramienta: "caja_dia",
          ahora: t2,
        }),
      ).toBe(true);
    });

    // Lectura del dueño de la conversación: 4 mensajes ordenados
    const leida = await conTenant(tenantA, () =>
      crearRepoConversacionesIA().obtenerConversacion({
        tenantId: tenantA,
        userId: userA1,
        conversacionId: convA1.id,
        ahora: t2,
      }),
    );
    expect(leida?.mensajes.map((m) => [m.rol, m.contenido])).toEqual([
      ["usuario", "¿Cómo va la caja?"],
      ["asistente", "Tenés $50.000."],
      ["usuario", "¿Y ayer?"],
      ["asistente", "Ayer fueron $42.000."],
    ]);

    // Aislamiento: otro usuario del mismo tenant no ve ni escribe
    await conTenant(tenantA, async () => {
      const repo = crearRepoConversacionesIA();
      expect(await repo.listarConversaciones({ tenantId: tenantA, userId: userA2, ahora: t2 })).toEqual([]);
      expect(
        await repo.obtenerConversacion({
          tenantId: tenantA,
          userId: userA2,
          conversacionId: convA1.id,
          ahora: t2,
        }),
      ).toBeNull();
      expect(
        await repo.agregarTurno({
          tenantId: tenantA,
          userId: userA2,
          conversacionId: convA1.id,
          pregunta: "Intruso",
          respuesta: "No",
          ahora: t2,
        }),
      ).toBe(false);
    });

    // Aislamiento: otro tenant con mismo userId no ve ni escribe
    await conTenant(tenantB, async () => {
      const repo = crearRepoConversacionesIA();
      expect(await repo.listarConversaciones({ tenantId: tenantB, userId: userA1, ahora: t2 })).toEqual([]);
      expect(
        await repo.obtenerConversacion({
          tenantId: tenantB,
          userId: userA1,
          conversacionId: convA1.id,
          ahora: t2,
        }),
      ).toBeNull();
    });

    // Retención de 30 días: 31 días después queda excluida y se purga en cascada
    const futuro = new Date(t2.getTime() + (RETENCION_CONVERSACIONES_DIAS + 1) * 86_400_000);
    await conTenant(tenantA, async () => {
      const repo = crearRepoConversacionesIA();
      expect(await repo.listarConversaciones({ tenantId: tenantA, userId: userA1, ahora: futuro })).toEqual([]);
      expect(
        await repo.obtenerConversacion({
          tenantId: tenantA,
          userId: userA1,
          conversacionId: convA1.id,
          ahora: futuro,
        }),
      ).toBeNull();
      const purgadas = await repo.purgarExpiradas(futuro);
      expect(purgadas).toBeGreaterThanOrEqual(1);
    });
  });
});
