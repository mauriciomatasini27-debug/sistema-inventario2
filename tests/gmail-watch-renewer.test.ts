import { describe, expect, it, vi, beforeEach } from "vitest";

const listarConexionesGmailMock = vi.fn();
const renovarWatchGmailMock = vi.fn();
let tenantActivo = "tenant-1";

vi.mock("../src/lib/jobs-tenant.js", () => ({
  correrJob: async (_request: Request, cuerpo: (tenantId: string) => Promise<Response>) =>
    cuerpo(tenantActivo),
}));

vi.mock("../src/lib/repos/google-conexiones.js", () => ({
  listarConexionesGmail: (...args: unknown[]) => listarConexionesGmailMock(...args),
}));

vi.mock("../src/jobs/gmail.js", () => ({
  renovarWatchGmail: (...args: unknown[]) => renovarWatchGmailMock(...args),
}));

import { POST } from "../src/pages/api/jobs/gmail-watch-renewer.js";

function llamarPost() {
  const req = new Request("http://localhost/api/jobs/gmail-watch-renewer", { method: "POST" });
  return POST({ request: req } as Parameters<typeof POST>[0]);
}

describe("POST /api/jobs/gmail-watch-renewer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tenantActivo = "tenant-1";
  });

  it("renueva watch cuando watchExpiraAt es null o menor a 12h, y omite inactivas o vigentes", async () => {
    const ahora = Date.now();
    const en2Horas = new Date(ahora + 2 * 60 * 60 * 1000);
    const en48Horas = new Date(ahora + 48 * 60 * 60 * 1000);
    const nuevaExpiracion = new Date(ahora + 7 * 24 * 60 * 60 * 1000);

    listarConexionesGmailMock.mockResolvedValue([
      { id: "c-null", estado: "activa", watchExpiraAt: null },
      { id: "c-pronto", estado: "activa", watchExpiraAt: en2Horas },
      { id: "c-vigente", estado: "activa", watchExpiraAt: en48Horas },
      { id: "c-inactiva", estado: "revocada", watchExpiraAt: null },
    ]);
    renovarWatchGmailMock.mockResolvedValue({
      historyId: "999",
      expiraAt: nuevaExpiracion,
    });

    const res = await llamarPost();
    const body = (await res.json()) as {
      total: number;
      resultados: Array<{ connection_id: string; renovado: boolean; aviso: string | null }>;
    };

    expect(res.status).toBe(200);
    expect(renovarWatchGmailMock).toHaveBeenCalledTimes(2);
    expect(renovarWatchGmailMock).toHaveBeenNthCalledWith(1, {
      tenantId: "tenant-1",
      connectionId: "c-null",
    });
    expect(renovarWatchGmailMock).toHaveBeenNthCalledWith(2, {
      tenantId: "tenant-1",
      connectionId: "c-pronto",
    });
    expect(body.resultados).toHaveLength(3);
    expect(body.resultados.find((r) => r.connection_id === "c-vigente")?.renovado).toBe(false);
  });

  it("devuelve lista vacía cuando el comercio no tiene conexiones Gmail", async () => {
    listarConexionesGmailMock.mockResolvedValue([]);

    const res = await llamarPost();
    const body = (await res.json()) as { total: number; resultados: unknown[] };

    expect(res.status).toBe(200);
    expect(body).toEqual({ total: 0, renovados: 0, resultados: [] });
    expect(renovarWatchGmailMock).not.toHaveBeenCalled();
  });

  it("registra aviso si falla la renovación sin abortar las demás conexiones", async () => {
    const nuevaExpiracion = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    listarConexionesGmailMock.mockResolvedValue([
      { id: "c-falla", estado: "activa", watchExpiraAt: null },
      { id: "c-ok", estado: "activa", watchExpiraAt: null },
    ]);
    renovarWatchGmailMock
      .mockRejectedValueOnce(new Error("invalid_grant"))
      .mockResolvedValueOnce({ historyId: "1000", expiraAt: nuevaExpiracion });

    const res = await llamarPost();
    const body = (await res.json()) as {
      total: number;
      resultados: Array<{ connection_id: string; renovado: boolean; aviso: string | null }>;
    };

    expect(res.status).toBe(200);
    expect(body.total).toBe(2);
    expect(body.resultados[0]).toEqual({
      connection_id: "c-falla",
      watchExpiraAt: null,
      renovado: false,
      aviso: "invalid_grant",
    });
    expect(body.resultados[1]?.renovado).toBe(true);
    expect(body.resultados[1]?.aviso).toBeNull();
  });

  it("pasa el tenantId correspondiente al correr para otro comercio", async () => {
    tenantActivo = "tenant-2";
    listarConexionesGmailMock.mockResolvedValue([
      { id: "c-t2", estado: "activa", watchExpiraAt: null },
    ]);
    renovarWatchGmailMock.mockResolvedValue({
      historyId: "2000",
      expiraAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    });

    const res = await llamarPost();
    expect(res.status).toBe(200);
    expect(listarConexionesGmailMock).toHaveBeenCalledWith("tenant-2");
    expect(renovarWatchGmailMock).toHaveBeenCalledWith({
      tenantId: "tenant-2",
      connectionId: "c-t2",
    });
  });
});
