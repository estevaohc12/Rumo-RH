#!/usr/bin/env bash
set -euo pipefail

# ============================================================================
# RUMO RH — BACKUP CRIPTOGRAFADO DO BANCO POSTGRESQL (AES-256)
# Requer: pg_dump e openssl instalados em ambiente Linux/Docker.
# Variáveis obrigatórias: DATABASE_URL e BACKUP_PASSPHRASE
# ============================================================================

if [ -z "${DATABASE_URL:-}" ]; then
  echo "ERRO: DATABASE_URL não definida." >&2
  exit 1
fi

if [ -z "${BACKUP_PASSPHRASE:-}" ]; then
  echo "ERRO: BACKUP_PASSPHRASE não definida (obrigatória para criptografar o backup)." >&2
  exit 1
fi

BACKUP_DIR="${BACKUP_DIR:-./backups}"
mkdir -p "$BACKUP_DIR"

TIMESTAMP=$(date -u +"%Y%m%d_%H%M%S")
DUMP_FILE="${BACKUP_DIR}/rumo_rh_${TIMESTAMP}.dump"
ENC_FILE="${DUMP_FILE}.enc"

echo "Iniciando pg_dump..."
pg_dump "$DATABASE_URL" --format=custom --no-owner --no-acl --file="$DUMP_FILE"

echo "Criptografando backup com AES-256-CBC (PBKDF2)..."
openssl enc -aes-256-cbc -salt -pbkdf2 -iter 100000 \
  -in "$DUMP_FILE" -out "$ENC_FILE" -pass env:BACKUP_PASSPHRASE

# Remove o dump em texto/binário não criptografado imediatamente
rm -f "$DUMP_FILE"

sha256sum "$ENC_FILE" > "${ENC_FILE}.sha256"
echo "OK: Backup criptografado gerado com sucesso em $ENC_FILE"
