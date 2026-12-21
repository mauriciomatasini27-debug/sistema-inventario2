export interface UsoIA {
  readonly tenantId: string;
  readonly mes: string;
  readonly proveedor?: string | undefined;
  readonly modelo?: string | undefined;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly costoCentavos: number;
}

export interface ResumenUsoIA {
  readonly consultas: number;
  readonly tokensEntrada: number;
  readonly tokensSalida: number;
  readonly costoCentavos: number;
}

export interface RegistroUsoIA {
  registrar(uso: UsoIA): Promise<void>;
  usoDelMes(tenantId: string, mes: string): Promise<ResumenUsoIA>;
  usoTotal?(tenantId: string): Promise<ResumenUsoIA>;
}

export class RegistroUsoIAMemoria implements RegistroUsoIA {
  private readonly filas: UsoIA[] = [];

  async registrar(uso: UsoIA): Promise<void> {
    this.filas.push(uso);
  }

  async listarDelMes(tenantId: string, mes: string): Promise<readonly UsoIA[]> {
    return this.filas.filter((f) => f.tenantId === tenantId && f.mes === mes);
  }

  async usoDelMes(tenantId: string, mes: string): Promise<ResumenUsoIA> {
    let consultas = 0;
    let tokensEntrada = 0;
    let tokensSalida = 0;
    let costoCentavos = 0;
    for (const f of this.filas) {
      if (f.tenantId !== tenantId || f.mes !== mes) continue;
      consultas += 1;
      tokensEntrada += f.tokensEntrada;
      tokensSalida += f.tokensSalida;
      costoCentavos += f.costoCentavos;
    }
    return { consultas, tokensEntrada, tokensSalida, costoCentavos };
  }

  async usoTotal(tenantId: string): Promise<ResumenUsoIA> {
    let consultas = 0;
    let tokensEntrada = 0;
    let tokensSalida = 0;
    let costoCentavos = 0;
    for (const f of this.filas) {
      if (f.tenantId !== tenantId) continue;
      consultas += 1;
      tokensEntrada += f.tokensEntrada;
      tokensSalida += f.tokensSalida;
      costoCentavos += f.costoCentavos;
    }
    return { consultas, tokensEntrada, tokensSalida, costoCentavos };
  }
}
