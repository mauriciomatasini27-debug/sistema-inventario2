import { randomUUID } from "node:crypto";
import {
  aplicarAtribucionSinSobrescribir,
  atribucionVacia,
  type AtribucionProspecto,
  type Prospecto,
} from "../../modules/ventas/prospecto.js";
import { normalizarNumeroE164Whatsapp } from "../rehidratar-whatsapp.js";
import { crearAlmacenProspectos } from "./_almacen.js";

export async function obtenerProspectoPorTelefono(telefonoE164: string): Promise<Prospecto | null> {
  const telefono = normalizarNumeroE164Whatsapp(telefonoE164);
  return crearAlmacenProspectos().obtener(telefono) ?? null;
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
