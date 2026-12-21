import { and, desc, eq, like } from "drizzle-orm";
import { memberships, users, whatsappIdentities } from "../db/schema.js";
import { whatsappCodes } from "../db/schema-whatsapp.js";
import {
  actualizarCodigoWhatsappDb,
  decodificarMetodoVincular,
  persistirCodigoWhatsapp,
  type EstadoVinculoWhatsapp,
} from "./control-db.js";
import { numeroOcupadoPorOtro } from "../modules/auth/bot.js";
import { getControlDb } from "./db.js";
import { leerVarEntorno } from "./env.js";
import { rehidratarMembresias } from "./rehidratar-membresia.js";
import { rehidratarUsuario } from "./rehidratar-usuario.js";
import { control, type ControlUser } from "./store.js";

const ESTADOS_VINCULO_MAPA: Readonly<Record<string, EstadoVinculoWhatsapp>> = {
  pendiente: "pendiente",
  verificado: "verificado",
  revocado: "revocado",
};

const ROLES_COMERCIO_MAPA: Readonly<Record<string, "dueno" | "empleado">> = {
  dueno: "dueno",
  empleado: "empleado",
};

const ESTADOS_MEMBRESIA_MAPA: Readonly<Record<string, "activo" | "revocado">> = {
  activo: "activo",
  revocado: "revocado",
};

export interface FilaVinculoWhatsappDurable {
  readonly numero: string;
  readonly tenantId: string;
  readonly googleSub: string;
  readonly estado: EstadoVinculoWhatsapp;
  readonly revocadoAt?: string | undefined;
}

export interface FilaCodigoVincularDurable {
  readonly numeroRegistrado: string;
  readonly codigoHash: string;
  readonly expiraEn: number;
  readonly usado: boolean;
  readonly tenantId: string;
  readonly googleSub: string;
  readonly intentosFallidos: number;
}

export interface FilaMembresiaEstadoDurable {
  readonly id: string;
  readonly tenantId: string;
  readonly googleSub: string;
  readonly rol: "dueno" | "empleado";
  readonly permisos: string[];
  readonly estado: "activo" | "revocado";
  readonly puedeUsarBot: boolean;
}

export interface SnapshotWhatsappNumero {
  readonly vinculo: FilaVinculoWhatsappDurable | null;
  readonly codigo: FilaCodigoVincularDurable | null;
  readonly membresias: readonly FilaMembresiaEstadoDurable[];
}

export interface SnapshotWhatsappComercio {
  readonly vinculos: readonly FilaVinculoWhatsappDurable[];
  readonly codigos: readonly FilaCodigoVincularDurable[];
  readonly membresias: readonly FilaMembresiaEstadoDurable[];
  readonly usuarios: readonly ControlUser[];
}

export type LectorWhatsappNumero = (numeroE164: string) => Promise<SnapshotWhatsappNumero | null>;
export type LectorWhatsappComercio = (tenantId: string) => Promise<SnapshotWhatsappComercio | null>;

// P10-106 [plataforma]: Meta envía recipient_id sin "+" en estados de entrega mientras whatsapp_identities y whatsapp_codes guardan E.164 con "+".
export function normalizarNumeroE164Whatsapp(raw: string): string {
  const limpio = raw.trim();
  if (!limpio) return "";
  const digitos = limpio.replace(/\D/g, "");
  if (/^54\d{10}$/.test(digitos)) return `+549${digitos.slice(2)}`;
  return limpio.startsWith("+") ? limpio : `+${limpio}`;
}

function escaparPatronLike(valor: string): string {
  return valor.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export function estaNumeroOcupadoPorOtro(numero: string, googleSub: string): boolean {
  return numeroOcupadoPorOtro({
    vinculos: [...control.botLinks.entries()].map(([numeroE164, l]) => ({
      numeroE164,
      googleSub: l.googleSub,
      estado: l.estado,
    })),
    numero,
    googleSub,
  });
}

export async function registrarCodigoVincular(opts: {
  readonly numeroE164: string;
  readonly codigoHash: string;
  readonly expiraEnMs: number;
  readonly tenantId: string;
  readonly googleSub: string;
}): Promise<void> {
  control.vincularCodes.set(opts.numeroE164, {
    codigoHash: opts.codigoHash,
    expiraEn: opts.expiraEnMs,
    usado: false,
    numeroRegistrado: opts.numeroE164,
    tenantId: opts.tenantId,
    googleSub: opts.googleSub,
    intentosFallidos: 0,
  });
  await persistirCodigoWhatsapp({
    numeroE164: opts.numeroE164,
    codigoHash: opts.codigoHash,
    metodo: "vincular",
    expiraEn: new Date(opts.expiraEnMs),
    tenantId: opts.tenantId,
    googleSub: opts.googleSub,
  });
}

export async function actualizarEstadoCodigoVincular(opts: {
  readonly numeroE164: string;
  readonly codigoHash: string;
  readonly intentosFallidos: number;
  readonly usado: boolean;
  readonly ahoraMs: number;
}): Promise<void> {
  const actual = control.vincularCodes.get(opts.numeroE164);
  if (actual && actual.codigoHash === opts.codigoHash) {
    actual.intentosFallidos = opts.intentosFallidos;
    actual.usado = opts.usado;
  }
  await actualizarCodigoWhatsappDb({
    numeroE164: opts.numeroE164,
    codigoHash: opts.codigoHash,
    intentos: opts.intentosFallidos,
    ...(opts.usado ? { usadoEn: new Date(opts.ahoraMs) } : {}),
  });
}

function volcarVinculo(v: FilaVinculoWhatsappDurable): void {
  control.botLinks.set(v.numero, {
    tenantId: v.tenantId,
    googleSub: v.googleSub,
    estado: v.estado,
    ...(v.revocadoAt ? { revocadoAt: v.revocadoAt } : {}),
  });
}

function volcarCodigo(c: FilaCodigoVincularDurable): void {
  const actual = control.vincularCodes.get(c.numeroRegistrado);
  // P10-106 [plataforma]: si la misma instancia ya invalidó o sumó intentos en memoria, no se retrocede con una lectura anterior.
  if (actual && actual.codigoHash === c.codigoHash) {
    control.vincularCodes.set(c.numeroRegistrado, {
      ...c,
      usado: actual.usado || c.usado,
      intentosFallidos: Math.max(actual.intentosFallidos, c.intentosFallidos),
    });
    return;
  }
  control.vincularCodes.set(c.numeroRegistrado, { ...c });
}

function volcarMembresiasEstado(filas: readonly FilaMembresiaEstadoDurable[]): void {
  for (const m of filas) {
    // P10-106 [rol]: refresca estado y puedeUsarBot en instancias tibias para que revocaciones o cambios de permiso apliquen en el próximo mensaje (AU11.3/AU11.6).
    control.memberships.set(m.id, {
      id: m.id,
      tenantId: m.tenantId,
      googleSub: m.googleSub,
      rol: m.rol,
      permisos: m.permisos,
      estado: m.estado,
      puedeUsarBot: m.puedeUsarBot,
    });
  }
}

async function leerMembresiasDeSubsDb(subs: readonly string[]): Promise<FilaMembresiaEstadoDurable[]> {
  const out: FilaMembresiaEstadoDurable[] = [];
  const db = getControlDb();
  for (const sub of subs) {
    const filas = await db.select().from(memberships).where(eq(memberships.googleSub, sub));
    for (const f of filas) {
      const rol = ROLES_COMERCIO_MAPA[f.rol];
      const estado = ESTADOS_MEMBRESIA_MAPA[f.estado];
      if (!f.tenantId || !f.googleSub || !rol || !estado) continue;
      out.push({
        id: f.id,
        tenantId: f.tenantId,
        googleSub: f.googleSub,
        rol,
        permisos: Array.isArray(f.permisos) ? f.permisos : [],
        estado,
        puedeUsarBot: f.puedeUsarBot,
      });
    }
  }
  return out;
}

export async function leerWhatsappNumeroDb(numeroE164: string): Promise<SnapshotWhatsappNumero | null> {
  if (!leerVarEntorno("CONTROL_DATABASE_URL")) return null;
  try {
    const db = getControlDb();
    const identRows = await db
      .select()
      .from(whatsappIdentities)
      .where(eq(whatsappIdentities.numero, numeroE164));
    let vinculo: FilaVinculoWhatsappDurable | null = null;
    for (const row of identRows) {
      const estado = ESTADOS_VINCULO_MAPA[row.estado];
      if (!row.numero || !row.tenantId || !row.googleSub || !estado) continue;
      vinculo = {
        numero: normalizarNumeroE164Whatsapp(row.numero),
        tenantId: row.tenantId,
        googleSub: row.googleSub,
        estado,
        ...(row.revocadoAt ? { revocadoAt: row.revocadoAt.toISOString() } : {}),
      };
      if (estado === "verificado") break;
    }

    // P10-106 [plataforma]: filtra por metodo "vincular:%" para que un registro posterior de otro flujo (p. ej. codigo_verificacion) no oculte el código VINCULAR pendiente.
    const codeRows = await db
      .select()
      .from(whatsappCodes)
      .where(and(eq(whatsappCodes.numeroE164, numeroE164), like(whatsappCodes.metodo, "vincular:%")))
      .orderBy(desc(whatsappCodes.createdAt))
      .limit(1);
    let codigo: FilaCodigoVincularDurable | null = null;
    const codeRow = codeRows[0];
    if (codeRow) {
      const meta = decodificarMetodoVincular(codeRow.metodo);
      if (meta) {
        codigo = {
          numeroRegistrado: normalizarNumeroE164Whatsapp(codeRow.numeroE164),
          codigoHash: codeRow.codigoHash,
          expiraEn: codeRow.expiraEn.getTime(),
          usado: codeRow.usadoEn !== null,
          tenantId: meta.tenantId,
          googleSub: meta.googleSub,
          intentosFallidos: codeRow.intentos,
        };
      }
    }

    const subs = new Set<string>();
    if (vinculo?.googleSub) subs.add(vinculo.googleSub);
    if (codigo?.googleSub) subs.add(codigo.googleSub);
    const membresias = subs.size > 0 ? await leerMembresiasDeSubsDb([...subs]) : [];
    return { vinculo, codigo, membresias };
  } catch {
    return null;
  }
}

export async function leerWhatsappComercioDb(tenantId: string): Promise<SnapshotWhatsappComercio | null> {
  if (!leerVarEntorno("CONTROL_DATABASE_URL")) return null;
  try {
    const db = getControlDb();
    const identRows = await db
      .select()
      .from(whatsappIdentities)
      .where(eq(whatsappIdentities.tenantId, tenantId));
    const vinculos: FilaVinculoWhatsappDurable[] = [];
    for (const row of identRows) {
      const estado = ESTADOS_VINCULO_MAPA[row.estado];
      if (!row.numero || !row.tenantId || !row.googleSub || !estado) continue;
      vinculos.push({
        numero: normalizarNumeroE164Whatsapp(row.numero),
        tenantId: row.tenantId,
        googleSub: row.googleSub,
        estado,
        ...(row.revocadoAt ? { revocadoAt: row.revocadoAt.toISOString() } : {}),
      });
    }

    // P10-106 [tenant]: filtra por tenantId en SQL para que códigos de otros comercios no desplacen los propios en el límite.
    const prefijoComercio = `vincular:{"tenantId":"${escaparPatronLike(tenantId)}"%`;
    const codeRows = await db
      .select()
      .from(whatsappCodes)
      .where(like(whatsappCodes.metodo, prefijoComercio))
      .orderBy(desc(whatsappCodes.createdAt))
      .limit(100);
    const vistos = new Set<string>();
    const codigos: FilaCodigoVincularDurable[] = [];
    for (const row of codeRows) {
      const meta = decodificarMetodoVincular(row.metodo);
      if (!meta || meta.tenantId !== tenantId) continue;
      const num = normalizarNumeroE164Whatsapp(row.numeroE164);
      if (vistos.has(num)) continue;
      vistos.add(num);
      codigos.push({
        numeroRegistrado: num,
        codigoHash: row.codigoHash,
        expiraEn: row.expiraEn.getTime(),
        usado: row.usadoEn !== null,
        tenantId: meta.tenantId,
        googleSub: meta.googleSub,
        intentosFallidos: row.intentos,
      });
    }

    const memRows = await db
      .select({
        id: memberships.id,
        tenantId: memberships.tenantId,
        googleSub: memberships.googleSub,
        rol: memberships.rol,
        permisos: memberships.permisos,
        estado: memberships.estado,
        puedeUsarBot: memberships.puedeUsarBot,
        email: users.email,
        emailVerificado: users.emailVerificado,
        nombre: users.nombre,
        fotoUrl: users.fotoUrl,
        ultimoLoginAt: users.ultimoLoginAt,
      })
      .from(memberships)
      .innerJoin(users, eq(users.googleSub, memberships.googleSub))
      .where(eq(memberships.tenantId, tenantId));

    const membresiasComercio: FilaMembresiaEstadoDurable[] = [];
    const usuariosComercio: ControlUser[] = [];
    for (const r of memRows) {
      const rol = ROLES_COMERCIO_MAPA[r.rol];
      const estado = ESTADOS_MEMBRESIA_MAPA[r.estado];
      if (!r.tenantId || !r.googleSub || !rol || !estado) continue;
      membresiasComercio.push({
        id: r.id,
        tenantId: r.tenantId,
        googleSub: r.googleSub,
        rol,
        permisos: Array.isArray(r.permisos) ? r.permisos : [],
        estado,
        puedeUsarBot: r.puedeUsarBot,
      });
      usuariosComercio.push({
        googleSub: r.googleSub,
        email: r.email,
        emailVerificado: r.emailVerificado,
        ...(r.nombre ? { nombre: r.nombre } : {}),
        ...(r.fotoUrl ? { fotoUrl: r.fotoUrl } : {}),
        ...(r.ultimoLoginAt ? { ultimoLoginAt: r.ultimoLoginAt.toISOString() } : {}),
      });
    }

    return {
      vinculos,
      codigos,
      membresias: membresiasComercio,
      usuarios: usuariosComercio,
    };
  } catch {
    return null;
  }
}

export interface DependenciasRehidratarNumero {
  readonly leer?: LectorWhatsappNumero | undefined;
  readonly hidratarMembresias?: ((googleSub: string) => Promise<void>) | undefined;
  readonly hidratarUsuario?: ((googleSub: string) => Promise<void>) | undefined;
}

export async function rehidratarWhatsappNumero(
  numeroRaw: string,
  deps: DependenciasRehidratarNumero = {},
): Promise<void> {
  const numero = normalizarNumeroE164Whatsapp(numeroRaw);
  if (!numero) return;
  const leer = deps.leer ?? leerWhatsappNumeroDb;
  let snap: SnapshotWhatsappNumero | null = null;
  try {
    snap = await leer(numero);
  } catch {
    return;
  }
  if (!snap) return;

  if (snap.vinculo && snap.vinculo.numero === numero) {
    volcarVinculo(snap.vinculo);
  }
  if (snap.codigo && snap.codigo.numeroRegistrado === numero) {
    volcarCodigo(snap.codigo);
  }

  const hidratarMemb = deps.hidratarMembresias ?? ((sub: string) => rehidratarMembresias(sub));
  const hidratarUsr = deps.hidratarUsuario ?? ((sub: string) => rehidratarUsuario(sub));
  const subs = new Set<string>();
  if (snap.vinculo?.googleSub) subs.add(snap.vinculo.googleSub);
  if (snap.codigo?.googleSub) subs.add(snap.codigo.googleSub);
  for (const sub of subs) {
    await hidratarMemb(sub);
    await hidratarUsr(sub);
  }
  volcarMembresiasEstado(snap.membresias);

  const tenantId = snap.vinculo?.tenantId ?? snap.codigo?.tenantId;
  const duenoSub = tenantId ? control.tenants.get(tenantId)?.ownerGoogleSub : undefined;
  if (duenoSub && !subs.has(duenoSub)) {
    await hidratarUsr(duenoSub);
  }
}

export async function rehidratarWhatsappNumeros(
  numerosRaw: readonly string[],
  deps: DependenciasRehidratarNumero = {},
): Promise<void> {
  const unicos = new Set<string>();
  for (const r of numerosRaw) {
    const n = normalizarNumeroE164Whatsapp(r);
    if (n) unicos.add(n);
  }
  for (const n of unicos) {
    await rehidratarWhatsappNumero(n, deps);
  }
}

export async function rehidratarWhatsappComercio(
  tenantId: string,
  leer: LectorWhatsappComercio = leerWhatsappComercioDb,
): Promise<void> {
  if (!tenantId) return;
  let snap: SnapshotWhatsappComercio | null = null;
  try {
    snap = await leer(tenantId);
  } catch {
    return;
  }
  if (!snap) return;

  for (const v of snap.vinculos) {
    if (v.tenantId === tenantId) volcarVinculo(v);
  }
  for (const c of snap.codigos) {
    if (c.tenantId === tenantId) volcarCodigo(c);
  }
  for (const u of snap.usuarios) {
    if (!control.users.has(u.googleSub)) {
      control.users.set(u.googleSub, u);
    }
  }
  volcarMembresiasEstado(snap.membresias.filter((m) => m.tenantId === tenantId));
}
