import { useQuery } from "@tanstack/react-query";
import { fetchReservationToleranceSetting } from "@/features/reservas/api";
import { parseToleranceMinutes } from "@/lib/no-show";

/** Tolerância de atraso (`reservation_tolerance_minutes`), em minutos. Ausente ou inválida = 0, como no banco. */
export function useReservationTolerance(unitId: string): number {
  const q = useQuery({
    queryKey: ["settings", unitId, "reservation_tolerance_minutes"],
    queryFn: () => fetchReservationToleranceSetting(unitId),
    enabled: !!unitId,
    staleTime: 5 * 60_000,
  });
  return parseToleranceMinutes(q.data);
}
