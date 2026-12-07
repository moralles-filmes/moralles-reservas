import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  cancelActiveReservation,
  fetchActiveReservationsBetween,
  requestCancellationNotice,
} from "@/features/reservas/api";
import { filterAffected, windowDateRange, type AffectedWindow } from "@/lib/affected-reservations";

/** Reservas pendentes/confirmadas que caem na janela de um bloqueio ou data fechada. */
export function useAffectedReservations(unitId: string, w: AffectedWindow | null) {
  return useQuery({
    queryKey: ["reservas", unitId, "affected", w],
    enabled: !!unitId && !!w,
    queryFn: async () => {
      if (!w) return [];
      const { from, to } = windowDateRange(w);
      return filterAffected(await fetchActiveReservationsBetween(unitId, from, to), w);
    },
  });
}

export type BulkCancelResult = {
  cancelled: number;
  notified: number;
  notNotified: number;
  failed: number;
};

/**
 * Cancela uma a uma e pede o aviso ao cliente (send-cancellation), esperando cada
 * resposta para relatar o que de fato saiu. Só gerente/owner/platform_admin: o
 * trigger 057 recusa operador.
 */
export function useCancelReservationsAndNotify(unitId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]): Promise<BulkCancelResult> => {
      const result: BulkCancelResult = { cancelled: 0, notified: 0, notNotified: 0, failed: 0 };
      for (const id of ids) {
        if (!(await cancelActiveReservation(unitId, id))) {
          result.failed += 1;
          continue;
        }
        result.cancelled += 1;
        if (await requestCancellationNotice(id)) result.notified += 1;
        else result.notNotified += 1;
      }
      return result;
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ["reservas", unitId] });
      queryClient.invalidateQueries({ queryKey: ["reserva-stats", unitId] });
    },
  });
}
