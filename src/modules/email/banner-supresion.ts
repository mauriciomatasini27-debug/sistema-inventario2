// NE9-BANNER [plataforma]: el banner es no bloqueante y nunca recibe el hash.
export interface BannerSupresion {
  readonly motivo: string;
  readonly detalle: string;
  readonly clave: string;
}

export function banner_supresion(args: { readonly motivo: string; readonly email: string }): BannerSupresion {
  const clave = `panel.banner.supresion:${args.motivo}`;
  if (args.motivo === "queja") {
    return {
      motivo: args.motivo,
      clave,
      detalle: `Marcaste como spam un email nuestro. No vamos a enviar más avisos a ${args.email}.`,
    };
  }
  if (args.motivo === "blando_temporal") {
    return {
      motivo: args.motivo,
      clave,
      detalle: `Pausamos los avisos a ${args.email} por rebotes temporales.`,
    };
  }
  if (args.motivo === "duro") {
    return {
      motivo: args.motivo,
      clave,
      detalle: `No te podemos mandar emails a ${args.email}: la dirección rebotó.`,
    };
  }
  return {
    motivo: args.motivo,
    clave,
    detalle: `No te podemos mandar emails a ${args.email}.`,
  };
}
