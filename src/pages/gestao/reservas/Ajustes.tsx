import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { useCurrentUnit } from "@/hooks/useCurrentUnit";
import { useAuth } from "@/hooks/useAuth";
import { useWhatsappServicePreferences } from "@/hooks/useWhatsappServicePreferences";
import { serviceStatus } from "@/features/whatsapp/service-preferences";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { CreditCard, HelpCircle } from "lucide-react";
import { toast } from "sonner";
import { BreadcrumbReservas } from "./Saloes";
import { StoreTextCounter } from "@/components/ai/StoreTextCounter";
import {
  isValidStoreText,
  settingsNotWrittenError,
  settingsWriteErrorMessage,
  storeTextDescribedBy,
} from "@/lib/store-text";
import { normalizeNewlines } from "@/lib/text-normalize";

const SETTING_KEYS = [
  "reservation_duration_minutes",
  "booking_window_days",
  "reservation_tolerance_minutes",
  "rules_and_conditions",
  "additional_info",
  "reminder_d1_enabled",
  "survey_d1_enabled",
  "seat_choice_enabled",
] as const;

type Tab = "geral" | "pagamentos";

export default function Ajustes() {
  const unit = useCurrentUnit();
  const unitId = unit?.unit_id ?? "";
  const [tab, setTab] = useState<Tab>("geral");

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <BreadcrumbReservas current="Ajustes" />
        <h1 className="text-2xl font-bold">Configurações de reserva</h1>
      </header>

      <Card className="p-0 overflow-hidden">
        <div className="flex border-b">
          <TabButton active={tab === "geral"} onClick={() => setTab("geral")}>
            Informações gerais
          </TabButton>
          <TabButton active={tab === "pagamentos"} onClick={() => setTab("pagamentos")}>
            Pagamentos
          </TabButton>
        </div>

        <div className="p-6">
          {tab === "geral" && <InfoTab unitId={unitId} />}
          {tab === "pagamentos" && <PaymentsTab />}
        </div>
      </Card>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`px-5 py-3 text-sm font-medium border-b-2 -mb-px transition-colors ${
        active
          ? "border-primary text-primary"
          : "border-transparent text-muted-foreground hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

// ─── Tab: Informações gerais ──────────────────────────────────────────────────

type SettingRow = { key: string; value: unknown };

function InfoTab({ unitId }: { unitId: string }) {
  const queryClient = useQueryClient();
  const unit = useCurrentUnit();
  const { user } = useAuth();
  const service = useWhatsappServicePreferences(unitId, user?.id ?? "");

  const { data: settings, isLoading } = useQuery({
    queryKey: ["settings", unitId, "reserva"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("settings")
        .select("key, value")
        .eq("unit_id", unitId)
        .in("key", [...SETTING_KEYS]);
      if (error) throw error;
      return data as SettingRow[];
    },
    enabled: !!unitId,
    refetchOnWindowFocus: false,
  });

  const [duration, setDuration] = useState("");
  const [bookingWindow, setBookingWindow] = useState("");
  const [tolerance, setTolerance] = useState("");
  const [rules, setRules] = useState("");
  const [additionalInfo, setAdditionalInfo] = useState("");
  const [reminderEnabled, setReminderEnabled] = useState(true);
  const [surveyEnabled, setSurveyEnabled] = useState(true);
  const [seatChoiceEnabled, setSeatChoiceEnabled] = useState(false);

  useEffect(() => {
    if (!settings) return;
    const map = Object.fromEntries(settings.map((s) => [s.key, s.value]));
    setDuration(coerceNumberString(map.reservation_duration_minutes, 90));
    setBookingWindow(coerceNumberString(map.booking_window_days, 60));
    setTolerance(coerceNumberString(map.reservation_tolerance_minutes, 0));
    setRules(coerceString(map.rules_and_conditions));
    setAdditionalInfo(coerceString(map.additional_info));
    setReminderEnabled(coerceBoolean(map.reminder_d1_enabled, true));
    setSurveyEnabled(coerceBoolean(map.survey_d1_enabled, true));
    // Ausente = desligada: o cliente reserva como sempre, sem escolher a mesa.
    setSeatChoiceEnabled(coerceBoolean(map.seat_choice_enabled, false));
  }, [settings]);

  const upsertSettings = useMutation({
    mutationFn: async (patches: Array<{ key: string; value: unknown }>) => {
      const rows = patches.map((p) => ({ unit_id: unitId, key: p.key, value: p.value }));
      const { data, error } = await supabase
        .from("settings")
        .upsert(rows, { onConflict: "unit_id,key" })
        .select();
      if (error) throw error;
      // UPDATE que casa zero linhas volta `error: null`: sem conferir o tamanho, "salvou" mentiria.
      if (!data || data.length !== rows.length) throw settingsNotWrittenError();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["settings", unitId] });
      toast.success("Ajustes salvos.");
    },
    // Cópia por `error.code`: a mensagem crua do banco pode trazer a linha rejeitada.
    onError: (err: unknown) => toast.error(settingsWriteErrorMessage(err)),
  });

  // O que o banco vai medir nos textos que o agente lê: quebras normalizadas (`\r` só chega por dado legado) e aparado.
  const rulesPrepared = normalizeNewlines(rules).trim();
  const additionalInfoPrepared = normalizeNewlines(additionalInfo).trim();
  const rulesInvalid = !isValidStoreText("rules_and_conditions", rulesPrepared);
  const additionalInfoInvalid = !isValidStoreText("additional_info", additionalInfoPrepared);

  const handleSave = () => {
    if (rulesInvalid || additionalInfoInvalid) {
      toast.error("Corrija os textos destacados antes de salvar.");
      return;
    }
    const win = Number(bookingWindow);
    if (!Number.isFinite(win) || win < 1 || win > 365) {
      toast.error("Janela de reserva deve estar entre 1 e 365 dias.");
      return;
    }
    const dur = Number(duration);
    if (!Number.isFinite(dur) || dur < 15 || dur > 600) {
      toast.error("Duração padrão deve estar entre 15 e 600 minutos.");
      return;
    }
    const tol = Number(tolerance);
    if (!Number.isFinite(tol) || tol < 0 || tol > 240) {
      toast.error("Tolerância deve estar entre 0 e 240 minutos.");
      return;
    }
    const patches: Array<{ key: string; value: unknown }> = [
      { key: "reservation_duration_minutes", value: dur },
      { key: "booking_window_days", value: win },
      { key: "reservation_tolerance_minutes", value: tol },
      { key: "rules_and_conditions", value: rulesPrepared },
      { key: "additional_info", value: additionalInfoPrepared },
      { key: "seat_choice_enabled", value: seatChoiceEnabled },
    ];
    // The new per-kind authority owns automatic v2 delivery. Never write
    // legacy switches unless the server proved this is an existing cohort.
    if (service.query.data?.auto_cohort === false) patches.push(
      { key: "reminder_d1_enabled", value: reminderEnabled },
      { key: "survey_d1_enabled", value: surveyEnabled },
    );
    upsertSettings.mutate(patches);
  };

  if (isLoading) {
    return (
      <div className="space-y-3">
        <Skeleton className="h-10 w-60" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-3xl">
      <div className="space-y-1">
        <LabelWithHelp
          label="Janela de reserva no calendário (em dias)"
          htmlFor="reservas-ajustes-janela"
          required
          help="Quantos dias seus clientes vêem disponíveis no calendário pra reservar — sempre dias corridos. Ex: 30 = 1 mês, 45 = 1 mês e meio, 120 = 4 meses. Em 01/01 com janela 30, clientes podem reservar até 31/01."
        />
        <Input
          type="number"
          min={1}
          max={365}
          className="w-40"
          id="reservas-ajustes-janela"
          value={bookingWindow}
          onChange={(e) => setBookingWindow(e.target.value)}
        />
      </div>

      <div className="space-y-1">
        <LabelWithHelp
          label="Duração padrão da reserva (minutos)"
          htmlFor="reservas-ajustes-duracao"
          required
          help="Tempo que cada reserva ocupa a mesa. Usado pelo sistema pra evitar sobreposições."
        />
        <Input
          type="number"
          min={15}
          max={600}
          step={5}
          className="w-40"
          id="reservas-ajustes-duracao"
          value={duration}
          onChange={(e) => setDuration(e.target.value)}
        />
      </div>

      <div className="space-y-1">
        <LabelWithHelp
          label="Tolerância (minutos)"
          htmlFor="reservas-ajustes-tolerancia"
          help="Tempo de tolerância depois do horário marcado antes da reserva ser considerada no-show."
        />
        <div className="flex items-center gap-2">
          <Input
            type="number"
            min={0}
            max={240}
            className="w-28"
            id="reservas-ajustes-tolerancia"
            value={tolerance}
            onChange={(e) => setTolerance(e.target.value)}
          />
          <span className="text-sm text-muted-foreground">minutos</span>
        </div>
      </div>

      <div className="border-t pt-6 space-y-3">
        <h3 className="text-base font-semibold">Escolha de mesa</h3>
        <div className="flex items-start gap-3">
          <Switch
            id="seat-choice-enabled"
            checked={seatChoiceEnabled}
            onCheckedChange={setSeatChoiceEnabled}
            aria-describedby="seat-choice-enabled-help"
          />
          <div className="space-y-0.5">
            <Label htmlFor="seat-choice-enabled" className="text-sm font-medium cursor-pointer">
              Cliente escolhe a mesa no salão
            </Label>
            <p id="seat-choice-enabled-help" className="text-xs text-muted-foreground">
              Ligada, o cliente vê o salão e escolhe a mesa ao reservar pela página online, pelo
              WhatsApp ou pelo Instagram. Desligada, a reserva segue como hoje e o sistema escolhe
              a mesa. A recepção continua trocando e juntando mesas no Salão ao vivo nos dois casos.
            </p>
          </div>
        </div>
      </div>

      <div className="border-t pt-6 space-y-1">
        <h3 className="text-base font-semibold">Notificações automáticas</h3>
        <p className="text-sm text-muted-foreground">
          Mensagens enviadas pelo sistema via WhatsApp em horário fixo (BRT). Edite o
          texto em <span className="font-medium">Reservas → Comunicação</span>.
        </p>
      </div>

      {service.query.isPending ? <p role="status">Consultando os avisos desta unidade…</p>
        : service.query.isError || !service.query.data ? <p role="alert">Não foi possível conferir os avisos. Os controles antigos estão indisponíveis até atualizar a página.</p>
          : service.query.data.auto_cohort ? <div className="space-y-2 rounded-lg border p-4">
            <p>Lembrete de reserva: {serviceStatus(service.query.data.kinds.find(item => item.kind === 'reminder_d1')!, {
              rolloutReady: service.query.data.rollout_ready,
              eligible: service.query.data.eligible,
              providerSubscriptionConfirmed: service.query.data.provider_subscription_confirmed,
              globalDispatchEnabled: service.query.data.global_dispatch_enabled,
              adminPaused: service.query.data.admin_paused,
            })}.</p>
            <p>Pesquisa da reserva: {serviceStatus(service.query.data.kinds.find(item => item.kind === 'survey_d1')!, {
              rolloutReady: service.query.data.rollout_ready,
              eligible: service.query.data.eligible,
              providerSubscriptionConfirmed: service.query.data.provider_subscription_confirmed,
              globalDispatchEnabled: service.query.data.global_dispatch_enabled,
              adminPaused: service.query.data.admin_paused,
            })}.</p>
            <p>Altere esses avisos em <Link className="font-medium underline" to={`/g/${unit?.unit_slug}/whatsapp`}>WhatsApp → Modelos e avisos</Link>.</p>
          </div> : <div className="space-y-3">
        <div className="flex items-start gap-3">
          <Switch
            id="reminder-d1-enabled"
            checked={reminderEnabled}
            onCheckedChange={setReminderEnabled}
          />
          <div className="space-y-0.5">
            <Label htmlFor="reminder-d1-enabled" className="text-sm font-medium cursor-pointer">
              Lembrete na véspera (10:00)
            </Label>
            <p className="text-xs text-muted-foreground">
              Envia um WhatsApp 1 dia antes da reserva confirmando data e horário.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <Switch
            id="survey-d1-enabled"
            checked={surveyEnabled}
            onCheckedChange={setSurveyEnabled}
          />
          <div className="space-y-0.5">
            <Label htmlFor="survey-d1-enabled" className="text-sm font-medium cursor-pointer">
              Pesquisa de satisfação no dia seguinte (14:00)
            </Label>
            <p className="text-xs text-muted-foreground">
              Pede uma nota de 1 a 5 no dia seguinte à reserva. A resposta é capturada
              automaticamente e aparece em Relatórios → Avaliações.
            </p>
          </div>
        </div>
      </div>}

      <div className="border-t pt-6 space-y-1">
        <h3 className="text-base font-semibold">Informações personalizadas</h3>
        <p className="text-sm text-muted-foreground">
          Personalize as informações abaixo de acordo com as regras e normas do restaurante. Elas
          são exibidas no widget público e em comunicações por e-mail relacionadas a novas reservas.
          A IA também usa os dois textos para responder clientes.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="space-y-1">
          <Label htmlFor="ajustes-rules_and_conditions" className="text-sm">Regras e Condições</Label>
          <Textarea
            id="ajustes-rules_and_conditions"
            rows={8}
            value={rules}
            onChange={(e) => setRules(e.target.value)}
            placeholder={"Ex:\nRODÍZIO TRADICIONAL (40+ itens)\n☀ ALMOÇO de terça a sexta-feira\n…"}
            aria-invalid={rulesInvalid}
            aria-describedby={`${storeTextDescribedBy("ajustes-rules_and_conditions", rulesInvalid)} ajustes-rules_and_conditions-help`}
          />
          <p id="ajustes-rules_and_conditions-help" className="text-xs text-muted-foreground">
            Se houver preços aqui, mantenha iguais aos do Cardápio da IA. Se forem diferentes, a IA
            informa os do Cardápio e a página pública continua mostrando os daqui.
          </p>
          <StoreTextCounter id="ajustes-rules_and_conditions" storeKey="rules_and_conditions" value={rulesPrepared} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="ajustes-additional_info" className="text-sm">Informações adicionais</Label>
          <Textarea
            id="ajustes-additional_info"
            rows={8}
            value={additionalInfo}
            onChange={(e) => setAdditionalInfo(e.target.value)}
            placeholder="Estacionamento, dress code, política de cancelamento…"
            aria-invalid={additionalInfoInvalid}
            aria-describedby={storeTextDescribedBy("ajustes-additional_info", additionalInfoInvalid)}
          />
          <StoreTextCounter id="ajustes-additional_info" storeKey="additional_info" value={additionalInfoPrepared} />
        </div>
      </div>

      <div className="flex flex-col items-end gap-2">
        {(rulesInvalid || additionalInfoInvalid) && (
          <p id="ajustes-save-blocked" className="text-xs text-destructive">
            Corrija os textos destacados para salvar os ajustes.
          </p>
        )}
        <Button
          onClick={handleSave}
          disabled={upsertSettings.isPending || rulesInvalid || additionalInfoInvalid}
          aria-describedby={rulesInvalid || additionalInfoInvalid ? "ajustes-save-blocked" : undefined}
        >
          {upsertSettings.isPending ? "Salvando…" : "Salvar"}
        </Button>
      </div>
    </div>
  );
}

// ─── Tab: Pagamentos ──────────────────────────────────────────────────────────

function PaymentsTab() {
  return (
    <div className="py-12 text-center text-muted-foreground space-y-2 max-w-md mx-auto">
      <CreditCard className="h-8 w-8 mx-auto opacity-30" />
      <p className="text-base font-medium text-foreground">Pagamentos</p>
      <p className="text-sm">
        Em breve: cobranças via Pagseguro, Stripe e MercadoPago integradas a reservas com taxa
        antecipada.
      </p>
    </div>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function coerceNumberString(raw: unknown, fallback: number): string {
  if (typeof raw === "number") return String(raw);
  if (typeof raw === "string") {
    const n = parseInt(raw, 10);
    if (Number.isFinite(n)) return String(n);
  }
  return String(fallback);
}

function coerceString(raw: unknown): string {
  if (typeof raw === "string") return raw;
  return "";
}

function coerceBoolean(raw: unknown, fallback: boolean): boolean {
  if (typeof raw === "boolean") return raw;
  if (raw === "true") return true;
  if (raw === "false") return false;
  return fallback;
}

function LabelWithHelp({
  label,
  required,
  help,
  htmlFor,
}: {
  label: string;
  required?: boolean;
  help: string;
  htmlFor?: string;
}) {
  return (
    <Label htmlFor={htmlFor} className="text-sm flex items-center gap-1.5">
      {required && <span className="text-destructive">*</span>}
      {label}
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>
            <HelpCircle className="h-3.5 w-3.5 text-muted-foreground cursor-help" />
          </TooltipTrigger>
          <TooltipContent className="max-w-xs whitespace-pre-line">{help}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </Label>
  );
}
