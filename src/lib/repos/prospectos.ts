import { randomUUID } from "node:crypto";
import {
  aplicarAtribucionSinSobrescribir,
  atribucionVacia,
  type AtribucionProspecto,
  type ParcheProspectoBot,
  type Prospecto,
} from "../../modules/ventas/prospecto.js";
import { normalizarNumeroE164Whatsapp } from "../rehidratar-whatsapp.js";
import { crearAlmacenProspectos } from "./_almacen.js";

export async function obtenerProspectoPorTelefono(telefonoE164: string): Promise<Prospecto | null> {
  const telefono = normalizarNumeroE164Whatsapp(telefonoE164);
  return crearAlmacenProspectos().obtener(telefono) ?? null;
}

export async function obtenerProspectoPorPreapprovalId(preapprovalId: string): Promise<Prospecto | null> {
  const limpio = preapprovalId.trim();
  if (!limpio) return null;
  for (const prospecto of crearAlmacenProspectos().comoMapaSoloLectura().values()) {
    if (prospecto.preapprovalId === limpio) return prospecto;
  }
  return null;
}

export async function obtenerProspectoPorId(id: string): Promise<Prospecto | null> {
  const limpio = id.trim();
  if (!limpio) return null;
  for (const prospecto of crearAlmacenProspectos().comoMapaSoloLectura().values()) {
    if (prospecto.id === limpio) return prospecto;
  }
  return null;
}

export async function obtenerProspectoPorTenantId(tenantId: string): Promise<Prospecto | null> {
  const limpio = tenantId.trim();
  if (!limpio) return null;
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
  const ahoraIso = new Date(opts.ahoraMs ?? Date.now()).toISOString();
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
      ...aplicarAtribucionSinSobrescribir(atribucionVacia(), opts.atribucion),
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
  const existente = almacen.obtener(telefono);
  if (!existente) return null;
  const ahoraIso = new Date(opts.ahoraMs ?? Date.now()).toISOString();
  const actualizado: Prospecto = {
    ...existente,
    ...opts.patch,
    ultimoContactoEn: opts.preservarUltimoContacto ? existente.ultimoContactoEn : ahoraIso,
  };
  almacen.guardar(telefono, actualizado);
  return actualizado;
}

export async function listarProspectosPendientesPreapproval(): Promise<readonly Prospecto[]> {
  const resultado: Prospecto[] = [];
  for (const p of crearAlmacenProspectos().comoMapaSoloLectura().values()) {
    if (p.preapprovalId && !p.tenantId && p.estado !== "perdido" && p.estado !== "convertido") {
      resultado.push(p);
    }
  }
  return resultado;
}
