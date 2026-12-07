import { describe, expect, it } from "vitest";
import { numericDraftOf, parseNumericDraft } from "./numeric-input";

describe("parseNumericDraft", () => {
  it("devolve null para vazio, espaço e ausente (o campo pode ficar vazio)", () => {
    expect(parseNumericDraft("")).toBeNull();
    expect(parseNumericDraft("   ")).toBeNull();
    expect(parseNumericDraft(null)).toBeNull();
    expect(parseNumericDraft(undefined)).toBeNull();
  });

  it("converte inteiros, inclusive zero e zero à esquerda", () => {
    expect(parseNumericDraft("15")).toBe(15);
    expect(parseNumericDraft(" 7 ")).toBe(7);
    expect(parseNumericDraft("0")).toBe(0);
    expect(parseNumericDraft("05")).toBe(5);
  });

  it("recusa sinal, letras, expoente e decimal em campo inteiro", () => {
    for (const bad of ["-1", "+3", "1e3", "abc", "12a", "1.5", "1,5", ".5", "5."]) {
      expect(parseNumericDraft(bad)).toBeNull();
    }
  });

  it("aceita decimal com vírgula ou ponto só quando pedido", () => {
    expect(parseNumericDraft("12,5", { allowDecimal: true })).toBe(12.5);
    expect(parseNumericDraft("12.5", { allowDecimal: true })).toBe(12.5);
    expect(parseNumericDraft("12", { allowDecimal: true })).toBe(12);
    expect(parseNumericDraft("1,2,3", { allowDecimal: true })).toBeNull();
    expect(parseNumericDraft("12,", { allowDecimal: true })).toBeNull();
  });
});

describe("numericDraftOf", () => {
  it("vira texto para números finitos e vazio para o resto", () => {
    expect(numericDraftOf(4)).toBe("4");
    expect(numericDraftOf(0)).toBe("0");
    expect(numericDraftOf(null)).toBe("");
    expect(numericDraftOf(undefined)).toBe("");
    expect(numericDraftOf(Number.NaN)).toBe("");
  });
});
