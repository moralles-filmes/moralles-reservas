import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { parseToleranceMinutes } from "@/lib/no-show";

/** Tolerância de atraso (`reservation_tolerance_minutes`), em minutos. Ausente ou inválida = 0, como no banco. */
export function useReservationTolerance(unitId: string): number {
  const q = useQuery({
    queryKey: ["settings", unitId, "reservation_tolerance_minutes"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("settings")
        .select("value")
        .eq("unit_id", unitId)
        .eq("key", "reservation_tolerance_minutes")
        .maybeSingle();
      if (error) throw error;
      return data?.value ?? null;
    },
    enabled: !!unitId,
    staleTime: 5 * 60_000,
  });
  return parseToleranceMinutes(q.data);
}
