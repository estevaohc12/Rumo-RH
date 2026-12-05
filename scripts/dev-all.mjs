import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';

/**
 * Sobe Backend (@rumo-rh/api) e Frontend (@rumo-rh/web) simultaneamente no Windows/Linux,
 * carregando silenciosamente o .env da raiz do monorepo para os processos filhos.
 */
const rootEnvPath = path.resolve(process.cwd(), '.env');
if (fs.existsSync(rootEnvPath)) {
  try {
    process.loadEnvFile(rootEnvPath);
  } catch {
    // Segue com variáveis já definidas no ambiente
  }
}

const isWin = process.platform === 'win32';
const pnpmCmd = isWin ? 'pnpm.cmd' : 'pnpm';

console.log('Iniciando Rumo RH (API + Frontend Vite)...');

const apiProc = spawn(pnpmCmd, ['--filter', '@rumo-rh/api', 'dev'], {
  stdio: 'inherit',
  shell: isWin,
  env: process.env,
});

const webProc = spawn(pnpmCmd, ['--filter', '@rumo-rh/web', 'dev'], {
  stdio: 'inherit',
  shell: isWin,
  env: process.env,
});

function shutdown() {
  apiProc.kill();
  webProc.kill();
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
