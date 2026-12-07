// Campo numérico editável guarda o TEXTO enquanto o usuário digita (pode ficar
// vazio). Converter em número a cada tecla com `parseInt(v) || 1` faz o campo
// voltar sozinho para 1/0 ao apagar, e digitar "15" vira "115". A conversão e a
// validação acontecem no blur ou no salvar, com estas funções.

export interface NumericDraftOptions {
  /** Aceita casas decimais ("12,5" ou "12.5"). Padrão: só inteiros. */
  allowDecimal?: boolean;
}

const INTEGER_RE = /^\d+$/;
const DECIMAL_RE = /^\d+(?:[.,]\d+)?$/;

/**
 * Converte o rascunho de um campo numérico em número.
 * Devolve `null` quando vazio ou inválido (sinal, letras, expoente, decimal num
 * campo inteiro): quem chama decide entre mostrar erro ou manter o valor anterior.
 */
export function parseNumericDraft(
  draft: string | null | undefined,
  options: NumericDraftOptions = {},
): number | null {
  if (typeof draft !== "string") return null;
  const text = draft.trim();
  if (!text) return null;
  const re = options.allowDecimal ? DECIMAL_RE : INTEGER_RE;
  if (!re.test(text)) return null;
  const n = Number(text.replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/** Texto inicial do rascunho a partir do valor salvo (`null`/não finito → vazio). */
export function numericDraftOf(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}
