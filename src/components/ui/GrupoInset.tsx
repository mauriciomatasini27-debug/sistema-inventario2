import type { ReactNode } from "react";

interface Props {
  id?: string;
  titulo?: string;
  pie?: string;
  clase?: string;
  children: ReactNode;
}

export function GrupoInset({ id, titulo, pie, clase, children }: Props) {
  const tituloId = titulo && id ? `${id}-titulo` : undefined;
  return (
    <section
      id={id}
      className={clase ? `grupo-inset ${clase}` : "grupo-inset"}
      aria-labelledby={tituloId}
    >
      {titulo && (
        <h2 id={tituloId} className="grupo-inset-titulo">
          {titulo}
        </h2>
      )}
      <div className="grupo-inset-lista">{children}</div>
      {pie && <p className="grupo-inset-pie">{pie}</p>}
    </section>
  );
}

export default GrupoInset;
