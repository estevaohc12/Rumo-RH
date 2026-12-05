# Runbook de Operação, Implantação em Produção e Checklist Final — Rumo RH

---

## 1. Publicação Segura no Repositório Privado (GitHub)

Antes de executar `git push` para o repositório **privado** no GitHub:
1. Confirme que **nenhum arquivo `.env`** e **nenhum relatório real** (`relatorios-reais/`, `uploads-locais/`, `backups/`) está rastreado pelo Git:
   ```bash
   git status
   pnpm run security:check-secrets
   ```
2. Confirme que todos os checks passam limpos:
   ```bash
   pnpm run typecheck && pnpm run build && pnpm test
   ```

---

## 2. Implantação Inicial em Nuvem (Supabase Produção + Backend + Frontend)

### Passo 2.1 — Banco de Dados (Supabase Produção `sa-east-1` — São Paulo)
1. Crie um projeto **exclusivo de produção** no Supabase na região `sa-east-1` (Brasil).
2. Configure o arquivo `.env` no servidor de produção (nunca no Git) usando [.env.example](file:///C:/Users/usuario/.gemini/antigravity/scratch/rumo-rh/.env.example) como modelo:
   - `NODE_ENV=production`
   - `ENFORCE_MFA_AAL2=true`
   - `CORS_ALLOWED_ORIGIN=https://rh.suaempresa.com.br` (nunca `*`)
   - `DATABASE_URL` e `DATABASE_SSL_CA` (certificado CA do Supabase para TLS estrito `rejectUnauthorized: true`)
   - `AUTH_ISSUER_URL` e `AUTH_JWKS_URI` do projeto de produção
   - `DATA_INTEGRITY_HMAC_SECRET` (segredo aleatório >= 32 caracteres)
3. Aplique as migrations e o seed inicial:
   ```bash
   pnpm run db:migrate
   ```

### Passo 2.2 — Cadastro dos Primeiros Usuários Reais e Ativação de MFA TOTP
> **Importante:** O sistema **não** possui tela pública de cadastro (`Sign Up`). Todo usuário é criado pelo administrador.

1. No painel do **Supabase Auth > Users > Add User**, crie as contas com e-mail corporativo e senha forte (>= 12 caracteres) para:
   - **Diretora** (`diretora`)
   - **Gestora de RH** (`gestora_rh`)
   - **Consulta Restrita** (`consulta_restrita`, vinculada a um setor específico, ex.: `USINA`)
   - **Admin Técnico** (`admin`)
2. Copie o **UUID** de cada usuário criado no Supabase Auth e vincule-o na tabela `app_users` usando o script seguro:
   ```bash
   BOOTSTRAP_USER_EMAIL="gestora@empresa.com.br" \
   BOOTSTRAP_FULL_NAME="Nome da Gestora" \
   BOOTSTRAP_ROLE="gestora_rh" \
   BOOTSTRAP_EXTERNAL_AUTH_ID="uuid-copiado-do-supabase-auth" \
   node scripts/bootstrap-admin.mjs
   ```
   *(Para `consulta_restrita`, adicione `BOOTSTRAP_SECTOR_CODE="USINA"`).*
3. **Primeiro Acesso (MFA TOTP Obrigatório):** Ao entrar no sistema pela primeira vez, cada usuário será automaticamente direcionado à tela de ativação do **MFA TOTP** (QR Code para Google Authenticator / Microsoft Authenticator / Authy). Sem a verificação `aal2`, o backend e o RLS do banco bloqueiam 100% dos dados salariais.

### Passo 2.3 — Deploy de Backend e Frontend (HTTPS)
- Utilize os arquivos [apps/api/Dockerfile](file:///C:/Users/usuario/.gemini/antigravity/scratch/rumo-rh/apps/api/Dockerfile), [apps/web/Dockerfile](file:///C:/Users/usuario/.gemini/antigravity/scratch/rumo-rh/apps/web/Dockerfile) e [docker-compose.yml](file:///C:/Users/usuario/.gemini/antigravity/scratch/rumo-rh/docker-compose.yml) (executando com usuários não-root) atrás de HTTPS (PaaS ou proxy reverso TLS).

---

## 3. Backups Criptografados e Teste de Restauração

- **Gerar backup diário criptografado (Linux/Docker):**
  ```bash
  BACKUP_PASSPHRASE="sua_frase_secreta_forte" ./scripts/backup-db.sh
  ```
- **Testar restauração em banco de validação (obrigatório antes do go-live e mensalmente):**
  ```bash
  RESTORE_TEST_DATABASE_URL="postgresql://..." BACKUP_PASSPHRASE="sua_frase_secreta_forte" ./scripts/restore-test.sh ./backups/rumo_rh_YYYYMMDD_HHMMSS.dump.enc
  ```
> *Nota transparente:* A máquina local Windows usada no desenvolvimento não possui `pg_dump`/`pg_restore` instalados; portanto, a execução real desses scripts deve ser validada no ambiente Linux/Docker de produção antes da carga de dados reais.

---

## 4. Checklist Final de Confirmações Pendentes com a Contabilidade

Antes de importar a primeira Ficha Financeira real em produção, a **Gestora de RH** deve validar com a contabilidade:
1. **Vale-Transporte:** Confirmar como é apurado o custo real da empresa (valor bruto de recarga vs. desconto retido na rubrica `232`). Até lá, o campo permanece vazio e sinalizado.
2. **Rubricas Provisórias no Catálogo v1:** Confirmar a classificação definitiva de `8781`, `8870`, `8783`, `306`, `150` (HE 50%), `250` (Reflexo DSR), `232` (Desconto VT), `937`, `980`, `981`, `998` e `996`.
3. **Encargos Patronais e Benefícios:** Confirmar se INSS Patronal, FGTS e Vale-Alimentação/Refeição vêm em relatórios separados ou na folha mensal, e se o regime tributário da empresa altera alguma incidência.
4. **Layout Real Anonimizados:** Validar 1 Ficha Financeira real anonimizada em staging para conferir as coordenadas `(X, Y)` do parser antes de confirmar em produção.
