export interface ItemChecklist {
  readonly label: string;
  readonly checked: boolean;
}

export function formatearResumenChecklist(items: ReadonlyArray<ItemChecklist>): string {
  const tengo = items.filter((i) => i.checked).map((i) => `- ${i.label}`);
  const falta = items.filter((i) => !i.checked).map((i) => `- ${i.label}`);

  const partes: string[] = ["Mi checklist de mostrador:"];
  if (tengo.length > 0) {
    partes.push(`Ya tengo:\n${tengo.join("\n")}`);
  }
  if (falta.length > 0) {
    partes.push(`Me falta:\n${falta.join("\n")}`);
  }
  return partes.join("\n\n");
}
