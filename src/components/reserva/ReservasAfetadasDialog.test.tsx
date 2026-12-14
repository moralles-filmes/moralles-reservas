// @vitest-environment jsdom
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ReservasAfetadasDialog } from "./ReservasAfetadasDialog";

const mock = vi.hoisted(() => ({
  isGerente: true,
  rows: [] as unknown[],
  mutate: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), warning: vi.fn(), error: vi.fn() } }));
vi.mock("@/hooks/useCurrentUnit", () => ({ useCurrentUnit: () => ({ unit_id: "u1", isGerente: mock.isGerente }) }));
vi.mock("@/hooks/useAffectedReservations", () => ({
  useAffectedReservations: () => ({ data: mock.rows, isLoading: false, isError: false }),
  useCancelReservationsAndNotify: () => ({ mutate: mock.mutate, isPending: false }),
}));

const w = { kind: "block" as const, fromIso: "2026-12-07T03:00:00Z", toIso: "2026-12-08T02:59:00Z" };
const row = (id: string, name: string) => ({
  id, date: "2026-12-07", time: "19:30:00", party_size: 2, status: "confirmed",
  reservation_code: id.toUpperCase(), table_id: "t1", table: { hall_id: "h1", number: 1 }, customer: { name, phone: "11999999999" },
});

beforeEach(() => {
  mock.isGerente = true;
  mock.rows = [row("a", "Bianca"), row("b", "Felipe")];
  mock.mutate.mockReset();
});

describe("ReservasAfetadasDialog", () => {
  it("sem reservas fecha sozinho", async () => {
    mock.rows = [];
    const onClose = vi.fn();
    render(<ReservasAfetadasDialog unitId="u1" window={w} label="bloqueio" onClose={onClose} />);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it("lista e cancela as selecionadas avisando os clientes", () => {
    render(<ReservasAfetadasDialog unitId="u1" window={w} label="bloqueio" onClose={vi.fn()} />);
    expect(screen.getByText("2 reservas continuam valendo")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "Selecionar reserva B" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancelar 1 e avisar cliente" }));
    expect(mock.mutate).toHaveBeenCalledWith(["a"], expect.anything());
  });

  it("operador vê a lista sem botão de cancelar", () => {
    mock.isGerente = false;
    render(<ReservasAfetadasDialog unitId="u1" window={w} label="bloqueio" onClose={vi.fn()} />);
    expect(screen.getByText(/Bianca/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /e avisar/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Manter reservas" })).toBeInTheDocument();
  });
});
