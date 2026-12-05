import Decimal from 'decimal.js';

/**
 * Configuração global determinística para cálculos monetários no Rumo RH.
 * - Precisão de 20 dígitos significativos.
 * - Arredondamento ROUND_HALF_UP (padrão contábil/financeiro brasileiro comum - a confirmar se ABNT ROUND_HALF_EVEN).
 * - NUNCA utiliza float nativo em somas ou rateios.
 */
Decimal.set({
  precision: 20,
  rounding: Decimal.ROUND_HALF_UP,
});

export type MoneyString = string; // Ex: "3450.75"

export class Money {
  private readonly value: Decimal;

  private constructor(val: Decimal) {
    this.value = val.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  }

  public static from(amount: string | number | Decimal): Money {
    if (typeof amount === 'number' && !Number.isFinite(amount)) {
      throw new Error('VALOR_MONETARIO_INVALIDO: Numero nao finito.');
    }
    return new Money(new Decimal(amount));
  }

  public static zero(): Money {
    return new Money(new Decimal(0));
  }

  public static sum(values: ReadonlyArray<Money | string | number>): Money {
    let acc = new Decimal(0);
    for (const item of values) {
      const dec = item instanceof Money ? item.value : new Decimal(item);
      acc = acc.plus(dec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
    }
    return new Money(acc);
  }

  public plus(other: Money | string | number): Money {
    const rhs = other instanceof Money ? other.value : new Decimal(other);
    return new Money(this.value.plus(rhs));
  }

  public minus(other: Money | string | number): Money {
    const rhs = other instanceof Money ? other.value : new Decimal(other);
    return new Money(this.value.minus(rhs));
  }

  public equals(other: Money | string | number): boolean {
    const rhs = other instanceof Money ? other : Money.from(other);
    return this.value.equals(rhs.value);
  }

  public isNegative(): boolean {
    return this.value.isNegative();
  }

  public isZero(): boolean {
    return this.value.isZero();
  }

  /**
   * Retorna string exata com 2 casas decimais para gravar em colunas NUMERIC(14,2) do PostgreSQL.
   */
  public toNumericString(): MoneyString {
    return this.value.toFixed(2);
  }

  /**
   * Retorna valor em centavos inteiros (ex: R$ 10,55 -> 1055).
   */
  public toCents(): number {
    return this.value.times(100).toDecimalPlaces(0).toNumber();
  }

  /**
   * Formata em moeda brasileira (R$ 1.234,56) para exibição na UI e relatórios.
   */
  public formatBRL(): string {
    const num = this.value.toNumber();
    return new Intl.NumberFormat('pt-BR', {
      style: 'currency',
      currency: 'BRL',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(num);
  }
}

export interface IndividualCostInput {
  baseSalary: MoneyString | number;
  additions: MoneyString | number;
  encargos: MoneyString | number;
  benefits: MoneyString | number;
  /**
   * Vale-transporte: DEVE permanecer null ("A confirmar com a contabilidade")
   * enquanto a regra de desconto de 6% vs valor bruto não for formalizada.
   * Nunca inventamos valor para este campo.
   */
  transportVoucher: MoneyString | number | null;
  otherCosts: MoneyString | number;
  /**
   * Descontos retidos do empregado (ex: INSS/IRRF retidos) são informativos
   * e não somam acima do salário bruto no custo da empresa (a confirmar com a contabilidade).
   */
  employeeDiscountsInformative: MoneyString | number;
}

export interface IndividualCostResult {
  totalCompanyCost: MoneyString;
  hasPendingAccountingItems: boolean;
  pendingNotes: string[];
}

/**
 * Fonte Única de Totais (Single Source of Truth) para o cálculo de custo individual.
 * Usada no parser de staging, no dashboard e nas exportações PDF/Excel.
 */
export function calculateIndividualCompanyCost(input: IndividualCostInput): IndividualCostResult {
  const pendingNotes: string[] = [];
  let hasPending = false;

  const base = Money.from(input.baseSalary);
  const additions = Money.from(input.additions);
  const encargos = Money.from(input.encargos);
  const benefits = Money.from(input.benefits);
  const otherCosts = Money.from(input.otherCosts);

  if (base.isNegative() || additions.isNegative() || encargos.isNegative() || benefits.isNegative() || otherCosts.isNegative()) {
    throw new Error('ERRO_CALCULO_CUSTO: Componentes de custo nao podem ser negativos.');
  }

  let transportVoucherMoney = Money.zero();
  if (input.transportVoucher === null || input.transportVoucher === undefined) {
    hasPending = true;
    pendingNotes.push('Vale-Transporte vazio/sinalizado: regra contábil a confirmar com a contabilidade.');
  } else {
    transportVoucherMoney = Money.from(input.transportVoucher);
    if (transportVoucherMoney.isNegative()) {
      throw new Error('ERRO_CALCULO_CUSTO: Vale-transporte nao pode ser negativo.');
    }
  }

  const total = Money.sum([
    base,
    additions,
    encargos,
    benefits,
    transportVoucherMoney,
    otherCosts,
  ]);

  return {
    totalCompanyCost: total.toNumericString(),
    hasPendingAccountingItems: hasPending,
    pendingNotes,
  };
}

export interface HourlyCostInput {
  baseSalary: MoneyString | number;
  totalCompanyCost: MoneyString | number;
  /** Jornada semanal contratual (padrão 44h) */
  weeklyHours?: number;
  /** Divisor mensal configurável (padrão 220h) */
  monthlyDivisorHours?: number;
  /** Valor pago em rubrica de Hora Extra 50% (ex: 8870), se houver */
  overtime50Amount?: MoneyString | number;
  /** Valor pago em rubrica de Hora Extra 100% (ex: 8783), se houver */
  overtime100Amount?: MoneyString | number;
  /** Indica mês parcial (admissão, demissão, férias ou afastamento no mês) */
  isPartialMonth?: boolean;
  partialMonthReason?: string;
}

export interface HourlyCostMetricsResult {
  weeklyHours: number;
  monthlyDivisorHours: number;
  /** Valor da hora normal (Salário Base / Divisor) */
  hourlyRateEstimated: MoneyString;
  /** Custo total por hora para a empresa (Custo Total / Divisor) */
  costPerHourEstimated: MoneyString;
  /** Quantidade estimada de horas extras 50% (quando houver valor) */
  overtime50HoursEstimated: string | null;
  /** Quantidade estimada de horas extras 100% (quando houver valor) */
  overtime100HoursEstimated: string | null;
  /** Rótulo explícito obrigatório indicando tratar-se de estimativa */
  estimationLabel: 'estimado' | 'estimado (mês parcial)';
  isPartialMonth: boolean;
  partialMonthWarning?: string;
}

/**
 * Calcula valor da hora normal, custo por hora estimado e horas extras estimadas (50% e 100%)
 * com aritmética decimal exata, mantendo o rótulo "estimado" e sinalizando meses parciais.
 */
export function calculateHourlyCostMetrics(input: HourlyCostInput): HourlyCostMetricsResult {
  const weeklyHours = input.weeklyHours ?? 44;
  const monthlyDivisorHours = input.monthlyDivisorHours ?? 220;

  if (weeklyHours <= 0 || monthlyDivisorHours <= 0) {
    throw new Error('JORNADA_INVALIDA: Jornada semanal e divisor mensal devem ser maiores que zero.');
  }

  const baseDec = new Decimal(input.baseSalary);
  const totalCostDec = new Decimal(input.totalCompanyCost);
  const divisorDec = new Decimal(monthlyDivisorHours);

  if (baseDec.isNegative() || totalCostDec.isNegative()) {
    throw new Error('ERRO_CALCULO_HORA: Salario base e custo total nao podem ser negativos.');
  }

  const hourlyRateDec = baseDec.div(divisorDec);
  const costPerHourDec = totalCostDec.div(divisorDec);

  let overtime50HoursEstimated: string | null = null;
  if (input.overtime50Amount !== undefined) {
    const ot50Dec = new Decimal(input.overtime50Amount);
    if (ot50Dec.isNegative()) {
      throw new Error('ERRO_CALCULO_HORA: Valor de hora extra 50% nao pode ser negativo.');
    }
    if (ot50Dec.gt(0) && hourlyRateDec.gt(0)) {
      const rate50 = hourlyRateDec.times(1.5);
      overtime50HoursEstimated = ot50Dec.div(rate50).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
    } else if (ot50Dec.isZero()) {
      overtime50HoursEstimated = '0.00';
    }
  }

  let overtime100HoursEstimated: string | null = null;
  if (input.overtime100Amount !== undefined) {
    const ot100Dec = new Decimal(input.overtime100Amount);
    if (ot100Dec.isNegative()) {
      throw new Error('ERRO_CALCULO_HORA: Valor de hora extra 100% nao pode ser negativo.');
    }
    if (ot100Dec.gt(0) && hourlyRateDec.gt(0)) {
      const rate100 = hourlyRateDec.times(2.0);
      overtime100HoursEstimated = ot100Dec.div(rate100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
    } else if (ot100Dec.isZero()) {
      overtime100HoursEstimated = '0.00';
    }
  }

  const isPartialMonth = Boolean(input.isPartialMonth);

  return {
    weeklyHours,
    monthlyDivisorHours,
    hourlyRateEstimated: hourlyRateDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    costPerHourEstimated: costPerHourDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    overtime50HoursEstimated,
    overtime100HoursEstimated,
    estimationLabel: isPartialMonth ? 'estimado (mês parcial)' : 'estimado',
    isPartialMonth,
    partialMonthWarning: isPartialMonth
      ? `Mês parcial sinalizado (${input.partialMonthReason ?? 'admissão/demissão/férias/afastamento'}): custo/hora calculado sobre divisor integral de ${monthlyDivisorHours}h é meramente estimado.`
      : undefined,
  };
}
