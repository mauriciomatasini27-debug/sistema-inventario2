import { duenoAviso } from "../../jobs/enviar-avisos-whatsapp.js";
import { cred_wa, id_plantilla_aprobada } from "../../jobs/whatsapp-adaptador.js";
import { IDIOMA_AVISOS_WA } from "../whatsapp/avisos-cuenta.js";
import { enviar_whatsapp } from "../whatsapp/cliente-cloud.js";
import { construir_plantilla } from "../whatsapp/envio.js";

export const PLANTILLA_COBRO_RECHAZADO = "aviso_cobro_rechazado" as const;

export interface ResultadoAvisoCobroRechazado {
  readonly enviado: boolean;
  readonly motivo?: "sin_credenciales" | "sin_plantilla" | "sin_whatsapp" | "baja" | "error";
}

export async function notificarCobroRechazadoWa(
  tenantId: string,
): Promise<ResultadoAvisoCobroRechazado> {
  const cred = cred_wa();
  if (!cred) return { enviado: false, motivo: "sin_credenciales" };

  if (!id_plantilla_aprobada(PLANTILLA_COBRO_RECHAZADO)) {
    return { enviado: false, motivo: "sin_plantilla" };
  }

  try {
    const dueno = await duenoAviso(tenantId);
    if (dueno.baja) return { enviado: false, motivo: "baja" };
    if (!dueno.numero) return { enviado: false, motivo: "sin_whatsapp" };

    const payload = construir_plantilla(PLANTILLA_COBRO_RECHAZADO, IDIOMA_AVISOS_WA, [
      dueno.comercio,
    ]);
    const res = await enviar_whatsapp({
      ...cred,
      toE164: dueno.numero,
      payload,
    });
    return res.ok ? { enviado: true } : { enviado: false, motivo: "error" };
  } catch {
    return { enviado: false, motivo: "error" };
  }
}
