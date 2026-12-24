import {
  CONDICIONES_IVA_RECEPTOR,
  UMBRAL_DNI_CENTAVOS,
  condicion_iva_receptor_valida,
  validar_cuit,
  validar_dni,
} from "../modules/fiscal/fiscal.js";

export type ModoReceptorMostrador = "cf" | "dni" | "cuit";

export type EstadoFiscalMostrador =
  | "emitiendo"
  | "autorizado"
  | "ya_emitido"
  | "pendiente"
  | "respuesta_incierta"
  | "en_espera_de_datos"
  | "pendiente_de_sync"
  | "config_pendiente"
  | "rechazado"
  | "manual"
  | "error_red";

export interface OpcionCondIvaMostrador {
  readonly id: number;
  readonly etiqueta: string;
}

export const OPCIONES_COND_IVA_RECEPTOR: ReadonlyArray<OpcionCondIvaMostrador> = CONDICIONES_IVA_RECEPTOR.filter(
  (c) => c.id !== 8 && c.id !== 9,
).map((c) => ({
  id: c.id,
  etiqueta: c.desc,
}));

export function requiereIdentificacionPorMonto(totalCentavos: bigint): boolean {
  return totalCentavos >= UMBRAL_DNI_CENTAVOS;
}

export function etiquetaComprobanteFiscal(cbteTipo: string | number | null | undefined): string {
  const n = Number(cbteTipo);
  switch (n) {
    case 1:
      return "Factura A";
    case 3:
      return "Nota de crédito A";
    case 2:
      return "Nota de débito A";
    case 6:
      return "Factura B";
    case 8:
      return "Nota de crédito B";
    case 7:
      return "Nota de débito B";
    case 11:
      return "Factura C";
    case 13:
      return "Nota de crédito C";
    case 12:
      return "Nota de débito C";
    default:
      return "Comprobante fiscal";
  }
}

export function formatearNumeroComprobante(
  ptoVta: string | number | null | undefined,
  cbteNro: string | number | null | undefined,
): string {
  const pv = String(ptoVta ?? "").replace(/\D/g, "");
  const nro = String(cbteNro ?? "").replace(/\D/g, "");
  if (!pv || !nro) return "";
  return pv.padStart(5, "0") + "-" + nro.padStart(8, "0");
}

export function formatearVtoCae(caeVto: string | null | undefined): string {
  if (!caeVto) return "";
  const limpio = caeVto.trim();
  const compact = limpio.replace(/-/g, "");
  if (/^\d{8}$/.test(compact)) {
    return compact.slice(6, 8) + "/" + compact.slice(4, 6) + "/" + compact.slice(0, 4);
  }
  return limpio;
}

export interface CamposFiscalPayload {
  readonly fiscal_receptor_dni?: string;
  readonly fiscal_receptor_cuit?: string;
  readonly fiscal_cond_iva_receptor?: number;
}

export type ResultadoValidacionReceptor =
  | { readonly ok: true; readonly camposPayload: CamposFiscalPayload }
  | { readonly ok: false; readonly mensaje: string };

export function validarReceptorMostrador(input: {
  readonly modo: ModoReceptorMostrador;
  readonly numero: string;
  readonly condIva: number;
  readonly totalCentavos: bigint;
  readonly offline?: boolean;
}): ResultadoValidacionReceptor {
  const digitos = input.numero.replace(/\D/g, "");
  if (input.modo === "cf") {
    if (input.offline !== true && requiereIdentificacionPorMonto(input.totalCentavos)) {
      return {
        ok: false,
        mensaje: "Por el monto de esta venta necesitás cargar DNI o CUIT del comprador.",
      };
    }
    return { ok: true, camposPayload: {} };
  }
  if (input.modo === "dni") {
    if (!validar_dni(digitos)) {
      return { ok: false, mensaje: "Ingresá un DNI válido de 7 u 8 dígitos." };
    }
    return {
      ok: true,
      camposPayload: {
        fiscal_receptor_dni: digitos,
        fiscal_cond_iva_receptor: 5,
      },
    };
  }
  if (!validar_cuit(digitos)) {
    return { ok: false, mensaje: "El CUIT ingresado no es válido. Revisá los 11 dígitos." };
  }
  if (!condicion_iva_receptor_valida(input.condIva)) {
    return { ok: false, mensaje: "Elegí una condición frente al IVA válida para el comprador." };
  }
  return {
    ok: true,
    camposPayload: {
      fiscal_receptor_cuit: digitos,
      fiscal_cond_iva_receptor: input.condIva,
    },
  };
}

export interface RespuestaEmisionMapeada {
  readonly estado: EstadoFiscalMostrador;
  readonly doc_id: string | null;
  readonly cae: string | null;
  readonly cae_vto: string | null;
  readonly cbte_nro: number | null;
  readonly cbte_tipo: string | null;
  readonly pto_vta: string | null;
  readonly qr_payload: string | null;
  readonly motivo: string | null;
}

export function mapearRespuestaEmision(
  status: number,
  body: Record<string, unknown>,
  fallbackError: string,
): RespuestaEmisionMapeada {
  const docId = typeof body.doc_id === "string" ? body.doc_id : null;
  const errRaw = typeof body.error === "string" ? body.error : "";
  const errLower = errRaw.toLowerCase();
  const motivoRaw = typeof body.motivo === "string" && body.motivo.trim() ? body.motivo.trim() : null;
  if (status >= 200 && status < 300 && body.fiscal_estado === "autorizado") {
    return {
      estado: "autorizado",
      doc_id: docId,
      cae: typeof body.cae === "string" ? body.cae : null,
      cae_vto: typeof body.cae_vto === "string" ? body.cae_vto : null,
      cbte_nro: typeof body.cbte_nro === "number" ? body.cbte_nro : null,
      cbte_tipo: typeof body.cbte_tipo === "string" ? body.cbte_tipo : null,
      pto_vta: typeof body.pto_vta === "string" ? body.pto_vta : null,
      qr_payload: typeof body.qr_payload === "string" ? body.qr_payload : null,
      motivo: null,
    };
  }
  if (status === 202) {
    return {
      estado: body.fiscal_estado === "respuesta_incierta" ? "respuesta_incierta" : "pendiente",
      doc_id: docId,
      cae: null,
      cae_vto: null,
      cbte_nro: typeof body.cbte_nro === "number" ? body.cbte_nro : null,
      cbte_tipo: null,
      pto_vta: null,
      qr_payload: null,
      motivo: null,
    };
  }
  if (body.fiscal_estado === "rechazado") {
    return {
      estado: "rechazado",
      doc_id: docId,
      cae: null,
      cae_vto: null,
      cbte_nro: null,
      cbte_tipo: null,
      pto_vta: null,
      qr_payload: null,
      motivo: motivoRaw ?? fallbackError,
    };
  }
  if (status === 409) {
    if (errLower.includes("ya emitido")) {
      return {
        estado: "ya_emitido",
        doc_id: docId,
        cae: null,
        cae_vto: null,
        cbte_nro: null,
        cbte_tipo: null,
        pto_vta: null,
        qr_payload: null,
        motivo: null,
      };
    }
    return {
      estado: "pendiente",
      doc_id: docId,
      cae: null,
      cae_vto: null,
      cbte_nro: null,
      cbte_tipo: null,
      pto_vta: null,
      qr_payload: null,
      motivo: motivoRaw,
    };
  }
  if (status === 422) {
    if (errLower.includes("sin cuit")) {
      return {
        estado: "config_pendiente",
        doc_id: docId,
        cae: null,
        cae_vto: null,
        cbte_nro: null,
        cbte_tipo: null,
        pto_vta: null,
        qr_payload: null,
        motivo: null,
      };
    }
    return {
      estado: "rechazado",
      doc_id: docId,
      cae: null,
      cae_vto: null,
      cbte_nro: null,
      cbte_tipo: null,
      pto_vta: null,
      qr_payload: null,
      motivo: motivoRaw ?? (errRaw || fallbackError),
    };
  }
  return {
    estado: "error_red",
    doc_id: docId,
    cae: null,
    cae_vto: null,
    cbte_nro: null,
    cbte_tipo: null,
    pto_vta: null,
    qr_payload: null,
    motivo: null,
  };
}

export interface VistaEstadoFiscalMostrador {
  readonly tono: "ok" | "pendiente" | "aviso" | "peligro";
  readonly titulo: string;
  readonly detalle: string;
  readonly mostrarEmitir: boolean;
  readonly mostrarReintentar: boolean;
}

export function resumenEstadoFiscalMostrador(
  estado: string,
  args: {
    readonly cbteTipo?: string | number | null | undefined;
    readonly ptoVta?: string | number | null | undefined;
    readonly cbteNro?: string | number | null | undefined;
    readonly cae?: string | null | undefined;
    readonly caeVto?: string | null | undefined;
    readonly motivo?: string | null | undefined;
    readonly esDueno?: boolean | undefined;
  } = {},
): VistaEstadoFiscalMostrador {
  const esDueno = args.esDueno === true;
  if (estado === "emitiendo") {
    return {
      tono: "pendiente",
      titulo: "Emitiendo comprobante en ARCA…",
      detalle: "La venta ya quedó cobrada. Podés seguir atendiendo.",
      mostrarEmitir: false,
      mostrarReintentar: false,
    };
  }
  if (estado === "autorizado") {
    const etiqueta = etiquetaComprobanteFiscal(args.cbteTipo);
    const numero = formatearNumeroComprobante(args.ptoVta, args.cbteNro);
    const vto = formatearVtoCae(args.caeVto);
    const partes = [args.cae ? "CAE " + args.cae : "", vto ? "Vto. " + vto : ""].filter(Boolean);
    return {
      tono: "ok",
      titulo: numero ? etiqueta + " " + numero : etiqueta + " autorizada",
      detalle: partes.join(" · "),
      mostrarEmitir: false,
      mostrarReintentar: false,
    };
  }
  if (estado === "ya_emitido") {
    return {
      tono: "ok",
      titulo: "Este comprobante ya fue emitido",
      detalle: "Podés consultarlo desde el panel.",
      mostrarEmitir: false,
      mostrarReintentar: false,
    };
  }
  if (estado === "config_pendiente") {
    return {
      tono: "aviso",
      titulo: "Facturación ARCA pendiente de configurar",
      detalle: esDueno
        ? "Completá tu CUIT y delegación en Ajustes para emitir desde el mostrador."
        : "La venta quedó guardada. Avisale al dueño para completar la configuración ARCA en Ajustes.",
      mostrarEmitir: false,
      mostrarReintentar: false,
    };
  }
  if (estado === "manual") {
    return {
      tono: "pendiente",
      titulo: "Venta cobrada sin emitir factura",
      detalle: "Tu comercio está en emisión manual. Tocá el botón para pedir el CAE en ARCA.",
      mostrarEmitir: true,
      mostrarReintentar: false,
    };
  }
  if (estado === "pendiente" || estado === "respuesta_incierta") {
    const detallePendiente =
      args.motivo && args.motivo.trim()
        ? args.motivo.trim()
        : "ARCA demoró en responder. La venta se guardó y el comprobante se reintenta automáticamente.";
    return {
      tono: "pendiente",
      titulo: "Comprobante pendiente de reintento",
      detalle: detallePendiente,
      mostrarEmitir: false,
      mostrarReintentar: false,
    };
  }
  if (estado === "pendiente_de_sync") {
    return {
      tono: "pendiente",
      titulo: "Comprobante en cola sin conexión",
      detalle: "Se va a emitir en ARCA cuando vuelva la conexión.",
      mostrarEmitir: false,
      mostrarReintentar: false,
    };
  }
  if (estado === "en_espera_de_datos") {
    return {
      tono: "aviso",
      titulo: "Faltan datos del comprador para facturar",
      detalle: "La venta quedó registrada. El dueño puede completar DNI o CUIT desde el panel.",
      mostrarEmitir: false,
      mostrarReintentar: false,
    };
  }
  if (estado === "rechazado") {
    const motivoLimpio = args.motivo && args.motivo.trim() ? args.motivo.trim() : "ARCA no pudo autorizar este comprobante.";
    const sufijo = esDueno
      ? " Podés reintentar ahora o revisarlo en el panel."
      : " Avisale al dueño para que lo reintente desde el panel.";
    return {
      tono: "peligro",
      titulo: "Comprobante rechazado por ARCA",
      detalle: motivoLimpio + sufijo,
      mostrarEmitir: false,
      mostrarReintentar: esDueno,
    };
  }
  return {
    tono: "aviso",
    titulo: "No pudimos conectar con ARCA ahora",
    detalle: "La venta quedó guardada. Podés reintentar la emisión desde el botón o desde el panel.",
    mostrarEmitir: true,
    mostrarReintentar: false,
  };
}
