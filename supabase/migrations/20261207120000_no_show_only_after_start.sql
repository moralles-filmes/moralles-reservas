-- "Não compareceu" (no_show) só a partir do horário da reserva + tolerância.
--
-- O botão do painel marcava no_show em reserva de qualquer data, e o operador,
-- que não pode cancelar (057), usava o no_show como cancelamento disfarçado:
-- o cliente não era avisado e a taxa de não comparecimento inflava.
--
-- Regra: a transição PARA no_show feita por usuário do painel (papel de API
-- `authenticated`, inclusive platform_admin) é recusada com
-- `23514 no_show_too_early` enquanto agora < (date + time em BRT) +
-- reservation_tolerance_minutes da unidade (settings; ausente/inválido = 0,
-- limitado a 0..240 como a tela de Ajustes). `service_role` e sessão sem
-- claims de papel de API (migration, cron) passam. Mudar date/time no mesmo
-- UPDATE conta pelo valor NOVO.
--
-- Pré-voo: supabase/tests/local-preflight/87-no-show-after-start.sql.
-- Rollback (migration nova): drop trigger reservations_no_show_after_start_guard
-- on public.reservations; drop function app_private.guard_no_show_after_start().
begin;
set local lock_timeout = '5s';

create or replace function app_private.guard_no_show_after_start()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_role text := auth.role();
  v_raw jsonb;
  v_tol int := 0;
  v_start timestamptz;
begin
  if new.status is distinct from 'no_show' or old.status = 'no_show' then
    return new;
  end if;
  if v_role = 'service_role' then
    return new;
  end if;
  -- Sem claims: confiável só se a sessão não trocou para papel de API
  -- (migration, cron). O GUC `role` sobrevive ao SECURITY DEFINER.
  if v_role is null
     and pg_catalog.current_setting('role', true) is distinct from 'anon'
     and pg_catalog.current_setting('role', true) is distinct from 'authenticated' then
    return new;
  end if;

  select s.value into v_raw
    from public.settings s
   where s.unit_id = new.unit_id and s.key = 'reservation_tolerance_minutes';
  if pg_catalog.jsonb_typeof(v_raw) = 'number' then
    -- Clamp em numeric antes do ::int: valor enorme não estoura (22003).
    v_tol := greatest(0::numeric, least(pg_catalog.floor((v_raw #>> '{}')::numeric), 240::numeric))::int;
  elsif pg_catalog.jsonb_typeof(v_raw) = 'string' and (v_raw #>> '{}') ~ '^\s*\d{1,4}\s*$' then
    v_tol := pg_catalog.btrim(v_raw #>> '{}')::int;
  end if;
  v_tol := greatest(0, least(v_tol, 240));

  v_start := (new.date + new.time) at time zone 'America/Sao_Paulo';
  if pg_catalog.now() < v_start + pg_catalog.make_interval(mins => v_tol) then
    raise exception 'no_show_too_early'
      using errcode = '23514',
            hint = 'Não compareceu só pode ser marcado depois do horário da reserva mais a tolerância.';
  end if;
  return new;
end
$$;
comment on function app_private.guard_no_show_after_start() is
  'Recusa (23514 no_show_too_early) a transição para no_show feita por usuário do painel antes de date+time (BRT) + reservation_tolerance_minutes (0..240, padrão 0). service_role e sessão sem claims de papel de API passam.';
revoke all on function app_private.guard_no_show_after_start() from public, anon, authenticated, service_role;

drop trigger if exists reservations_no_show_after_start_guard on public.reservations;
create trigger reservations_no_show_after_start_guard
  before update on public.reservations
  for each row execute function app_private.guard_no_show_after_start();

commit;
