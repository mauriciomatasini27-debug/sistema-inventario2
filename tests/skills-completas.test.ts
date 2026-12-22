import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SKILLS = join(process.cwd(), ".agents", "skills");
const lock = JSON.parse(readFileSync("skills-lock.json", "utf8"));
const manifiesto = JSON.parse(readFileSync("skills-manifest.json", "utf8"));

type EntradaLock = {
  commit?: string;
  sourceType?: string;
  skillPath?: string;
  computedHash?: string;
};

const entradasLock = Object.entries(lock.skills as Record<string, EntradaLock>);

const remotas: string[] = entradasLock
  .filter(([, v]) => v.commit && v.sourceType === "github")
  .map(([nombre]) => nombre)
  .sort();

const locales: Array<[string, EntradaLock]> = entradasLock
  .filter(([, v]) => v.sourceType === "local")
  .sort(([a], [b]) => a.localeCompare(b));

const SKILLS_PODADAS = [
  "animate",
  "animation-performance",
  "animation-vocabulary",
  "ask-sonner",
  "better-ui",
  "better-writing",
  "break",
  "build-design",
  "explain-interface",
  "find-animation-opportunities",
  "improve-animations",
  "pick-ui-library",
  "review-animations",
  "state-machine",
  "variant",
  "web-design-guidelines",
  "writing-guidelines",
];

const archivosEnDisco = (skill: string): string[] => {
  const dir = join(SKILLS, skill);
  return readdirSync(dir, { recursive: true })
    .map(String)
    .filter((f) => statSync(join(dir, f)).isFile())
    .map((f) => f.split("\\").join("/"))
    .sort();
};

const sinBloquesDeCodigo = (texto: string): string =>
  texto.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]+`/g, "");

describe("skills instaladas completas (skills-manifest.json)", () => {
  it("el manifiesto cubre exactamente las skills remotas del lock y sin entradas malformadas", () => {
    expect(remotas.length + locales.length).toBe(entradasLock.length);
    expect(Object.keys(manifiesto.skills).sort()).toEqual(remotas);
  });

  it("cada skill tiene exactamente los archivos del commit pinneado", () => {
    for (const skill of remotas) {
      const esperados: string[] = manifiesto.skills[skill];
      expect(esperados?.length, `${skill} sin lista en el manifiesto`).toBeGreaterThan(0);
      expect(archivosEnDisco(skill), skill).toEqual([...esperados].sort());
    }
  });

  it("todo enlace relativo de una skill resuelve a un archivo que existe", () => {
    const rotos: string[] = [];
    for (const skill of [...remotas, ...locales.map(([nombre]) => nombre)]) {
      const dir = join(SKILLS, skill);
      const markdown = archivosEnDisco(skill).filter((f) => f.endsWith(".md"));
      for (const archivo of markdown) {
        const texto = sinBloquesDeCodigo(readFileSync(join(dir, archivo), "utf8"));
        for (const m of texto.matchAll(/\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
          const bruto = m[1];
          if (!bruto || /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|\/\/|\/|#)/.test(bruto)) continue;
          const destino = bruto.split(/[?#]/)[0] ?? "";
          if (!destino) continue;
          if (!existsSync(resolve(dirname(join(dir, archivo)), destino))) {
            rotos.push(`${relative(SKILLS, join(dir, archivo))} -> ${destino}`);
          }
        }
      }
    }
    expect(rotos).toEqual([]);
  });

  it("toda skill del manifiesto conserva su SKILL.md", () => {
    const sinSkillMd = Object.entries(manifiesto.skills as Record<string, string[]>)
      .filter(([, archivos]) => !archivos.includes("SKILL.md"))
      .map(([skill]) => skill);
    expect(sinSkillMd).toEqual([]);
  });

  it("las skills locales del lock (incluida voz-ar-ux-movil) existen con hash SHA-256 y SKILL.md", () => {
    const nombresLocales = locales.map(([nombre]) => nombre);
    expect(nombresLocales).toContain("voz-ar-ux-movil");
    for (const [nombre, meta] of locales) {
      expect(meta.skillPath, nombre).toBe(`.agents/skills/${nombre}/SKILL.md`);
      expect(meta.computedHash ?? "", nombre).toMatch(/^[a-f0-9]{64}$/);
      if (!meta.skillPath) continue;
      const ruta = join(process.cwd(), meta.skillPath);
      expect(existsSync(ruta), nombre).toBe(true);
      if (nombre === "voz-ar-ux-movil") {
        const hashReal = createHash("sha256").update(readFileSync(ruta)).digest("hex");
        expect(hashReal, nombre).toBe(meta.computedHash);
      }
    }
  });

  it("las 17 skills de diseño redundantes fueron podadas de disco, lock y manifiesto", () => {
    for (const skill of SKILLS_PODADAS) {
      expect(existsSync(join(SKILLS, skill)), `dir residual: ${skill}`).toBe(false);
      expect(lock.skills[skill], `lock residual: ${skill}`).toBeUndefined();
      expect(manifiesto.skills[skill], `manifiesto residual: ${skill}`).toBeUndefined();
    }
  });
});
