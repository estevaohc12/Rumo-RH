import { Money } from './index.js';

/**
 * Converte números no formato brasileiro extraídos de PDFs/planilhas contábeis
 * para instância determinística de Money.
 * Exemplos aceitos:
 * - "1.733,10" -> "1733.10"
 * - ",00"      -> "0.00"
 * - ",35"      -> "0.35"
 * - "0,00"     -> "0.00"
 * - "4600,00"  -> "4600.00"
 * - "4600.00"  -> "4600.00" (quando já normalizado em XLSX/CSV)
 */
export function parseBrazilianDecimal(raw: string): Money {
  const cleaned = raw.trim().replace(/\s+/g, '');
  if (!cleaned) {
    throw new Error('VALOR_BR_VAZIO: String numérica vazia.');
  }

  // Caso abreviado brasileiro sem zero à esquerda: ",00", ",35", "-,35"
  if (/^-?,\d{1,2}$/.test(cleaned)) {
    const normalized = cleaned.replace(',', '0.').replace('-.', '-0.');
    const finalStr = normalized.startsWith('0.') || normalized.startsWith('-0.')
      ? normalized
      : `0${normalized}`;
    return Money.from(finalStr);
  }

  // Formato brasileiro completo com vírgula decimal: "1.733,10" ou "733,10"
  if (/^-?\d{1,3}(\.\d{3})*,\d{1,2}$/.test(cleaned) || /^-?\d+,\d{1,2}$/.test(cleaned)) {
    const normalized = cleaned.replace(/\./g, '').replace(',', '.');
    return Money.from(normalized);
  }

  // Formato americano/ISO já normalizado (ex: "1733.10" ou "100")
  if (/^-?\d+(\.\d{1,2})?$/.test(cleaned)) {
    return Money.from(cleaned);
  }

  throw new Error(`VALOR_BR_INVALIDO: Formato numérico não reconhecido ("${raw}").`);
}

/**
 * Sanitiza strings extraídas de PDFs/arquivos externos (tratados como dados não confiáveis),
 * removendo caracteres de controle e neutralizando tags HTML contra XSS.
 */
export function sanitizeUntrustedText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\s+/g, ' ')
    .trim();
}
