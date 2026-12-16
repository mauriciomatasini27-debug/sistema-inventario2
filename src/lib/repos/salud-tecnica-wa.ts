import { and, eq, gte, lt, sql } from "drizzle-orm";
import { whatsappUsage } from "../../db/schema-whatsapp.js";
import { mesAR } from "../fecha-ar.js";
import { BaseNoDisponible, dbVivaTenant, type TenantDb } from "../server-db.js";
import { conTenant, esModoShared } from "../tenant-mode.js";
import { crearAlmacenBotConsultas } from "./_almacen.js";

function rangoMesAR(mes: string): { readonly inicio: Date; readonly fin: Date } {
  const [anioRaw, mesRaw] = mes.split("-");
  const anio = Number(anioRaw);
  const mesNum = Number(mesRaw);
  const inicio = new Date(Date.UTC(anio, mesNum - 1, 1, 3, 0, 0, 0));
  const fin = new Date(Date.UTC(anio, mesNum, 1, 3, 0, 0, 0));
  return { inicio, fin };
}

function dbDeTenantOpcional(tenantId: string): TenantDb | null {
  try {
    return dbVivaTenant(tenantId);
  } catch (e) {
    if (e instanceof BaseNoDisponible) return null;
    throw e;
  }
}

async function contarMensajesWaTenantDb(
  db: TenantDb,
  tenantId: string,
  rango: { readonly inicio: Date; readonly fin: Date },
): Promise<number> {
  const [fila] = await db
    .select({ total: sql<number>`count(*)`.mapWith(Number) })
    .from(whatsappUsage)
    .where(
      and(
        eq(whatsappUsage.tenantId, tenantId),
        gte(whatsappUsage.createdAt, rango.inicio),
        lt(whatsappUsage.createdAt, rango.fin),
      ),
    );
  return Number(fila?.total ?? 0);
}

export async function leerUsoMensualWhatsappPorTenant(args: {
  readonly tenantIds: readonly string[];
  readonly mes?: string;
}): Promise<Map<string, number>> {
  const mes = args.mes ?? mesAR();
  const rango = rangoMesAR(mes);
  const conteos = new Map<string, number>();

  const modoShared = esModoShared();
  let algunaDbDisponible = false;

  for (const tenantId of args.tenantIds) {
    const db = dbDeTenantOpcional(tenantId);
    if (!db) continue;
    try {
      const total = modoShared
        ? await conTenant(tenantId, () => contarMensajesWaTenantDb(db, tenantId, rango))
        : await contarMensajesWaTenantDb(db, tenantId, rango);
      algunaDbDisponible = true;
      if (total > 0) conteos.set(tenantId, total);
    } catch {
      continue;
    }
  }

  if (!algunaDbDisponible) {
    for (const registro of crearAlmacenBotConsultas().comoMapaSoloLectura().values()) {
      if (mesAR(registro.creadoEnMs) !== mes) continue;
      conteos.set(registro.tenantId, (conteos.get(registro.tenantId) ?? 0) + 1);
    }
  }

  return conteos;
}
