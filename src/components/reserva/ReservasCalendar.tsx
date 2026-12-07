import { useState } from "react";
import { useReservas } from "@/hooks/useReservas";
import { ReservaCard } from "@/components/reserva/ReservaCard";
import { Card, CardContent } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Ban, ChevronLeft, ChevronRight } from "lucide-react";
import { formatDateBR, todayLocalISO } from "@/lib/utils";
import { useTableBlocks } from "@/hooks/useTableBlocks";
import { useSpecialDates } from "@/hooks/useSpecialDates";
import { dayRestriction, type AffectedWindow } from "@/lib/affected-reservations";
import { ReservasAfetadasDialog } from "@/components/reserva/ReservasAfetadasDialog";

function getDaysInMonth(year: number, month: number) {
  return new Date(year, month + 1, 0).getDate();
}

function getFirstDayOfMonth(year: number, month: number) {
  return new Date(year, month, 1).getDay();
}

interface ReservasCalendarProps {
  unitId: string;
}

/**
 * Mini-calendário (mês) + lista de reservas do dia selecionado.
 * Fonte de verdade compartilhada entre gestao/Calendario e operacional/Agenda.
 */
export function ReservasCalendar({ unitId }: ReservasCalendarProps) {
  const today = new Date();
  const todayStr = todayLocalISO();
  const [year, setYear] = useState(today.getFullYear());
  const [month, setMonth] = useState(today.getMonth());
  const [selectedDate, setSelectedDate] = useState<string>(todayStr);
  const [affected, setAffected] = useState<AffectedWindow | null>(null);

  const { data: allReservas } = useReservas(unitId);
  const { data: dayReservas, isLoading } = useReservas(unitId, { date: selectedDate });

  const daysInMonth = getDaysInMonth(year, month);
  const firstDay = getFirstDayOfMonth(year, month);
  const monthKey = `${year}-${String(month + 1).padStart(2, "0")}`;
  const monthFrom = `${monthKey}-01`;
  const monthTo = `${monthKey}-${String(daysInMonth).padStart(2, "0")}`;
  // O dia selecionado pode estar fora do mês exibido: a janela cobre os dois.
  const rangeFrom = selectedDate < monthFrom ? selectedDate : monthFrom;
  const rangeTo = selectedDate > monthTo ? selectedDate : monthTo;
  const { data: blocks } = useTableBlocks(unitId, { from: rangeFrom, to: rangeTo });
  const { data: specials } = useSpecialDates(unitId, { from: rangeFrom, to: rangeTo });
  const restrictionOf = (dateKey: string) => dayRestriction(dateKey, blocks ?? [], specials ?? []);
  const selectedRestriction = restrictionOf(selectedDate);
  const activeOnSelected = (dayReservas ?? []).filter((r) => r.status === "pending" || r.status === "confirmed").length;

  const reservasByDate = (allReservas || []).reduce<Record<string, number>>(
    (acc, r) => { acc[r.date] = (acc[r.date] || 0) + 1; return acc; },
    {}
  );

  const prevMonth = () => {
    if (month === 0) { setMonth(11); setYear(y => y - 1); }
    else setMonth(m => m - 1);
  };

  const nextMonth = () => {
    if (month === 11) { setMonth(0); setYear(y => y + 1); }
    else setMonth(m => m + 1);
  };

  // Só a primeira letra: `capitalize` do CSS escrevia "Outubro De 2026".
  const rawMonthLabel = new Date(year, month).toLocaleDateString("pt-BR", {
    month: "long",
    year: "numeric",
  });
  const monthLabel = rawMonthLabel.charAt(0).toUpperCase() + rawMonthLabel.slice(1);

  return (
    <div className="grid lg:grid-cols-[360px,1fr] gap-6">
      <Card>
        <CardContent className="pt-4">
          <div className="flex items-center justify-between mb-4">
            <Button variant="ghost" size="icon" aria-label="Mês anterior" onClick={prevMonth}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <span className="font-semibold">{monthLabel}</span>
            <Button variant="ghost" size="icon" aria-label="Próximo mês" onClick={nextMonth}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          <div className="grid grid-cols-7 text-center text-xs text-muted-foreground mb-2">
            {["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"].map((d) => (
              <div key={d} className="py-1">{d}</div>
            ))}
          </div>

          <div className="grid grid-cols-7">
            {Array.from({ length: firstDay }).map((_, i) => (
              <div key={`empty-${i}`} />
            ))}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const day = i + 1;
              const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
              const count = reservasByDate[dateStr] || 0;
              const isSelected = dateStr === selectedDate;
              const isToday = dateStr === todayStr;
              const restriction = restrictionOf(dateStr);

              return (
                <button
                  key={day}
                  onClick={() => setSelectedDate(dateStr)}
                  title={restriction ? `${restriction.kind === "closed" ? "Fechado" : "Sem reservas"}: ${restriction.label}` : undefined}
                  aria-label={restriction ? `${day}, ${restriction.kind === "closed" ? "fechado" : "sem reservas"}` : undefined}
                  className={`relative flex flex-col items-center py-1.5 rounded-md text-sm transition-colors ${
                    isSelected
                      ? "bg-primary text-primary-foreground font-medium"
                      : isToday
                      ? "bg-accent/50 font-medium"
                      : "hover:bg-muted"
                  }`}
                >
                  <span className={restriction && !restriction.partial && !isSelected ? "text-muted-foreground line-through decoration-destructive/70" : undefined}>
                    {day}
                  </span>
                  {restriction && (
                    <span
                      aria-hidden
                      className={`absolute right-1 top-1 h-1.5 w-1.5 rounded-full ${
                        restriction.kind === "closed" ? "bg-destructive" : "bg-warning"
                      }`}
                    />
                  )}
                  {count > 0 && (
                    <span className={`text-[9px] leading-none font-semibold ${
                      isSelected ? "text-primary-foreground/80" : "text-primary"
                    }`}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <h2 className="font-semibold">
            {formatDateBR(selectedDate, { weekday: "long", day: "numeric", month: "long" })}
          </h2>
          {dayReservas && (
            <Badge variant="outline">{dayReservas.length} reservas</Badge>
          )}
        </div>

        {selectedRestriction && (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-sm">
            <Ban className="h-4 w-4 shrink-0 text-warning" />
            <span className="min-w-0 flex-1">
              {selectedRestriction.kind === "closed" ? "Fechado" : "Sem reservas"}
              {selectedRestriction.partial ? " em um salão" : ""}: <strong>{selectedRestriction.label}</strong>
              {activeOnSelected > 0 && (
                <> · {activeOnSelected} {activeOnSelected === 1 ? "reserva ativa continua valendo" : "reservas ativas continuam valendo"}</>
              )}
            </span>
            {activeOnSelected > 0 && (
              <Button size="sm" variant="outline" onClick={() => setAffected(selectedRestriction.window)}>
                Revisar reservas
              </Button>
            )}
          </div>
        )}

        {isLoading ? (
          <div className="space-y-3">
            {[1, 2].map((i) => <Skeleton key={i} className="h-24 w-full rounded-block" />)}
          </div>
        ) : dayReservas?.length === 0 ? (
          <div className="surface rounded-card py-10 text-center text-muted-foreground text-sm">
            Nenhuma reserva neste dia.
          </div>
        ) : (
          dayReservas?.map((r) => (
            <ReservaCard key={r.id} reserva={r} showActions unitId={unitId} />
          ))
        )}
      </div>

      {affected && (
        <ReservasAfetadasDialog
          unitId={unitId}
          window={affected}
          label={selectedRestriction?.kind === "closed" ? "fechamento" : "bloqueio"}
          onClose={() => setAffected(null)}
        />
      )}
    </div>
  );
}
