export function evaluarAvancePr({ archivos, principal }) {
  if (principal) return { ok: true, motivo: "rama principal" };
  const lista = Array.isArray(archivos) ? archivos : [];
  const tocaSrc = lista.some((a) => a.startsWith("src/"));
  if (!tocaSrc) return { ok: true, motivo: "sin cambios en src/" };
  const tocaAvance = lista.some(
    (a) => a.startsWith("docs/roadmap/avances/") && a.endsWith(".md") && a !== "docs/roadmap/avances/README.md",
  );
  if (tocaAvance) return { ok: true, motivo: "incluye avance de roadmap" };
  return {
    ok: false,
    motivo:
      "check-avance-pr: esta rama modifica src/ pero no actualiza ningún archivo en docs/roadmap/avances/*.md. Agregá o actualizá el avance del ítem (ver docs/roadmap/avances/README.md).",
  };
}
