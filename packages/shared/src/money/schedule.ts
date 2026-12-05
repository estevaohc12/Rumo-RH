import Decimal from 'decimal.js';

export interface WorkScheduleInput {
  entryTime: string; // "HH:MM" (ex: "07:00")
  exitTime: string; // "HH:MM" (ex: "16:48")
  breakMinutes: number; // Ex: 60
  daysPerWeek?: number; // Padrão 5 (segunda a sexta)
  monthlyDivisorHours?: number; // Padrão configurável 220
}

export interface WorkScheduleMetrics {
  dailyMinutes: number;
  dailyHoursDecimal: string; // Ex: "8.80" (equivale a 8h48min)
  dailyHoursFormatted: string; // Ex: "08h48"
  weeklyHoursDecimal: string; // Ex: "44.00"
  monthlyDivisorHours: string; // Ex: "220.00"
}

function parseTimeToMinutes(timeStr: string): number {
  const match = timeStr.trim().match(/^(\d{2}):(\d{2})(?::\d{2})?$/);
  if (!match) {
    throw new Error(`HORARIO_INVALIDO: Formato esperado HH:MM ("${timeStr}").`);
  }
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    throw new Error(`HORARIO_FORA_DO_LIMITE: "${timeStr}".`);
  }
  return hours * 60 + minutes;
}

/**
 * Calcula deterministicamente horas diárias, semanais e divisor mensal a partir de
 * entrada, saída e intervalo (Seção 7.1 — sem controle de ponto nem banco de horas).
 * Padrão: 07:00 às 16:48 com 60 min de intervalo = 8h48/dia (8.80h), 44h/sem, divisor 220h.
 */
export function calculateWorkScheduleMetrics(
  input: WorkScheduleInput
): WorkScheduleMetrics {
  const entryMin = parseTimeToMinutes(input.entryTime);
  const exitMin = parseTimeToMinutes(input.exitTime);
  const breakMin = input.breakMinutes;
  const daysPerWeek = input.daysPerWeek ?? 5;
  const divisor = input.monthlyDivisorHours ?? 220;

  if (exitMin <= entryMin) {
    throw new Error('JORNADA_INVALIDA: Horário de saída deve ser posterior ao de entrada.');
  }
  if (breakMin < 0 || breakMin >= exitMin - entryMin) {
    throw new Error('INTERVALO_INVALIDO: Intervalo deve ser menor que a duração do turno.');
  }
  if (daysPerWeek < 1 || daysPerWeek > 7) {
    throw new Error('DIAS_SEMANA_INVALIDO: Deve estar entre 1 e 7.');
  }
  if (divisor <= 0) {
    throw new Error('DIVISOR_INVALIDO: Divisor mensal deve ser maior que zero.');
  }

  const dailyMinutes = exitMin - entryMin - breakMin;
  const dailyHoursDec = new Decimal(dailyMinutes).div(60);
  const weeklyHoursDec = dailyHoursDec.times(daysPerWeek);

  const wholeH = Math.floor(dailyMinutes / 60);
  const remM = dailyMinutes % 60;
  const dailyHoursFormatted = `${String(wholeH).padStart(2, '0')}h${String(remM).padStart(2, '0')}`;

  return {
    dailyMinutes,
    dailyHoursDecimal: dailyHoursDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    dailyHoursFormatted,
    weeklyHoursDecimal: weeklyHoursDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
    monthlyDivisorHours: new Decimal(divisor).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2),
  };
}
