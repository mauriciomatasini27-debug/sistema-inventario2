import { PERMISOS_EMPLEADO_DEFAULT } from "../auth/modelo.js";
import { normalizarEmail } from "../auth/oidc.js";
import { cupoEmpleadosEfectivo } from "../planes/catalogo.js";
import {
  crearInvitacion,
  reenviarInvitacion,
  type RegistroInvitacion,
} from "./invitaciones.js";

// P1-88: un solo comando decide cupo, el mismo email y el link.
// La ruta no puede repetir ninguna de las tres.

export type EmailInvitacion = string & { readonly __emailInvitacion: true };
export type LinkInvitacion = string & { readonly __linkInvitacion: true };
export type IntencionInvitar = "crear" | "reenviar";

export interface PedidoInvitar {
  readonly tenantId: string;
  readonly email?: EmailInvitacion | null;
  readonly creadaPor: string;
  readonly intencion: IntencionInvitar;
  readonly origen: string;
  readonly ahora: Date;
}

export interface MiembroFoto {
  readonly googleSub?: string;
  readonly email: string;
  readonly nombre?: string | null;
  readonly rol: "dueno" | "empleado";
}

export interface FotoInvitar {
  readonly plan: string;
  readonly cupoEmpleadosCustom?: number | null;
  readonly enPrueba?: boolean;
  readonly miembrosActivos: number;
  readonly miembros: readonly MiembroFoto[];
  readonly pendientes: readonly RegistroInvitacion[];
}

export interface EfectoInvitacion {
  readonly insertar: RegistroInvitacion;
  readonly cancelarHashes: readonly string[];
  readonly link: LinkInvitacion;
  readonly entrega: "nueva" | "reenvio";
}

export type ResultadoInvitar =
  | { readonly tipo: "lista"; readonly efecto: EfectoInvitacion; readonly expiraAt: string }
  | { readonly tipo: "ya_pendiente"; readonly expiraAt: string }
  | { readonly tipo: "ya_miembro" }
  | { readonly tipo: "cupo_lleno"; readonly limite: number; readonly ocupados: number }
  | { readonly tipo: "nada_que_reenviar" };

export interface MiembroVista {
  readonly googleSub?: string;
  readonly email: string;
  readonly nombre?: string | null;
  readonly rol: "dueno" | "empleado";
}

export interface InvitacionVista {
  readonly tokenHash: string;
  readonly email: string | null;
  readonly estado: "pendiente" | "vencida";
  readonly expiraAt: string;
}

export interface VistaUsuarios {
  readonly limite: number;
  readonly ocupados: number;
  readonly cupoEmpleados: number | null;
  readonly empleadosActivos: number;
  readonly miembros: readonly MiembroVista[];
  readonly invitaciones: readonly InvitacionVista[];
}

export function parseEmailInvitacion(raw: string): EmailInvitacion | null {
  if (typeof raw !== "string") return null;
  const texto = raw.trim();
  if (texto.length < 3 || texto.length > 320) return null;
  if (/\s/u.test(texto)) return null;
  const arroba = texto.indexOf("@");
  if (arroba <= 0 || arroba !== texto.lastIndexOf("@") || arroba === texto.length - 1) return null;
  const normal = normalizarEmail(texto);
  if (normal.length < 3 || normal.length > 320) return null;
  return normal as EmailInvitacion;
}

// P10-109 [tenant]: Cupo de empleados excluye al Dueño (Básico 0, Plus 2, Pro custom/ilimitado).
function cupoDe(foto: FotoInvitar): {
  cupoEmpleados: number | null;
  empleadosActivos: number;
  limite: number;
  ocupados: number;
} {
  const cupoEmpleados = cupoEmpleadosEfectivo(foto.plan, foto.cupoEmpleadosCustom, {
    enPrueba: foto.enPrueba,
  });
  const empleadosActivos = foto.miembros.filter((m) => m.rol === "empleado").length;
  const limite = cupoEmpleados === null ? Number.MAX_SAFE_INTEGER : 1 + cupoEmpleados;
  return { cupoEmpleados, empleadosActivos, limite, ocupados: foto.miembrosActivos };
}

function esVigente(inv: RegistroInvitacion, ahora: Date): boolean {
  return inv.estado === "pendiente" && new Date(inv.expiraAt).getTime() > ahora.getTime();
}

function mismoEmail(inv: RegistroInvitacion, email: EmailInvitacion, tenantId: string): boolean {
  return inv.tenantId === tenantId && inv.email != null && normalizarEmail(inv.email) === email;
}

function linkDe(origen: string, tokenPlano: string): LinkInvitacion {
  const url = new URL("/api/auth/login", origen);
  url.searchParams.set("invitation_token", tokenPlano);
  return url.toString() as LinkInvitacion;
}

function efectoNuevo(
  registro: RegistroInvitacion,
  tokenPlano: string,
  origen: string,
  cancelarHashes: readonly string[],
  entrega: EfectoInvitacion["entrega"],
): ResultadoInvitar {
  return {
    tipo: "lista",
    expiraAt: registro.expiraAt,
    efecto: {
      insertar: registro,
      cancelarHashes,
      link: linkDe(origen, tokenPlano),
      entrega,
    },
  };
}

export function invitarEmpleado(pedido: PedidoInvitar, foto: FotoInvitar): ResultadoInvitar {
  const cupo = cupoDe(foto);
  const sinEmail = !pedido.email;

  if (!sinEmail) {
    const emails = new Set(foto.miembros.map((m) => normalizarEmail(m.email)));
    if (emails.has(pedido.email!)) return { tipo: "ya_miembro" };
  }

  const delEmail = sinEmail
    ? []
    : foto.pendientes.filter((inv) => mismoEmail(inv, pedido.email!, pedido.tenantId));
  const vigentes = delEmail.filter((inv) => esVigente(inv, pedido.ahora));
  if (!sinEmail && pedido.intencion === "crear" && vigentes.length > 0) {
    const ultima = vigentes.reduce((a, b) => (a.expiraAt >= b.expiraAt ? a : b));
    return { tipo: "ya_pendiente", expiraAt: ultima.expiraAt };
  }

  if (pedido.intencion === "crear" && cupo.cupoEmpleados !== null && cupo.empleadosActivos >= cupo.cupoEmpleados) {
    return { tipo: "cupo_lleno", limite: cupo.cupoEmpleados, ocupados: cupo.empleadosActivos };
  }

  if (pedido.intencion === "crear") {
    const creada = crearInvitacion({
      tenantId: pedido.tenantId,
      email: pedido.email ?? null,
      rol: "empleado",
      permisos: [...PERMISOS_EMPLEADO_DEFAULT],
      creadaPor: pedido.creadaPor,
      ahora: pedido.ahora,
    });
    const cancelarHashes = delEmail
      .filter((inv) => !esVigente(inv, pedido.ahora) && (inv.estado === "pendiente" || inv.estado === "vencida"))
      .map((inv) => inv.tokenHash);
    return efectoNuevo(creada.registro, creada.tokenPlano, pedido.origen, cancelarHashes, "nueva");
  }

  if (vigentes.length === 0) return { tipo: "nada_que_reenviar" };
  const base = vigentes.reduce((a, b) => (a.expiraAt >= b.expiraAt ? a : b));
  const reenvio = reenviarInvitacion({ invitacion: base, ahora: pedido.ahora });
  return efectoNuevo(
    reenvio.nueva,
    reenvio.tokenPlano,
    pedido.origen,
    vigentes.map((inv) => inv.tokenHash),
    "reenvio",
  );
}

export function proyectarUsuarios(foto: FotoInvitar, ahora: Date): VistaUsuarios {
  const cupo = cupoDe(foto);
  const invitaciones: InvitacionVista[] = [];
  for (const inv of foto.pendientes) {
    if (inv.estado === "aceptada" || inv.estado === "cancelada") continue;
    if (inv.estado !== "pendiente" && inv.estado !== "vencida") continue;
    invitaciones.push({
      tokenHash: inv.tokenHash,
      email: inv.email,
      estado: esVigente(inv, ahora) ? "pendiente" : "vencida",
      expiraAt: inv.expiraAt,
    });
  }
  return {
    limite: cupo.limite,
    ocupados: cupo.ocupados,
    cupoEmpleados: cupo.cupoEmpleados,
    empleadosActivos: cupo.empleadosActivos,
    miembros: foto.miembros.map((m) => ({
      ...(m.googleSub ? { googleSub: m.googleSub } : {}),
      email: normalizarEmail(m.email),
      ...(m.nombre !== undefined ? { nombre: m.nombre } : {}),
      rol: m.rol,
    })),
    invitaciones,
  };
}
