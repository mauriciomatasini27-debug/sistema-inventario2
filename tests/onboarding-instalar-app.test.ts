import { describe, expect, it } from "vitest";
import {
  clave_instalar_app,
  debe_mostrar_instalar_app,
  es_modo_standalone,
  es_webview_inapp,
  marcar_instalar_app,
  ya_vio_instalar_app,
} from "../src/modules/onboarding/instalar-app.js";

describe("instalar app en panel (P10-132)", () => {
  it("muestra el diálogo a un dueño que aún no lo vio y no está en modo app", () => {
    expect(
      debe_mostrar_instalar_app({
        esDueno: true,
        tenantId: "t-1",
        googleSub: "g-1",
        yaVio: false,
        esStandalone: false,
      }),
    ).toBe(true);
  });

  it("no muestra el diálogo si ya está abierto como acceso directo instalado", () => {
    expect(
      debe_mostrar_instalar_app({
        esDueno: true,
        tenantId: "t-1",
        googleSub: "g-1",
        yaVio: false,
        esStandalone: true,
      }),
    ).toBe(false);
  });

  it("no muestra el diálogo a empleados ni si faltan identificadores", () => {
    expect(
      debe_mostrar_instalar_app({
        esDueno: false,
        tenantId: "t-1",
        googleSub: "g-2",
        yaVio: false,
        esStandalone: false,
      }),
    ).toBe(false);
    expect(
      debe_mostrar_instalar_app({
        esDueno: true,
        tenantId: "",
        googleSub: "g-1",
        yaVio: false,
        esStandalone: false,
      }),
    ).toBe(false);
  });

  it("persiste la marca por comercio y usuario en localStorage", () => {
    const storage = new Map<string, string>();
    const mem: Pick<Storage, "getItem" | "setItem"> = {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => {
        storage.set(k, v);
      },
    };
    expect(clave_instalar_app("t-1", "g-1")).toBe("instalar-app:panel:t-1:g-1");
    expect(ya_vio_instalar_app(mem, "t-1", "g-1")).toBe(false);
    marcar_instalar_app(mem, "t-1", "g-1");
    expect(ya_vio_instalar_app(mem, "t-1", "g-1")).toBe(true);
    expect(
      debe_mostrar_instalar_app({
        esDueno: true,
        tenantId: "t-1",
        googleSub: "g-1",
        yaVio: ya_vio_instalar_app(mem, "t-1", "g-1"),
        esStandalone: false,
      }),
    ).toBe(false);
  });

  it("detecta navegadores embebidos (WebView) y modo standalone", () => {
    expect(
      es_webview_inapp(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36",
      ),
    ).toBe(true);
    expect(
      es_webview_inapp(
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Instagram 310.0.0.0",
      ),
    ).toBe(true);
    expect(
      es_webview_inapp(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36",
      ),
    ).toBe(false);
    expect(es_modo_standalone({ matchMediaStandalone: true })).toBe(true);
    expect(es_modo_standalone({ matchMediaStandalone: false, navigatorStandalone: true })).toBe(true);
    expect(es_modo_standalone({ matchMediaStandalone: false, navigatorStandalone: false })).toBe(false);
  });
});
