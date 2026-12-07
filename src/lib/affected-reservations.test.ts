import { describe, expect, it } from "vitest";
import { dayRestriction, filterAffected, isUncertainHall, windowDateRange, type AffectedReservation } from "./affected-reservations";

const r = (over: Partial<AffectedReservation>): AffectedReservation => ({
  id: "r", date: "2026-12-07", time: "19:30:00", party_size: 2, status: "confirmed",
  reservation_code: "X", table_id: "t1", table: { hall_id: "h1", number: 1 }, ...over,
});

describe("filterAffected — bloqueio", () => {
  // Dia inteiro 07/12 em BRT (como o modal grava: 00:00–23:59 -03:00).
  const w = { kind: "block" as const, fromIso: "2026-12-07T03:00:00.000Z", toIso: "2026-12-08T02:59:00.000Z" };
  it("pega pendente/confirmada no dia e ignora cancelada, no_show e outros dias", () => {
    const rows = [
      r({ id: "a" }), r({ id: "b", status: "pending", time: "12:00:00" }),
      r({ id: "c", status: "cancelled" }), r({ id: "d", status: "no_show" }),
      r({ id: "e", date: "2026-12-08" }), r({ id: "f", date: "2026-12-06", time: "23:30:00" }),
    ];
    expect(filterAffected(rows, w).map((x) => x.id)).toEqual(["a", "b"]);
  });
  it("bloqueio parcial (18h–20h) só pega quem começa dentro", () => {
    const p = { kind: "block" as const, fromIso: "2026-12-07T21:00:00.000Z", toIso: "2026-12-07T23:00:00.000Z" };
    const rows = [r({ id: "in", time: "19:30:00" }), r({ id: "end", time: "20:00:00" }), r({ id: "before", time: "17:59:00" })];
    expect(filterAffected(rows, p).map((x) => x.id)).toEqual(["in"]);
  });
  it("datas BRT da janela", () => {
    expect(windowDateRange(w)).toEqual({ from: "2026-12-07", to: "2026-12-07" });
  });
});

describe("filterAffected — data fechada", () => {
  it("loja toda: todos os dias do intervalo", () => {
    const w = { kind: "closed" as const, fromDate: "2026-12-24", toDate: "2026-12-25", hallId: null };
    const rows = [r({ id: "a", date: "2026-12-24" }), r({ id: "b", date: "2026-12-25" }), r({ id: "c", date: "2026-12-26" })];
    expect(filterAffected(rows, w).map((x) => x.id)).toEqual(["a", "b"]);
  });
  it("um salão: tira outro salão, mantém sem mesa como incerta", () => {
    const w = { kind: "closed" as const, fromDate: "2026-12-07", toDate: "2026-12-07", hallId: "h1" };
    const rows = [r({ id: "h1" }), r({ id: "h2", table: { hall_id: "h2", number: 9 } }), r({ id: "none", table_id: null, table: null })];
    const got = filterAffected(rows, w);
    expect(got.map((x) => x.id)).toEqual(["h1", "none"]);
    expect(got.map((x) => isUncertainHall(x, w))).toEqual([false, true]);
  });
});

describe("dayRestriction", () => {
  const blocks = [
    { blocked_from: "2026-12-07T03:00:00Z", blocked_to: "2026-12-08T02:59:00Z", table_id: null, hall_id: null, title: "Sem Reservas" },
    { blocked_from: "2026-12-10T03:00:00Z", blocked_to: "2026-12-11T02:59:00Z", table_id: "t1", hall_id: null, title: "Mesa 1" },
  ];
  const specials = [{ date: "2026-12-24", end_date: "2026-12-25", is_closed: true, hall_id: null, name: "Natal" }];
  it("bloqueio da loja marca o dia; de mesa não", () => {
    expect(dayRestriction("2026-12-07", blocks, specials)).toMatchObject({ kind: "blocked", label: "Sem Reservas", partial: false });
    expect(dayRestriction("2026-12-10", blocks, specials)).toBeNull();
    expect(dayRestriction("2026-12-08", blocks, specials)).toBeNull();
  });
  it("data fechada vence e cobre o intervalo", () => {
    expect(dayRestriction("2026-12-25", blocks, specials)).toMatchObject({ kind: "closed", label: "Natal" });
  });
});
