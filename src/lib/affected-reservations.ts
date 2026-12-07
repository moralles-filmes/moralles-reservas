// Reservas ativas que caem num período bloqueado ou fechado. Bloqueio e data
// fechada só impedem reserva NOVA; as que já existiam continuam valendo até
// alguém cancelar (com aviso ao cliente) — esta é a régua de "quem é afetado".

export type AffectedReservation = {
  id: string;
  date: string;
  time: string;
  party_size: number;
  status: string;
  reservation_code: string;
  table_id: string | null;
  table?: { hall_id: string | null; number: number | string | null } | null;
  customer?: { name: string | null; phone: string | null } | null;
};

export type AffectedWindow =
  /** Bloqueio: instantes [fromIso, toIso); hallId nulo = loja toda. */
  | { kind: "block"; fromIso: string; toIso: string; hallId?: string | null }
  /** Data fechada: dias [fromDate, toDate] inclusivos; hallId nulo = loja toda. */
  | { kind: "closed"; fromDate: string; toDate: string; hallId: string | null };

/** Início da reserva em ms, lendo date+time como BRT. */
export function reservationStartMs(date: string, time: string): number {
  return Date.parse(`${date}T${time.slice(0, 5)}:00-03:00`);
}

/** Datas BRT (YYYY-MM-DD) que cobrem a janela, para filtrar no banco. */
export function windowDateRange(w: AffectedWindow): { from: string; to: string } {
  if (w.kind === "closed") return { from: w.fromDate, to: w.toDate };
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  });
  return { from: fmt.format(new Date(w.fromIso)), to: fmt.format(new Date(w.toIso)) };
}

// Salão específico: reserva com mesa de outro salão não é afetada; sem mesa entra (pode ser dele).
function inHall(r: AffectedReservation, hallId: string | null | undefined): boolean {
  return hallId == null || r.table_id == null || r.table?.hall_id === hallId;
}

export function filterAffected(rows: AffectedReservation[], w: AffectedWindow): AffectedReservation[] {
  const active = rows.filter((r) => (r.status === "pending" || r.status === "confirmed") && inHall(r, w.hallId));
  if (w.kind === "closed") {
    return active.filter((r) => r.date >= w.fromDate && r.date <= w.toDate);
  }
  const from = Date.parse(w.fromIso);
  const to = Date.parse(w.toIso);
  return active.filter((r) => {
    const start = reservationStartMs(r.date, r.time);
    return start >= from && start < to;
  });
}

/** Reserva sem mesa num bloqueio/fechamento de um salão só: o dono decide se é dele. */
export function isUncertainHall(r: AffectedReservation, w: AffectedWindow): boolean {
  return w.hallId != null && r.table_id == null;
}

type BlockLike = { blocked_from: string; blocked_to: string; table_id: string | null; hall_id?: string | null; title?: string | null; reason?: string | null };
type SpecialLike = { date: string; end_date: string | null; is_closed: boolean; hall_id: string | null; name: string };

export type DayRestriction =
  | { kind: "closed"; label: string; partial: boolean; window: AffectedWindow }
  | { kind: "blocked"; label: string; partial: boolean; window: AffectedWindow };

/**
 * O que restringe reservas num dia (BRT): data fechada vence bloqueio. Bloqueio
 * de mesa não conta (a casa segue aceitando nas outras); bloqueio ou fechamento
 * de um salão só é `partial`.
 */
export function dayRestriction(dateKey: string, blocks: BlockLike[], specials: SpecialLike[]): DayRestriction | null {
  const closed = specials.find((s) => s.is_closed && s.date <= dateKey && (s.end_date ?? s.date) >= dateKey);
  if (closed) {
    return {
      kind: "closed", label: closed.name, partial: closed.hall_id != null,
      window: { kind: "closed", fromDate: dateKey, toDate: dateKey, hallId: closed.hall_id },
    };
  }
  const dayStart = Date.parse(`${dateKey}T00:00:00-03:00`);
  const dayEnd = dayStart + 24 * 60 * 60_000;
  const block = blocks.find((b) => b.table_id == null
    && Date.parse(b.blocked_from) < dayEnd && Date.parse(b.blocked_to) > dayStart);
  if (!block) return null;
  const from = Math.max(dayStart, Date.parse(block.blocked_from));
  const to = Math.min(dayEnd, Date.parse(block.blocked_to));
  return {
    kind: "blocked", label: block.title ?? block.reason ?? "Bloqueio", partial: block.hall_id != null,
    window: { kind: "block", fromIso: new Date(from).toISOString(), toIso: new Date(to).toISOString(), hallId: block.hall_id ?? null },
  };
}
