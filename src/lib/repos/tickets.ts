import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { and, desc, eq, inArray, or } from "drizzle-orm";
import { products, sales, ticketLines, tickets } from "../../db/schema.js";
import { fiscalDocuments } from "../../db/schema-fiscal.js";
import { dondeTenant, UUID_TENANT } from "../tenant-scope.js";
import { ticketDiscounts, ticketLinkRevocations, ticketLinks } from "../../db/schema-tickets.js";
import { listarDescuentosTicket, listarLineasTicket, listarTicketsFiado } from "../ticket-memoria.js";
import { BaseNoDisponible, dbVivaTenant, type TenantDb } from "../server-db.js";
import { infoDevolucionPorSku } from "./ventas.js";
import { subtotalPorUnidad } from "../../modules/sales/linea_peso.js";
import {
  crearAlmacenIdempotenciaVentas,
  crearAlmacenTicketEnviosCentral,
  crearAlmacenTicketLinkRevocaciones,
  crearAlmacenTicketLinkRevokeVistos,
  crearAlmacenTicketLinks,
  crearAlmacenTicketLinksPorHash,
  crearAlmacenTicketLinkVistos,
  type AlmacenVivo,
  type StoredTicket,
} from "./_almacen.js";
import {
  bytesABase64Url,
  crear_link,
  esTokenPlanoValido,
  resolver_link,
  revocar_por_venta,
  TOKEN_BYTES,
  type RevocacionLink,
  type TicketLinkEmitido,
} from "../../modules/sales/ticket_link.js";
import { ya_enviado } from "../../modules/sales/ticket_share.js";

export interface TicketResumen {
  sale_id: string;
  ticket_definitivo: string | null;
  ticket_provisorio: string;
  total_centavos: string;
  medio: string;
  sobreventa: boolean;
}

export interface TicketRecienteResumen extends TicketResumen {
  created_at: string;
  fiscal_estado: string | null;
  cae: string | null;
  cbte_tipo: string | null;
  pto_vta: string | null;
  cbte_nro: number | null;
}

export interface TicketLineaResumen {
  sku: string;
  qty: number;
  por_peso: boolean;
  qty_vendida: number;
  ya_devuelto: number;
  qty_disponible: number;
  precio_centavos: string;
  bruto_centavos: string;
  desc_linea_centavos: string;
  desc_ticket_centavos: string;
  neto_centavos: string;
}

type LineaBase = Omit<TicketLineaResumen, "por_peso" | "qty_vendida" | "ya_devuelto" | "qty_disponible">;

async function enriquecerLineas(saleId: string, base: LineaBase[]): Promise<TicketLineaResumen[]> {
  if (base.length === 0) return [];
  const info = await infoDevolucionPorSku(
    saleId,
    undefined,
    base.map((l) => l.sku),
  );
  const devueltoPendiente = new Map<string, number>();
  if (info.vendidas && info.devolvibles) {
    for (const [sku, vendida] of info.vendidas) {
      const disp = Math.max(0, info.devolvibles.get(sku) ?? 0);
      devueltoPendiente.set(sku, Math.max(0, vendida - disp));
    }
  }
  return base.map((l) => {
    const por_peso = info.porPeso.get(l.sku) ?? false;
    const pendiente = devueltoPendiente.get(l.sku) ?? 0;
    const ya_devuelto = Math.min(l.qty, pendiente);
    devueltoPendiente.set(l.sku, Math.max(0, pendiente - ya_devuelto));
    return {
      ...l,
      por_peso,
      qty_vendida: l.qty,
      ya_devuelto,
      qty_disponible: Math.max(0, l.qty - ya_devuelto),
    };
  });
}

// TV1/TV2 (P10-5): las líneas congeladas al emitir. DB primero y, si la
// tabla no tiene filas, cae al espejo memoria de la misma venta.
export async function leerLineasTicket(saleId: string): Promise<LineaBase[]> {
  const db = dbVivaTenant();
  if (db) {
    try {
      const filas = await db
        .select({
          productId: ticketLines.productId,
          sku: products.sku,
          qty: ticketLines.qty,
          precio: ticketLines.precioCentavos,
          unidadVenta: ticketLines.unidadVenta,
        })
        .from(ticketLines)
        .leftJoin(products, eq(ticketLines.productId, products.id))
        .where(eq(ticketLines.saleId, saleId));
      const desc = await db.select().from(ticketDiscounts).where(eq(ticketDiscounts.saleId, saleId));
      const porSku = new Map(desc.map((d) => [d.sku, d] as const));
      return filas.map((f, idx) => {
        const sku = f.sku ?? f.productId;
        const bruto = subtotalPorUnidad(f.qty, f.precio, f.unidadVenta ?? "unidad");
        const d = porSku.get(f.sku ?? "") ?? desc[idx];
        return {
          sku,
          qty: f.qty,
          precio_centavos: f.precio.toString(),
          bruto_centavos: d ? d.brutoCentavos.toString() : bruto.toString(),
          desc_linea_centavos: d ? d.descLineaCentavos.toString() : "0",
          desc_ticket_centavos: d ? d.descTicketCentavos.toString() : "0",
          neto_centavos: d ? d.netoCentavos.toString() : bruto.toString(),
        };
      });
    } catch {
      return leerLineasEnMemoria(saleId);
    }
  }
  return leerLineasEnMemoria(saleId);
}

export async function leerLineasTicketParaDevolucion(saleId: string): Promise<TicketLineaResumen[]> {
  const base = await leerLineasTicket(saleId);
  return enriquecerLineas(saleId, base);
}

function leerLineasEnMemoria(saleId: string): LineaBase[] {
  const lineas = listarLineasTicket(saleId);
  const descuentos = listarDescuentosTicket(saleId);
  if (descuentos.length === 0) {
    return lineas.map((l) => {
      const bruto = subtotalPorUnidad(l.qty, BigInt(l.precio_centavos), l.unidad_venta ?? "unidad");
      return {
        sku: l.product_id,
        qty: l.qty,
        precio_centavos: l.precio_centavos,
        bruto_centavos: bruto.toString(),
        desc_linea_centavos: "0",
        desc_ticket_centavos: "0",
        neto_centavos: bruto.toString(),
      };
    });
  }
  return descuentos
    .sort((a, b) => a.linea_idx - b.linea_idx)
    .map((d) => {
      const linea = lineas[d.linea_idx];
      return {
        sku: d.sku,
        qty: linea?.qty ?? 0,
        precio_centavos: linea?.precio_centavos ?? "0",
        bruto_centavos: d.bruto_centavos,
        desc_linea_centavos: d.desc_linea_centavos,
        desc_ticket_centavos: d.desc_ticket_centavos,
        neto_centavos: d.neto_centavos,
      };
    });
}

export function sha256Hex(plano: string): string {
  return createHash("sha256").update(plano, "utf8").digest("hex");
}

export function generarTokenPlano(): string {
  return bytesABase64Url(randomBytes(TOKEN_BYTES));
}

function filaALink(f: typeof ticketLinks.$inferSelect): TicketLinkEmitido {
  return {
    id: f.id,
    saleId: f.saleId,
    tokenHash: f.tokenHash,
    expiraAtMs: f.expiraAt.getTime(),
    createdAtMs: f.createdAt.getTime(),
    idempotencyKey: f.idempotencyKey,
  };
}

function filaARevocacion(f: typeof ticketLinkRevocations.$inferSelect): RevocacionLink {
  return {
    linkId: f.linkId,
    saleId: f.saleId,
    actor: f.actor,
    motivo: f.motivo,
    createdAtMs: f.createdAt.getTime(),
    idempotencyKey: f.idempotencyKey,
  };
}

function espejoLink(
  link: TicketLinkEmitido,
  links: AlmacenVivo<TicketLinkEmitido>,
  porHash: AlmacenVivo<TicketLinkEmitido>,
  vistos: AlmacenVivo<TicketLinkEmitido>,
): void {
  links.guardar(link.id, link);
  porHash.guardar(link.tokenHash, link);
  vistos.guardar(link.idempotencyKey, link);
}

function dbActual(): TenantDb | null {
  try {
    return dbVivaTenant();
  } catch (e) {
    if (e instanceof BaseNoDisponible) return null;
    throw e;
  }
}

function esFacturaTipo(tipo: string): boolean {
  return tipo === "1" || tipo === "6" || tipo === "11" || tipo === "19" || tipo === "51";
}

function puntajeDocFiscal(d: { cbteTipo: string; cae: string | null }): number {
  return (esFacturaTipo(d.cbteTipo) ? 2 : 0) + (d.cae ? 1 : 0);
}

export function parsearComprobanteBusqueda(numero: string): { ptoVta: string; cbteNro: number } | null {
  const m = /^(\d{1,5})-(\d{1,8})$/.exec(numero.trim());
  if (!m) return null;
  const pto = String(Number(m[1]));
  const nro = Number(m[2]);
  if (!Number.isInteger(nro) || nro <= 0) return null;
  return { ptoVta: pto, cbteNro: nro };
}

export async function mapaTicketsPorVenta(
  saleIds: readonly (string | null | undefined)[],
): Promise<Map<string, string>> {
  const mapa = new Map<string, string>();
  const unicos = [...new Set(saleIds.filter((id): id is string => typeof id === "string" && id.trim() !== ""))];
  if (unicos.length === 0) return mapa;
  const db = dbActual();
  if (!db) {
    for (const t of listarTicketsFiado()) {
      const nro = t.ticket_definitivo ?? t.ticket_provisorio;
      if (nro && unicos.includes(t.sale_id)) mapa.set(t.sale_id, nro);
    }
    for (const t of crearAlmacenIdempotenciaVentas().comoMapaSoloLectura().values()) {
      const nro = t.ticket_definitivo ?? t.ticket_provisorio;
      if (nro && unicos.includes(t.sale_id) && !mapa.has(t.sale_id)) mapa.set(t.sale_id, nro);
    }
    return mapa;
  }
  const unicosUuid = unicos.filter((id) => UUID_TENANT.test(id));
  if (unicosUuid.length === 0) return mapa;
  try {
    const filas = await db
      .select({ saleId: tickets.saleId, definitivo: tickets.definitivo, provisorio: tickets.provisorio })
      .from(tickets)
      .where(dondeTenant(tickets.tenantId, inArray(tickets.saleId, unicosUuid)));
    for (const f of filas) {
      const nro = f.definitivo ?? f.provisorio;
      if (nro) mapa.set(f.saleId, nro);
    }
  } catch (e) {
    console.warn("[repos/tickets] mapaTicketsPorVenta", e);
  }
  return mapa;
}

function listarTicketsRecientesMemoria(tope: number): TicketRecienteResumen[] {
  const vistos = new Map<string, TicketResumen>();
  for (const t of listarTicketsFiado()) vistos.set(t.sale_id, t);
  for (const t of crearAlmacenIdempotenciaVentas().comoMapaSoloLectura().values()) {
    if (!vistos.has(t.sale_id)) vistos.set(t.sale_id, t);
  }
  return [...vistos.values()]
    .reverse()
    .slice(0, tope)
    .map((t) => ({
      ...t,
      created_at: new Date().toISOString(),
      fiscal_estado: null,
      cae: null,
      cbte_tipo: null,
      pto_vta: null,
      cbte_nro: null,
    }));
}

export async function listarTicketsRecientes(limite = 15): Promise<TicketRecienteResumen[]> {
  const tope = Math.max(1, Math.min(30, Math.trunc(limite)));
  const db = dbActual();
  if (!db) return listarTicketsRecientesMemoria(tope);
  try {
    const filas = await db
      .select({
        saleId: sales.id,
        definitivo: tickets.definitivo,
        provisorio: tickets.provisorio,
        total: sales.totalCentavos,
        medio: sales.medio,
        sobreventa: sales.sobreventa,
        createdAt: sales.createdAt,
      })
      .from(tickets)
      .innerJoin(sales, eq(tickets.saleId, sales.id))
      .where(dondeTenant(sales.tenantId))
      .orderBy(desc(sales.createdAt))
      .limit(tope);
    const saleIds = filas.map((f) => f.saleId);
    const docsPorVenta = new Map<
      string,
      { estado: string; cae: string | null; cbteTipo: string; ptoVta: string; cbteNro: number | null }
    >();
    if (saleIds.length > 0) {
      const docs = await db
        .select({
          saleId: fiscalDocuments.saleId,
          estado: fiscalDocuments.estado,
          cae: fiscalDocuments.cae,
          cbteTipo: fiscalDocuments.cbteTipo,
          ptoVta: fiscalDocuments.ptoVta,
          cbteNro: fiscalDocuments.cbteNro,
        })
        .from(fiscalDocuments)
        .where(dondeTenant(fiscalDocuments.tenantId, inArray(fiscalDocuments.saleId, saleIds)));
      for (const d of docs) {
        if (!d.saleId) continue;
        const previo = docsPorVenta.get(d.saleId);
        if (!previo || puntajeDocFiscal(d) > puntajeDocFiscal(previo)) {
          docsPorVenta.set(d.saleId, {
            estado: d.estado,
            cae: d.cae,
            cbteTipo: d.cbteTipo,
            ptoVta: d.ptoVta,
            cbteNro: d.cbteNro,
          });
        }
      }
    }
    return filas.map((f) => {
      const doc = docsPorVenta.get(f.saleId);
      return {
        sale_id: f.saleId,
        ticket_definitivo: f.definitivo,
        ticket_provisorio: f.provisorio,
        total_centavos: BigInt(f.total).toString(),
        medio: f.medio,
        sobreventa: f.sobreventa,
        created_at: f.createdAt instanceof Date ? f.createdAt.toISOString() : String(f.createdAt),
        fiscal_estado: doc?.estado ?? null,
        cae: doc?.cae ?? null,
        cbte_tipo: doc?.cbteTipo ?? null,
        pto_vta: doc?.ptoVta ?? null,
        cbte_nro: doc?.cbteNro ?? null,
      };
    });
  } catch (e) {
    console.warn("[repos/tickets] listarTicketsRecientes", e);
    return [];
  }
}

export async function buscarTicketPorNumero(
  numero: string,
): Promise<{ ticket: TicketResumen; fuente: "db" | "memoria" } | null> {
  const idempotencia = crearAlmacenIdempotenciaVentas();
  const db = dbActual();
  if (!db) return buscarTicketEnMemoria(numero, idempotencia);
  try {
    const filas = await db
      .select({
        saleId: sales.id,
        definitivo: tickets.definitivo,
        provisorio: tickets.provisorio,
        total: sales.totalCentavos,
        medio: sales.medio,
        sobreventa: sales.sobreventa,
      })
      .from(tickets)
      .innerJoin(sales, eq(tickets.saleId, sales.id))
      .where(dondeTenant(sales.tenantId, or(eq(tickets.definitivo, numero), eq(tickets.provisorio, numero))))
      .limit(1);
    let f = filas[0];
    if (!f) {
      const limpio = numero.trim();
      const cbte = parsearComprobanteBusqueda(limpio);
      const condFiscal = cbte
        ? and(
            or(eq(fiscalDocuments.ptoVta, cbte.ptoVta), eq(fiscalDocuments.ptoVta, cbte.ptoVta.padStart(5, "0"))),
            eq(fiscalDocuments.cbteNro, cbte.cbteNro),
          )
        : eq(fiscalDocuments.cae, limpio);
      const filtroFiscal = dondeTenant(fiscalDocuments.tenantId, condFiscal);
      const porFiscal = await db
        .select({
          saleId: sales.id,
          definitivo: tickets.definitivo,
          provisorio: tickets.provisorio,
          total: sales.totalCentavos,
          medio: sales.medio,
          sobreventa: sales.sobreventa,
          cbteTipo: fiscalDocuments.cbteTipo,
        })
        .from(fiscalDocuments)
        .innerJoin(sales, eq(fiscalDocuments.saleId, sales.id))
        .innerJoin(tickets, eq(tickets.saleId, sales.id))
        .where(dondeTenant(sales.tenantId, filtroFiscal))
        .limit(5);
      f = porFiscal.find((r) => esFacturaTipo(r.cbteTipo)) ?? porFiscal[0];
    }
    if (!f) return null;
    return {
      ticket: {
        sale_id: f.saleId,
        ticket_definitivo: f.definitivo,
        ticket_provisorio: f.provisorio,
        total_centavos: BigInt(f.total).toString(),
        medio: f.medio,
        sobreventa: f.sobreventa,
      },
      fuente: "db",
    };
  } catch (e) {
    idempotencia.anteFalloPersistencia(e);
    return buscarTicketEnMemoria(numero, idempotencia);
  }
}

function buscarTicketEnMemoria(
  numero: string,
  idempotencia: AlmacenVivo<StoredTicket>,
): { ticket: TicketResumen; fuente: "db" | "memoria" } | null {
  for (const t of listarTicketsFiado()) {
    if (t.ticket_definitivo === numero || t.ticket_provisorio === numero) {
      return { ticket: { ...t }, fuente: "memoria" };
    }
  }
  for (const t of idempotencia.comoMapaSoloLectura().values()) {
    if (t.ticket_definitivo === numero || t.ticket_provisorio === numero) {
      return {
        ticket: {
          sale_id: t.sale_id,
          ticket_definitivo: t.ticket_definitivo,
          ticket_provisorio: t.ticket_provisorio,
          total_centavos: t.total_centavos,
          medio: t.medio,
          sobreventa: t.sobreventa,
        },
        fuente: "memoria",
      };
    }
  }
  return null;
}

// ticketEnviosCentral has no table: envios centrales viven en memoria del repo.
export function envioCentralYaVisto(key: string): boolean {
  const envios = crearAlmacenTicketEnviosCentral();
  return ya_enviado(envios.comoMapaSoloLectura(), key);
}

export function registrarEnvioCentral(key: string, envio: unknown): void {
  const envios = crearAlmacenTicketEnviosCentral();
  envios.guardar(key, envio);
}

export type CrearLinkResultado =
  | { ok: true; link: TicketLinkEmitido; fuente: "db" | "memoria" }
  | { ok: false; codigo: "YA_VISTO"; original: TicketLinkEmitido }
  | { ok: false; codigo: "LINK_INVALIDO" };

function esConflictoUnico(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && (e as { code: unknown }).code === "23505";
}

export async function crearLinkPublico(input: {
  saleId: string;
  idempotencyKey: string;
  tokenPlano: string;
  ttlMs?: number | undefined;
}): Promise<CrearLinkResultado> {
  const links = crearAlmacenTicketLinks();
  const porHash = crearAlmacenTicketLinksPorHash();
  const vistos = crearAlmacenTicketLinkVistos();
  const hash = sha256Hex(input.tokenPlano);
  const db = dbVivaTenant();
  if (!db) return crearLinkEnMemoria(input, hash, links, porHash, vistos);
  try {
    return await crearLinkEnDb(db, input, hash, links, porHash, vistos);
  } catch (e) {
    if (esConflictoUnico(e)) {
      try {
        const previo = await db
          .select()
          .from(ticketLinks)
          .where(eq(ticketLinks.idempotencyKey, input.idempotencyKey))
          .limit(1);
        const filaPrevia = previo[0];
        if (filaPrevia) return { ok: false, codigo: "YA_VISTO", original: filaALink(filaPrevia) };
      } catch (e2) {
        links.anteFalloPersistencia(e2);
      }
      links.anteFalloPersistencia(e);
      return crearLinkEnMemoria(input, hash, links, porHash, vistos);
    }
    links.anteFalloPersistencia(e);
    return crearLinkEnMemoria(input, hash, links, porHash, vistos);
  }
}

async function crearLinkEnDb(
  db: TenantDb,
  input: { saleId: string; idempotencyKey: string; tokenPlano: string; ttlMs?: number | undefined },
  hash: string,
  links: AlmacenVivo<TicketLinkEmitido>,
  porHash: AlmacenVivo<TicketLinkEmitido>,
  vistos: AlmacenVivo<TicketLinkEmitido>,
): Promise<CrearLinkResultado> {
  const previo = await db.select().from(ticketLinks).where(eq(ticketLinks.idempotencyKey, input.idempotencyKey)).limit(1);
  const filaPrevia = previo[0];
  if (filaPrevia) return { ok: false, codigo: "YA_VISTO", original: filaALink(filaPrevia) };
  const choque = await db.select({ id: ticketLinks.id }).from(ticketLinks).where(eq(ticketLinks.tokenHash, hash)).limit(1);
  const r = crear_link({
    saleId: input.saleId,
    idempotencyKey: input.idempotencyKey,
    tokenPlano: input.tokenPlano,
    tokenHash: hash,
    nowMs: Date.now(),
    ...(input.ttlMs !== undefined ? { ttlMs: input.ttlMs } : {}),
    linkId: crypto.randomUUID(),
    vistos: new Map(),
    hashesVistos: new Set(choque.length > 0 ? [hash] : []),
  });
  if (!r.ok) {
    if (r.codigo === "YA_VISTO") return { ok: false, codigo: "YA_VISTO", original: r.original };
    return { ok: false, codigo: "LINK_INVALIDO" };
  }
  await db.insert(ticketLinks).values({
    id: r.link.id,
    idempotencyKey: input.idempotencyKey,
    saleId: input.saleId,
    tokenHash: r.link.tokenHash,
    expiraAt: new Date(r.link.expiraAtMs),
  });
  espejoLink(r.link, links, porHash, vistos);
  return { ok: true, link: r.link, fuente: "db" };
}

function crearLinkEnMemoria(
  input: { saleId: string; idempotencyKey: string; tokenPlano: string; ttlMs?: number | undefined },
  hash: string,
  links: AlmacenVivo<TicketLinkEmitido>,
  porHash: AlmacenVivo<TicketLinkEmitido>,
  vistos: AlmacenVivo<TicketLinkEmitido>,
): CrearLinkResultado {
  const r = crear_link({
    saleId: input.saleId,
    idempotencyKey: input.idempotencyKey,
    tokenPlano: input.tokenPlano,
    tokenHash: hash,
    nowMs: Date.now(),
    ...(input.ttlMs !== undefined ? { ttlMs: input.ttlMs } : {}),
    linkId: crypto.randomUUID(),
    vistos: vistos.mapaVivo(),
    hashesVistos: new Set(porHash.comoMapaSoloLectura().keys()),
  });
  if (!r.ok) {
    if (r.codigo === "YA_VISTO") return { ok: false, codigo: "YA_VISTO", original: r.original };
    return { ok: false, codigo: "LINK_INVALIDO" };
  }
  espejoLink(r.link, links, porHash, vistos);
  return { ok: true, link: r.link, fuente: "memoria" };
}

export type ResolverLinkResultado =
  | { ok: true; saleId: string; linkId: string; leyenda: string }
  | { ok: false; codigo: "TOKEN_INVALIDO" | "EXPIRADO" | "REVOCADO" };

export async function resolverLinkPublico(tokenPlano: string): Promise<ResolverLinkResultado> {
  if (!esTokenPlanoValido(tokenPlano)) return { ok: false, codigo: "TOKEN_INVALIDO" };
  const porHash = crearAlmacenTicketLinksPorHash();
  const revocaciones = crearAlmacenTicketLinkRevocaciones();
  const hash = sha256Hex(tokenPlano);
  const db = dbVivaTenant();
  if (db) {
    try {
      const filas = await db.select().from(ticketLinks).where(eq(ticketLinks.tokenHash, hash)).limit(1);
      const fila = filas[0];
      if (fila) {
        const revs = await db
          .select({ linkId: ticketLinkRevocations.linkId })
          .from(ticketLinkRevocations)
          .where(eq(ticketLinkRevocations.linkId, fila.id));
        const r = resolver_link({
          tokenPlano,
          tokenHash: hash,
          nowMs: Date.now(),
          porHash: new Map([[fila.tokenHash, filaALink(fila)]]),
          revocadas: new Set(revs.map((x) => x.linkId)),
        });
        if (!r.ok) {
          if (r.codigo === "TOKEN_INVALIDO") return { ok: false, codigo: "TOKEN_INVALIDO" };
          return { ok: false, codigo: r.codigo };
        }
        return { ok: true, saleId: r.saleId, linkId: r.linkId, leyenda: r.leyenda };
      }
    } catch (e) {
      porHash.anteFalloPersistencia(e);
    }
  }
  return resolverLinkEnMemoria(tokenPlano, hash, porHash, revocaciones);
}

function resolverLinkEnMemoria(
  tokenPlano: string,
  hash: string,
  porHash: AlmacenVivo<TicketLinkEmitido>,
  revocaciones: AlmacenVivo<RevocacionLink>,
): ResolverLinkResultado {
  const vista = porHash.comoMapaSoloLectura();
  let encontrado = false;
  for (const h of vista.keys()) {
    const a = Buffer.from(h, "utf8");
    const b2 = Buffer.from(hash, "utf8");
    if (a.length === b2.length && timingSafeEqual(a, b2)) {
      encontrado = true;
      break;
    }
  }
  if (!encontrado && !vista.has(hash)) {
    return { ok: false, codigo: "TOKEN_INVALIDO" };
  }
  const r = resolver_link({
    tokenPlano,
    tokenHash: hash,
    nowMs: Date.now(),
    porHash: vista,
    revocadas: new Set(revocaciones.comoMapaSoloLectura().keys()),
  });
  if (!r.ok) {
    if (r.codigo === "TOKEN_INVALIDO") return { ok: false, codigo: "TOKEN_INVALIDO" };
    return { ok: false, codigo: r.codigo };
  }
  return { ok: true, saleId: r.saleId, linkId: r.linkId, leyenda: r.leyenda };
}

export type RevocarLinksResultado =
  | { ok: true; revocaciones: RevocacionLink[] }
  | { ok: false; codigo: "YA_VISTO"; originales: readonly RevocacionLink[] }
  | { ok: false; codigo: "REVOQUE_INVALIDO" };

export async function revocarLinksPorVenta(input: {
  saleId: string;
  actor: string;
  motivo: string;
  idempotencyKey: string;
}): Promise<RevocarLinksResultado> {
  const links = crearAlmacenTicketLinks();
  const revocaciones = crearAlmacenTicketLinkRevocaciones();
  const revokeVistos = crearAlmacenTicketLinkRevokeVistos();
  const db = dbVivaTenant();
  if (!db) return revocarLinksEnMemoria(input, links, revocaciones, revokeVistos);
  try {
    const linksDb = await db.select().from(ticketLinks).where(eq(ticketLinks.saleId, input.saleId));
    const revsDb = await db.select().from(ticketLinkRevocations).where(eq(ticketLinkRevocations.saleId, input.saleId));
    const emitidas = revsDb.map(filaARevocacion).filter((x) => x.idempotencyKey.startsWith(`${input.idempotencyKey}:`));
    const r = revocar_por_venta({
      saleId: input.saleId,
      actor: input.actor,
      motivo: input.motivo,
      nowMs: Date.now(),
      idempotencyKey: input.idempotencyKey,
      linksDeLaVenta: linksDb.map(filaALink),
      revocacionesPrevias: new Map(revsDb.map((f) => [f.linkId, filaARevocacion(f)] as const)),
      vistos: new Map(emitidas.length > 0 ? [[input.idempotencyKey, emitidas]] : []),
    });
    if (!r.ok) {
      if (r.codigo === "YA_VISTO") return { ok: false, codigo: "YA_VISTO", originales: r.originales };
      return { ok: false, codigo: "REVOQUE_INVALIDO" };
    }
    if (r.revocaciones.length > 0) {
      await db.insert(ticketLinkRevocations).values(
        r.revocaciones.map((rev) => ({
          idempotencyKey: rev.idempotencyKey,
          linkId: rev.linkId,
          saleId: rev.saleId,
          actor: rev.actor,
          motivo: rev.motivo,
        })),
      );
    }
    for (const rev of r.revocaciones) {
      revocaciones.guardar(rev.linkId, rev);
    }
    revokeVistos.guardar(input.idempotencyKey, [...r.revocaciones]);
    return { ok: true, revocaciones: [...r.revocaciones] };
  } catch (e) {
    revocaciones.anteFalloPersistencia(e);
    return revocarLinksEnMemoria(input, links, revocaciones, revokeVistos);
  }
}

function revocarLinksEnMemoria(
  input: {
    saleId: string;
    actor: string;
    motivo: string;
    idempotencyKey: string;
  },
  links: AlmacenVivo<TicketLinkEmitido>,
  revocaciones: AlmacenVivo<RevocacionLink>,
  revokeVistos: AlmacenVivo<Array<RevocacionLink>>,
): RevocarLinksResultado {
  const deLaVenta = [...links.comoMapaSoloLectura().values()].filter((l) => l.saleId === input.saleId);
  const r = revocar_por_venta({
    saleId: input.saleId,
    actor: input.actor,
    motivo: input.motivo,
    nowMs: Date.now(),
    idempotencyKey: input.idempotencyKey,
    linksDeLaVenta: deLaVenta,
    revocacionesPrevias: revocaciones.mapaVivo(),
    vistos: revokeVistos.mapaVivo(),
  });
  if (!r.ok) {
    if (r.codigo === "YA_VISTO") return { ok: false, codigo: "YA_VISTO", originales: r.originales };
    return { ok: false, codigo: "REVOQUE_INVALIDO" };
  }
  for (const rev of r.revocaciones) {
    revocaciones.guardar(rev.linkId, rev);
  }
  revokeVistos.guardar(input.idempotencyKey, [...r.revocaciones]);
  return { ok: true, revocaciones: [...r.revocaciones] };
}
