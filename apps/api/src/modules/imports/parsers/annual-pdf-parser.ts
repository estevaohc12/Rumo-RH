import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import {
  parseBrazilianDecimal,
  sanitizeUntrustedText,
  type ParsedAnnualEmployeeSheet,
  type ParsedAnnualRubricLine,
  type ThirteenMonthsArray,
} from '@rumo-rh/shared';

export interface PdfCoordinateToken {
  text: string;
  x: number;
  y: number;
}

export interface PdfCoordinatePage {
  pageNumber: number;
  tokens: PdfCoordinateToken[];
}

const PII_DISCARD_PATTERN = /\b(cpf|pis|pasep|ctps|carteira\s+de\s+trabalho|s[eé]rie)\b/i;

/**
 * Mapeia nomes completos (Seção 5.1) e abreviações para o índice de coluna (0..13).
 * Índice 0..11 = Janeiro..Dezembro, 12 = 13 Integral, 13 = Total.
 */
const COLUMN_ALIASES: ReadonlyArray<{ idx: number; patterns: string[] }> = [
  { idx: 0, patterns: ['JANEIRO', 'JAN'] },
  { idx: 1, patterns: ['FEVEREIRO', 'FEV'] },
  { idx: 2, patterns: ['MARÇO', 'MARCO', 'MAR'] },
  { idx: 3, patterns: ['ABRIL', 'ABR'] },
  { idx: 4, patterns: ['MAIO', 'MAI'] },
  { idx: 5, patterns: ['JUNHO', 'JUN'] },
  { idx: 6, patterns: ['JULHO', 'JUL'] },
  { idx: 7, patterns: ['AGOSTO', 'AGO'] },
  { idx: 8, patterns: ['SETEMBRO', 'SET'] },
  { idx: 9, patterns: ['OUTUBRO', 'OUT'] },
  { idx: 10, patterns: ['NOVEMBRO', 'NOV'] },
  { idx: 11, patterns: ['DEZEMBRO', 'DEZ'] },
  { idx: 12, patterns: ['13 INTEGRAL', '13º INTEGRAL', '13º INT', '13º', '13 INT'] },
  { idx: 13, patterns: ['TOTAL'] },
];

function zeroThirteen(): ThirteenMonthsArray {
  return [
    '0.00', '0.00', '0.00', '0.00', '0.00', '0.00',
    '0.00', '0.00', '0.00', '0.00', '0.00', '0.00',
    '0.00',
  ];
}

function groupTokensIntoRows(
  tokens: ReadonlyArray<PdfCoordinateToken>,
  yTolerance = 3.0
): Array<{ y: number; items: PdfCoordinateToken[] }> {
  const sorted = [...tokens].sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: Array<{ y: number; items: PdfCoordinateToken[] }> = [];

  for (const token of sorted) {
    if (!token.text.trim()) continue;
    const existingRow = rows.find((r) => Math.abs(r.y - token.y) <= yTolerance);
    if (existingRow) {
      existingRow.items.push(token);
    } else {
      rows.push({ y: token.y, items: [token] });
    }
  }

  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
  }

  return rows;
}

function normalizeDateBrToIso(brDate: string): string | null {
  const m = brDate.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function matchColumnIndex(tokenText: string): number {
  const upper = tokenText.trim().toUpperCase();
  for (const col of COLUMN_ALIASES) {
    if (col.patterns.some((p) => upper === p || upper.startsWith(p))) {
      return col.idx;
    }
  }
  return -1;
}

/**
 * Reconstrói Fichas Financeiras Anuais 100% por coordenadas (X, Y),
 * independente da ordem em que os tokens aparecem no stream do PDF.
 * Suporta o layout oficial da Seção 5.1 (Empresa:, Empregado:, Admissão:, Demissão:,
 * Janeiro..Dezembro, 13 Integral, Total, Total Proventos:, Total Descontos:, Líquido:)
 * e descarta CTPS, Série, CPF e PIS na origem.
 */
export function reconstructAnnualSheetsFromCoordinatePages(
  pages: ReadonlyArray<PdfCoordinatePage>
): ParsedAnnualEmployeeSheet[] {
  const sheets: ParsedAnnualEmployeeSheet[] = [];

  for (const page of pages) {
    // Descarta tokens de PII (CPF, PIS, CTPS, Série) imediatamente na origem
    const safeTokens = page.tokens
      .map((t) => ({ ...t, text: sanitizeUntrustedText(t.text) }))
      .filter((t) => t.text.length > 0 && !PII_DISCARD_PATTERN.test(t.text));

    const rows = groupTokensIntoRows(safeTokens);
    const fullRowsText = rows.map((r) => r.items.map((i) => i.text).join(' '));

    let companyCode = 'EMP-01';
    let employeeCode = '';
    let fullName = '';
    let admissionDate: string | null = null;
    let terminationDate: string | null = null;

    for (const lineText of fullRowsText) {
      if (PII_DISCARD_PATTERN.test(lineText)) continue;

      const empMatch = lineText.match(/Empresa:\s*([A-Za-z0-9_-]+)/i);
      if (empMatch?.[1]) {
        companyCode = empMatch[1].toUpperCase();
      }

      const funcMatch = lineText.match(
        /(?:Empregado|Funcion[aá]rio):\s*([A-Za-z0-9_-]+)\s*-\s*([^|]+?)(?=\s+(?:Admiss[aã]o|Demiss[aã]o):|$)/i
      );
      if (funcMatch?.[1] && funcMatch[2]) {
        employeeCode = funcMatch[1].trim();
        fullName = sanitizeUntrustedText(funcMatch[2]);
      }

      const admMatch = lineText.match(/Admiss[aã]o:\s*(\d{2}\/\d{2}\/\d{4})/i);
      if (admMatch?.[1]) {
        admissionDate = normalizeDateBrToIso(admMatch[1]);
      }

      const demMatch = lineText.match(/Demiss[aã]o:\s*(\d{2}\/\d{2}\/\d{4})/i);
      if (demMatch?.[1]) {
        terminationDate = normalizeDateBrToIso(demMatch[1]);
      }
    }

    // Detecta âncoras de colunas X na linha de cabeçalho (Janeiro..Dezembro / Jan..Dez + 13 Integral + Total)
    const columnAnchors = new Map<number, number>();
    let headerRowIdx = -1;

    for (let rIdx = 0; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx]!;
      const joinedUpper = row.items.map((i) => i.text.toUpperCase()).join(' ');
      if (
        (joinedUpper.includes('JANEIRO') || joinedUpper.includes('JAN')) &&
        (joinedUpper.includes('DEZEMBRO') || joinedUpper.includes('DEZ')) &&
        joinedUpper.includes('TOTAL')
      ) {
        headerRowIdx = rIdx;
        for (const item of row.items) {
          const colIdx = matchColumnIndex(item.text);
          if (colIdx >= 0 && !columnAnchors.has(colIdx)) {
            columnAnchors.set(colIdx, item.x);
          }
        }
        break;
      }
    }

    const rubricLines: ParsedAnnualRubricLine[] = [];
    const proventosMonths = zeroThirteen();
    const descontosMonths = zeroThirteen();
    const liquidoMonths = zeroThirteen();
    let declaredProventosTotal = '0.00';
    let declaredDescontosTotal = '0.00';
    let declaredLiquidoTotal = '0.00';

    const startIdx = headerRowIdx >= 0 ? headerRowIdx + 1 : 0;

    for (let rIdx = startIdx; rIdx < rows.length; rIdx++) {
      const row = rows[rIdx]!;
      const joined = row.items.map((i) => i.text).join(' ');

      // 1) Formato pipe-delimitado (usado no gerador sintético pdfkit)
      if (joined.includes('|') && /^\d{1,5}\s*\|/.test(joined)) {
        const parts = joined.split('|').map((p) => p.trim());
        if (parts.length >= 16) {
          const code = parts[0]!;
          const desc = sanitizeUntrustedText(parts[1]!);
          const monthsArr = parts
            .slice(2, 15)
            .map((v) => parseBrazilianDecimal(v).toNumericString()) as ThirteenMonthsArray;
          const totalClean = parts[15]!.replace(/\[DESCONHECIDA\]/i, '').trim();
          const lineTotal = parseBrazilianDecimal(totalClean).toNumericString();

          rubricLines.push({
            sourcePage: page.pageNumber,
            sourceLineNumber: rubricLines.length + 1,
            rubricCode: code,
            rubricDescription: desc,
            months: monthsArr,
            declaredLineTotal: lineTotal,
          });
          continue;
        }
      }

      // 2) Formato coordenado por âncoras X (PDF de sistema contábil)
      if (columnAnchors.size >= 13 && row.items.length >= 3) {
        const firstToken = row.items[0]!.text.trim();
        if (/^\d{1,5}$/.test(firstToken)) {
          const monthsArr = zeroThirteen();
          let lineTotal = '0.00';
          const descTokens: string[] = [];
          const firstColX = columnAnchors.get(0) ?? Number.MAX_SAFE_INTEGER;

          for (let i = 1; i < row.items.length; i++) {
            const tok = row.items[i]!;
            if (tok.x < firstColX - 15) {
              descTokens.push(tok.text);
              continue;
            }
            let bestCol = -1;
            let bestDist = Infinity;
            for (const [colIdx, anchorX] of columnAnchors.entries()) {
              const dist = Math.abs(tok.x - anchorX);
              if (dist < bestDist) {
                bestDist = dist;
                bestCol = colIdx;
              }
            }
            if (bestCol >= 0) {
              try {
                const parsedVal = parseBrazilianDecimal(tok.text).toNumericString();
                if (bestCol < 13) monthsArr[bestCol] = parsedVal;
                else if (bestCol === 13) lineTotal = parsedVal;
              } catch {
                // ignora token não numérico
              }
            }
          }

          rubricLines.push({
            sourcePage: page.pageNumber,
            sourceLineNumber: rubricLines.length + 1,
            rubricCode: firstToken,
            rubricDescription: sanitizeUntrustedText(descTokens.join(' ')),
            months: monthsArr,
            declaredLineTotal: lineTotal,
          });
          continue;
        }
      }

      // 3) Rodapé (Total Proventos: / Total Descontos: / Líquido:)
      const footerMatch = joined.match(
        /Total Proventos:\s*R\$\s*([\d.,]+).*Total Descontos:\s*R\$\s*([\d.,]+).*L[ií]quido:\s*R\$\s*([\d.,-]+)/i
      );
      if (footerMatch?.[1] && footerMatch[2] && footerMatch[3]) {
        declaredProventosTotal = parseBrazilianDecimal(footerMatch[1]).toNumericString();
        declaredDescontosTotal = parseBrazilianDecimal(footerMatch[2]).toNumericString();
        declaredLiquidoTotal = parseBrazilianDecimal(footerMatch[3]).toNumericString();
      } else if (columnAnchors.size >= 13) {
        const lower = joined.toLowerCase();
        const isProvRow = lower.startsWith('total proventos');
        const isDescRow = lower.startsWith('total descontos');
        const isLiqRow = lower.startsWith('líquido') || lower.startsWith('liquido');
        if (isProvRow || isDescRow || isLiqRow) {
          const targetArr = isProvRow
            ? proventosMonths
            : isDescRow
              ? descontosMonths
              : liquidoMonths;
          let rowTotal = '0.00';
          const firstColX = columnAnchors.get(0) ?? Number.MAX_SAFE_INTEGER;
          for (const tok of row.items) {
            if (tok.x < firstColX - 15) continue;
            let bestCol = -1;
            let bestDist = Infinity;
            for (const [colIdx, anchorX] of columnAnchors.entries()) {
              const dist = Math.abs(tok.x - anchorX);
              if (dist < bestDist) {
                bestDist = dist;
                bestCol = colIdx;
              }
            }
            if (bestCol >= 0) {
              try {
                const parsedVal = parseBrazilianDecimal(tok.text).toNumericString();
                if (bestCol < 13) targetArr[bestCol] = parsedVal;
                else if (bestCol === 13) rowTotal = parsedVal;
              } catch {
                // ignora
              }
            }
          }
          if (isProvRow) declaredProventosTotal = rowTotal;
          if (isDescRow) declaredDescontosTotal = rowTotal;
          if (isLiqRow) declaredLiquidoTotal = rowTotal;
        }
      }
    }

    if (employeeCode) {
      sheets.push({
        sourcePage: page.pageNumber,
        companyCode,
        employeeCode,
        fullName: fullName || `Empregado ${employeeCode}`,
        admissionDate,
        terminationDate,
        rubricLines,
        footer: {
          proventosMonths,
          descontosMonths,
          liquidoMonths,
          declaredProventosTotal,
          declaredDescontosTotal,
          declaredLiquidoTotal,
        },
      });
    }
  }

  return sheets;
}

/**
 * Lê um Buffer PDF real via Mozilla PDF.js, extrai todos os tokens com coordenadas (X, Y)
 * e reconstrói as Fichas Financeiras Anuais de forma 100% determinística.
 */
export async function parseAnnualPdfBuffer(
  buffer: Buffer
): Promise<ParsedAnnualEmployeeSheet[]> {
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
  });

  const pdfDoc = await loadingTask.promise;
  const pages: PdfCoordinatePage[] = [];

  for (let p = 1; p <= pdfDoc.numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const textContent = await page.getTextContent();
    const tokens: PdfCoordinateToken[] = [];

    for (const item of textContent.items) {
      if ('str' in item && item.str.trim().length > 0) {
        const transform = item.transform as number[];
        const x = transform[4] ?? 0;
        const y = transform[5] ?? 0;
        tokens.push({ text: item.str, x, y });
      }
    }

    pages.push({ pageNumber: p, tokens });
  }

  return reconstructAnnualSheetsFromCoordinatePages(pages);
}
