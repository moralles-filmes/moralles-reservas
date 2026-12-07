// @vitest-environment jsdom
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PartySizeInput } from "./PartySizeInput";

function Harness({ initial = 2, onValue }: { initial?: number; onValue?: (n: number) => void }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <PartySizeInput
        value={value}
        onChange={(n) => {
          setValue(n);
          onValue?.(n);
        }}
      />
      <output data-testid="valor">{value}</output>
    </>
  );
}

const field = () => screen.getByLabelText("Número de pessoas") as HTMLInputElement;

it("apaga o campo sem voltar para o mínimo e aceita um número novo", () => {
  render(<Harness initial={2} />);
  fireEvent.change(field(), { target: { value: "" } });
  expect(field().value).toBe("");
  fireEvent.change(field(), { target: { value: "1" } });
  expect(field().value).toBe("1");
  fireEvent.change(field(), { target: { value: "15" } });
  expect(field().value).toBe("15");
  expect(screen.getByTestId("valor")).toHaveTextContent("15");
});

it("no blur com o campo vazio volta para o valor anterior", () => {
  const onValue = vi.fn();
  render(<Harness initial={4} onValue={onValue} />);
  fireEvent.change(field(), { target: { value: "" } });
  fireEvent.blur(field());
  expect(field().value).toBe("4");
  expect(onValue).not.toHaveBeenCalled();
});

it("fora da faixa não muda durante a digitação e é limitado no blur", () => {
  render(<Harness initial={2} />);
  fireEvent.change(field(), { target: { value: "80" } });
  expect(field().value).toBe("80");
  fireEvent.blur(field());
  expect(field().value).toBe("50");
  expect(screen.getByTestId("valor")).toHaveTextContent("50");
});

it("botões +/- continuam funcionando e atualizam o campo", () => {
  render(<Harness initial={3} />);
  fireEvent.click(screen.getByRole("button", { name: "Aumentar número de pessoas" }));
  expect(field().value).toBe("4");
  fireEvent.click(screen.getByRole("button", { name: "Diminuir número de pessoas" }));
  fireEvent.click(screen.getByRole("button", { name: "Diminuir número de pessoas" }));
  expect(field().value).toBe("2");
  expect(screen.getByTestId("valor")).toHaveTextContent("2");
});
