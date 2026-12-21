import { randomBytes, createHash } from "node:crypto";
import { normalizarEmail } from "../auth/oidc.js";
import { cupoEmpleadosEfectivo } from "../planes/catalogo.js";

// Invitaciones P0, puro sin IO (AU6/AU7). La tx lógica la ejecuta el adaptador;
// acá se decide cada transición para que sea testeable sin DB ni red.
export const DIAS_VIGENCIA_INVITACION = 7;

// P10-109 [tenant]: 1 Dueño + Cupo de empleados (Básico: 0, Plus: 2, Pro: ilimitado o a medida).
export const LIMITE_USUARIOS_POR_PLAN: Record<string, number> = {
  demo: 1,
  base: 1,
  basico: 1,
  plus: 3,
  pro: Number.MAX_SAFE_INTEGER,
};

export type EstadoInvitacion = "pendiente" | "aceptada" | "vencida" | "cancelada";

export interface RegistroInvitacion {
  tokenHash: string;
  tenantId: string;
  email: string | null;
  rol: "dueno" | "empleado";
  permisos: string[];
  estado: EstadoInvitacion;
  expiraAt: string;
  creadaPor?: string | undefined;
  aceptadaPor?: string | undefined;
  telefonoE164?: string | null | undefined;
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export function crearInvitacion(input: {
  tenantId: string;
  email?: string | null | undefined;
  rol: "dueno" | "empleado";
  permisos?: string[] | undefined;
  creadaPor?: string | undefined;
  ahora?: Date | undefined;
  diasVigencia?: number | undefined;
  telefonoE164?: string | null | undefined;
}): { tokenPlano: string; registro: RegistroInvitacion } {
  const ahora = input.ahora ?? new Date();
  // Por qué 256 bits y guardar solo el hash: el email viaja por correo y el
  // link puede reenviarse; con la tabla sola no se acepta nada (AU6.2).
  const tokenPlano = randomBytes(32).toString("base64url");
  const dias = input.diasVigencia ?? DIAS_VIGENCIA_INVITACION;
  const emailNorm = input.email && input.email.trim() ? normalizarEmail(input.email) : null;
  return {
    tokenPlano,
    registro: {
      tokenHash: hashToken(tokenPlano),
      tenantId: input.tenantId,
      email: emailNorm,
      rol: input.rol,
      permisos: input.permisos ?? [],
      estado: "pendiente",
      expiraAt: new Date(ahora.getTime() + dias * 24 * 3600 * 1000).toISOString(),
      creadaPor: input.creadaPor,
      ...(input.telefonoE164 ? { telefonoE164: input.telefonoE164 } : {}),
    },
  };
}

export type MotivoRechazoAceptacion =
  | "no_verificado"
  | "email_distinto"
  | "vencida"
  | "cancelada"
  | "usada"
  | "cupo_plan"
  | "miembro_duplicado";

export interface DecisionAceptacion {
  acepta: boolean;
  motivo?: MotivoRechazoAceptacion;
}

export function decidirAceptacion(input: {
  invitacion: RegistroInvitacion;
  emailSesion: string;
  emailVerificado: boolean;
  ahora?: Date | undefined;
  miembrosActivos: number;
  empleadosActivos?: number | undefined;
  cupoEmpleadosCustom?: number | null | undefined;
  plan?: string | undefined;
  enPrueba?: boolean | undefined;
  yaEsMiembro?: boolean | undefined;
}): DecisionAceptacion {
  const ahora = input.ahora ?? new Date();
  const inv = input.invitacion;
  if (inv.estado === "aceptada") return { acepta: false, motivo: "usada" };
  if (inv.estado === "cancelada") return { acepta: false, motivo: "cancelada" };
  if (inv.estado === "vencida" || new Date(inv.expiraAt).getTime() <= ahora.getTime()) {
    return { acepta: false, motivo: "vencida" };
  }
  if (!input.emailVerificado) return { acepta: false, motivo: "no_verificado" };
  // P10-109 [rol]: solo exige coincidencia de email cuando la invitación trae email explícito.
  if (inv.email && normalizarEmail(input.emailSesion) !== normalizarEmail(inv.email)) {
    return { acepta: false, motivo: "email_distinto" };
  }
  if (input.yaEsMiembro) return { acepta: false, motivo: "miembro_duplicado" };
  if (inv.rol === "empleado") {
    const cupo = cupoEmpleadosEfectivo(input.plan ?? "basico", input.cupoEmpleadosCustom, {
      enPrueba: input.enPrueba,
    });
    if (cupo !== null) {
      const actuales = input.empleadosActivos !== undefined ? input.empleadosActivos : Math.max(0, input.miembrosActivos - 1);
      if (actuales >= cupo) return { acepta: false, motivo: "cupo_plan" };
    }
  }
  return { acepta: true };
}

// Reenviar genera un token nuevo e invalida el anterior (AU6.7).
export function reenviarInvitacion(input: {
  invitacion: RegistroInvitacion;
  ahora?: Date | undefined;
  diasVigencia?: number | undefined;
}): { tokenPlano: string; anterior: RegistroInvitacion; nueva: RegistroInvitacion } {
  const creada = crearInvitacion({
    tenantId: input.invitacion.tenantId,
    email: input.invitacion.email,
    rol: input.invitacion.rol,
    permisos: input.invitacion.permisos,
    creadaPor: input.invitacion.creadaPor,
    ahora: input.ahora,
    diasVigencia: input.diasVigencia,
  });
  const anterior: RegistroInvitacion = { ...input.invitacion, estado: "cancelada" };
  return { tokenPlano: creada.tokenPlano, anterior, nueva: creada.registro };
}

export function cancelarInvitacion(inv: RegistroInvitacion): RegistroInvitacion {
  return { ...inv, estado: "cancelada" };
}

export interface RevocacionLogica {
  membershipEstado: "revocado";
  revocadoAt: string;
  revocadoPor: string;
  sesionesARevocar: number;
  botLinksARevocar: number;
  invitacionesACancelar: number;
}

// Revocación en una tx lógica (AU7.2): membership + sesiones + bot_links +
// invitaciones pendientes, todo junto o nada. El adaptador la ejecuta en una
// sola transacción de control.
export function decidirRevocacion(input: {
  esDueno: boolean;
  sesionesActivas: number;
  botLinksActivos: number;
  invitacionesPendientes: number;
  revocadoPor: string;
  ahora?: Date | undefined;
}): RevocacionLogica | { error: "dueno_no_revocable" } {
  // Por qué el Dueño no se revoca a sí mismo: dejaría el comercio sin titular
  // (AU7.6); la transferencia es P1 o por soporte.
  if (input.esDueno) return { error: "dueno_no_revocable" };
  return {
    membershipEstado: "revocado",
    revocadoAt: (input.ahora ?? new Date()).toISOString(),
    revocadoPor: input.revocadoPor,
    sesionesARevocar: input.sesionesActivas,
    botLinksARevocar: input.botLinksActivos,
    invitacionesACancelar: input.invitacionesPendientes,
  };
}
