import {
  Money,
  calculateIndividualCompanyCost,
  calculateHourlyCostMetrics,
  type HourlyCostMetricsResult,
} from '@rumo-rh/shared';

export type CompetencyKey = string;
export const DEMO_COMPETENCIES: CompetencyKey[] = ['08/2026', '09/2026', '10/2026'];

export interface SectorInfo {
  id: string;
  code: string;
  name: string;
}

export const SECTORS_LIST: SectorInfo[] = [
  { id: 'sector-usina-uuid', code: 'USINA', name: 'Usina / Concretagem' },
  { id: 'sector-obras-uuid', code: 'OBRAS', name: 'Obras e Execução' },
  { id: 'sector-frota-uuid', code: 'FROTA', name: 'Frota e Manutenção' },
  { id: 'sector-admin-uuid', code: 'ADMINISTRATIVO', name: 'Administrativo e Financeiro' },
  { id: 'sector-diretoria-uuid', code: 'DIRETORIA', name: 'Diretoria Executiva' },
];

export interface DemoEmployeeMonthlyRecord {
  companyCode: string;
  employeeCode: string;
  fullName: string;
  sectorId: string;
  sectorCode: string;
  sectorName: string;
  jobTitle: string;
  competency: CompetencyKey;
  weeklyHours: number;
  monthlyDivisorHours: number;
  isPartialMonth: boolean;
  partialMonthReason?: string;
  baseSalary: string;
  /** Soma das rubricas de Horas Extras (150 HE 50% + 250 Reflexo DSR + HE 100%) */
  horasExtrasTotal: string;
  /** Outros adicionais não classificados como HE */
  outrosAdicionais: string;
  /** Vale-Alimentação / Benefícios */
  valeAlimentacaoBeneficios: string;
  /** Encargos patronais (a confirmar com a contabilidade) */
  encargosPatronais: string;
  /** Vale-Transporte: sempre null até confirmação com a contabilidade */
  valeTransporte: null;
  /** Rubrica 232 (desconto em folha, não entra como custo) */
  descontoVt232: string;
  outrosCustos: string;
  totalCompanyCost: string;
  hasPendingAccountingItems: boolean;
  hourlyMetrics: HourlyCostMetricsResult | null;
}

interface SeedEmp {
  companyCode: string;
  employeeCode: string;
  fullName: string;
  sectorByMonth: Record<CompetencyKey, { sectorCode: string; jobTitle: string }>;
  baseSalary: string;
  he50ByMonth: Record<CompetencyKey, string>;
  dsr250ByMonth: Record<CompetencyKey, string>;
  he100ByMonth: Record<CompetencyKey, string>;
  outrosAdicByMonth: Record<CompetencyKey, string>;
  valeAlimentacao: string;
  encargos: string;
  descontoVt232: string;
  outrosCustos: string;
  partialMonths?: Partial<Record<CompetencyKey, string>>;
}

const RAW_SEEDS: SeedEmp[] = [
  {
    companyCode: 'EMP-01',
    employeeCode: '00101',
    fullName: 'Carlos Eduardo Nogueira (Fictício)',
    sectorByMonth: {
      '08/2026': { sectorCode: 'USINA', jobTitle: 'Operador de Usina Dosadora' },
      '09/2026': { sectorCode: 'USINA', jobTitle: 'Operador de Usina Dosadora' },
      '10/2026': { sectorCode: 'USINA', jobTitle: 'Operador de Usina Dosadora' },
    },
    baseSalary: '4600.00',
    he50ByMonth: { '08/2026': '420.00', '09/2026': '310.00', '10/2026': '510.00' },
    dsr250ByMonth: { '08/2026': '84.00', '09/2026': '95.45', '10/2026': '102.00' },
    he100ByMonth: { '08/2026': '0.00', '09/2026': '167.27', '10/2026': '0.00' },
    outrosAdicByMonth: { '08/2026': '96.00', '09/2026': '84.55', '10/2026': '78.00' },
    valeAlimentacao: '880.00',
    encargos: '1288.00',
    descontoVt232: '180.00',
    outrosCustos: '95.00',
  },
  {
    companyCode: 'EMP-01',
    employeeCode: '00102',
    fullName: 'Marcos Antônio Silveira (Fictício)',
    sectorByMonth: {
      '08/2026': { sectorCode: 'USINA', jobTitle: 'Laboratorista de Concreto' },
      '09/2026': { sectorCode: 'USINA', jobTitle: 'Laboratorista de Concreto' },
      '10/2026': { sectorCode: 'USINA', jobTitle: 'Laboratorista de Concreto' },
    },
    baseSalary: '3850.00',
    he50ByMonth: { '08/2026': '150.00', '09/2026': '0.00', '10/2026': '210.00' },
    dsr250ByMonth: { '08/2026': '30.00', '09/2026': '0.00', '10/2026': '42.00' },
    he100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    outrosAdicByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    valeAlimentacao: '820.00',
    encargos: '1078.00',
    descontoVt232: '154.00',
    outrosCustos: '0.00',
  },
  {
    companyCode: 'EMP-01',
    employeeCode: '00103',
    fullName: 'José Roberto Vasconcelos (Fictício)',
    sectorByMonth: {
      '08/2026': { sectorCode: 'OBRAS', jobTitle: 'Mestre de Obras' },
      '09/2026': { sectorCode: 'OBRAS', jobTitle: 'Mestre de Obras' },
      '10/2026': { sectorCode: 'OBRAS', jobTitle: 'Mestre de Obras' },
    },
    baseSalary: '6200.00',
    he50ByMonth: { '08/2026': '450.00', '09/2026': '520.00', '10/2026': '390.00' },
    dsr250ByMonth: { '08/2026': '135.09', '09/2026': '104.00', '10/2026': '123.09' },
    he100ByMonth: { '08/2026': '225.45', '09/2026': '0.00', '10/2026': '225.45' },
    outrosAdicByMonth: { '08/2026': '64.91', '09/2026': '96.00', '10/2026': '76.91' },
    valeAlimentacao: '940.00',
    encargos: '1736.00',
    descontoVt232: '210.00',
    outrosCustos: '120.00',
  },
  {
    companyCode: 'EMP-01',
    employeeCode: '00104',
    fullName: 'Diego Almeida Prado (Fictício)',
    // Caso histórico: OBRAS em 08-09/2026 -> FROTA em 10/2026
    sectorByMonth: {
      '08/2026': { sectorCode: 'OBRAS', jobTitle: 'Auxiliar de Obras' },
      '09/2026': { sectorCode: 'OBRAS', jobTitle: 'Auxiliar de Obras' },
      '10/2026': { sectorCode: 'FROTA', jobTitle: 'Ajudante de Manutenção' },
    },
    baseSalary: '2950.00',
    he50ByMonth: { '08/2026': '120.00', '09/2026': '150.00', '10/2026': '240.00' },
    dsr250ByMonth: { '08/2026': '24.00', '09/2026': '30.00', '10/2026': '48.00' },
    he100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    outrosAdicByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '62.00' },
    valeAlimentacao: '760.00',
    encargos: '826.00',
    descontoVt232: '140.00',
    outrosCustos: '0.00',
  },
  {
    companyCode: 'EMP-01',
    employeeCode: '00105',
    fullName: 'Rafael Augusto Mendes (Fictício)',
    sectorByMonth: {
      '08/2026': { sectorCode: 'FROTA', jobTitle: 'Motorista de Betoneira' },
      '09/2026': { sectorCode: 'FROTA', jobTitle: 'Motorista de Betoneira' },
      '10/2026': { sectorCode: 'FROTA', jobTitle: 'Motorista de Betoneira' },
    },
    baseSalary: '4100.00',
    he50ByMonth: { '08/2026': '680.00', '09/2026': '740.00', '10/2026': '810.00' },
    dsr250ByMonth: { '08/2026': '173.27', '09/2026': '222.55', '10/2026': '199.27' },
    he100ByMonth: { '08/2026': '186.36', '09/2026': '372.73', '10/2026': '186.36' },
    outrosAdicByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    valeAlimentacao: '860.00',
    encargos: '1148.00',
    descontoVt232: '185.00',
    outrosCustos: '110.00',
  },
  {
    companyCode: 'EMP-01',
    employeeCode: '00106',
    fullName: 'Luciano Pereira Costa (Fictício)',
    sectorByMonth: {
      '08/2026': { sectorCode: 'FROTA', jobTitle: 'Mecânico Diesel' },
      '09/2026': { sectorCode: 'FROTA', jobTitle: 'Mecânico Diesel' },
      '10/2026': { sectorCode: 'FROTA', jobTitle: 'Mecânico Diesel' },
    },
    baseSalary: '4850.00',
    he50ByMonth: { '08/2026': '290.00', '09/2026': '350.00', '10/2026': '210.00' },
    dsr250ByMonth: { '08/2026': '58.00', '09/2026': '70.00', '10/2026': '42.00' },
    he100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    outrosAdicByMonth: { '08/2026': '182.00', '09/2026': '170.00', '10/2026': '198.00' },
    valeAlimentacao: '860.00',
    encargos: '1358.00',
    descontoVt232: '190.00',
    outrosCustos: '80.00',
  },
  {
    companyCode: 'EMP-01',
    employeeCode: '00107',
    fullName: 'Ana Clara Ribeiro (Fictício)',
    sectorByMonth: {
      '08/2026': { sectorCode: 'ADMINISTRATIVO', jobTitle: 'Coordenadora Administrativa/RH' },
      '09/2026': { sectorCode: 'ADMINISTRATIVO', jobTitle: 'Coordenadora Administrativa/RH' },
      '10/2026': { sectorCode: 'ADMINISTRATIVO', jobTitle: 'Coordenadora Administrativa/RH' },
    },
    baseSalary: '6800.00',
    he50ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    dsr250ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    he100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    outrosAdicByMonth: { '08/2026': '0.00', '09/2026': '250.00', '10/2026': '0.00' },
    valeAlimentacao: '950.00',
    encargos: '1904.00',
    descontoVt232: '240.00',
    outrosCustos: '120.00',
  },
  {
    companyCode: 'EMP-01',
    employeeCode: '00108',
    fullName: 'Gabriela Mendes Rocha (Fictício)',
    sectorByMonth: {
      '08/2026': { sectorCode: 'ADMINISTRATIVO', jobTitle: 'Analista Financeira' },
      '09/2026': { sectorCode: 'ADMINISTRATIVO', jobTitle: 'Analista Financeira' },
      '10/2026': { sectorCode: 'ADMINISTRATIVO', jobTitle: 'Analista Financeira' },
    },
    baseSalary: '5100.00',
    he50ByMonth: { '08/2026': '0.00', '09/2026': '140.00', '10/2026': '0.00' },
    dsr250ByMonth: { '08/2026': '0.00', '09/2026': '28.00', '10/2026': '0.00' },
    he100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    outrosAdicByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    valeAlimentacao: '880.00',
    encargos: '1428.00',
    descontoVt232: '204.00',
    outrosCustos: '0.00',
    partialMonths: {
      '09/2026': 'Mês parcial (férias de 15 dias)',
    },
  },
  {
    companyCode: 'EMP-01',
    employeeCode: '00112',
    fullName: 'Sérgio Ricardo Alves (Fictício)',
    sectorByMonth: {
      '08/2026': { sectorCode: 'OBRAS', jobTitle: 'Armador de Estrutura' },
      '09/2026': { sectorCode: 'OBRAS', jobTitle: 'Armador de Estrutura' },
      '10/2026': { sectorCode: 'OBRAS', jobTitle: 'Armador de Estrutura' },
    },
    baseSalary: '3200.00',
    he50ByMonth: { '08/2026': '160.00', '09/2026': '0.00', '10/2026': '110.00' },
    dsr250ByMonth: { '08/2026': '32.00', '09/2026': '0.00', '10/2026': '22.00' },
    he100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    outrosAdicByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    valeAlimentacao: '760.00',
    encargos: '896.00',
    descontoVt232: '150.00',
    outrosCustos: '0.00',
    partialMonths: {
      '09/2026': 'Mês parcial (afastamento por doença INSS)',
      '10/2026': 'Mês parcial (retorno de afastamento)',
    },
  },
  {
    companyCode: 'EMP-01',
    employeeCode: '00109',
    fullName: 'Marcos Vinícius Teixeira (Fictício)',
    sectorByMonth: {
      '08/2026': { sectorCode: 'DIRETORIA', jobTitle: 'Diretor Operacional' },
      '09/2026': { sectorCode: 'DIRETORIA', jobTitle: 'Diretor Operacional' },
      '10/2026': { sectorCode: 'DIRETORIA', jobTitle: 'Diretor Operacional' },
    },
    baseSalary: '12000.00',
    he50ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    dsr250ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    he100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    outrosAdicByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    valeAlimentacao: '0.00',
    encargos: '2400.00',
    descontoVt232: '0.00',
    outrosCustos: '0.00',
  },
];

export function getMonthlyRecords(competency: CompetencyKey): DemoEmployeeMonthlyRecord[] {
  return RAW_SEEDS.map((emp) => {
    const sec = emp.sectorByMonth[competency] ?? {
      sectorCode: 'ADMINISTRATIVO',
      jobTitle: 'A Confirmar',
    };
    const secMeta = SECTORS_LIST.find((s) => s.code === sec.sectorCode) ?? SECTORS_LIST[0]!;

    const he50 = emp.he50ByMonth[competency] ?? '0.00';
    const dsr250 = emp.dsr250ByMonth[competency] ?? '0.00';
    const he100 = emp.he100ByMonth[competency] ?? '0.00';
    const outrosAdic = emp.outrosAdicByMonth[competency] ?? '0.00';

    const horasExtrasTotal = Money.sum([he50, dsr250, he100]).toNumericString();
    const totalAdditions = Money.sum([horasExtrasTotal, outrosAdic]).toNumericString();

    const calc = calculateIndividualCompanyCost({
      baseSalary: emp.baseSalary,
      additions: totalAdditions,
      encargos: emp.encargos,
      benefits: emp.valeAlimentacao,
      transportVoucher: null,
      otherCosts: emp.outrosCustos,
      employeeDiscountsInformative: emp.descontoVt232,
    });

    const partialReason = emp.partialMonths?.[competency];
    const isPartialMonth = Boolean(partialReason);

    // Regra de segurança: em meses parciais NÃO extrapolamos taxa horária
    const hourlyMetrics = isPartialMonth
      ? null
      : calculateHourlyCostMetrics({
          baseSalary: emp.baseSalary,
          totalCompanyCost: calc.totalCompanyCost,
          weeklyHours: 44,
          monthlyDivisorHours: 220,
          overtime50Amount: he50,
          overtime100Amount: he100,
          isPartialMonth: false,
        });

    return {
      companyCode: emp.companyCode,
      employeeCode: emp.employeeCode,
      fullName: emp.fullName,
      sectorId: secMeta.id,
      sectorCode: secMeta.code,
      sectorName: secMeta.name,
      jobTitle: sec.jobTitle,
      competency,
      weeklyHours: 44,
      monthlyDivisorHours: 220,
      isPartialMonth,
      partialMonthReason: partialReason,
      baseSalary: emp.baseSalary,
      horasExtrasTotal,
      outrosAdicionais: outrosAdic,
      valeAlimentacaoBeneficios: emp.valeAlimentacao,
      encargosPatronais: emp.encargos,
      valeTransporte: null,
      descontoVt232: emp.descontoVt232,
      outrosCustos: emp.outrosCustos,
      totalCompanyCost: calc.totalCompanyCost,
      hasPendingAccountingItems: calc.hasPendingAccountingItems,
      hourlyMetrics,
    };
  });
}

export interface PeriodSummary {
  competency: CompetencyKey;
  totalCost: string;
  baseSalaryTotal: string;
  horasExtrasTotal: string;
  valeAlimentacaoTotal: string;
  encargosEOutrosTotal: string;
  horasExtrasSharePct: string;
  headcount: number;
  avgCost: string;
}

export function getPeriodSummary(
  competency: CompetencyKey,
  restrictedSectorId?: string | null
): PeriodSummary {
  let records = getMonthlyRecords(competency);
  if (restrictedSectorId) {
    records = records.filter((r) => r.sectorId === restrictedSectorId);
  }

  const totalCost = Money.sum(records.map((r) => r.totalCompanyCost));
  const baseSalaryTotal = Money.sum(records.map((r) => r.baseSalary));
  const horasExtrasTotal = Money.sum(records.map((r) => r.horasExtrasTotal));
  const valeAlimentacaoTotal = Money.sum(records.map((r) => r.valeAlimentacaoBeneficios));
  const encargosEOutrosTotal = Money.sum(
    records.flatMap((r) => [r.encargosPatronais, r.outrosAdicionais, r.outrosCustos])
  );

  const headcount = records.length;
  const avgCost =
    headcount > 0
      ? (totalCost.toCents() / headcount / 100).toFixed(2)
      : '0.00';

  const hePct =
    totalCost.toCents() > 0
      ? ((horasExtrasTotal.toCents() / totalCost.toCents()) * 100).toFixed(2)
      : '0.00';

  return {
    competency,
    totalCost: totalCost.toNumericString(),
    baseSalaryTotal: baseSalaryTotal.toNumericString(),
    horasExtrasTotal: horasExtrasTotal.toNumericString(),
    valeAlimentacaoTotal: valeAlimentacaoTotal.toNumericString(),
    encargosEOutrosTotal: encargosEOutrosTotal.toNumericString(),
    horasExtrasSharePct: hePct,
    headcount,
    avgCost,
  };
}
