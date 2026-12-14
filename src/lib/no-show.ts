// "Não compareceu" só a partir do horário da reserva + tolerância (BRT).
// Gêmeo do trigger app_private.guard_no_show_after_start
// (supabase/migrations/20261207120000_no_show_only_after_start.sql): mesma
// leitura da tolerância (número ou string de dígitos, 0..240, padrão 0).

export const NO_SHOW_TOLERANCE_MAX = 240;

export function parseToleranceMinutes(raw: unknown): number {
  let n = 0;
  if (typeof raw === "number" && Number.isFinite(raw)) n = Math.floor(raw);
  else if (typeof raw === "string" && /^\s*\d{1,4}\s*$/.test(raw)) n = Number(raw.trim());
  return Math.max(0, Math.min(n, NO_SHOW_TOLERANCE_MAX));
}

/** Instante (ms) a partir do qual a reserva pode ser marcada como não compareceu. */
export function noShowAllowedFromMs(date: string, time: string, toleranceMinutes: number): number {
  const start = Date.parse(`${date}T${time.slice(0, 5)}:00-03:00`);
  return start + parseToleranceMinutes(toleranceMinutes) * 60_000;
}

export function canMarkNoShow(date: string, time: string, toleranceMinutes: number, nowMs: number): boolean {
  const from = noShowAllowedFromMs(date, time, toleranceMinutes);
  return Number.isFinite(from) && nowMs >= from;
}
