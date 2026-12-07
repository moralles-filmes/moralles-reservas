// Adapter de dados de reservas usado pelas telas de bloqueio, data fechada e
// "Não compareceu". As telas chamam estas funções, nunca o cliente Supabase.
import { supabase } from "@/lib/supabase";
import type { AffectedReservation } from "@/lib/affected-reservations";

const PAGE = 1000;

/** Valor cru de `reservation_tolerance_minutes` da unidade (null se ausente). */
export async function fetchReservationToleranceSetting(unitId: string): Promise<unknown> {
  const { data, error } = await supabase
    .from("settings")
    .select("value")
    .eq("unit_id", unitId)
    .eq("key", "reservation_tolerance_minutes")
    .maybeSingle();
  if (error) throw error;
  return data?.value ?? null;
}

/** Reservas pendentes/confirmadas da unidade entre duas datas (inclusivas), paginando até o fim. */
export async function fetchActiveReservationsBetween(unitId: string, from: string, to: string): Promise<AffectedReservation[]> {
  const rows: AffectedReservation[] = [];
  // PostgREST trunca em 1000 sem aviso.
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase
      .from("reservations")
      .select("id, date, time, party_size, status, reservation_code, table_id, table:tables(hall_id, number), customer:customers(name, phone)")
      .eq("unit_id", unitId)
      .in("status", ["pending", "confirmed"])
      .gte("date", from)
      .lte("date", to)
      .order("date")
      .order("time")
      .range(offset, offset + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as unknown as AffectedReservation[]));
    if (!data || data.length < PAGE) break;
  }
  return rows;
}

/** Cancela se ainda estiver pendente/confirmada. true = cancelou esta linha. */
export async function cancelActiveReservation(unitId: string, id: string): Promise<boolean> {
  const { data, error } = await supabase
    .from("reservations")
    .update({ status: "cancelled", updated_at: new Date().toISOString() })
    .eq("id", id)
    .eq("unit_id", unitId)
    .in("status", ["pending", "confirmed"])
    .select("id");
  // UPDATE que casa zero linhas devolve error null: confere o tamanho.
  return !error && !!data && data.length === 1;
}

/** Pede o aviso de cancelamento ao cliente. true = a mensagem foi aceita para envio. */
export async function requestCancellationNotice(id: string): Promise<boolean> {
  const { data, error } = await supabase.functions.invoke("send-cancellation", { body: { reservation_id: id } });
  const body = data as { success?: boolean; sent?: boolean } | null;
  // success:false (sem telefone, dependência fora) ou sent:false (WhatsApp desligado) = não avisado.
  return !error && body?.success !== false && body?.sent !== false;
}
