-- 87: migration 20261207120000_no_show_only_after_start.sql contra Postgres real.
--
-- AUTOCONTIDO: roda num banco VAZIO e descartável (cria o mínimo que a
-- migration referencia: papéis de API, auth.uid()/auth.role() lendo
-- request.jwt.claims como o Supabase, app_private, settings e reservations).
-- Roda da RAIZ DO REPO. Termina com erro se algum caso diverge.
--
--   createdb nshow87 && psql -d nshow87 -v ON_ERROR_STOP=1 \
--     -f supabase/tests/local-preflight/87-no-show-after-start.sql
--
-- N1..N10: comportamento. ACL-87: ninguém de API executa a função.
-- IDEM-87: reaplicar a migration não duplica trigger.
-- C-87-1 (controle positivo): corpo sem a comparação de horário; N1 e N2
-- PRECISAM virar ok. Restaura reaplicando a migration e confere N1 de novo.
\set ON_ERROR_STOP on
set client_min_messages = warning;

-- ─── bootstrap mínimo ────────────────────────────────────────────────────────
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;
create schema if not exists auth;
create schema if not exists app_private;
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '') $$;
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;

create table if not exists public.settings (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null, key text not null, value jsonb,
  unique (unit_id, key));
create table if not exists public.reservations (
  id uuid primary key, unit_id uuid not null,
  date date not null, time time not null,
  status text not null default 'confirmed', notes text);
grant select, update on public.reservations to authenticated, service_role;
grant select on public.settings to authenticated, service_role;

\i supabase/migrations/20261207120000_no_show_only_after_start.sql

-- ─── fixtures ────────────────────────────────────────────────────────────────
-- U1 tolerância 5 (number), U2 '10' (string), U3 sem chave, U4 lixo.
create temp table t_res (ord int primary key, caso text not null, esperado text not null, veredito text not null);
create temp table t_u (k text primary key, id uuid);
insert into t_u values
  ('U1', 'a0d87000-0000-4000-8000-0000000000a1'), ('U2', 'a0d87000-0000-4000-8000-0000000000a2'),
  ('U3', 'a0d87000-0000-4000-8000-0000000000a3'), ('U4', 'a0d87000-0000-4000-8000-0000000000a4'),
  ('USER', 'a0d87000-0000-4000-8000-0000000000f1');
grant select on t_u to authenticated, service_role;

delete from public.settings where unit_id in (select id from t_u);
insert into public.settings (unit_id, key, value) values
  ((select id from t_u where k = 'U1'), 'reservation_tolerance_minutes', '5'),
  ((select id from t_u where k = 'U2'), 'reservation_tolerance_minutes', '"10"'),
  ((select id from t_u where k = 'U4'), 'reservation_tolerance_minutes', '"abc"');

-- Cria uma reserva confirmada em `unit` começando `off` relativo a agora (BRT).
create function pg_temp.mk(p_id int, p_unit text, p_off interval) returns uuid language plpgsql as $f$
declare v_id uuid := ('a0d87000-0000-4000-8000-' || lpad(p_id::text, 12, '0'))::uuid;
  v_ts timestamp := (now() at time zone 'America/Sao_Paulo') + p_off;
begin
  delete from public.reservations where id = v_id;
  insert into public.reservations (id, unit_id, date, time, status)
  values (v_id, (select id from t_u where k = p_unit), v_ts::date, v_ts::time, 'confirmed');
  return v_id;
end $f$;

-- Executa `p_sql` como papel/claims, sempre desfeito; devolve 'ok' ou 'SQLSTATE msg'.
create function pg_temp.try(p_role text, p_claims_role text, p_sql text) returns text language plpgsql as $f$
declare v text;
begin
  begin
    perform set_config('request.jwt.claims',
      case when p_claims_role is null then ''
           else jsonb_build_object('sub', (select id from t_u where k = 'USER'), 'role', p_claims_role)::text end, true);
    if p_role is not null then execute format('set local role %I', p_role); end if;
    execute p_sql;
    v := 'ok';
    raise exception using errcode = 'P8787';
  exception when sqlstate 'P8787' then
    null;
  when others then
    v := sqlstate || ' ' || sqlerrm;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  return v;
end $f$;

create function pg_temp.ns(p_id uuid) returns text language sql as $f$
  select format('update public.reservations set status = %L where id = %L', 'no_show', p_id) $f$;

create function pg_temp.rec(p_ord int, p_caso text, p_esp text, p_got text) returns void language sql as $f$
  insert into t_res values (p_ord, p_caso, p_esp,
    case when p_got like p_esp then 'PASSOU' else 'FALHOU (veio: ' || p_got || ')' end)
  on conflict (ord) do update set veredito = excluded.veredito $f$;

create function pg_temp.casos() returns void language plpgsql as $f$
declare r uuid;
begin
  r := pg_temp.mk(1, 'U1', interval '1 day');
  perform pg_temp.rec(8701, 'N1 painel, reserva amanhã', '23514 no_show_too_early', pg_temp.try('authenticated', 'authenticated', pg_temp.ns(r)));
  r := pg_temp.mk(2, 'U1', interval '-2 minutes');
  perform pg_temp.rec(8702, 'N2 painel, começou há 2 min, tolerância 5', '23514 no_show_too_early', pg_temp.try('authenticated', 'authenticated', pg_temp.ns(r)));
  r := pg_temp.mk(3, 'U1', interval '-10 minutes');
  perform pg_temp.rec(8703, 'N3 painel, começou há 10 min, tolerância 5', 'ok', pg_temp.try('authenticated', 'authenticated', pg_temp.ns(r)));
  r := pg_temp.mk(4, 'U1', interval '1 day');
  perform pg_temp.rec(8704, 'N4 service_role, reserva amanhã', 'ok', pg_temp.try('service_role', 'service_role', pg_temp.ns(r)));
  r := pg_temp.mk(5, 'U1', interval '1 day');
  perform pg_temp.rec(8705, 'N5 sessão sem claims (migration/cron)', 'ok', pg_temp.try(null, null, pg_temp.ns(r)));
  r := pg_temp.mk(6, 'U1', interval '1 day');
  perform pg_temp.rec(8706, 'N6 painel, cancelar/confirmar não muda', 'ok', pg_temp.try('authenticated', 'authenticated',
    format('update public.reservations set status = %L where id = %L', 'cancelled', r)));
  r := pg_temp.mk(7, 'U2', interval '-7 minutes');
  perform pg_temp.rec(8707, 'N7 tolerância "10" (string), começou há 7 min', '23514 no_show_too_early', pg_temp.try('authenticated', 'authenticated', pg_temp.ns(r)));
  r := pg_temp.mk(8, 'U3', interval '-1 minutes');
  perform pg_temp.rec(8708, 'N8 sem tolerância (0), começou há 1 min', 'ok', pg_temp.try('authenticated', 'authenticated', pg_temp.ns(r)));
  r := pg_temp.mk(9, 'U4', interval '-1 minutes');
  perform pg_temp.rec(8709, 'N9 tolerância inválida vira 0', 'ok', pg_temp.try('authenticated', 'authenticated', pg_temp.ns(r)));
  r := pg_temp.mk(10, 'U1', interval '1 day');
  perform pg_temp.rec(8710, 'N10 papel authenticated sem claims é recusado', '23514 no_show_too_early', pg_temp.try('authenticated', null, pg_temp.ns(r)));
  r := pg_temp.mk(11, 'U1', interval '-1 day');
  perform pg_temp.rec(8711, 'N11 painel move data para amanhã e marca no_show junto', '23514 no_show_too_early',
    pg_temp.try('authenticated', 'authenticated',
      format('update public.reservations set status = %L, date = date + 2 where id = %L', 'no_show', r)));
  -- U4 com número gigante: clamp em 240 sem estourar int (22003).
  update public.settings set value = '1e12' where unit_id = (select id from t_u where k = 'U4');
  r := pg_temp.mk(12, 'U4', interval '-1 minutes');
  perform pg_temp.rec(8712, 'N12 tolerância 1e12 vira 240 sem estourar', '23514 no_show_too_early', pg_temp.try('authenticated', 'authenticated', pg_temp.ns(r)));
  r := pg_temp.mk(13, 'U4', interval '-241 minutes');
  perform pg_temp.rec(8713, 'N13 tolerância 1e12, começou há 241 min', 'ok', pg_temp.try('authenticated', 'authenticated', pg_temp.ns(r)));
  update public.settings set value = '"abc"' where unit_id = (select id from t_u where k = 'U4');
end $f$;

select pg_temp.casos();

-- ACL: nenhum papel de API executa a função de trigger.
select pg_temp.rec(8720, 'ACL-87 sem EXECUTE para public/anon/authenticated/service_role', 'ok',
  case when not has_function_privilege('anon', 'app_private.guard_no_show_after_start()', 'execute')
        and not has_function_privilege('authenticated', 'app_private.guard_no_show_after_start()', 'execute')
        and not has_function_privilege('service_role', 'app_private.guard_no_show_after_start()', 'execute')
       then 'ok' else 'acl aberta' end);

-- Idempotência: reaplicar não duplica trigger.
\i supabase/migrations/20261207120000_no_show_only_after_start.sql
select pg_temp.rec(8721, 'IDEM-87 reaplicar mantém um trigger', '1',
  (select count(*)::text from pg_trigger where tgrelid = 'public.reservations'::regclass
     and tgname = 'reservations_no_show_after_start_guard'));

-- ─── C-87-1: controle positivo ───────────────────────────────────────────────
create or replace function app_private.guard_no_show_after_start()
returns trigger language plpgsql security definer set search_path = '' as $$
begin return new; end $$;
select pg_temp.rec(8730, 'C-87-1 sabotado: N1 PRECISA passar (prova que N1 mede a guarda)', 'ok',
  pg_temp.try('authenticated', 'authenticated', pg_temp.ns(pg_temp.mk(30, 'U1', interval '1 day'))));
\i supabase/migrations/20261207120000_no_show_only_after_start.sql
select pg_temp.rec(8731, 'C-87-1 restaurado: N1 volta a ser recusado', '23514 no_show_too_early',
  pg_temp.try('authenticated', 'authenticated', pg_temp.ns(pg_temp.mk(31, 'U1', interval '1 day'))));

delete from public.reservations where id::text like 'a0d87000-%';
delete from public.settings where unit_id in (select id from t_u);

select ord, caso, veredito from t_res order by ord;
do $$ begin
  if exists (select 1 from t_res where veredito <> 'PASSOU') then
    raise exception '87: % caso(s) divergente(s)', (select count(*) from t_res where veredito <> 'PASSOU');
  end if;
end $$;
