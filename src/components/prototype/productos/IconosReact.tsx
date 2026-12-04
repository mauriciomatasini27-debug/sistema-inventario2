// PROTOTIPO (desechable) — íconos estilo Phosphor (grilla 256×256, trazo limpio, currentColor).
import type { ReactNode } from "react";

export type NombreIcono =
  | "buscar"
  | "escanear"
  | "mas"
  | "puntos"
  | "filtros"
  | "chevron"
  | "chevronAbajo"
  | "cerrar"
  | "ingreso"
  | "conteo"
  | "importar"
  | "etiqueta"
  | "alerta"
  | "caja"
  | "lote"
  | "editar"
  | "check"
  | "ordenar"
  | "expandir"
  | "contraer"
  | "candado";

export function Icono({
  nombre,
  tamano = 20,
  clase,
}: {
  nombre: NombreIcono;
  tamano?: number;
  clase?: string;
}) {
  let contenido: ReactNode = null;
  switch (nombre) {
    case "buscar":
      contenido = (
        <>
          <circle cx="112" cy="112" r="76" />
          <path d="M168 168l52 52" />
        </>
      );
      break;
    case "escanear":
      contenido = (
        <>
          <path d="M40 80V52a12 12 0 0 1 12-12h28M216 80V52a12 12 0 0 0-12-12h-28M40 176v28a12 12 0 0 0 12 12h28M216 176v28a12 12 0 0 1-12 12h-28" />
          <path d="M84 88v80M116 88v80M148 88v80M172 88v80" />
        </>
      );
      break;
    case "mas":
      contenido = <path d="M128 48v160M48 128h160" />;
      break;
    case "puntos":
      contenido = (
        <>
          <circle cx="64" cy="128" r="14" fill="currentColor" stroke="none" />
          <circle cx="128" cy="128" r="14" fill="currentColor" stroke="none" />
          <circle cx="192" cy="128" r="14" fill="currentColor" stroke="none" />
        </>
      );
      break;
    case "filtros":
      contenido = (
        <>
          <path d="M40 76h176M40 128h176M40 180h176" />
          <circle cx="96" cy="76" r="16" fill="var(--tema-superficie)" />
          <circle cx="168" cy="128" r="16" fill="var(--tema-superficie)" />
          <circle cx="112" cy="180" r="16" fill="var(--tema-superficie)" />
        </>
      );
      break;
    case "chevron":
      contenido = <path d="M96 56l72 72-72 72" />;
      break;
    case "chevronAbajo":
      contenido = <path d="M56 96l72 72 72-72" />;
      break;
    case "cerrar":
      contenido = <path d="M64 64l128 128M192 64L64 192" />;
      break;
    case "ingreso":
      contenido = (
        <>
          <path d="M128 40v120" />
          <path d="M84 116l44 44 44-44" />
          <path d="M40 168v32a16 16 0 0 0 16 16h144a16 16 0 0 0 16-16v-32" />
        </>
      );
      break;
    case "conteo":
      contenido = (
        <>
          <rect x="48" y="40" width="160" height="176" rx="16" />
          <path d="M96 92h72M96 132h72M96 172h48" />
          <circle cx="74" cy="92" r="6" fill="currentColor" stroke="none" />
          <circle cx="74" cy="132" r="6" fill="currentColor" stroke="none" />
          <circle cx="74" cy="172" r="6" fill="currentColor" stroke="none" />
        </>
      );
      break;
    case "importar":
      contenido = (
        <>
          <path d="M128 160V40" />
          <path d="M84 84l44-44 44 44" />
          <path d="M40 168v32a16 16 0 0 0 16 16h144a16 16 0 0 0 16-16v-32" />
        </>
      );
      break;
    case "etiqueta":
      contenido = (
        <>
          <path d="M40 132V48a8 8 0 0 1 8-8h84l84 84a16 16 0 0 1 0 22.6l-69.4 69.4a16 16 0 0 1-22.6 0z" />
          <circle cx="88" cy="88" r="12" fill="currentColor" stroke="none" />
        </>
      );
      break;
    case "alerta":
      contenido = (
        <>
          <path d="M56 176h144l-16-24v-44a56 56 0 0 0-112 0v44z" />
          <path d="M104 176a24 24 0 0 0 48 0" />
        </>
      );
      break;
    case "caja":
      contenido = (
        <>
          <path d="M128 28l88 48v104l-88 48-88-48V76z" />
          <path d="M40 76l88 48 88-48" />
          <path d="M128 124v104" />
        </>
      );
      break;
    case "lote":
      contenido = (
        <>
          <rect x="40" y="48" width="176" height="168" rx="16" />
          <path d="M176 28v32M80 28v32M40 96h176" />
        </>
      );
      break;
    case "editar":
      contenido = (
        <>
          <path d="M164 44l48 48-112 112H52v-48z" />
          <path d="M136 72l48 48" />
        </>
      );
      break;
    case "check":
      contenido = <path d="M44 136l56 56L212 80" />;
      break;
    case "ordenar":
      contenido = (
        <>
          <path d="M84 48v160M52 176l32 32 32-32" />
          <path d="M172 208V48M140 80l32-32 32 32" />
        </>
      );
      break;
    case "expandir":
      contenido = <path d="M156 44h56v56M100 212H44v-56M212 44l-64 64M44 212l64-64" />;
      break;
    case "contraer":
      contenido = <path d="M204 108h-56V52M52 148h56v56M148 108l60-60M108 148l-60 60" />;
      break;
    case "candado":
      contenido = (
        <>
          <rect x="48" y="108" width="160" height="112" rx="16" />
          <path d="M84 108V80a44 44 0 0 1 88 0v28" />
        </>
      );
      break;
  }

  return (
    <svg
      className={clase}
      viewBox="0 0 256 256"
      width={tamano}
      height={tamano}
      fill="none"
      stroke="currentColor"
      strokeWidth="18"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {contenido}
    </svg>
  );
}
