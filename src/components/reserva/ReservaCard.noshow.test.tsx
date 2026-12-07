// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ReservaCard } from "./ReservaCard";
import { reservaStatusErrorMessage } from "@/hooks/useReservas";
import type { Reserva } from "@/types/reserva";

const mock = vi.hoisted(() => ({ isGerente: false, tolerance: 5 }));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/hooks/useReservas", async (orig) => ({
  ...(await orig<typeof import("@/hooks/useReservas")>()),
  useUpdateReservaStatus: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/useMesaAcoes", () => ({
  useReservationPresence: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/useReservationDuration", () => ({ useReservationDuration: () => 90 }));
vi.mock("@/hooks/useReservationTolerance", () => ({ useReservationTolerance: () => mock.tolerance }));
vi.mock("@/hooks/useCurrentUnit", () => ({
  useCurrentUnit: () => ({ unit_id: "u1", isGerente: mock.isGerente }),
}));

// 07/12/2026 19:00 BRT.
const NOW = Date.parse("2026-12-07T19:00:00-03:00");

function reserva(over: Partial<Reserva> = {}): Reserva {
  return {
    id: "r1", unit_id: "u1", date: "2026-12-07", time: "19:30:00", party_size: 2,
    status: "confirmed", notes: null, reservation_code: "ABC123", customer: { name: "Ana" },
    arrived_at: null, released_at: null, ...over,
  } as unknown as Reserva;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mock.isGerente = false;
  mock.tolerance = 5;
});

describe("ReservaCard — Não compareceu", () => {
  it("antes do horário não aparece (operador não vê ação nenhuma)", () => {
    render(<ReservaCard reserva={reserva()} showActions />);
    expect(screen.queryByRole("button", { name: "Não compareceu" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Cancelar" })).not.toBeInTheDocument();
  });

  it("antes do horário, gerente vê só Cancelar", () => {
    mock.isGerente = true;
    render(<ReservaCard reserva={reserva()} showActions />);
    expect(screen.queryByRole("button", { name: "Não compareceu" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Cancelar" })).toBeInTheDocument();
  });

  it("dentro da tolerância ainda não aparece; depois aparece", () => {
    vi.setSystemTime(Date.parse("2026-12-07T19:34:00-03:00"));
    const { unmount } = render(<ReservaCard reserva={reserva()} showActions />);
    expect(screen.queryByRole("button", { name: "Não compareceu" })).not.toBeInTheDocument();
    unmount();
    vi.setSystemTime(Date.parse("2026-12-07T19:35:00-03:00"));
    render(<ReservaCard reserva={reserva()} showActions />);
    expect(screen.getByRole("button", { name: "Não compareceu" })).toBeInTheDocument();
  });

  it("cliente que chegou não pode virar Não compareceu", () => {
    vi.setSystemTime(Date.parse("2026-12-07T20:00:00-03:00"));
    render(<ReservaCard reserva={reserva({ arrived_at: "2026-12-07T22:31:00Z" })} showActions />);
    expect(screen.queryByRole("button", { name: "Não compareceu" })).not.toBeInTheDocument();
  });
});

describe("reservaStatusErrorMessage", () => {
  it("traduz os erros dos triggers", () => {
    expect(reservaStatusErrorMessage({ code: "23514", message: "no_show_too_early" })).toMatch(/depois do horário/);
    expect(reservaStatusErrorMessage({ code: "P0001", message: "operador_cannot_cancel" })).toMatch(/gerente ou proprietário/);
    expect(reservaStatusErrorMessage({ message: "" })).toBe("Erro ao atualizar a situação da reserva.");
  });
});
