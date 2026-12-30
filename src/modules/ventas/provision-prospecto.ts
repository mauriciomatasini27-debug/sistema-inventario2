import { randomUUID } from "node:crypto";
import { insertarInvitacionControl, persistirAltaAdmin, persistirTrialHastaTenant } from "../../lib/control-db.js";
import { leerVarEntorno } from "../../lib/env.js";
import { actualizarProspectoBot } from "../../lib/repos/prospectos.js";
import { crearProveedorCobro, vincularPreaprobacionTenant } from "../../lib/repos/planes.js";
import { BaseNoDisponible } from "../../lib/server-db.js";
import { control } from "../../lib/store.js";
import { conTenant, esModoShared } from "../../lib/tenant-mode.js";
import { ejecutarAprovisionamiento } from "../../jobs/aprovisionar.js";
import { cred_wa, id_plantilla_aprobada } from "../../jobs/whatsapp-adaptador.js";
import { planDe, resolverCatalogo, type PlanId } from "../planes/catalogo.js";
import {
  armarInvitacionDueno,
  linkInvitacion,
  ownerPendienteDe,
  slugUnico,
} from "../tenants/alta-admin.js";
import { DIAS_PRUEBA_GRATIS, nombreDatabase, trialHasta } from "../tenants/aprovisionar.js";
import { IDIOMA_AVISOS_WA } from "../whatsapp/avisos-cuenta.js";
import { enviar_whatsapp } from "../whatsapp/cliente-cloud.js";
import { construir_plantilla, construir_texto, VENTANA_ATENCION_MS } from "../whatsapp/envio.js";
import type { AtribucionWeb } from "./atribucion-web.js";
import type { Prospecto } from "./prospecto.js";

function extraerAtribucionWebDeProspecto(prospecto: Prospecto): AtribucionWeb | undefined {
  const hayAlguno = Boolean(
    prospecto.utmSource ||
      prospecto.utmMedium ||
      prospecto.utmCampaign ||
      prospecto.utmContent ||
      prospecto.utmTerm ||
      prospecto.gclid ||
      prospecto.fbclid,
  );
  if (!hayAlguno) return undefined;
  return {
    utmSource: prospecto.utmSource,
    utmMedium: prospecto.utmMedium,
    utmCampaign: prospecto.utmCampaign,
    utmContent: prospecto.utmContent,
    utmTerm: prospecto.utmTerm,
    gclid: prospecto.gclid,
    fbclid: prospecto.fbclid,
  };
}

export const PLANTILLA_BIENVENIDA_ACTIVACION = "bienvenida_activacion" as const;

export interface ResultadoProvisionProspecto {
  readonly tenantId: string;
  readonly planId: PlanId;
  readonly nombreComercio: string;
  readonly linkActivacion: string;
}

export interface ResultadoEnvioBienvenida {
  readonly enviado: boolean;
  readonly modo: "texto" | "plantilla" | "sin_credenciales" | "sin_plantilla" | "error";
}

function resolverNombreComercioProspecto(prospecto: Prospecto): string {
  const nombre = prospecto.nombre?.trim();
  if (nombre && nombre.length >= 3) return nombre.slice(0, 80);
  const sufijo = prospecto.telefonoE164.replace(/\D/g, "").slice(-4) || "nuevo";
  return `Comercio ${sufijo}`;
}

export function estaDentroVentana24h(ultimoContactoIso: string, ahoraMs: number): boolean {
  const contactoMs = Date.parse(ultimoContactoIso);
  if (Number.isNaN(contactoMs)) return false;
  const delta = ahoraMs - contactoMs;
  return delta >= 0 && delta <= VENTANA_ATENCION_MS;
}

const provisionesEnCurso = new Map<string, Promise<ResultadoProvisionProspecto>>();

export async function provisionarProspectoPorPreapproval(args: {
  readonly prospecto: Prospecto;
  readonly preapprovalId: string;
  readonly planId: PlanId;
  readonly origenUrl: string;
  readonly ahora?: Date | undefined;
}): Promise<ResultadoProvisionProspecto> {
  const enCurso = provisionesEnCurso.get(args.prospecto.id);
  if (enCurso) return enCurso;
  const promesa = ejecutarProvisionProspecto(args).finally(() => {
    provisionesEnCurso.delete(args.prospecto.id);
  });
  provisionesEnCurso.set(args.prospecto.id, promesa);
  return promesa;
}

async function ejecutarProvisionProspecto(args: {
  readonly prospecto: Prospecto;
  readonly preapprovalId: string;
  readonly planId: PlanId;
  readonly origenUrl: string;
  readonly ahora?: Date | undefined;
}): Promise<ResultadoProvisionProspecto> {
  const ahora = args.ahora ?? new Date();
  const tenantId = randomUUID();
  const nombreComercio = resolverNombreComercioProspecto(args.prospecto);
  const slug = slugUnico(
    nombreComercio,
    [...control.tenants.values()].map((t) => t.slug),
    undefined,
    tenantId,
  );
  const ownerGoogleSub = args.prospecto.email
    ? ownerPendienteDe(args.prospecto.email)
    : ownerPendienteDe(`prospecto-${args.prospecto.id}@pendiente.local`);
  const trialIso = trialHasta(ahora, DIAS_PRUEBA_GRATIS);
  const atribucionWeb = extraerAtribucionWebDeProspecto(args.prospecto);

  control.tenants.set(tenantId, {
    id: tenantId,
    nombreComercio,
    slug,
    estado: "aprovisionando",
    plan: args.planId,
    moneda: "ARS",
    ownerGoogleSub,
    esDemo: false,
    ...(args.prospecto.rubro ? { rubro: args.prospecto.rubro } : {}),
    ...(atribucionWeb ? { atribucion: atribucionWeb } : {}),
    trialHasta: trialIso,
  });

  const database = nombreDatabase(tenantId);
  control.databases.set(tenantId, { tenantId, database, estado: "pendiente" });
  const jobId = randomUUID();
  control.jobs.set(jobId, { id: jobId, tenantId, estado: "pendiente", intentos: 0 });

  const inv = armarInvitacionDueno({
    tenantId,
    email: args.prospecto.email,
    creadaPor: "bot_ventas",
    ahora,
    telefonoE164: args.prospecto.telefonoE164,
  });
  control.invitations.set(inv.registro.tokenHash, { ...inv.registro });

  const conControlDb = Boolean(leerVarEntorno("CONTROL_DATABASE_URL"));
  if (conControlDb) {
    const persistio =
      (await persistirAltaAdmin({
        id: tenantId,
        nombreComercio,
        slug,
        plan: args.planId,
        moneda: "ARS",
        esDemo: false,
        jobId,
        database,
        ...(atribucionWeb ? { atribucion: atribucionWeb } : {}),
      })) &&
      (await persistirTrialHastaTenant(tenantId, new Date(trialIso))) &&
      (await insertarInvitacionControl(inv.registro));
    if (!persistio) {
      control.tenants.delete(tenantId);
      control.databases.delete(tenantId);
      control.jobs.delete(jobId);
      control.invitations.delete(inv.registro.tokenHash);
      throw new BaseNoDisponible();
    }
  }

  await ejecutarAprovisionamiento(jobId);

  const tenantEnMemoria = control.tenants.get(tenantId);
  if (tenantEnMemoria) {
    tenantEnMemoria.trialHasta = trialIso;
  }

  const crearSub = () =>
    crearProveedorCobro().crearSuscripcion({
      tenantId,
      planId: args.planId,
      origen: "mercadopago",
      estadoCobro: "prueba",
      proximoCobro: new Date(trialIso),
      proveedorRef: args.preapprovalId,
    });
  await (esModoShared() ? conTenant(tenantId, crearSub) : crearSub());
  vincularPreaprobacionTenant(args.preapprovalId, tenantId, args.planId);

  await actualizarProspectoBot({
    telefonoE164: args.prospecto.telefonoE164,
    patch: {
      tenantId,
      estado: "prueba_iniciada",
    },
    ahoraMs: ahora.getTime(),
    preservarUltimoContacto: true,
  });

  return {
    tenantId,
    planId: args.planId,
    nombreComercio,
    linkActivacion: linkInvitacion(args.origenUrl, inv.tokenPlano),
  };
}

export async function enviarBienvenidaActivacionWa(args: {
  readonly prospecto: Prospecto;
  readonly nombreComercio: string;
  readonly planId: PlanId;
  readonly linkActivacion: string;
  readonly ahoraMs?: number | undefined;
}): Promise<ResultadoEnvioBienvenida> {
  const cred = cred_wa();
  if (!cred) return { enviado: false, modo: "sin_credenciales" };

  const ahoraMs = args.ahoraMs ?? Date.now();
  const planNombre = planDe(resolverCatalogo(), args.planId).nombre;
  const dentroVentana = estaDentroVentana24h(args.prospecto.ultimoContactoEn, ahoraMs);

  const payload = dentroVentana
    ? construir_texto(
        `¡Bienvenido a ModoOps, ${args.nombreComercio}! Tu prueba gratis de ${DIAS_PRUEBA_GRATIS} días en el Plan ${planNombre} ya está activa.\n\n` +
          `Activá tu cuenta con Google desde este enlace de un solo uso:\n${args.linkActivacion}`,
      )
    : (() => {
        const idAprobado = id_plantilla_aprobada(PLANTILLA_BIENVENIDA_ACTIVACION);
        if (!idAprobado) return null;
        return construir_plantilla(PLANTILLA_BIENVENIDA_ACTIVACION, IDIOMA_AVISOS_WA, [
          args.nombreComercio,
          planNombre,
          args.linkActivacion,
        ]);
      })();

  if (!payload) return { enviado: false, modo: "sin_plantilla" };

  try {
    const res = await enviar_whatsapp({
      ...cred,
      toE164: args.prospecto.telefonoE164,
      payload,
    });
    if (!res.ok) return { enviado: false, modo: "error" };
    return { enviado: true, modo: dentroVentana ? "texto" : "plantilla" };
  } catch {
    return { enviado: false, modo: "error" };
  }
}
