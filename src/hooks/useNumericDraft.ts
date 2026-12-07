import { useEffect, useState } from "react";
import { numericDraftOf, parseNumericDraft } from "@/lib/numeric-input";

/**
 * Rascunho de texto para um campo numérico cujo dono guarda `number`.
 * Ressincroniza quando o valor muda por fora (botões +/-, reset do form), mas
 * não sobrescreve o que o usuário está digitando quando o rascunho já
 * representa o mesmo número (ex.: "05") ou está vazio sem mudança externa.
 */
export function useNumericDraft(value: number) {
  const [draft, setDraft] = useState(() => numericDraftOf(value));
  useEffect(() => {
    setDraft((current) => (parseNumericDraft(current) === value ? current : numericDraftOf(value)));
  }, [value]);
  return [draft, setDraft] as const;
}
