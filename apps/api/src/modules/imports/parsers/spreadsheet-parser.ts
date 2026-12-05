import ExcelJS from 'exceljs';
import {
  parseBrazilianDecimal,
  sanitizeUntrustedText,
  type StagingRowInput,
} from '@rumo-rh/shared';

export interface ParsedSpreadsheetBatch {
  declaredBatchTotal: string;
  rows: StagingRowInput[];
}

/**
 * Parser determinístico para planilhas XLSX/CSV estruturadas.
 * Descarta na origem qualquer coluna de CPF, PIS, CTPS ou Série.
 */
export async function parseSpreadsheetBuffer(
  buffer: Buffer,
  format: 'xlsx' | 'csv'
): Promise<ParsedSpreadsheetBatch> {
  const workbook = new ExcelJS.Workbook();
  if (format === 'xlsx') {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } else {
    const text = buffer.toString('utf-8');
    const sheet = workbook.addWorksheet('CSV');
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      sheet.addRow(line.split(';'));
    }
  }

  const sheet = workbook.worksheets[0];
  if (!sheet) {
    throw new Error('PLANILHA_VAZIA: Nenhuma aba encontrada no arquivo.');
  }

  const rows: StagingRowInput[] = [];
  let headerRowIdx = -1;
  const colMap = new Map<string, number>();
  let declaredBatchTotal = '0.00';

  sheet.eachRow((row, rowNumber) => {
    const values = (row.values as Array<unknown>).slice(1).map((v) =>
      sanitizeUntrustedText(String(v ?? ''))
    );

    const upperJoined = values.join(' ').toUpperCase();
    if (
      headerRowIdx === -1 &&
      (upperJoined.includes('MATRICULA') || upperJoined.includes('CODIGO_FUNCIONARIO') || upperJoined.includes('CÓDIGO FUNCIONÁRIO'))
    ) {
      headerRowIdx = rowNumber;
      values.forEach((colName, idx) => {
        const norm = colName.toUpperCase().trim();
        // Descarta explicitamente PII (CPF, PIS, CTPS, SÉRIE) na origem
        if (/\b(CPF|PIS|CTPS|SERIE|SÉRIE)\b/.test(norm)) return;
        colMap.set(norm, idx);
      });
      return;
    }

    if (upperJoined.includes('TOTAL GERAL DECLARADO') || upperJoined.includes('TOTAL_GERAL_DECLARADO')) {
      const lastNonEmpty = [...values].reverse().find((v) => v.trim().length > 0);
      if (lastNonEmpty) {
        declaredBatchTotal = parseBrazilianDecimal(lastNonEmpty).toNumericString();
      }
      return;
    }

    if (headerRowIdx > 0 && rowNumber > headerRowIdx) {
      const getVal = (candidates: string[]): string => {
        for (const c of candidates) {
          for (const [k, idx] of colMap.entries()) {
            if (k.includes(c)) return values[idx] ?? '';
          }
        }
        return '';
      };

      const empCode = getVal(['CODIGO_FUNCIONARIO', 'CÓDIGO FUNCIONÁRIO', 'MATRICULA']);
      if (!empCode) return;

      const compCode = getVal(['EMPRESA_CODIGO', 'EMPRESA']) || 'EMP-01';
      const fullName = getVal(['NOME_FUNCIONARIO', 'NOME DO FUNCIONÁRIO', 'NOME']);
      const sectorCode = getVal(['SETOR']) || 'ADMINISTRATIVO';
      const jobTitle = getVal(['CARGO']) || 'A Confirmar';

      const baseSalary = parseBrazilianDecimal(getVal(['SALARIO_BASE', 'SALÁRIO BASE']) || '0').toNumericString();
      const additions = parseBrazilianDecimal(getVal(['ADICIONAIS']) || '0').toNumericString();
      const discounts = parseBrazilianDecimal(getVal(['DESCONTOS']) || '0').toNumericString();
      const encargos = parseBrazilianDecimal(getVal(['ENCARGOS']) || '0').toNumericString();
      const benefits = parseBrazilianDecimal(getVal(['BENEFICIOS', 'BENEFÍCIOS']) || '0').toNumericString();
      const otherCosts = parseBrazilianDecimal(getVal(['OUTROS_CUSTOS', 'OUTROS CUSTOS']) || '0').toNumericString();
      const declaredTotal = parseBrazilianDecimal(getVal(['TOTAL_INDIVIDUAL', 'TOTAL INDIVIDUAL']) || '0').toNumericString();

      rows.push({
        sourcePage: 1,
        sourceLineNumber: rowNumber,
        companyCode: compCode,
        employeeCode: empCode,
        fullName,
        sectorCode,
        jobTitle,
        bondType: 'clt',
        weeklyHours: 44,
        monthlyDivisorHours: 220,
        isPartialMonth: false,
        baseSalary,
        additions,
        overtime50Amount: '0.00',
        overtime100Amount: '0.00',
        discounts,
        encargos,
        benefits,
        transportVoucher: null, // Nunca inventado
        otherCosts,
        declaredIndividualTotal: declaredTotal,
      });
    }
  });

  return { declaredBatchTotal, rows };
}
