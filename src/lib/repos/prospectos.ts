import { randomUUID } from "node:crypto";
import { and, desc, eq, isNotNull, isNull, notInArray, sql } from "drizzle-orm";
import { prospects } from "../../db/schema-planes.js";
import {
  aplicarAtribucionSinSobrescribir,
  atribucionVacia,
  type AtribucionProspecto,
  type ParcheProspectoBot,
  type Prospecto,
} from "../../modules/ventas/prospecto.js";
import { controlDb } from "../control-db.js";
import { normalizarNumeroE164Whatsapp } from "../rehidratar-whatsapp.js";
import { crearAlmacenProspectos } from "./_almacen.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function esUuid(valor: string): boolean {
  return UUID_RE.test(valor);
}

function filaAProspecto(row: typeof prospects.$inferSelect): Prospecto {
  return {
    id: row.id,
    telefonoE164: row.telefonoE164,
    estado: row.estado,
    nombre: row.nombre ?? null,
    rubro: row.rubro ?? null,
    planElegido: row.planElegido ?? null,
    email: row.email ?? null,
    consultaProId: row.consultaProId ?? null,
    preapprovalId: row.preapprovalId ?? null,
    preapprovalInitPoint: row.preapprovalInitPoint ?? null,
    tenantId: row.tenantId ?? null,
    pasoBot: row.pasoBot,
    demoVistaEn: row.demoVistaEn ? row.demoVistaEn.toISOString() : null,
    primerContactoEn: row.primerContactoEn.toISOString(),
    ultimoContactoEn: row.ultimoContactoEn.toISOString(),
    ctwaClid: row.ctwaClid ?? null,
    anuncioMetadatos: row.anuncioMetadatos ?? null,
    utmSource: row.utmSource ?? null,
    utmMedium: row.utmMedium ?? null,
    utmCampaign: row.utmCampaign ?? null,
    utmContent: row.utmContent ?? null,
    utmTerm: row.utmTerm ?? null,
    gclid: row.gclid ?? null,
    fbclid: row.fbclid ?? null,
  };
}

async function buscarProspectoDb(
  condicion: ReturnType<typeof eq>,
  etiqueta: string,
): Promise<Prospecto | null> {
  const db = controlDb();
  if (!db) return null;
  try {
    const [row] = await db.select().from(prospects).where(condicion).limit(1);
    if (!row) return null;
    const prospecto = filaAProspecto(row);
    crearAlmacenProspectos().guardar(prospecto.telefonoE164, prospecto);
    return prospecto;
  } catch (e) {
    console.warn(`[prospectos] fallback memoria al buscar por ${etiqueta}`, e);
    return null;
  }
}

export async function obtenerProspectoPorTelefono(telefonoE164: string): Promise<Prospecto | null> {
  const telefono = normalizarNumeroE164Whatsapp(telefonoE164);
  const desdeDb = await buscarProspectoDb(eq(prospects.telefonoE164, telefono), "teléfono");
  if (desdeDb) return desdeDb;
  return crearAlmacenProspectos().obtener(telefono) ?? null;
}

export async function obtenerProspectoPorPreapprovalId(preapprovalId: string): Promise<Prospecto | null> {
  const limpio = preapprovalId.trim();
  if (!limpio) return null;
  const desdeDb = await buscarProspectoDb(eq(prospects.preapprovalId, limpio), "preapproval");
  if (desdeDb) return desdeDb;
  for (const prospecto of crearAlmacenProspectos().comoMapaSoloLectura().values()) {
    if (prospecto.preapprovalId === limpio) return prospecto;
  }
  return null;
}

export async function obtenerProspectoPorId(id: string): Promise<Prospecto | null> {
  const limpio = id.trim();
  if (!limpio) return null;
  if (esUuid(limpio)) {
    const desdeDb = await buscarProspectoDb(eq(prospects.id, limpio), "id");
    if (desdeDb) return desdeDb;
  }
  for (const prospecto of crearAlmacenProspectos().comoMapaSoloLectura().values()) {
    if (prospecto.id === limpio) return prospecto;
  }
  return null;
}

export async function obtenerProspectoPorTenantId(tenantId: string): Promise<Prospecto | null> {
  const limpio = tenantId.trim();
  if (!limpio) return null;
  if (esUuid(limpio)) {
    const desdeDb = await buscarProspectoDb(eq(prospects.tenantId, limpio), "tenant");
    if (desdeDb) return desdeDb;
  }
  for (const prospecto of crearAlmacenProspectos().comoMapaSoloLectura().values()) {
    if (prospecto.tenantId === limpio) return prospecto;
  }
  return null;
}

export async function registrarOActualizarProspecto(opts: {
  readonly telefonoE164: string;
  readonly atribucion?: Partial<AtribucionProspecto>;
  readonly ahoraMs?: number;
}): Promise<Prospecto> {
  const telefono = normalizarNumeroE164Whatsapp(opts.telefonoE164);
  const almacen = crearAlmacenProspectos();
  const ahoraDate = new Date(opts.ahoraMs ?? Date.now());
  const ahoraIso = ahoraDate.toISOString();
  const atribEntrante = aplicarAtribucionSinSobrescribir(atribucionVacia(), opts.atribucion);

  const db = controlDb();
  if (db) {
    try {
      const [row] = await db
        .insert(prospects)
        .values({
          id: randomUUID(),
          telefonoE164: telefono,
          estado: "nuevo",
          pasoBot: "inicio",
          primerContactoEn: ahoraDate,
          ultimoContactoEn: ahoraDate,
          ctwaClid: atribEntrante.ctwaClid,
          anuncioMetadatos: atribEntrante.anuncioMetadatos,
          utmSource: atribEntrante.utmSource,
          utmMedium: atribEntrante.utmMedium,
          utmCampaign: atribEntrante.utmCampaign,
          utmContent: atribEntrante.utmContent,
          utmTerm: atribEntrante.utmTerm,
          gclid: atribEntrante.gclid,
          fbclid: atribEntrante.fbclid,
        })
        .onConflictDoUpdate({
          target: prospects.telefonoE164,
          set: {
            ultimoContactoEn: ahoraDate,
            ctwaClid: sql`COALESCE(${prospects.ctwaClid}, EXCLUDED.ctwa_clid)`,
            anuncioMetadatos: sql`CASE WHEN ${prospects.ctwaClid} IS NOT NULL THEN ${prospects.anuncioMetadatos} ELSE COALESCE(${prospects.anuncioMetadatos}, EXCLUDED.anuncio_metadatos) END`,
            utmSource: sql`COALESCE(${prospects.utmSource}, EXCLUDED.utm_source)`,
            utmMedium: sql`COALESCE(${prospects.utmMedium}, EXCLUDED.utm_medium)`,
            utmCampaign: sql`COALESCE(${prospects.utmCampaign}, EXCLUDED.utm_campaign)`,
            utmContent: sql`COALESCE(${prospects.utmContent}, EXCLUDED.utm_content)`,
            utmTerm: sql`COALESCE(${prospects.utmTerm}, EXCLUDED.utm_term)`,
            gclid: sql`COALESCE(${prospects.gclid}, EXCLUDED.gclid)`,
            fbclid: sql`COALESCE(${prospects.fbclid}, EXCLUDED.fbclid)`,
          },
        })
        .returning();
      if (row) {
        const prospecto = filaAProspecto(row);
        almacen.guardar(telefono, prospecto);
        return prospecto;
      }
    } catch (e) {
      console.warn("[prospectos] fallback memoria al registrar prospecto", e);
    }
  }

  const existente = almacen.obtener(telefono);
  if (!existente) {
    const nuevo: Prospecto = {
      id: randomUUID(),
      telefonoE164: telefono,
      estado: "nuevo",
      nombre: null,
      rubro: null,
      planElegido: null,
      email: null,
      consultaProId: null,
      preapprovalId: null,
      preapprovalInitPoint: null,
      tenantId: null,
      pasoBot: "inicio",
      demoVistaEn: null,
      primerContactoEn: ahoraIso,
      ultimoContactoEn: ahoraIso,
      ...atribEntrante,
    };
    almacen.guardar(telefono, nuevo);
    return nuevo;
  }

  const actualizado: Prospecto = {
    ...existente,
    ultimoContactoEn: ahoraIso,
    ...aplicarAtribucionSinSobrescribir(existente, opts.atribucion),
  };
  almacen.guardar(telefono, actualizado);
  return actualizado;
}

export async function actualizarProspectoBot(opts: {
  readonly telefonoE164: string;
  readonly patch: ParcheProspectoBot;
  readonly ahoraMs?: number;
  readonly preservarUltimoContacto?: boolean;
}): Promise<Prospecto | null> {
  const telefono = normalizarNumeroE164Whatsapp(opts.telefonoE164);
  const almacen = crearAlmacenProspectos();
  const ahoraDate = new Date(opts.ahoraMs ?? Date.now());
  const ahoraIso = ahoraDate.toISOString();

  const db = controlDb();
  if (db) {
    try {
      const setDb: Record<string, unknown> = {};
      if (opts.patch.nombre !== undefined) setDb.nombre = opts.patch.nombre;
      if (opts.patch.rubro !== undefined) setDb.rubro = opts.patch.rubro;
      if (opts.patch.planElegido !== undefined) setDb.planElegido = opts.patch.planElegido;
      if (opts.patch.email !== undefined) setDb.email = opts.patch.email;
      if (opts.patch.consultaProId !== undefined) {
        setDb.consultaProId =
          opts.patch.consultaProId && esUuid(opts.patch.consultaProId)
            ? opts.patch.consultaProId
            : null;
      }
      if (opts.patch.preapprovalId !== undefined) setDb.preapprovalId = opts.patch.preapprovalId;
      if (opts.patch.preapprovalInitPoint !== undefined) {
        setDb.preapprovalInitPoint = opts.patch.preapprovalInitPoint;
      }
      if (opts.patch.tenantId !== undefined) {
        setDb.tenantId = opts.patch.tenantId && esUuid(opts.patch.tenantId) ? opts.patch.tenantId : null;
      }
      if (opts.patch.pasoBot !== undefined) setDb.pasoBot = opts.patch.pasoBot;
      if (opts.patch.estado !== undefined) setDb.estado = opts.patch.estado;
      if (opts.patch.demoVistaEn !== undefined) {
        setDb.demoVistaEn = opts.patch.demoVistaEn ? new Date(opts.patch.demoVistaEn) : null;
      }
      if (!opts.preservarUltimoContacto) {
        setDb.ultimoContactoEn = ahoraDate;
      }
      if (Object.keys(setDb).length > 0) {
        const [row] = await db
          .update(prospects)
          .set(setDb)
          .where(eq(prospects.telefonoE164, telefono))
          .returning();
        if (row) {
          const actualizado = filaAProspecto(row);
          almacen.guardar(telefono, actualizado);
          return actualizado;
        }
      }
    } catch (e) {
      console.warn("[prospectos] fallback memoria al actualizar prospecto", e);
    }
  }

  const existente = almacen.obtener(telefono);
  if (!existente) return null;
  const actualizado: Prospecto = {
    ...existente,
    ...opts.patch,
    ultimoContactoEn: opts.preservarUltimoContacto ? existente.ultimoContactoEn : ahoraIso,
  };
  almacen.guardar(telefono, actualizado);
  return actualizado;
}

export async function listarProspectosPendientesPreapproval(): Promise<readonly Prospecto[]> {
  const db = controlDb();
  if (db) {
    try {
      const filas = await db
        .select()
        .from(prospects)
        .where(
          and(
            isNotNull(prospects.preapprovalId),
            isNull(prospects.tenantId),
            notInArray(prospects.estado, ["perdido", "convertido"]),
          ),
        );
      return filas.map(filaAProspecto);
    } catch (e) {
      console.warn("[prospectos] fallback memoria al listar pendientes de preapproval", e);
    }
  }

  const resultado: Prospecto[] = [];
  for (const p of crearAlmacenProspectos().comoMapaSoloLectura().values()) {
    if (p.preapprovalId && !p.tenantId && p.estado !== "perdido" && p.estado !== "convertido") {
      resultado.push(p);
    }
  }
  return resultado;
}

export async function listarProspectos(): Promise<readonly Prospecto[]> {
  const db = controlDb();
  if (db) {
    try {
      const filas = await db
        .select()
        .from(prospects)
        .orderBy(desc(prospects.ultimoContactoEn));
      const desdeDb = filas.map(filaAProspecto);
      const porTelefono = new Map(desdeDb.map((p) => [p.telefonoE164, p]));
      for (const mem of crearAlmacenProspectos().comoMapaSoloLectura().values()) {
        if (!porTelefono.has(mem.telefonoE164)) {
          porTelefono.set(mem.telefonoE164, mem);
        }
      }
      return [...porTelefono.values()];
    } catch (e) {
      console.warn("[prospectos] fallback memoria al listar prospectos", e);
    }
  }
  return [...crearAlmacenProspectos().comoMapaSoloLectura().values()];
}
