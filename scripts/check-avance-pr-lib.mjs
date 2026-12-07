const esArchivoAvance = (a) =>
  a.startsWith("docs/roadmap/avances/") && a.endsWith(".md") && a !== "docs/roadmap/avances/README.md";

/**
 * @param {{ archivos?: string[], principal?: boolean, avancesNuevos?: string[] | null }} entrada
 */
export function evaluarAvancePr({ archivos, principal, avancesNuevos = null }) {
  if (principal) return { ok: true, motivo: "rama principal" };
  const lista = Array.isArray(archivos) ? archivos : [];
  const tocaSrc = lista.some((a) => a.startsWith("src/"));
  if (!tocaSrc) return { ok: true, motivo: "sin cambios en src/" };
  const avancesTocados = lista.filter(esArchivoAvance);
  if (avancesTocados.length > 0) {
    const soloModificaExistentes =
      Array.isArray(avancesNuevos) && avancesNuevos.filter(esArchivoAvance).length === 0;
    return {
      ok: true,
      motivo: "incluye avance de roadmap",
      ...(soloModificaExistentes
        ? {
            aviso: `check-avance-pr: aviso — modificaste avance(s) existente(s) (${avancesTocados.join(", ")}) sin agregar uno nuevo. Verificá no haber colisionado un ID (corré npm run siguiente-numero).`,
          }
        : {}),
    };
  }
  return {
    ok: false,
    motivo:
      "check-avance-pr: esta rama modifica src/ pero no actualiza ningún archivo en docs/roadmap/avances/*.md. Agregá o actualizá el avance del ítem (ver docs/roadmap/avances/README.md).",
  };
}
