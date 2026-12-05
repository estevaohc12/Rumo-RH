import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import type pg from 'pg';
import {
  Money,
  sanitizeSpreadsheetCell,
  type AggregatedMetricsResult,
} from '@rumo-rh/shared';
import { withRlsSession, type DbSessionContext } from '../../infra/db/pool.js';
import { buildImmutableAuditRecord } from '../audit/audit-service.js';
import {
  queryAggregatedDashboard,
  queryFilteredIndividualCosts,
  type AnalyticsFilterInput,
  type IndividualCostRowDTO,
} from './analytics-service.js';

export type ReportType =
  | 'individual'
  | 'geral'
  | 'setor'
  | 'categoria'
  | 'comparacao_mensal'
  | 'historico_evolucao'
  | 'custo_hora';

export type ExportFormat = 'pdf' | 'xlsx';

export interface ExportReportParams {
  pool: pg.Pool;
  hmacSecret: string;
  session: DbSessionContext;
  actorEmail: string;
  actorIp: string;
  reportType: ReportType;
  format: ExportFormat;
  filters: AnalyticsFilterInput;
}

const REPORT_TITLES: Record<ReportType, string> = {
  individual: 'Relatório Analítico de Custos Individuais',
  geral: 'Relatório Geral Consolidado de Custos com Pessoal',
  setor: 'Relatório de Custos por Setor',
  categoria: 'Relatório de Distribuição por Categoria de Custo',
  comparacao_mensal: 'Relatório de Comparação Mensal de Custos',
  historico_evolucao: 'Relatório de Histórico e Evolução de Custos',
  custo_hora: 'Relatório de Custo por Hora (Valores Estimados)',
};

function formatBrTimestamp(date: Date): string {
  return new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'medium',
    timeZone: 'America/Sao_Paulo',
  }).format(date);
}

export async function buildExcelReportBuffer(params: {
  title: string;
  periodLabel: string;
  criteriaLabel: string;
  generatedBy: string;
  generatedAtLabel: string;
  individualRows?: IndividualCostRowDTO[];
  metrics?: AggregatedMetricsResult;
  sectorRows?: Array<{
    sectorCode: string;
    sectorName: string;
    headcount: number;
    totalCost: string;
    avgCostPerEmployee: string;
  }>;
}): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Rumo RH';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Relatório');

  // Metadados obrigatórios sanitizados contra Formula Injection
  sheet.addRow([sanitizeSpreadsheetCell(params.title)]);
  sheet.addRow([`Período: ${sanitizeSpreadsheetCell(params.periodLabel)}`]);
  sheet.addRow([`Critérios/Filtros: ${sanitizeSpreadsheetCell(params.criteriaLabel)}`]);
  sheet.addRow([`Gerado por: ${sanitizeSpreadsheetCell(params.generatedBy)}`]);
  sheet.addRow([`Data/Hora de Emissão: ${sanitizeSpreadsheetCell(params.generatedAtLabel)}`]);
  sheet.addRow([
    'Aviso Contábil: Valores horários são ESTIMADOS. Vale-Transporte mantido VAZIO (A confirmar com a contabilidade; rubrica 232 é desconto).',
  ]);
  sheet.addRow([]);

  if (params.individualRows) {
    sheet.addRow([
      'Empresa',
      'Código',
      'Nome do Funcionário',
      'Setor',
      'Cargo',
      'Salário Base (R$)',
      'Horas Extras (R$)',
      'Custo/Hora Estimado (R$)',
      'Mês Parcial?',
      'Custo Total (R$)',
    ]);

    for (const r of params.individualRows) {
      sheet.addRow([
        sanitizeSpreadsheetCell(r.companyCode),
        sanitizeSpreadsheetCell(r.employeeCode),
        sanitizeSpreadsheetCell(r.fullName),
        sanitizeSpreadsheetCell(r.sectorCode),
        sanitizeSpreadsheetCell(r.jobTitle),
        Number(r.baseSalary),
        Number(r.horasExtrasTotal),
        r.isPartialMonth || !r.costPerHourEstimated
          ? sanitizeSpreadsheetCell('Não extrapolado (mês parcial)')
          : Number(r.costPerHourEstimated),
        sanitizeSpreadsheetCell(r.isPartialMonth ? `Sim (${r.partialMonthReason ?? 'parcial'})` : 'Não'),
        Number(r.totalCompanyCost),
      ]);
    }

    if (params.metrics) {
      sheet.addRow([]);
      sheet.addRow([
        'TOTAL GERAL (FONTE ÚNICA)',
        '',
        `Colaboradores: ${params.metrics.headcount}`,
        '',
        '',
        '',
        Number(params.metrics.horasExtrasTotal),
        params.metrics.avgCostPerHourEstimated
          ? Number(params.metrics.avgCostPerHourEstimated)
          : '',
        '',
        Number(params.metrics.totalCompanyCost),
      ]);
    }
  } else if (params.sectorRows) {
    sheet.addRow(['Setor', 'Nome do Setor', 'Funcionários', 'Custo Médio (R$)', 'Custo Total (R$)']);
    for (const s of params.sectorRows) {
      sheet.addRow([
        sanitizeSpreadsheetCell(s.sectorCode),
        sanitizeSpreadsheetCell(s.sectorName),
        s.headcount,
        Number(s.avgCostPerEmployee),
        Number(s.totalCost),
      ]);
    }
  }

  const arrayBuffer = await workbook.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function buildPdfReportBuffer(params: {
  title: string;
  periodLabel: string;
  criteriaLabel: string;
  generatedBy: string;
  generatedAtLabel: string;
  individualRows?: IndividualCostRowDTO[];
  metrics?: AggregatedMetricsResult;
  sectorRows?: Array<{
    sectorCode: string;
    sectorName: string;
    headcount: number;
    totalCost: string;
    avgCostPerEmployee: string;
  }>;
}): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 28 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    doc.fontSize(13).text(params.title);
    doc.fontSize(9).text(`Período: ${params.periodLabel} | Critérios: ${params.criteriaLabel}`);
    doc.fontSize(8.5).text(`Emitido por: ${params.generatedBy} em ${params.generatedAtLabel}`);
    doc
      .fontSize(8)
      .fillColor('#555555')
      .text(
        'AVISO: Custos horários são ESTIMADOS. Vale-Transporte vazio (A confirmar com a contabilidade; rubrica 232 é desconto).'
      );
    doc.fillColor('#000000').moveDown(0.7);

    if (params.individualRows) {
      doc.fontSize(8).text('EMP:COD | FUNCIONÁRIO | SETOR | CARGO | SAL.BASE | H.EXTRAS | CUSTO/H (EST.) | CUSTO TOTAL');
      doc.moveTo(28, doc.y + 2).lineTo(810, doc.y + 2).stroke();
      doc.moveDown(0.4);

      for (const r of params.individualRows) {
        const hourlyText =
          r.isPartialMonth || !r.costPerHourEstimated
            ? '[Mês Parcial]'
            : `${Money.from(r.costPerHourEstimated).formatBRL()}/h (est.)`;
        doc.text(
          `${r.companyCode}:${r.employeeCode} | ${r.fullName.slice(0, 26)} | ${r.sectorCode} | ${r.jobTitle.slice(0, 18)} | ${Money.from(r.baseSalary).formatBRL()} | ${Money.from(r.horasExtrasTotal).formatBRL()} | ${hourlyText} | ${Money.from(r.totalCompanyCost).formatBRL()}`
        );
      }

      if (params.metrics) {
        doc.moveDown(0.5);
        doc
          .fontSize(9)
          .text(
            `TOTAL GERAL: ${Money.from(params.metrics.totalCompanyCost).formatBRL()} | Headcount: ${params.metrics.headcount} | Part. Horas Extras: ${params.metrics.horasExtrasSharePct}%`
          );
      }
    } else if (params.sectorRows) {
      doc.fontSize(8.5).text('SETOR | NOME | FUNCIONÁRIOS | CUSTO MÉDIO | CUSTO TOTAL');
      doc.moveTo(28, doc.y + 2).lineTo(810, doc.y + 2).stroke();
      doc.moveDown(0.4);
      for (const s of params.sectorRows) {
        doc.text(
          `${s.sectorCode} | ${s.sectorName} | ${s.headcount} | ${Money.from(s.avgCostPerEmployee).formatBRL()} | ${Money.from(s.totalCost).formatBRL()}`
        );
      }
    }

    doc.end();
  });
}

export function isIndividualReportType(reportType: ReportType): boolean {
  return reportType === 'individual' || reportType === 'custo_hora';
}

export async function exportAuditedReport(params: ExportReportParams): Promise<{
  buffer: Buffer;
  contentType: string;
  filename: string;
}> {
  const periodLabel = `${String(params.filters.month).padStart(2, '0')}/${params.filters.year}`;
  const title = REPORT_TITLES[params.reportType];
  const generatedAtLabel = formatBrTimestamp(new Date());

  // Critérios exibidos no documento (sem expor valores sensíveis desnecessários em logs)
  const criteriaParts: string[] = [];
  if (params.filters.sectorCode) criteriaParts.push(`Setor=${params.filters.sectorCode}`);
  if (params.filters.categoryCode) criteriaParts.push(`Categoria=${params.filters.categoryCode}`);
  if (params.filters.jobTitle) criteriaParts.push(`Cargo=${params.filters.jobTitle}`);
  if (params.filters.minTotalCost || params.filters.maxTotalCost) criteriaParts.push('Faixa de valor aplicada');
  if (params.filters.q) criteriaParts.push('Busca nominal/código aplicada');
  const criteriaLabel = criteriaParts.length > 0 ? criteriaParts.join('; ') : 'Sem filtros adicionais';

  let buffer: Buffer;

  if (params.session.role === 'consulta_restrita') {
    const dash = await queryAggregatedDashboard(
      params.pool,
      params.session,
      params.filters.year,
      params.filters.month
    );
    buffer =
      params.format === 'xlsx'
        ? await buildExcelReportBuffer({
            title,
            periodLabel,
            criteriaLabel,
            generatedBy: params.actorEmail,
            generatedAtLabel,
            sectorRows: dash.sectorBreakdown,
          })
        : await buildPdfReportBuffer({
            title,
            periodLabel,
            criteriaLabel,
            generatedBy: params.actorEmail,
            generatedAtLabel,
            sectorRows: dash.sectorBreakdown,
          });
  } else {
    const { rows, metrics } = await queryFilteredIndividualCosts(
      params.pool,
      params.session,
      params.filters
    );
    const useIndividual = isIndividualReportType(params.reportType);
    buffer =
      params.format === 'xlsx'
        ? await buildExcelReportBuffer({
            title,
            periodLabel,
            criteriaLabel,
            generatedBy: params.actorEmail,
            generatedAtLabel,
            individualRows: useIndividual ? rows : undefined,
            sectorRows: useIndividual ? undefined : metrics.sectorBreakdown,
            metrics,
          })
        : await buildPdfReportBuffer({
            title,
            periodLabel,
            criteriaLabel,
            generatedBy: params.actorEmail,
            generatedAtLabel,
            individualRows: useIndividual ? rows : undefined,
            sectorRows: useIndividual ? undefined : metrics.sectorBreakdown,
            metrics,
          });
  }

  // Auditoria imutável: registra APENAS metadados seguros (nunca q, nomes ou faixas salariais)
  await withRlsSession(params.pool, params.session, async (client) => {
    const filterKeysUsed = Object.entries(params.filters)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k]) => k);

    const auditRec = buildImmutableAuditRecord(
      {
        actorUserId: params.session.userId,
        actorRole: params.session.role,
        actorIp: params.actorIp,
        action: params.format === 'pdf' ? 'REPORT_EXPORT_PDF' : 'REPORT_EXPORT_EXCEL',
        targetEntity: 'reports',
        targetId: `${params.reportType}_${params.filters.year}_${params.filters.month}`,
        metadata: {
          reportType: params.reportType,
          format: params.format,
          period: periodLabel,
          sectorCode: params.filters.sectorCode ?? 'ALL',
          filterKeysUsed,
        },
      },
      params.hmacSecret
    );

    await client.query(
      `INSERT INTO audit_logs (id, occurred_at, actor_user_id, actor_role, actor_ip, action, target_entity, target_id, metadata_redacted, integrity_hash)
       VALUES ($1::uuid, $2::timestamptz, $3::uuid, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
      [
        auditRec.id,
        auditRec.occurredAt,
        auditRec.actorUserId,
        auditRec.actorRole,
        auditRec.actorIp,
        auditRec.action,
        auditRec.targetEntity,
        auditRec.targetId,
        JSON.stringify(auditRec.metadataRedacted),
        auditRec.integrityHash,
      ]
    );
  });

  const slug = `rumo_rh_${params.reportType}_${params.filters.year}_${String(params.filters.month).padStart(2, '0')}`;
  return {
    buffer,
    contentType:
      params.format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    filename: `${slug}.${params.format}`,
  };
}
