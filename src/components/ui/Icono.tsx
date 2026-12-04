import { createElement, type CSSProperties } from "react";
import type { Icon } from "@phosphor-icons/react";
import type { PesoIcono } from "../../lib/icono.js";

export interface PropiedadesIcono {
  icon: Icon;
  peso?: PesoIcono;
  tamano?: number;
  etiqueta?: string;
  className?: string;
  style?: CSSProperties;
}

export function Icono({
  icon: Componente,
  peso = "regular",
  tamano = 20,
  etiqueta,
  className,
  style,
}: PropiedadesIcono) {
  const estilo: CSSProperties = {
    flexShrink: 0,
    display: "inline-block",
    verticalAlign: "middle",
    ...style,
  };

  if (etiqueta) {
    return createElement(Componente, {
      size: tamano,
      weight: peso,
      role: "img",
      "aria-label": etiqueta,
      ...(className !== undefined ? { className } : {}),
      style: estilo,
    });
  }

  return createElement(Componente, {
    size: tamano,
    weight: peso,
    "aria-hidden": "true",
    ...(className !== undefined ? { className } : {}),
    style: estilo,
  });
}
