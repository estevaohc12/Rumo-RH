#!/usr/bin/env bash
set -euo pipefail

# ============================================================================
# RUMO RH — TESTE DE RESTAURAÇÃO DE BACKUP CRIPTOGRAFADO
# Uso: RESTORE_TEST_DATABASE_URL="postgresql://..." BACKUP_PASSPHRASE="..." ./scripts/restore-test.sh arquivo.dump.enc
# ============================================================================

ENC_FILE="${1:-}"
if [ -z "$ENC_FILE" ] || [ ! -f "$ENC_FILE" ]; then
  echo "ERRO: Informe o caminho do arquivo .dump.enc válido." >&2
  exit 1
fi

if [ -z "${RESTORE_TEST_DATABASE_URL:-}" ] || [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  echo "ERRO: Defina RESTORE_TEST_DATABASE_URL (banco de teste vazio) e BACKUP_PASSPHRASE." >&2
  exit 1
fi

TMP_DUMP=$(mktemp /tmp/rumo_restore_XXXXXX.dump)
trap 'rm -f "$TMP_DUMP"' EXIT

if [ -f "${ENC_FILE}.sha256" ]; then
  sha256sum -c "${ENC_FILE}.sha256"
fi

openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 \
  -in "$ENC_FILE" -out "$TMP_DUMP" -pass env:BACKUP_PASSPHRASE

echo "Restaurando backup no banco de validação..."
pg_restore --dbname="$RESTORE_TEST_DATABASE_URL" --clean --if-exists --no-owner --no-acl "$TMP_DUMP"

echo "Conferindo integridade das tabelas restauradas..."
psql "$RESTORE_TEST_DATABASE_URL" -c "\
  SELECT 'employees' AS tabela, COUNT(*) FROM employees \
  UNION ALL SELECT 'employee_monthly_summaries', COUNT(*) FROM employee_monthly_summaries \
  UNION ALL SELECT 'audit_logs', COUNT(*) FROM audit_logs;"

echo "OK: Teste de restauração concluído com sucesso."
