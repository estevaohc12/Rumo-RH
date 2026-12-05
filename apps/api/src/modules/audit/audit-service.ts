import crypto from 'node:crypto';
import type { UserRole } from '@rumo-rh/shared';

/**
 * Lista de campos sensíveis que NUNCA podem ser gravados em logs de aplicação
 * ou metadados de auditoria em texto puro (Conformidade LGPD — Minimização).
 */
const SENSITIVE_FIELD_PATTERNS = [
  /salary/i,
  /salario/i,
  /amount/i,
  /valor/i,
  /cpf/i,
  /documento/i,
  /password/i,
  /senha/i,
  /secret/i,
  /token/i,
  /pro_labore/i,
  /remuneracao/i,
  /encargo/i,
  /beneficio/i,
  /minTotalCost/i,
  /maxTotalCost/i,
  /employeeName/i,
  /^q$/i,
];

export function redactSensitiveMetadata(
  input: Record<string, unknown>
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(input)) {
    const isSensitive = SENSITIVE_FIELD_PATTERNS.some((regex) => regex.test(key));
    if (isSensitive) {
      sanitized[key] = '[REDACTED_LGPD_PROTECTED]';
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      sanitized[key] = redactSensitiveMetadata(value as Record<string, unknown>);
    } else {
      sanitized[key] = value;
    }
  }

  return sanitized;
}

export interface AuditEntryInput {
  actorUserId: string;
  actorRole: UserRole;
  actorIp: string;
  action:
    | 'IMPORT_UPLOAD'
    | 'STAGING_MANUAL_EDIT'
    | 'IMPORT_CONFIRM'
    | 'IMPORT_REJECT'
    | 'COMPETENCY_RETIFY_VERSION'
    | 'REPORT_EXPORT_PDF'
    | 'REPORT_EXPORT_EXCEL'
    | 'PERMISSION_CHANGE'
    | 'SECTOR_CONFIG_CHANGE';
  targetEntity: string;
  targetId: string;
  metadata: Record<string, unknown>;
  previousIntegrityHash?: string;
}

export interface ImmutableAuditRecord {
  id: string;
  occurredAt: string;
  actorUserId: string;
  actorRole: UserRole;
  actorIp: string;
  action: AuditEntryInput['action'];
  targetEntity: string;
  targetId: string;
  metadataRedacted: Record<string, unknown>;
  integrityHash: string;
}

/**
 * Cria um registro de auditoria sanitizado e assinado com hash SHA-256 encadeado,
 * permitindo detectar qualquer tentativa de adulteração na trilha de auditoria.
 */
export function buildImmutableAuditRecord(
  input: AuditEntryInput,
  hmacSecret: string
): ImmutableAuditRecord {
  const id = crypto.randomUUID();
  const occurredAt = new Date().toISOString();
  const metadataRedacted = redactSensitiveMetadata(input.metadata);

  const canonicalPayload = JSON.stringify({
    id,
    occurredAt,
    actorUserId: input.actorUserId,
    actorRole: input.actorRole,
    action: input.action,
    targetEntity: input.targetEntity,
    targetId: input.targetId,
    metadataRedacted,
    previousHash: input.previousIntegrityHash ?? 'GENESIS',
  });

  const integrityHash = crypto
    .createHmac('sha256', hmacSecret)
    .update(canonicalPayload)
    .digest('hex');

  return {
    id,
    occurredAt,
    actorUserId: input.actorUserId,
    actorRole: input.actorRole,
    actorIp: input.actorIp,
    action: input.action,
    targetEntity: input.targetEntity,
    targetId: input.targetId,
    metadataRedacted,
    integrityHash,
  };
}
