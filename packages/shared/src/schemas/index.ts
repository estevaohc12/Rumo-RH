import { z } from 'zod';
import { USER_ROLES } from '../permissions/index.js';

/**
 * Schemas Zod compartilhados e regras de sanitização contra Formula Injection (CSV/Excel).
 */

const DANGEROUS_FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];

/**
 * Sanitiza strings para exportação segura em Excel/CSV (previne CSV/Formula Injection).
 * Se uma string começa com '=', '+', '-', '@', Tab ou CR, prefixamos com apóstrofo (').
 */
export function sanitizeSpreadsheetCell(value: string): string {
  const trimmed = value.trimStart();
  if (trimmed.length === 0) return value;
  const firstChar = trimmed[0];
  if (firstChar && DANGEROUS_FORMULA_PREFIXES.includes(firstChar)) {
    return `'${value}`;
  }
  return value;
}

export const CompetencyParamSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
});

export const CompanyCodeSchema = z
  .string()
  .trim()
  .min(1, 'Código da empresa é obrigatório')
  .max(20, 'Código da empresa excede 20 caracteres')
  .regex(/^[A-Za-z0-9_-]+$/, 'Código da empresa inválido');

export const EmployeeCodeSchema = z
  .string()
  .trim()
  .min(1, 'Código do funcionário é obrigatório')
  .max(40, 'Código do funcionário excede 40 caracteres')
  .regex(/^[A-Za-z0-9_-]+$/, 'Código do funcionário inválido');

/**
 * Chave natural mínima LGPD: empresa_codigo + codigo_funcionario.
 * Sem CPF, sem PIS, sem CTPS ou série.
 */
export const EmployeeNaturalKeySchema = z.object({
  companyCode: CompanyCodeSchema,
  employeeCode: EmployeeCodeSchema,
});

export const MonetaryStringSchema = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, 'Valor monetário deve ser positivo com até 2 casas decimais');

export const StagingRowInputSchema = z.object({
  sourcePage: z.number().int().min(1).default(1),
  sourceLineNumber: z.number().int().min(1),
  companyCode: CompanyCodeSchema,
  employeeCode: EmployeeCodeSchema,
  fullName: z.string().trim().min(2).max(180),
  sectorCode: z.string().trim().min(1).max(40),
  jobTitle: z.string().trim().min(2).max(140),
  bondType: z.enum(['clt', 'pro_labore', 'estagio', 'aprendiz', 'autonomo']).default('clt'),
  weeklyHours: z.number().positive().max(60).default(44),
  monthlyDivisorHours: z.number().positive().max(300).default(220),
  isPartialMonth: z.boolean().default(false),
  partialMonthReason: z.string().trim().max(160).optional(),
  baseSalary: MonetaryStringSchema,
  additions: MonetaryStringSchema,
  overtime50Amount: MonetaryStringSchema.default('0.00'),
  overtime100Amount: MonetaryStringSchema.default('0.00'),
  discounts: MonetaryStringSchema,
  encargos: MonetaryStringSchema,
  benefits: MonetaryStringSchema,
  /**
   * Vale-transporte: null por padrão ("A confirmar com a contabilidade").
   * Nunca preenchido por suposição. Rubrica 232 é desconto, nunca custo de VT.
   */
  transportVoucher: MonetaryStringSchema.nullable().default(null),
  otherCosts: MonetaryStringSchema,
  declaredIndividualTotal: MonetaryStringSchema,
});

export type StagingRowInput = z.infer<typeof StagingRowInputSchema>;

export const CostFilterSchema = z.object({
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  companyCode: z.string().trim().optional(),
  sectorCode: z.string().trim().optional(),
  employeeCode: z.string().trim().optional(),
  employeeNameQuery: z.string().trim().max(100).optional(),
  jobTitleQuery: z.string().trim().max(100).optional(),
  categoryCode: z.string().trim().optional(),
  bondType: z.enum(['clt', 'pro_labore', 'estagio', 'aprendiz', 'autonomo', 'all']).default('all'),
  minTotalCost: MonetaryStringSchema.optional(),
  maxTotalCost: MonetaryStringSchema.optional(),
});

export type CostFilter = z.infer<typeof CostFilterSchema>;

export const UserRoleSchema = z.enum(USER_ROLES);
