// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { VoucherRuleDialog } from "./VoucherRuleDialog";

const { createMutate, toastError } = vi.hoisted(() => ({ createMutate: vi.fn(), toastError: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: toastError, success: vi.fn() } }));
vi.mock("@/hooks/useVouchers", () => ({
  TRIGGER_LABEL: { after_rating: "Após avaliação", birthday: "Aniversário", frequency: "Frequência", manual: "Manual" },
  TRIGGER_DESCRIPTION: { after_rating: "", birthday: "", frequency: "", manual: "" },
  useCreateVoucherRule: () => ({ mutateAsync: createMutate, isPending: false }),
  useUpdateVoucherRule: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

beforeEach(() => {
  createMutate.mockReset();
  createMutate.mockResolvedValue({});
  toastError.mockReset();
});

function setup() {
  render(<VoucherRuleDialog open onOpenChange={vi.fn()} unitId="unit-1" />);
  fireEvent.change(screen.getByLabelText("Nome da regra"), { target: { value: "Fidelidade" } });
}

it("apaga o desconto sem voltar para 1 e salva o número novo digitado", async () => {
  setup();
  const discount = screen.getByLabelText("Desconto (%)") as HTMLInputElement;
  fireEvent.change(discount, { target: { value: "" } });
  expect(discount.value).toBe("");
  fireEvent.change(discount, { target: { value: "2" } });
  fireEvent.change(discount, { target: { value: "25" } });
  expect(discount.value).toBe("25");

  fireEvent.click(screen.getByRole("button", { name: "Criar regra" }));
  await vi.waitFor(() => expect(createMutate).toHaveBeenCalledTimes(1));
  expect(createMutate).toHaveBeenCalledWith(
    expect.objectContaining({ discount_percent: 25, validity_days: 30, min_rating: 4 }),
  );
});

it("campo obrigatório vazio mostra o erro em vez de salvar 1", async () => {
  setup();
  fireEvent.change(screen.getByLabelText("Validade (dias)"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("button", { name: "Criar regra" }));
  await vi.waitFor(() =>
    expect(toastError).toHaveBeenCalledWith("Validade deve ser um inteiro entre 1 e 365 dias"),
  );
  expect(createMutate).not.toHaveBeenCalled();
});

it("nota mínima vazia mostra o erro de nota", async () => {
  setup();
  const minRating = screen.getByLabelText("Nota mínima para emitir") as HTMLInputElement;
  fireEvent.change(minRating, { target: { value: "" } });
  expect(minRating.value).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Criar regra" }));
  await vi.waitFor(() =>
    expect(toastError).toHaveBeenCalledWith("Nota mínima deve ser um inteiro entre 1 e 5"),
  );
  expect(createMutate).not.toHaveBeenCalled();
});
