export function clave_instalar_app(tenantId: string, googleSub: string): string {
  return `instalar-app:panel:${tenantId}:${googleSub}`;
}

export function ya_vio_instalar_app(
  storage: Pick<Storage, "getItem">,
  tenantId: string,
  googleSub: string,
): boolean {
  if (!tenantId || !googleSub) return true;
  return storage.getItem(clave_instalar_app(tenantId, googleSub)) === "1";
}

export function marcar_instalar_app(
  storage: Pick<Storage, "setItem">,
  tenantId: string,
  googleSub: string,
): void {
  storage.setItem(clave_instalar_app(tenantId, googleSub), "1");
}

export function es_webview_inapp(userAgent: string): boolean {
  const ua = userAgent.toLowerCase();
  if (!ua) return false;
  return /\b(wv|fban|fbav|instagram|line|micromessenger|gsa|snapchat|tiktok|bytedance)\b|;\s*wv\)/i.test(
    ua,
  );
}

export function es_modo_standalone(params: {
  matchMediaStandalone: boolean;
  navigatorStandalone?: boolean;
}): boolean {
  return params.matchMediaStandalone || params.navigatorStandalone === true;
}

export function debe_mostrar_instalar_app(params: {
  esDueno: boolean;
  tenantId: string;
  googleSub: string;
  yaVio: boolean;
  esStandalone: boolean;
}): boolean {
  if (!params.esDueno) return false;
  if (!params.tenantId || !params.googleSub) return false;
  if (params.yaVio) return false;
  if (params.esStandalone) return false;
  return true;
}
