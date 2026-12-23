import type { DelegacionEstado } from "../modules/fiscal/wizard.js";

export type AmbienteArca = "homo" | "prod";

export interface ArgsMensajeContadorArca {
  readonly comercio: string;
  readonly cuitModoOps: string | null;
  readonly cuitComercio?: string | null | undefined;
  readonly puntoVenta?: string | null | undefined;
}

export function formatearCuit(crudo: string): string {
  const digitos = crudo.replace(/\D/g, "");
  if (digitos.length !== 11) return digitos;
  return digitos.slice(0, 2) + "-" + digitos.slice(2, 10) + "-" + digitos.slice(10);
}

export function mensajeWhatsappContadorArca(args: ArgsMensajeContadorArca): string {
  const comercio = args.comercio.trim() || "mi comercio";
  const cuitRep = args.cuitModoOps ? formatearCuit(args.cuitModoOps) : "";
  const cuitCom = args.cuitComercio ? formatearCuit(args.cuitComercio) : "";
  const pto = args.puntoVenta ? args.puntoVenta.replace(/\D/g, "") : "";
  const sufijoCuit = cuitCom ? " (CUIT " + cuitCom + ")" : "";
  const partes = [
    "Hola! Necesito habilitar la facturación electrónica con ModoOps para " + comercio + sufijoCuit + ".",
    cuitRep
      ? '1) En ARCA → Administrador de Relaciones de Clave Fiscal, delegar el servicio "Facturación Electrónica" (wsfe) al CUIT ' + cuitRep + "."
      : '1) En ARCA → Administrador de Relaciones de Clave Fiscal, delegar el servicio "Facturación Electrónica" (wsfe) al CUIT de ModoOps.',
    pto
      ? "2) Confirmar que el Punto de Venta " + pto + " esté habilitado para Web Service (si no, crear uno nuevo para Web Service y pasarme el número)."
      : "2) Crear o confirmar un Punto de Venta habilitado para Web Service y pasarme el número.",
    "Cuando quede listo avisame así lo pruebo desde el sistema. Gracias!",
  ];
  return partes.join("\n");
}

export function hrefWhatsappContadorArca(args: ArgsMensajeContadorArca): string {
  return "https://wa.me/?text=" + encodeURIComponent(mensajeWhatsappContadorArca(args));
}

export function pasoActualOnboardingArca(args: {
  readonly delegacion: DelegacionEstado;
  readonly tieneDatosFiscales?: boolean | undefined;
}): 1 | 2 | 3 {
  if (args.delegacion === "activa" || args.delegacion === "lista_espera") return 3;
  if (args.delegacion === "pendiente_proveedor") return 2;
  return 1;
}

export function etiquetaEstadoDelegacion(delegacion: DelegacionEstado): string {
  switch (delegacion) {
    case "activa":
      return "Activa";
    case "pendiente_proveedor":
      return "Esperando verificación";
    case "revocada":
      return "Revocada";
    case "lista_espera":
      return "Lista de espera";
    default:
      return "Pendiente de autorización";
  }
}

export function etiquetaAmbienteArca(ambiente: AmbienteArca): string {
  return ambiente === "prod" ? "Producción (comprobantes reales)" : "Ensayo (sin validez fiscal)";
}
