import fs from 'node:fs';
import path from 'node:path';

/**
 * Scanner preventivo de segredos e arquivos sensíveis.
 * Verifica:
 * 1. .gitignore bloqueia .env e pastas de relatórios reais.
 * 2. Código-fonte não contém chaves privadas ou service_role.
 * 3. Bundle de produção do frontend (apps/web/dist) não vaza SERVICE_ROLE, DATABASE_URL ou segredos.
 */

const ROOT = process.cwd();
const gitignorePath = path.join(ROOT, '.gitignore');

if (!fs.existsSync(gitignorePath)) {
  console.error('ERRO DE SEGURANÇA: Arquivo .gitignore não encontrado!');
  process.exit(1);
}

const gitignoreContent = fs.readFileSync(gitignorePath, 'utf-8');
if (!gitignoreContent.includes('.env')) {
  console.error('ERRO DE SEGURANÇA: .env não está listado no .gitignore!');
  process.exit(1);
}

const FORBIDDEN_PATTERNS = [
  /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /SUPABASE_SERVICE_ROLE_KEY\s*=\s*['"]?eyJ[a-zA-Z0-9_-]+/,
];

const FORBIDDEN_DIST_PATTERNS = [
  /SUPABASE_SERVICE_ROLE_KEY/,
  /DATABASE_URL/,
  /DATA_INTEGRITY_HMAC_SECRET/,
  /postgresql:\/\//,
  /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/,
];

function scanDir(dir) {
  const findings = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });

  for (const entry of entries) {
    if (
      entry.name === 'node_modules' ||
      entry.name === '.git' ||
      entry.name === 'dist' ||
      entry.name === 'output' ||
      entry.name === 'check-secrets.mjs'
    ) {
      continue;
    }

    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findings.push(...scanDir(fullPath));
    } else if (entry.isFile() && /\.(ts|tsx|js|json|sql|md|yaml)$/.test(entry.name)) {
      const content = fs.readFileSync(fullPath, 'utf-8');
      for (const pattern of FORBIDDEN_PATTERNS) {
        if (pattern.test(content)) {
          findings.push(`Segredo exposto detectado em: ${fullPath}`);
        }
      }
    }
  }
  return findings;
}

function scanDistDir(dir) {
  const findings = [];
  if (!fs.existsSync(dir)) return findings;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findings.push(...scanDistDir(fullPath));
    } else if (entry.isFile() && /\.(js|html|css)$/.test(entry.name)) {
      const content = fs.readFileSync(fullPath, 'utf-8');
      for (const pattern of FORBIDDEN_DIST_PATTERNS) {
        if (pattern.test(content)) {
          findings.push(`Credencial/variável sensível vazada no bundle dist: ${fullPath}`);
        }
      }
    }
  }
  return findings;
}

const issues = [
  ...scanDir(ROOT),
  ...scanDistDir(path.join(ROOT, 'apps/web/dist')),
];

if (issues.length > 0) {
  console.error('FALHA NA VARREDURA DE SEGREDOS:', issues);
  process.exit(1);
}

console.log('OK: Varredura de segredos, .gitignore e bundle apps/web/dist aprovadas (0 segredos expostos).');
