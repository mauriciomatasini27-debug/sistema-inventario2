import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const src = readFileSync(join(process.cwd(), "src/components/ui/Toaster.tsx"), "utf8");

describe("Toaster: alineación a 900px y barra inferior móvil", () => {
  it("usa 900px como punto de corte mobile/desktop en matchMedia y CSS", () => {
    expect(src).toContain("(min-width: 900px)");
    expect(src).toContain("@media (max-width:899px)");
    expect(src).not.toContain("768px");
    expect(src).not.toContain("767px");
  });

  it("eleva el toaster por encima de la barra inferior móvil", () => {
    expect(src).toContain("bottom:calc(72px + env(safe-area-inset-bottom,0px))");
  });
});
