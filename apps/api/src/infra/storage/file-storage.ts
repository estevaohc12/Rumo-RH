import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface FileStorageProvider {
  savePrivateFile(sha256: string, extension: string, buffer: Buffer): Promise<string>;
  readPrivateFile(storagePath: string): Promise<Buffer>;
}

/**
 * Sanitiza nomes de arquivos enviados pelo usuário contra Path Traversal (../../) e caracteres perigosos.
 */
export function sanitizeUploadFilename(rawFilename: string): string {
  const base = path.basename(rawFilename).replace(/[^A-Za-z0-9._-]/g, '_');
  if (!base || base === '.' || base === '..' || base.includes('..')) {
    throw new Error('NOME_ARQUIVO_INVALIDO: Tentativa de path traversal ou nome invalido.');
  }
  return base.slice(0, 200);
}

/**
 * Gera um token HMAC temporário (validade padrão 60s) para download privado autenticado,
 * evitando expor caminhos em disco ou URLs públicas permanentes.
 */
export function generateSignedDownloadToken(
  sourceFileId: string,
  userId: string,
  hmacSecret: string,
  ttlSeconds = 60
): string {
  const expiresAt = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload = `${sourceFileId}.${userId}.${expiresAt}`;
  const sig = crypto.createHmac('sha256', hmacSecret).update(payload).digest('hex');
  return `${expiresAt}.${sig}`;
}

export function verifySignedDownloadToken(
  token: string,
  sourceFileId: string,
  userId: string,
  hmacSecret: string
): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const expStr = parts[0]!;
  const sigHex = parts[1]!;

  const exp = Number(expStr);
  if (!Number.isInteger(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }

  const expectedPayload = `${sourceFileId}.${userId}.${exp}`;
  const expectedSig = crypto
    .createHmac('sha256', hmacSecret)
    .update(expectedPayload)
    .digest('hex');

  if (sigHex.length !== expectedSig.length) return false;
  return crypto.timingSafeEqual(Buffer.from(sigHex, 'hex'), Buffer.from(expectedSig, 'hex'));
}

/**
 * Adaptador de armazenamento privado em disco local (desenvolvimento / servidor próprio).
 * Garante isolamento dentro de `baseDir` e bloqueia path traversal.
 */
export class LocalPrivateStorageAdapter implements FileStorageProvider {
  private readonly resolvedBaseDir: string;

  constructor(baseDir: string) {
    this.resolvedBaseDir = path.resolve(baseDir);
  }

  public async savePrivateFile(
    sha256: string,
    extension: string,
    buffer: Buffer
  ): Promise<string> {
    await fs.mkdir(this.resolvedBaseDir, { recursive: true });
    const safeSha = sha256.replace(/[^a-f0-9]/gi, '').toLowerCase();
    const safeExt = extension.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
    if (safeSha.length !== 64) {
      throw new Error('HASH_INVALIDO_STORAGE');
    }

    const fullPath = path.resolve(this.resolvedBaseDir, `${safeSha}.${safeExt}`);
    if (!fullPath.startsWith(this.resolvedBaseDir + path.sep)) {
      throw new Error('PATH_TRAVERSAL_BLOQUEADO');
    }

    await fs.writeFile(fullPath, buffer);
    return fullPath;
  }

  public async readPrivateFile(storagePath: string): Promise<Buffer> {
    const resolved = path.resolve(storagePath);
    if (!resolved.startsWith(this.resolvedBaseDir + path.sep)) {
      throw new Error('PATH_TRAVERSAL_BLOQUEADO');
    }
    return fs.readFile(resolved);
  }
}
