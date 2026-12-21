import type { OrigenSuscripcion } from "../db/schema-planes.js";
import type { Suscripcion } from "../modules/planes/proveedor.js";
import { evaluarPrueba } from "../modules/planes/prueba.js";
import {
  DIAS_EXTENSION_TRIAL,
  evaluarExtensionTrial,
  HITOS_REQUERIDOS_EXTENSION,
} from "../modules/planes/trial-extension.js";
import { membershipActiva } from "./control.js";
import { extenderTrialTenantControl } from "./control-db.js";
import { fechaAR } from "./fecha-ar.js";
import { rehidratarWhatsappComercio } from "./rehidratar-whatsapp.js";
import { crearAlmacenProductos, crearAlmacenSuppliers } from "./repos/_almacen.js";
import { listarProductos } from "./repos/catalogo.js";
import { leerSuscripcionActiva } from "./repos/planes.js";
import { listarProveedores } from "./repos/proveedores.js";
import { BaseNoDisponible } from "./server-db.js";
import { control } from "./store.js";
import { conTenant } from "./tenant-mode.js";

function esDemoInyectado(sku: string, nombre: string, mapa: ReadonlyMap<string, unknown>): boolean {
  return sku === "demo-sku-1" && nombre === "Demo" && !mapa.has("demo-sku-1") && !mapa.has("DEMO-SKU-1");
}

async function contarProductosActivos(): Promise<number> {
  const mapa = crearAlmacenProductos().comoMapaSoloLectura();
  try {
    const { fichas } = await listarProductos("");
    return fichas.filter((f) => !esDemoInyectado(f.sku, f.nombre, mapa) && f.archivado !== true).length;
  } catch (e) {
    if (e instanceof BaseNoDisponible) {
      return [...mapa.values()].filter((f) => f.archivado !== true).length;
    }
    throw e;
  }
}

async function contarProveedoresReales(): Promise<number> {
  try {
    return (await listarProveedores()).proveedores.length;
  } catch (e) {
    if (e instanceof BaseNoDisponible) return crearAlmacenSuppliers().comoMapaSoloLectura().size;
    throw e;
  }
}

export function whatsappVerificadoDelComercio(tenantId: string): boolean {
  const tenant = control.tenants.get(tenantId);
  const ownerSub = tenant?.ownerGoogleSub?.trim() || "";
  return [...control.botLinks.values()].some((l) => {
    if (l.tenantId !== tenantId || l.estado !== "verificado") return false;
    if (ownerSub) return l.googleSub === ownerSub;
    return membershipActiva(tenantId, l.googleSub)?.rol === "dueno";
  });
}

export interface ResultadoIntentoExtensionComercio {
  readonly aplica: boolean;
  readonly extendido: boolean;
  readonly recienExtendido: boolean;
  readonly diasExtra: number;
  readonly diasRestantes: number | null;
  readonly hitosCumplidos: number;
  readonly hitosRequeridos: number;
  readonly whatsappVerificado: boolean;
  readonly productos: number;
  readonly proveedores: number;
}

export async function intentarExtenderTrialComercio(entrada: {
  readonly tenantId: string;
  readonly conteos?: { readonly productos: number; readonly proveedores: number } | undefined;
  readonly suscripcion?: Suscripcion | null | undefined;
  readonly ahoraMs?: number | undefined;
  readonly permitirPersistencia?: boolean | undefined;
  readonly skipRehidratarWhatsapp?: boolean | undefined;
}): Promise<ResultadoIntentoExtensionComercio> {
  const ahoraMs = entrada.ahoraMs ?? Date.now();
  const permitirPersistencia = entrada.permitirPersistencia ?? true;
  const tenant = control.tenants.get(entrada.tenantId);

  if (!tenant) {
    return {
      aplica: false,
      extendido: false,
      recienExtendido: false,
      diasExtra: DIAS_EXTENSION_TRIAL,
      diasRestantes: null,
      hitosCumplidos: 0,
      hitosRequeridos: HITOS_REQUERIDOS_EXTENSION,
      whatsappVerificado: false,
      productos: entrada.conteos?.productos ?? 0,
      proveedores: entrada.conteos?.proveedores ?? 0,
    };
  }

  if (!entrada.conteos && (tenant.esDemo === true || Boolean(tenant.trialExtendidoEn))) {
    return {
      aplica: false,
      extendido: Boolean(tenant.trialExtendidoEn),
      recienExtendido: false,
      diasExtra: DIAS_EXTENSION_TRIAL,
      diasRestantes: null,
      hitosCumplidos: 0,
      hitosRequeridos: HITOS_REQUERIDOS_EXTENSION,
      whatsappVerificado: whatsappVerificadoDelComercio(entrada.tenantId),
      productos: 0,
      proveedores: 0,
    };
  }

  let sub: Suscripcion | null = null;
  if (entrada.suscripcion !== undefined) {
    sub = entrada.suscripcion;
  } else {
    try {
      sub = await leerSuscripcionActiva(entrada.tenantId);
    } catch {
      sub = null;
    }
  }

  const enPrueba = sub?.estadoCobro === "prueba";
  const origenSuscripcion: OrigenSuscripcion | null = sub?.origen ?? null;
  const tienePreapprovalMp = Boolean(sub?.proveedorRef);

  const aplica =
    tenant.esDemo !== true &&
    enPrueba &&
    origenSuscripcion !== "mercadopago" &&
    !tienePreapprovalMp;

  if (!entrada.conteos && !aplica) {
    return {
      aplica: false,
      extendido: Boolean(tenant.trialExtendidoEn),
      recienExtendido: false,
      diasExtra: DIAS_EXTENSION_TRIAL,
      diasRestantes: null,
      hitosCumplidos: 0,
      hitosRequeridos: HITOS_REQUERIDOS_EXTENSION,
      whatsappVerificado: whatsappVerificadoDelComercio(entrada.tenantId),
      productos: 0,
      proveedores: 0,
    };
  }

  if (!entrada.skipRehidratarWhatsapp) {
    await rehidratarWhatsappComercio(entrada.tenantId);
  }

  const whatsappVerificado = whatsappVerificadoDelComercio(entrada.tenantId);

  if (!entrada.conteos && !whatsappVerificado) {
    return {
      aplica,
      extendido: Boolean(tenant.trialExtendidoEn),
      recienExtendido: false,
      diasExtra: DIAS_EXTENSION_TRIAL,
      diasRestantes: null,
      hitosCumplidos: 0,
      hitosRequeridos: HITOS_REQUERIDOS_EXTENSION,
      whatsappVerificado: false,
      productos: 0,
      proveedores: 0,
    };
  }

  const conteos =
    entrada.conteos ??
    (await conTenant(entrada.tenantId, async () => {
      const [productos, proveedores] = await Promise.all([
        contarProductosActivos(),
        contarProveedoresReales(),
      ]);
      return { productos, proveedores };
    }));

  const evalExt = evaluarExtensionTrial({
    esDemo: tenant.esDemo === true,
    estadoCobro: enPrueba ? "prueba" : null,
    origenSuscripcion,
    tienePreapprovalMp,
    trialHasta: tenant.trialHasta,
    trialExtendidoEn: tenant.trialExtendidoEn,
    whatsappVerificado,
    productos: conteos.productos,
    proveedores: conteos.proveedores,
    ahoraMs,
  });

  let recienExtendido = false;
  if (permitirPersistencia && evalExt.elegible) {
    const extendidoDate = new Date(ahoraMs);
    const resExt = await extenderTrialTenantControl(
      entrada.tenantId,
      new Date(evalExt.nuevoTrialHastaIso),
      extendidoDate,
    );
    if (resExt.estado === "extendido") {
      tenant.trialHasta = resExt.trialHasta.toISOString();
      tenant.trialExtendidoEn = resExt.trialExtendidoEn.toISOString();
      recienExtendido = true;
    } else if (resExt.estado === "ya_extendido") {
      if (resExt.trialHasta) tenant.trialHasta = resExt.trialHasta.toISOString();
      if (resExt.trialExtendidoEn) tenant.trialExtendidoEn = resExt.trialExtendidoEn.toISOString();
    } else if (resExt.estado === "sin_db") {
      tenant.trialHasta = evalExt.nuevoTrialHastaIso;
      tenant.trialExtendidoEn = extendidoDate.toISOString();
      recienExtendido = true;
    } else {
      console.warn("[trial-extension] error persistiendo extension:", { tenantId: entrada.tenantId });
    }
  }

  const diasRestantes =
    enPrueba && Boolean(tenant.trialHasta)
      ? evaluarPrueba({
          esDemo: tenant.esDemo === true,
          trialHasta: tenant.trialHasta,
          estadoCobro: "prueba",
          origen: origenSuscripcion,
          hoy: fechaAR(ahoraMs),
        }).dias_restantes
      : null;

  return {
    aplica,
    extendido: Boolean(tenant.trialExtendidoEn),
    recienExtendido,
    diasExtra: DIAS_EXTENSION_TRIAL,
    diasRestantes,
    hitosCumplidos: evalExt.hitosCumplidos,
    hitosRequeridos: evalExt.hitosRequeridos,
    whatsappVerificado,
    productos: conteos.productos,
    proveedores: conteos.proveedores,
  };
}

export async function intentarExtenderTrialComercioSeguro(
  tenantId: string,
  opciones?: { readonly ahoraMs?: number | undefined },
): Promise<void> {
  try {
    await intentarExtenderTrialComercio({
      tenantId,
      ...(opciones?.ahoraMs !== undefined ? { ahoraMs: opciones.ahoraMs } : {}),
    });
  } catch (error) {
    console.warn("[trial-extension] fallo al evaluar extension automatica:", error);
  }
}
