import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import {
  Money,
  calculateIndividualCompanyCost,
  reconcileImportBatch,
  resolveRubricFromCatalog,
  type StagingRowInput,
} from '@rumo-rh/shared';

/**
 * GERADOR DE FICHAS FINANCEIRAS E RELATÓRIOS CONTÁBEIS SINTÉTICOS
 * - 100% Dados Fictícios (Zero dados reais).
 * - Setores realistas de construtora/concreteira:
 *   USINA, OBRAS, FROTA, ADMINISTRATIVO, DIRETORIA.
 * - Chave natural LGPD: empresa_codigo + codigo_funcionario (sem CPF, PIS, CTPS).
 * - Gera relatórios mensais (CSV, XLSX, PDF) E Fichas Financeiras ANUAIS (PDF com
 *   1 página por funcionário, Jan-Dez + 13º Integral + Total, linhas por código de rubrica,
 *   rodapé Total Proventos / Total Descontos / Líquido, sem setor/cargo no PDF).
 */

export interface SyntheticCompetencyReport {
  competency: string;
  year: number;
  month: number;
  sheetType: 'folha_mensal';
  companyName: string;
  accountingNote: string;
  rows: StagingRowInput[];
  declaredGrandTotal: string;
  categoryTotals: {
    baseSalary: string;
    additions: string;
    discountsInformative: string;
    encargos: string;
    benefits: string;
    transportVoucherStatus: string;
    otherCosts: string;
  };
}

export interface AnnualRubricLine {
  rubricCode: string;
  description: string;
  nature: 'provento' | 'desconto' | 'informativa';
  /** 12 meses (Jan..Dez) + 13º Integral (índice 12) */
  months: [
    string, string, string, string, string, string,
    string, string, string, string, string, string,
    string
  ];
  total: string;
  isUnknownRubric?: boolean;
}

export interface AnnualEmployeeSheet {
  companyCode: string;
  employeeCode: string;
  fullName: string;
  specialScenario?: 'admissao_parcial' | 'demissao_parcial' | 'ferias' | 'afastamento_doenca' | 'rubrica_desconhecida';
  scenarioNotes?: string;
  rubricLines: AnnualRubricLine[];
  footer: {
    totalProventos: string;
    totalDescontos: string;
    liquido: string;
  };
}

export interface SyntheticAnnualReport {
  year: number;
  companyCode: string;
  companyName: string;
  employees: AnnualEmployeeSheet[];
}

interface SyntheticEmployeeSeed {
  companyCode: string;
  employeeCode: string;
  fullName: string;
  sectorByMonth: Record<string, { sectorCode: string; jobTitle: string }>;
  bondType: 'clt' | 'pro_labore';
  weeklyHours: number;
  monthlyDivisorHours: number;
  baseSalary: string;
  overtime50ByMonth: Record<string, string>;
  overtime100ByMonth: Record<string, string>;
  otherAdditionsByMonth: Record<string, string>;
  discounts: string;
  encargos: string;
  benefits: string;
  otherCosts: string;
  partialMonths?: Record<string, string>;
}

const SYNTHETIC_EMPLOYEES: SyntheticEmployeeSeed[] = [
  {
    companyCode: 'EMP-01',
    employeeCode: '00101',
    fullName: 'Carlos Eduardo Nogueira (Fictício)',
    sectorByMonth: {
      '08/2026': { sectorCode: 'USINA', jobTitle: 'Operador de Usina Dosadora' },
      '09/2026': { sectorCode: 'USINA', jobTitle: 'Operador de Usina Dosadora' },
      '10/2026': { sectorCode: 'USINA', jobTitle: 'Operador de Usina Dosadora' },
    },
    bondType: 'clt',
    weeklyHours: 44,
    monthlyDivisorHours: 220,
    baseSalary: '4600.00',
    overtime50ByMonth: { '08/2026': '420.00', '09/2026': '310.00', '10/2026': '510.00' },
    overtime100ByMonth: { '08/2026': '0.00', '09/2026': '167.27', '10/2026': '0.00' },
    otherAdditionsByMonth: { '08/2026': '180.00', '09/2026': '180.00', '10/2026': '180.00' },
    discounts: '745.20',
    encargos: '1288.00',
    benefits: '880.00',
    otherCosts: '95.00',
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
    bondType: 'clt',
    weeklyHours: 44,
    monthlyDivisorHours: 220,
    baseSalary: '3850.00',
    overtime50ByMonth: { '08/2026': '150.00', '09/2026': '0.00', '10/2026': '210.00' },
    overtime100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    otherAdditionsByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    discounts: '540.10',
    encargos: '1078.00',
    benefits: '820.00',
    otherCosts: '0.00',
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
    bondType: 'clt',
    weeklyHours: 44,
    monthlyDivisorHours: 220,
    baseSalary: '6200.00',
    overtime50ByMonth: { '08/2026': '450.00', '09/2026': '520.00', '10/2026': '390.00' },
    overtime100ByMonth: { '08/2026': '225.45', '09/2026': '0.00', '10/2026': '225.45' },
    otherAdditionsByMonth: { '08/2026': '200.00', '09/2026': '200.00', '10/2026': '200.00' },
    discounts: '1040.50',
    encargos: '1736.00',
    benefits: '940.00',
    otherCosts: '120.00',
  },
  {
    companyCode: 'EMP-01',
    employeeCode: '00104',
    fullName: 'Diego Almeida Prado (Fictício)',
    // Caso histórico: Em 08 e 09/2026 era de OBRAS, em 10/2026 mudou para FROTA
    sectorByMonth: {
      '08/2026': { sectorCode: 'OBRAS', jobTitle: 'Auxiliar de Obras' },
      '09/2026': { sectorCode: 'OBRAS', jobTitle: 'Auxiliar de Obras' },
      '10/2026': { sectorCode: 'FROTA', jobTitle: 'Ajudante de Manutenção' },
    },
    bondType: 'clt',
    weeklyHours: 44,
    monthlyDivisorHours: 220,
    baseSalary: '2950.00',
    overtime50ByMonth: { '08/2026': '120.00', '09/2026': '150.00', '10/2026': '240.00' },
    overtime100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    otherAdditionsByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '110.00' },
    discounts: '365.40',
    encargos: '826.00',
    benefits: '760.00',
    otherCosts: '0.00',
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
    bondType: 'clt',
    weeklyHours: 44,
    monthlyDivisorHours: 220,
    baseSalary: '4100.00',
    overtime50ByMonth: { '08/2026': '680.00', '09/2026': '740.00', '10/2026': '810.00' },
    overtime100ByMonth: { '08/2026': '186.36', '09/2026': '372.73', '10/2026': '186.36' },
    otherAdditionsByMonth: { '08/2026': '150.00', '09/2026': '150.00', '10/2026': '150.00' },
    discounts: '780.90',
    encargos: '1148.00',
    benefits: '860.00',
    otherCosts: '110.00',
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
    bondType: 'clt',
    weeklyHours: 44,
    monthlyDivisorHours: 220,
    baseSalary: '4850.00',
    overtime50ByMonth: { '08/2026': '290.00', '09/2026': '350.00', '10/2026': '210.00' },
    overtime100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    otherAdditionsByMonth: { '08/2026': '240.00', '09/2026': '240.00', '10/2026': '240.00' },
    discounts: '790.20',
    encargos: '1358.00',
    benefits: '860.00',
    otherCosts: '80.00',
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
    bondType: 'clt',
    weeklyHours: 44,
    monthlyDivisorHours: 220,
    baseSalary: '6800.00',
    overtime50ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    overtime100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    otherAdditionsByMonth: { '08/2026': '0.00', '09/2026': '250.00', '10/2026': '0.00' },
    discounts: '1120.40',
    encargos: '1904.00',
    benefits: '950.00',
    otherCosts: '120.00',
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
    bondType: 'clt',
    weeklyHours: 44,
    monthlyDivisorHours: 220,
    baseSalary: '5100.00',
    overtime50ByMonth: { '08/2026': '0.00', '09/2026': '140.00', '10/2026': '0.00' },
    overtime100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    otherAdditionsByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    discounts: '815.00',
    encargos: '1428.00',
    benefits: '880.00',
    otherCosts: '0.00',
    partialMonths: { '09/2026': 'Férias parciais no mês (15 dias)' },
  },
  {
    companyCode: 'EMP-01',
    employeeCode: '00109',
    fullName: 'Marcos Vinícius Teixeira (Fictício - Sócio)',
    sectorByMonth: {
      '08/2026': { sectorCode: 'DIRETORIA', jobTitle: 'Diretor Operacional (Pró-Labore)' },
      '09/2026': { sectorCode: 'DIRETORIA', jobTitle: 'Diretor Operacional (Pró-Labore)' },
      '10/2026': { sectorCode: 'DIRETORIA', jobTitle: 'Diretor Operacional (Pró-Labore)' },
    },
    bondType: 'pro_labore',
    weeklyHours: 44,
    monthlyDivisorHours: 220,
    baseSalary: '12000.00',
    overtime50ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    overtime100ByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    otherAdditionsByMonth: { '08/2026': '0.00', '09/2026': '0.00', '10/2026': '0.00' },
    discounts: '2450.00',
    encargos: '2400.00',
    benefits: '0.00',
    otherCosts: '0.00',
  },
];

export function buildSyntheticReportForCompetency(
  year: number,
  month: number
): SyntheticCompetencyReport {
  const paddedMonth = String(month).padStart(2, '0');
  const competencyKey = `${paddedMonth}/${year}`;

  const rows: StagingRowInput[] = [];
  const baseList: Money[] = [];
  const addList: Money[] = [];
  const discList: Money[] = [];
  const encList: Money[] = [];
  const benList: Money[] = [];
  const otherList: Money[] = [];
  const totalList: Money[] = [];

  SYNTHETIC_EMPLOYEES.forEach((emp, index) => {
    const sectorInfo = emp.sectorByMonth[competencyKey] ?? {
      sectorCode: 'ADMINISTRATIVO',
      jobTitle: 'A Confirmar',
    };
    const ot50 = emp.overtime50ByMonth[competencyKey] ?? '0.00';
    const ot100 = emp.overtime100ByMonth[competencyKey] ?? '0.00';
    const otherAdd = emp.otherAdditionsByMonth[competencyKey] ?? '0.00';
    const additions = Money.sum([ot50, ot100, otherAdd]).toNumericString();

    const partialReason = emp.partialMonths?.[competencyKey];

    const costResult = calculateIndividualCompanyCost({
      baseSalary: emp.baseSalary,
      additions,
      encargos: emp.encargos,
      benefits: emp.benefits,
      transportVoucher: null, // Vale-transporte nunca inventado
      otherCosts: emp.otherCosts,
      employeeDiscountsInformative: emp.discounts,
    });

    baseList.push(Money.from(emp.baseSalary));
    addList.push(Money.from(additions));
    discList.push(Money.from(emp.discounts));
    encList.push(Money.from(emp.encargos));
    benList.push(Money.from(emp.benefits));
    otherList.push(Money.from(emp.otherCosts));
    totalList.push(Money.from(costResult.totalCompanyCost));

    rows.push({
      sourcePage: 1,
      sourceLineNumber: index + 1,
      companyCode: emp.companyCode,
      employeeCode: emp.employeeCode,
      fullName: emp.fullName,
      sectorCode: sectorInfo.sectorCode,
      jobTitle: sectorInfo.jobTitle,
      bondType: emp.bondType,
      weeklyHours: emp.weeklyHours,
      monthlyDivisorHours: emp.monthlyDivisorHours,
      isPartialMonth: Boolean(partialReason),
      partialMonthReason: partialReason,
      baseSalary: emp.baseSalary,
      additions,
      overtime50Amount: ot50,
      overtime100Amount: ot100,
      discounts: emp.discounts,
      encargos: emp.encargos,
      benefits: emp.benefits,
      transportVoucher: null,
      otherCosts: emp.otherCosts,
      declaredIndividualTotal: costResult.totalCompanyCost,
    });
  });

  const declaredGrandTotal = Money.sum(totalList).toNumericString();

  return {
    competency: competencyKey,
    year,
    month,
    sheetType: 'folha_mensal',
    companyName: 'CONCRETEIRA & CONSTRUTORA MODELO LTDA (DADOS SINTÉTICOS)',
    accountingNote:
      'ATENÇÃO: Vale-Transporte mantido VAZIO [A CONFIRMAR COM A CONTABILIDADE]. Rubrica 232 tratada apenas como desconto.',
    rows,
    declaredGrandTotal,
    categoryTotals: {
      baseSalary: Money.sum(baseList).toNumericString(),
      additions: Money.sum(addList).toNumericString(),
      discountsInformative: Money.sum(discList).toNumericString(),
      encargos: Money.sum(encList).toNumericString(),
      benefits: Money.sum(benList).toNumericString(),
      transportVoucherStatus: 'VAZIO [A CONFIRMAR COM A CONTABILIDADE]',
      otherCosts: Money.sum(otherList).toNumericString(),
    },
  };
}

/**
 * Constrói Ficha Financeira ANUAL (Seção 5.1) com os cenários reais de negócio:
 * 1) Funcionário padrão com rubricas conhecidas
 * 2) Admissão parcial no ano (Jun/2026)
 * 3) Demissão parcial no ano (Set/2026)
 * 4) Férias no ano (Jul/2026)
 * 5) Afastamento por doença (Ago-Set/2026)
 * 6) Rubrica desconhecida (7777) para testar sinalização de revisão humana
 */
export function buildSyntheticAnnualReport(year = 2026): SyntheticAnnualReport {
  function makeMonths(
    activeMask: boolean[],
    monthlyValue: string,
    thirteenthValue = '0.00'
  ): AnnualRubricLine['months'] {
    const arr: string[] = [];
    for (let i = 0; i < 12; i++) {
      arr.push(activeMask[i] ? monthlyValue : '0.00');
    }
    arr.push(thirteenthValue);
    return arr as AnnualRubricLine['months'];
  }

  function buildSheet(
    employeeCode: string,
    fullName: string,
    activeMask: boolean[],
    baseMonthly: string,
    thirteenthBase: string,
    extras: Array<{
      code: string;
      desc: string;
      nature: 'provento' | 'desconto' | 'informativa';
      months: AnnualRubricLine['months'];
      isUnknown?: boolean;
    }>,
    specialScenario?: AnnualEmployeeSheet['specialScenario'],
    scenarioNotes?: string
  ): AnnualEmployeeSheet {
    const lines: AnnualRubricLine[] = [];

    const baseMonths = makeMonths(activeMask, baseMonthly, thirteenthBase);
    lines.push({
      rubricCode: '8781',
      description: 'Salário Base / Mensalista',
      nature: 'provento',
      months: baseMonths,
      total: Money.sum(baseMonths).toNumericString(),
    });

    // Rubrica 232 (Desconto Vale-Transporte — sempre desconto, nunca custo)
    const vtDescMonths = makeMonths(activeMask, '180.00', '0.00');
    lines.push({
      rubricCode: '232',
      description: 'Desconto Vale-Transporte',
      nature: 'desconto',
      months: vtDescMonths,
      total: Money.sum(vtDescMonths).toNumericString(),
    });

    // Rubrica 980 (Adiantamento Salarial) e 981 (Desconto do Adiantamento)
    const adiantMonths = makeMonths(activeMask, '900.00', '0.00');
    lines.push({
      rubricCode: '980',
      description: 'Adiantamento Salarial',
      nature: 'provento',
      months: adiantMonths,
      total: Money.sum(adiantMonths).toNumericString(),
    });
    lines.push({
      rubricCode: '981',
      description: 'Desconto do Adiantamento Salarial',
      nature: 'desconto',
      months: adiantMonths,
      total: Money.sum(adiantMonths).toNumericString(),
    });

    // Rubrica 998 (INSS Retido - Imposto do funcionário)
    const inssMonths = makeMonths(activeMask, '380.00', '380.00');
    lines.push({
      rubricCode: '998',
      description: 'INSS Retido do Empregado',
      nature: 'desconto',
      months: inssMonths,
      total: Money.sum(inssMonths).toNumericString(),
    });

    // Rubrica 996 (Informativa Base/Encargo - fora dos totais)
    const baseFgtsMonths = makeMonths(activeMask, baseMonthly, thirteenthBase);
    lines.push({
      rubricCode: '996',
      description: 'Base / Encargo Informativo',
      nature: 'informativa',
      months: baseFgtsMonths,
      total: Money.sum(baseFgtsMonths).toNumericString(),
    });

    for (const ex of extras) {
      const resolved = resolveRubricFromCatalog(ex.code);
      lines.push({
        rubricCode: ex.code,
        description: ex.desc,
        nature: ex.nature,
        months: ex.months,
        total: Money.sum(ex.months).toNumericString(),
        isUnknownRubric: ex.isUnknown ?? !resolved.found,
      });
    }

    const proventosTotals = lines
      .filter((l) => l.nature === 'provento')
      .map((l) => l.total);
    const descontosTotals = lines
      .filter((l) => l.nature === 'desconto')
      .map((l) => l.total);

    const totalProventos = Money.sum(proventosTotals);
    const totalDescontos = Money.sum(descontosTotals);
    const liquido = totalProventos.minus(totalDescontos);

    return {
      companyCode: 'EMP-01',
      employeeCode,
      fullName,
      specialScenario,
      scenarioNotes,
      rubricLines: lines,
      footer: {
        totalProventos: totalProventos.toNumericString(),
        totalDescontos: totalDescontos.toNumericString(),
        liquido: liquido.toNumericString(),
      },
    };
  }

  const allYear = Array(12).fill(true) as boolean[];
  // Admissão em Junho (meses 0..4 falsos, 5..11 verdadeiros)
  const admittedJun = [false, false, false, false, false, true, true, true, true, true, true, true];
  // Demissão em Setembro (meses 0..8 verdadeiros, 9..11 falsos)
  const terminatedSep = [true, true, true, true, true, true, true, true, true, false, false, false];
  // Afastamento por doença em Ago e Set (meses 7 e 8 falsos)
  const sickLeaveAugSep = [true, true, true, true, true, true, true, false, false, true, true, true];

  const employees: AnnualEmployeeSheet[] = [
    // 1. Funcionário padrão com HE 50% (8870) e HE 100% (8783) e Férias (250)
    buildSheet(
      '00101',
      'Carlos Eduardo Nogueira (Fictício)',
      allYear,
      '4600.00',
      '4600.00',
      [
        {
          code: '150',
          desc: 'Horas Extras 50%',
          nature: 'provento',
          months: ['210.00', '180.00', '320.00', '0.00', '190.00', '250.00', '0.00', '420.00', '310.00', '510.00', '200.00', '150.00', '0.00'],
        },
        {
          code: '250',
          desc: 'Férias / Adicional 1/3 (A Confirmar)',
          nature: 'provento',
          months: ['0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '1533.33', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00'],
        },
      ],
      'ferias',
      'Gozo de férias em Julho/2026 (mês parcial de trabalho).'
    ),
    // 2. Admissão parcial no ano (Junho/2026)
    buildSheet(
      '00110',
      'Thiago Santos Oliveira (Fictício)',
      admittedJun,
      '3200.00',
      '1866.67',
      [
        {
          code: '306',
          desc: 'DSR / Adicional sobre Variáveis (A Confirmar)',
          nature: 'provento',
          months: ['0.00', '0.00', '0.00', '0.00', '0.00', '80.00', '95.00', '110.00', '90.00', '120.00', '100.00', '85.00', '0.00'],
        },
      ],
      'admissao_parcial',
      'Admitido em 01/06/2026 (Jan-Mai zerados, 13º proporcional 7/12).'
    ),
    // 3. Demissão parcial no ano (Setembro/2026)
    buildSheet(
      '00111',
      'Bruno Ferreira Lima (Fictício)',
      terminatedSep,
      '3400.00',
      '2550.00',
      [
        {
          code: '8783',
          desc: 'Horas Extras 100%',
          nature: 'provento',
          months: ['0.00', '154.55', '0.00', '0.00', '309.09', '0.00', '0.00', '154.55', '0.00', '0.00', '0.00', '0.00', '0.00'],
        },
      ],
      'demissao_parcial',
      'Desligado em 30/09/2026 (Out-Dez zerados).'
    ),
    // 4. Afastamento por doença (Ago-Set/2026)
    buildSheet(
      '00112',
      'Sérgio Ricardo Alves (Fictício)',
      sickLeaveAugSep,
      '3900.00',
      '3250.00',
      [],
      'afastamento_doenca',
      'Afastado por doença (INSS) em Agosto e Setembro/2026.'
    ),
    // 5. Rubrica desconhecida (7777) para testar sinalização de revisão humana
    buildSheet(
      '00105',
      'Rafael Augusto Mendes (Fictício)',
      allYear,
      '4100.00',
      '4100.00',
      [
        {
          code: '7777',
          desc: 'Rubrica Desconhecida Não Mapeada (Teste)',
          nature: 'provento',
          months: ['0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '0.00', '350.00', '0.00', '0.00', '0.00'],
          isUnknown: true,
        },
      ],
      'rubrica_desconhecida',
      'Contém código de rubrica 7777 ausente no catálogo provisório.'
    ),
  ];

  return {
    year,
    companyCode: 'EMP-01',
    companyName: 'CONCRETEIRA & CONSTRUTORA MODELO LTDA (DADOS SINTÉTICOS)',
    employees,
  };
}

export async function exportAnnualReportToPDF(
  annualReport: SyntheticAnnualReport,
  filePath: string
): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 24 });
    const chunks: Buffer[] = [];

    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', async () => {
      try {
        await fs.writeFile(filePath, Buffer.concat(chunks));
        resolve();
      } catch (err) {
        reject(err);
      }
    });

    annualReport.employees.forEach((emp, idx) => {
      if (idx > 0) doc.addPage();

      // Cabeçalho fiel à Seção 5.1: Empresa: <cod> - <nome>, Empregado: <cod> - <nome>, SEM setor e SEM cargo no PDF
      doc.fontSize(12).text(`Empresa: ${emp.companyCode} - ${annualReport.companyName}`);
      doc
        .fontSize(9)
        .text(
          `FICHA FINANCEIRA ANUAL ${annualReport.year} | Empregado: ${emp.employeeCode} - ${emp.fullName}`
        );
      if (emp.scenarioNotes) {
        doc.fontSize(7.5).fillColor('#555555').text(`Nota Sintética: ${emp.scenarioNotes}`);
      }
      doc.fillColor('#000000').moveDown(0.6);

      const headerCols =
        'RUBR | DESCRIÇÃO                 | Janeiro | Fevereiro | Março | Abril | Maio | Junho | Julho | Agosto | Setembro | Outubro | Novembro | Dezembro | 13 Integral | Total';
      doc.fontSize(6).text(headerCols);
      doc.moveTo(24, doc.y + 2).lineTo(815, doc.y + 2).stroke();
      doc.moveDown(0.4);

      for (const line of emp.rubricLines) {
        const desc = line.description.slice(0, 24).padEnd(24, ' ');
        const cols = line.months.map((m) => m.padStart(7, ' ')).join(' | ');
        const tag = line.isUnknownRubric ? ' [DESCONHECIDA]' : '';
        doc.text(`${line.rubricCode.padEnd(4, ' ')} | ${desc} | ${cols} | ${line.total.padStart(8, ' ')}${tag}`);
      }

      doc.moveDown(0.5);
      doc.moveTo(24, doc.y).lineTo(815, doc.y).stroke();
      doc.moveDown(0.4);
      doc
        .fontSize(8.5)
        .text(
          `RODAPÉ FICHA ANUAL — Total Proventos: R$ ${emp.footer.totalProventos}   |   Total Descontos: R$ ${emp.footer.totalDescontos}   |   Líquido: R$ ${emp.footer.liquido}`
        );
    });

    doc.end();
  });

  const buf = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function exportSyntheticReportToCSV(
  report: SyntheticCompetencyReport,
  filePath: string
): Promise<string> {
  const header = [
    'COMPETENCIA',
    'LINHA',
    'EMPRESA_CODIGO',
    'CODIGO_FUNCIONARIO',
    'NOME_FUNCIONARIO',
    'SETOR',
    'CARGO',
    'VINCULO',
    'JORNADA_DIVISOR',
    'SALARIO_BASE',
    'ADICIONAIS',
    'DESCONTOS_INFORMATIVO',
    'ENCARGOS_PATRONAIS',
    'BENEFICIOS',
    'VALE_TRANSPORTE_A_CONFIRMAR',
    'OUTROS_CUSTOS',
    'TOTAL_INDIVIDUAL_EMPRESA',
  ].join(';');

  const lines = report.rows.map((r) =>
    [
      report.competency,
      r.sourceLineNumber,
      r.companyCode,
      r.employeeCode,
      r.fullName,
      r.sectorCode,
      r.jobTitle,
      r.bondType,
      `${r.weeklyHours}h/${r.monthlyDivisorHours}h`,
      r.baseSalary,
      r.additions,
      r.discounts,
      r.encargos,
      r.benefits,
      r.transportVoucher ?? 'A_CONFIRMAR_CONTABILIDADE',
      r.otherCosts,
      r.declaredIndividualTotal,
    ].join(';')
  );

  const footer = `TOTAL_GERAL_DECLARADO;;;;;;;;;;;;;;;;${report.declaredGrandTotal}`;
  const content = [header, ...lines, footer].join('\n');

  await fs.writeFile(filePath, content, 'utf-8');
  const buf = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function exportSyntheticReportToXLSX(
  report: SyntheticCompetencyReport,
  filePath: string,
  introduceDeliberateDiffCents = 0
): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Rumo RH Synthetic Generator';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(`Folha_${report.month}_${report.year}`);

  sheet.addRow([report.companyName]);
  sheet.addRow([`RELATÓRIO ANALÍTICO DE CUSTOS DE PESSOAL — COMPETÊNCIA ${report.competency}`]);
  sheet.addRow([report.accountingNote]);
  sheet.addRow([]);

  sheet.addRow([
    'Linha',
    'Empresa',
    'Código Funcionário',
    'Nome do Funcionário',
    'Setor',
    'Cargo',
    'Vínculo',
    'Divisor Jornada',
    'Salário Base (R$)',
    'Adicionais (R$)',
    'Descontos Folha [Info] (R$)',
    'Encargos (R$)',
    'Benefícios (R$)',
    'Vale-Transporte (R$)',
    'Outros Custos (R$)',
    'Total Individual (R$)',
  ]);

  for (const r of report.rows) {
    sheet.addRow([
      r.sourceLineNumber,
      r.companyCode,
      r.employeeCode,
      r.fullName,
      r.sectorCode,
      r.jobTitle,
      r.bondType.toUpperCase(),
      r.monthlyDivisorHours,
      Number(r.baseSalary),
      Number(r.additions),
      Number(r.discounts),
      Number(r.encargos),
      Number(r.benefits),
      r.transportVoucher === null ? 'A CONFIRMAR COM A CONTABILIDADE' : Number(r.transportVoucher),
      Number(r.otherCosts),
      Number(r.declaredIndividualTotal),
    ]);
  }

  const declaredTotalMoney =
    introduceDeliberateDiffCents === 0
      ? Money.from(report.declaredGrandTotal)
      : Money.from(report.declaredGrandTotal).plus(
          (introduceDeliberateDiffCents / 100).toFixed(2)
        );

  sheet.addRow([]);
  sheet.addRow([
    'TOTAL GERAL DECLARADO',
    '',
    '',
    '',
    '',
    '',
    '',
    '',
    Number(report.categoryTotals.baseSalary),
    Number(report.categoryTotals.additions),
    Number(report.categoryTotals.discountsInformative),
    Number(report.categoryTotals.encargos),
    Number(report.categoryTotals.benefits),
    'A CONFIRMAR',
    Number(report.categoryTotals.otherCosts),
    Number(declaredTotalMoney.toNumericString()),
  ]);

  await workbook.xlsx.writeFile(filePath);
  const buf = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function exportSyntheticReportToPDF(
  report: SyntheticCompetencyReport,
  filePath: string
): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 30 });
    const chunks: Buffer[] = [];

    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', async () => {
      try {
        await fs.writeFile(filePath, Buffer.concat(chunks));
        resolve();
      } catch (err) {
        reject(err);
      }
    });

    doc.fontSize(13).text(report.companyName, { align: 'left' });
    doc
      .fontSize(10)
      .text(
        `RELATÓRIO MENSAL DE CUSTOS — COMPETÊNCIA: ${report.competency} | TIPO: ${report.sheetType.toUpperCase()}`
      );
    doc.fontSize(8).fillColor('#666666').text(report.accountingNote);
    doc.moveDown(0.8);

    doc.fillColor('#000000').fontSize(7.5);
    doc.text(
      'LIN | EMP | COD | FUNCIONARIO | SETOR | CARGO | SAL.BASE | ADIC. | DESC.(INFO) | ENCARGOS | BENEF. | VALE-TRANSP. | OUTROS | TOTAL INDIV.'
    );
    doc.moveTo(30, doc.y + 2).lineTo(810, doc.y + 2).stroke();
    doc.moveDown(0.4);

    for (const r of report.rows) {
      const vtText = r.transportVoucher ?? '[A CONFIRMAR]';
      const line = `${String(r.sourceLineNumber).padStart(2, '0')} | ${r.companyCode} | ${r.employeeCode} | ${r.fullName.slice(0, 22).padEnd(22, ' ')} | ${r.sectorCode.padEnd(14, ' ')} | ${r.jobTitle.slice(0, 16).padEnd(16, ' ')} | R$ ${r.baseSalary} | R$ ${r.additions} | R$ ${r.discounts} | R$ ${r.encargos} | R$ ${r.benefits} | ${vtText} | R$ ${r.otherCosts} | R$ ${r.declaredIndividualTotal}`;
      doc.text(line);
    }

    doc.moveDown(0.6);
    doc.moveTo(30, doc.y).lineTo(810, doc.y).stroke();
    doc.moveDown(0.4);
    doc
      .fontSize(9)
      .text(
        `RESUMO DO RODAPÉ — TOTAL GERAL DECLARADO DA COMPETÊNCIA ${report.competency}: R$ ${report.declaredGrandTotal} (Vale-Transporte: VAZIO / A CONFIRMAR COM A CONTABILIDADE)`
      );

    doc.end();
  });

  const buf = await fs.readFile(filePath);
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function generateAllSyntheticDatasets(outputDir: string) {
  await fs.mkdir(outputDir, { recursive: true });

  const periods: Array<{ year: number; month: number }> = [
    { year: 2026, month: 8 },
    { year: 2026, month: 9 },
    { year: 2026, month: 10 },
  ];

  const manifest: Array<{
    competency: string;
    declaredGrandTotal: string;
    reconciled: boolean;
    files: { format: string; filename: string; sha256: string }[];
  }> = [];

  for (const p of periods) {
    const report = buildSyntheticReportForCompetency(p.year, p.month);
    const reconciliation = reconcileImportBatch(report.rows, report.declaredGrandTotal);

    const slug = `${p.year}_${String(p.month).padStart(2, '0')}`;
    const jsonFile = path.join(outputDir, `ficha_financeira_${slug}.json`);
    const csvFile = path.join(outputDir, `ficha_financeira_${slug}.csv`);
    const xlsxFile = path.join(outputDir, `ficha_financeira_${slug}.xlsx`);
    const pdfFile = path.join(outputDir, `ficha_financeira_${slug}.pdf`);

    await fs.writeFile(jsonFile, JSON.stringify(report, null, 2), 'utf-8');
    const csvHash = await exportSyntheticReportToCSV(report, csvFile);
    const xlsxHash = await exportSyntheticReportToXLSX(report, xlsxFile);
    const pdfHash = await exportSyntheticReportToPDF(report, pdfFile);

    manifest.push({
      competency: report.competency,
      declaredGrandTotal: report.declaredGrandTotal,
      reconciled: reconciliation.canConfirm,
      files: [
        { format: 'csv', filename: path.basename(csvFile), sha256: csvHash },
        { format: 'xlsx', filename: path.basename(xlsxFile), sha256: xlsxHash },
        { format: 'pdf', filename: path.basename(pdfFile), sha256: pdfHash },
      ],
    });
  }

  // Gera também a Ficha Financeira ANUAL (Seção 5.1) em PDF e JSON
  const annualReport = buildSyntheticAnnualReport(2026);
  const annualJsonFile = path.join(outputDir, 'ficha_financeira_anual_2026.json');
  const annualPdfFile = path.join(outputDir, 'ficha_financeira_anual_2026.pdf');
  await fs.writeFile(annualJsonFile, JSON.stringify(annualReport, null, 2), 'utf-8');
  const annualPdfHash = await exportAnnualReportToPDF(annualReport, annualPdfFile);

  const octReport = buildSyntheticReportForCompetency(2026, 10);
  const brokenXlsxFile = path.join(
    outputDir,
    'ficha_financeira_2026_10_ERRO_RECONCILIACAO_TESTE.xlsx'
  );
  const brokenHash = await exportSyntheticReportToXLSX(octReport, brokenXlsxFile, 1000);

  await fs.writeFile(
    path.join(outputDir, 'manifest.json'),
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        periods: manifest,
        annualReport: {
          year: annualReport.year,
          employeesCount: annualReport.employees.length,
          pdfFilename: path.basename(annualPdfFile),
          pdfSha256: annualPdfHash,
        },
        brokenTestFileHash: brokenHash,
      },
      null,
      2
    ),
    'utf-8'
  );

  return {
    outputDir,
    periods: manifest,
    annualReport: {
      year: annualReport.year,
      employeesCount: annualReport.employees.length,
      pdfFilename: path.basename(annualPdfFile),
      pdfSha256: annualPdfHash,
    },
    brokenTestFileHash: brokenHash,
  };
}

if (process.argv[1]?.endsWith('generate.ts')) {
  const targetDir = path.resolve(process.cwd(), 'db/synthetic-generator/output');
  generateAllSyntheticDatasets(targetDir)
    .then((res) => {
      console.log('=== GERADOR DE FICHAS FINANCEIRAS SINTÉTICAS CONCLUÍDO ===');
      console.log(JSON.stringify(res, null, 2));
    })
    .catch((err) => {
      console.error('Erro ao gerar relatórios sintéticos:', err);
      process.exit(1);
    });
}
