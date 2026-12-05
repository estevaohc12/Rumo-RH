import crypto from 'node:crypto';

export type AllowedUploadFormat = 'pdf' | 'xlsx' | 'xls' | 'csv';

export interface FileSecurityInspectionResult {
  valid: boolean;
  detectedFormat?: AllowedUploadFormat;
  sha256Hash: string;
  fileSizeBytes: number;
  errorReason?: string;
}

/**
 * Valida o tipo real do arquivo pelos Magic Bytes (assinatura binária) e tamanho,
 * impedindo que executáveis (.exe, .sh, .bat, scripts) renomeados para .pdf ou .xlsx sejam aceitos.
 * Também calcula o hash SHA-256 para garantir idempotência (bloquear reimportação idêntica).
 */
export function inspectUploadedFileBuffer(
  buffer: Buffer,
  originalFilename: string,
  maxSizeBytes = 15 * 1024 * 1024
): FileSecurityInspectionResult {
  const fileSizeBytes = buffer.byteLength;
  const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');

  if (fileSizeBytes === 0) {
    return {
      valid: false,
      sha256Hash,
      fileSizeBytes,
      errorReason: 'ARQUIVO_VAZIO: O arquivo enviado possui 0 bytes.',
    };
  }

  if (fileSizeBytes > maxSizeBytes) {
    return {
      valid: false,
      sha256Hash,
      fileSizeBytes,
      errorReason: `ARQUIVO_MUITO_GRANDE: Tamanho (${fileSizeBytes} bytes) excede o limite de ${maxSizeBytes} bytes.`,
    };
  }

  // Bloqueio explícito de assinaturas executáveis (MZ Windows PE, ELF Linux, Shebang #!)
  if (
    (buffer.length >= 2 && buffer[0] === 0x4d && buffer[1] === 0x5a) || // MZ (.exe / .dll)
    (buffer.length >= 4 &&
      buffer[0] === 0x7f &&
      buffer[1] === 0x45 &&
      buffer[2] === 0x4c &&
      buffer[3] === 0x46) || // ELF
    (buffer.length >= 2 && buffer[0] === 0x23 && buffer[1] === 0x21) // #! script
  ) {
    return {
      valid: false,
      sha256Hash,
      fileSizeBytes,
      errorReason: 'ARQUIVO_EXECUTAVEL_BLOQUEADO: Assinatura binaria de executavel ou script detectada.',
    };
  }

  const ext = originalFilename.split('.').pop()?.toLowerCase() ?? '';

  // 1. PDF (%PDF- -> 25 50 44 46 2D)
  if (
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return {
      valid: true,
      detectedFormat: 'pdf',
      sha256Hash,
      fileSizeBytes,
    };
  }

  // 2. XLSX (ZIP Container PK\x03\x04 -> 50 4B 03 04)
  if (
    buffer.length >= 4 &&
    buffer[0] === 0x50 &&
    buffer[1] === 0x4b &&
    buffer[2] === 0x03 &&
    buffer[3] === 0x04
  ) {
    return {
      valid: true,
      detectedFormat: 'xlsx',
      sha256Hash,
      fileSizeBytes,
    };
  }

  // 3. XLS (OLE2 Compound Document -> D0 CF 11 E0 A1 B1 1A E1)
  if (
    buffer.length >= 8 &&
    buffer[0] === 0xd0 &&
    buffer[1] === 0xcf &&
    buffer[2] === 0x11 &&
    buffer[3] === 0xe0
  ) {
    return {
      valid: true,
      detectedFormat: 'xls',
      sha256Hash,
      fileSizeBytes,
    };
  }

  // 4. CSV (Texto UTF-8/ASCII sem bytes nulos e com extensão .csv)
  if (ext === 'csv') {
    const hasNullBytes = buffer.includes(0x00);
    if (!hasNullBytes) {
      return {
        valid: true,
        detectedFormat: 'csv',
        sha256Hash,
        fileSizeBytes,
      };
    }
  }

  return {
    valid: false,
    sha256Hash,
    fileSizeBytes,
    errorReason: `FORMATO_NAO_SUPORTADO_OU_FALSO: Assinatura binaria incompativel com PDF, XLSX, XLS ou CSV (${originalFilename}).`,
  };
}
