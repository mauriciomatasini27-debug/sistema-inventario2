import { buscarContextoTenantConversion } from "../../lib/control-db.js";
import { encolarConversionParaDestinos } from "../../lib/repos/conversiones-outbox.js";
import {
  actualizarProspectoBot,
  obtenerProspectoPorPreapprovalId,
  obtenerProspectoPorTenantId,
} from "../../lib/repos/prospectos.js";
import { control } from "../../lib/store.js";
import type { PlanId } from "../planes/catalogo.js";
import {
  hashearEmailSha256,
  hashearTelefonoSha256,
  type EventoOutboxConversion,
  type PayloadConversion,
  type TipoEventoConversion,
} from "./outbox-conversiones.js";
import type { Prospecto } from "./prospecto.js";

async function resolverContextoConversion(args: {
  readonly preapprovalId: string;
  readonly tenantId?: string | null | undefined;
  readonly prospecto?: Prospecto | null | undefined;
  readonly planId?: PlanId | null | undefined;
}): Promise<{
  readonly prospecto: Prospecto | null;
  readonly tenantId: string | null;
  readonly planId: PlanId | null;
  readonly ctwaClid: string | null;
  readonly gclid: string | null;
  readonly fbclid: string | null;
  readonly email: string | null;
  readonly telefonoE164: string | null;
}> {
  const prospecto =
    args.prospecto ??
    (await obtenerProspectoPorPreapprovalId(args.preapprovalId)) ??
    (args.tenantId ? await obtenerProspectoPorTenantId(args.tenantId) : null);

  const tenantId = args.tenantId ?? prospecto?.tenantId ?? null;
  const tenant = tenantId ? control.tenants.get(tenantId) : undefined;
  const ownerEmailMem = tenant?.ownerGoogleSub ? control.users.get(tenant.ownerGoogleSub)?.email ?? null : null;
  const necesitaDbTenant =
    Boolean(tenantId) && (!tenant?.atribucion || (!prospecto?.email && !ownerEmailMem));
  const contextoDb = necesitaDbTenant && tenantId ? await buscarContextoTenantConversion(tenantId) : null;
  const atribucionTenant = tenant?.atribucion ?? contextoDb?.atribucion ?? null;
  const ownerEmail = ownerEmailMem ?? contextoDb?.ownerEmail ?? null;

  return {
    prospecto,
    tenantId,
    planId: args.planId ?? prospecto?.planElegido ?? null,
    ctwaClid: prospecto?.ctwaClid ?? null,
    gclid: prospecto?.gclid ?? atribucionTenant?.gclid ?? null,
    fbclid: prospecto?.fbclid ?? atribucionTenant?.fbclid ?? null,
    email: prospecto?.email ?? ownerEmail,
    telefonoE164: prospecto?.telefonoE164 ?? null,
  };
}

async function encolarEventoConversionMp(args: {
  readonly tipoEvento: TipoEventoConversion;
  readonly preapprovalId: string;
  readonly tenantId?: string | null | undefined;
  readonly prospecto?: Prospecto | null | undefined;
  readonly planId?: PlanId | null | undefined;
  readonly montoArs: number | null;
  readonly ahoraIso?: string | undefined;
}): Promise<{ readonly encolados: readonly EventoOutboxConversion[]; readonly prospecto: Prospecto | null }> {
  const preapprovalId = args.preapprovalId.trim();
  if (!preapprovalId) return { encolados: [], prospecto: null };
  const ahoraIso = args.ahoraIso ?? new Date().toISOString();
  const ctx = await resolverContextoConversion(args);
  const payload: PayloadConversion = {
    eventId: `${args.tipoEvento}:${preapprovalId}`,
    eventTimeIso: ahoraIso,
    preapprovalId,
    tenantId: ctx.tenantId,
    prospectoId: ctx.prospecto?.id ?? null,
    planId: ctx.planId,
    montoArs: args.montoArs,
    moneda: "ARS",
    ctwaClid: ctx.ctwaClid,
    gclid: ctx.gclid,
    fbclid: ctx.fbclid,
    emailSha256: hashearEmailSha256(ctx.email),
    telefonoSha256: hashearTelefonoSha256(ctx.telefonoE164),
  };
  const encolados = await encolarConversionParaDestinos({
    tipoEvento: args.tipoEvento,
    payload,
    ahoraIso,
  });
  return { encolados, prospecto: ctx.prospecto };
}

export async function registrarConversionStartTrialMp(args: {
  readonly preapprovalId: string;
  readonly tenantId?: string | null | undefined;
  readonly prospecto?: Prospecto | null | undefined;
  readonly planId?: PlanId | null | undefined;
  readonly ahoraIso?: string | undefined;
}): Promise<void> {
  await encolarEventoConversionMp({ ...args, tipoEvento: "StartTrial", montoArs: null });
}

export async function registrarConversionPrimerCobroMp(args: {
  readonly preapprovalId: string;
  readonly tenantId?: string | null | undefined;
  readonly montoArs: number | null;
  readonly planId?: PlanId | null | undefined;
  readonly ahoraIso?: string | undefined;
}): Promise<void> {
  const { encolados, prospecto } = await encolarEventoConversionMp({
    ...args,
    tipoEvento: "Subscribe_Purchase",
  });
  if (encolados.length > 0 && prospecto && prospecto.estado !== "convertido") {
    await actualizarProspectoBot({
      telefonoE164: prospecto.telefonoE164,
      patch: { estado: "convertido" },
      preservarUltimoContacto: true,
    });
  }
}
