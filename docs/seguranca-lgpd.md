# Segurança da Informação e Conformidade LGPD — Rumo RH

## 1. Minimização de Dados (Art. 6º, III da LGPD)
- A tabela `employees` utiliza exclusivamente a chave natural `company_code + employee_code`.
- **Nenhuma coluna de CPF, PIS, CTPS ou Série** existe no banco de dados.
- O parser de importação (`annual-pdf-parser.ts` e `spreadsheet-parser.ts`) descarta esses tokens na origem antes mesmo de gravar em staging.

## 2. Autenticação, MFA e Autorização
- Validação criptográfica de JWT via JWKS (`jose` em `apps/api/src/modules/auth/jwt-verifier.ts`) verificando assinatura (`RS256`/`ES256`), `exp`, `iss`, `aud` e rejeitando `alg: none`.
- **Zero bypass:** não há resolução por headers fora de testes unitários/integração isolados.
- **MFA obrigatório (`aal2`):** exigido tanto na camada HTTP quanto nas políticas de **Row Level Security (RLS)** do PostgreSQL.
- **Login corporativo fechado:** sem opção pública de auto-cadastro (`Sign Up`); usuários são provisionados exclusivamente pelo `admin`.
- **Sessão no navegador:** `persistSession: false` (zero tokens ou dados salariais em `localStorage`/`sessionStorage`) com expiração automática após 15 minutos de inatividade.

## 3. Proteção de Arquivos, Storage e Limitação de Antivírus
- Uploads passam por validação binária (*magic bytes*), limite de 15 MB, sanitização anti-path traversal (`sanitizeUploadFilename`) e hash `SHA-256`.
- Arquivos originais ficam em armazenamento privado e só podem ser baixados via URL assinada temporária com token HMAC (validade de 60 segundos) + autorização RBAC/MFA.
- **Limitação atual (Ambiente Dev/Windows):** não há daemon antivírus integrado no processo Node.js em desenvolvimento. **Requisito antes de produção (Etapa 8):** integrar `clamdscan` (ClamAV) via socket/container no servidor Linux para escanear buffers antes da gravação em staging.

## 4. Criptografia, Logs e Auditoria
- Em produção (`NODE_ENV=production`), `resolvePgSslConfig` impõe `ssl: { rejectUnauthorized: true }` (com suporte a `DATABASE_SSL_CA`).
- Logger do Fastify (`redact`) e `redactSensitiveMetadata` ocultam `Authorization`, cookies, tokens, senhas, salários e termos de busca nominais.
- A tabela `audit_logs` possui trigger PostgreSQL que bloqueia `UPDATE` e `DELETE` e armazena `integrity_hash` HMAC-SHA256.

## 5. Política de Retenção, Descarte e Dependências
- **Exclusão Lógica:** Dados financeiros e vínculos não são apagados fisicamente (`deleted_at` e versionamento em `competency_versions`) para manter rastreabilidade trabalhista/fiscal.
- **Retenção e Descarte de Backups:** Backups criptografados (`scripts/backup-db.sh`) devem ser mantidos em rotação 3-2-1 (ex.: 30 dias diários + 12 meses mensais) e descartados de forma segura após o vencimento.
- **Mitigação `exceljs > uuid` (GHSA-w5hq-g745-h8pq):** A dependência transitiva `uuid` dentro de `exceljs` apresenta alerta `moderate` para `v3`/`v5`/`v6` com buffers externos; no Rumo RH, o `exceljs` utiliza apenas geração padrão sem entrada controlada pelo usuário nesses métodos, não sendo explorável neste fluxo. Manter atualização quando `exceljs` publicar nova versão.
