import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";
import { toast } from "sonner";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { useCurrentUnit } from "@/hooks/useCurrentUnit";
import {
  useAffectedReservations,
  useCancelReservationsAndNotify,
  type BulkCancelResult,
} from "@/hooks/useAffectedReservations";
import { isUncertainHall, type AffectedWindow } from "@/lib/affected-reservations";
import { formatDateBR } from "@/lib/utils";

type Props = {
  unitId: string;
  window: AffectedWindow;
  /** "bloqueio" ou "data fechada", para o texto. */
  label: string;
  onClose: () => void;
};

/**
 * Depois de salvar um bloqueio ou uma data fechada: lista as reservas ativas do
 * período (que continuam valendo) e oferece cancelar e avisar os clientes.
 * Sem reservas afetadas, fecha sozinho sem aparecer.
 */
export function ReservasAfetadasDialog({ unitId, window: w, label, onClose }: Props) {
  const unit = useCurrentUnit();
  const canCancel = unit?.isGerente ?? false;
  const { data, isLoading, isError } = useAffectedReservations(unitId, w);
  const cancel = useCancelReservationsAndNotify(unitId);
  const rows = useMemo(() => data ?? [], [data]);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  useEffect(() => {
    setSelected(new Set(rows.filter((r) => !isUncertainHall(r, w)).map((r) => r.id)));
  }, [rows, w]);

  useEffect(() => {
    if (!isLoading && !isError && rows.length === 0) onClose();
  }, [isLoading, isError, rows.length, onClose]);

  if (isLoading || (!isError && rows.length === 0)) return null;

  const toggle = (id: string, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const handleCancel = () => {
    const ids = rows.filter((r) => selected.has(r.id)).map((r) => r.id);
    if (!ids.length) return;
    cancel.mutate(ids, {
      onSuccess: (res) => {
        reportResult(res);
        onClose();
      },
      onError: (err: Error) => toast.error(err.message || "Erro ao cancelar as reservas."),
    });
  };

  return (
    <AlertDialog open onOpenChange={(o) => !o && !cancel.isPending && onClose()}>
      <AlertDialogContent className="max-w-lg">
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 text-warning" />
            {isError
              ? "Não foi possível conferir as reservas do período"
              : `${rows.length} ${rows.length === 1 ? "reserva continua valendo" : "reservas continuam valendo"}`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {isError
              ? `O ${label} foi salvo, mas a lista de reservas não carregou. Confira a agenda do período antes de liberar a casa.`
              : `O ${label} impede reservas novas, mas não cancela as que já existem. Esses clientes não foram avisados e podem aparecer.`}
          </AlertDialogDescription>
        </AlertDialogHeader>

        {!isError && (
          <ul className="max-h-72 space-y-1 overflow-y-auto rounded-md border p-2 text-sm">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center gap-3 rounded px-2 py-1.5 hover:bg-muted/50">
                {canCancel && (
                  <Checkbox
                    checked={selected.has(r.id)}
                    onCheckedChange={(v) => toggle(r.id, v === true)}
                    aria-label={`Selecionar reserva ${r.reservation_code}`}
                    disabled={cancel.isPending}
                  />
                )}
                <span className="tabular w-24 shrink-0 text-muted-foreground">
                  {formatDateBR(r.date)} {r.time.slice(0, 5)}
                </span>
                <span className="min-w-0 flex-1 truncate">
                  {r.customer?.name || "—"} · {r.party_size} {r.party_size === 1 ? "pessoa" : "pessoas"}
                </span>
                {isUncertainHall(r, w) && (
                  <span className="shrink-0 text-[11px] text-muted-foreground">sem mesa</span>
                )}
              </li>
            ))}
          </ul>
        )}

        {!isError && !canCancel && (
          <p className="text-xs text-muted-foreground">
            Só gerente ou proprietário podem cancelar. Avise quem pode, ou fale com os clientes.
          </p>
        )}

        <AlertDialogFooter>
          <Button variant="outline" onClick={onClose} disabled={cancel.isPending}>
            Manter reservas
          </Button>
          {!isError && canCancel && (
            <Button
              variant="destructive"
              onClick={handleCancel}
              disabled={cancel.isPending || selected.size === 0}
            >
              {cancel.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Cancelar {selected.size} e avisar {selected.size === 1 ? "cliente" : "clientes"}
            </Button>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function reportResult(res: BulkCancelResult) {
  const parts = [`${res.cancelled} ${res.cancelled === 1 ? "reserva cancelada" : "reservas canceladas"}`];
  if (res.notified) parts.push(`${res.notified} ${res.notified === 1 ? "cliente avisado" : "clientes avisados"}`);
  if (res.notNotified) parts.push(`${res.notNotified} sem aviso (confira em Entregas ou avise por telefone)`);
  if (res.failed) parts.push(`${res.failed} não cancelada${res.failed === 1 ? "" : "s"} (mudou de situação ou sem permissão)`);
  if (res.failed || res.notNotified) toast.warning(parts.join(" · "));
  else toast.success(parts.join(" · "));
}
