import { describe, expect, it } from "vitest";
import { CSS_TOASTER, MEDIA_DESKTOP_TOASTER, posicionToaster } from "../src/lib/toaster-config.js";

describe("Toaster: alineación a 900px y barra inferior móvil", () => {
  it("usa 900px como punto de corte mobile/desktop en matchMedia y CSS", () => {
    expect(MEDIA_DESKTOP_TOASTER).toBe("(min-width: 900px)");
    expect(posicionToaster(true)).toBe("top-right");
    expect(posicionToaster(false)).toBe("bottom-center");

    expect(CSS_TOASTER).toContain("@media (max-width:899px)");
    expect(CSS_TOASTER).not.toContain("768px");
    expect(CSS_TOASTER).not.toContain("767px");
  });

  it("eleva el toaster por encima de la barra inferior móvil", () => {
    expect(CSS_TOASTER).toContain("bottom:calc(72px + env(safe-area-inset-bottom,0px))");
  });
});
