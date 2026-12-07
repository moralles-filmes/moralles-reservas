import { useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useNumericDraft } from "@/hooks/useNumericDraft";
import { parseNumericDraft } from "@/lib/numeric-input";

export type TablesRangeValue = {
  count: number;
  min: number;
  max: number;
};

type Props = {
  value: TablesRangeValue;
  onChange: (next: TablesRangeValue) => void;
  /** Mostra o campo de quantidade ("X mesas"). Em modo de edição de 1 mesa pode ocultar. */
  showCount?: boolean;
};

export function TablesRangeInput({ value, onChange, showCount = true }: Props) {
  const [isRange, setIsRange] = useState(value.max > value.min);
  // Cada campo guarda o texto digitado (pode ficar vazio). Valor válido (≥ 1) já
  // sobe ao pai durante a digitação; vazio/inválido só se resolve no blur, com
  // os clamps abaixo — nunca volta para 0/1 enquanto o usuário apaga.
  const [countDraft, setCountDraft] = useNumericDraft(value.count);
  const [minDraft, setMinDraft] = useNumericDraft(value.min);
  const [maxDraft, setMaxDraft] = useNumericDraft(value.max);

  const typed = (draft: string): number | null => {
    const n = parseNumericDraft(draft);
    return n !== null && n >= 1 ? n : null;
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2 text-sm">
        {showCount && (
          <Field label="Mesas">
            <Input
              type="number"
              min={1}
              className="w-20"
              value={countDraft}
              onChange={(e) => {
                setCountDraft(e.target.value);
                const n = typed(e.target.value);
                if (n !== null) onChange({ ...value, count: n });
              }}
              onBlur={() => {
                const count = Math.max(1, typed(countDraft) ?? value.count);
                setCountDraft(String(count));
                if (count !== value.count) onChange({ ...value, count });
              }}
            />
          </Field>
        )}
        <span className="pb-2 text-muted-foreground">de</span>
        <Field label="Mínimo">
          <Input
            type="number"
            min={1}
            className="w-20"
            value={minDraft}
            onChange={(e) => {
              setMinDraft(e.target.value);
              const n = typed(e.target.value);
              if (n !== null) onChange({ ...value, min: n });
            }}
            onBlur={() => {
              const min = Math.max(1, typed(minDraft) ?? value.min);
              const max = isRange ? Math.max(min, value.max) : min;
              setMinDraft(String(min));
              if (min !== value.min || max !== value.max) onChange({ ...value, min, max });
            }}
          />
        </Field>
        {isRange && (
          <>
            <span className="pb-2 text-muted-foreground">a</span>
            <Field label="Máximo">
              <Input
                type="number"
                min={1}
                className="w-20"
                value={maxDraft}
                onChange={(e) => {
                  setMaxDraft(e.target.value);
                  const n = typed(e.target.value);
                  if (n !== null) onChange({ ...value, max: n });
                }}
                onBlur={() => {
                  const max = Math.max(value.min, typed(maxDraft) ?? value.max);
                  setMaxDraft(String(max));
                  if (max !== value.max) onChange({ ...value, max });
                }}
              />
            </Field>
          </>
        )}
        <span className="pb-2 text-muted-foreground">lugares</span>
      </div>

      <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer">
        <Switch
          checked={isRange}
          onCheckedChange={(checked) => {
            setIsRange(checked);
            onChange({ ...value, max: checked ? Math.max(value.min + 1, value.max) : value.min });
          }}
        />
        Capacidade variável (ex: 4 a 6 lugares)
      </label>
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <Label className="text-[11px] text-muted-foreground">{label}</Label>
      {children}
    </div>
  );
}
