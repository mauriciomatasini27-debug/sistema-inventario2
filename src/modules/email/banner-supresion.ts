// NE9-BANNER [plataforma]: el banner es no bloqueante y nunca recibe el hash.
export interface BannerSupresion {
  readonly motivo: string;
  readonly detalle: string;
  readonly clave: string;
}

const MENSAJE_MOTIVO: Readonly<Record<string, (email: string) => string>> = {
  queja: (email) => `Marcaste como spam un email nuestro. No vamos a enviar más avisos a ${email}.`,
  blando_temporal: (email) => `Pausamos los avisos a ${email} por rebotes temporales.`,
  duro: (email) => `No te podemos mandar emails a ${email}: la dirección rebotó.`,
};

export function banner_supresion(args: { readonly motivo: string; readonly email: string }): BannerSupresion {
  const clave = `panel.banner.supresion:${args.motivo}`;
  const detalle = (MENSAJE_MOTIVO[args.motivo] ?? ((e) => `No te podemos mandar emails a ${e}.`))(args.email);
  return { motivo: args.motivo, clave, detalle };
}
