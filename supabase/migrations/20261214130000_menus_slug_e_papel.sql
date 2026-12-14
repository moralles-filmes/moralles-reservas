-- Módulo Cardápios: forma do slug e papel de escrita
-- (spec docs/superpowers/specs/2026-12-14-cardapio-pdf-pendencias-design.md, F1/F2).
--
-- 1. CHECK menus_slug_shape_check: slug ~ '^[a-z0-9-]{1,64}$'. O slug é
--    interpolado no prompt da IA (links do cardápio em
--    _shared/agent/system-prompt.ts, que aplica a mesma regex); sem a trava,
--    um slug com quebra de linha vira instrução no prompt. O gerador do painel
--    produz [a-z2-9]{8} + sufixo base36.
-- 2. app_private.guard_menu_write(): INSERT, UPDATE e DELETE em menus,
--    menu_pages e menu_banners só por owner, gerente ou platform_admin
--    (42501 menu_write_forbidden), conferindo a unidade antiga e a nova. As
--    policies unit_member_all_* da 038 não conferem papel; o operador não
--    configura (AGENTS.md §7) e o GestaoGuard já o tira do painel. A leitura
--    segue pelas policies de membro. service_role e sessão sem claims de papel
--    de API (migration, cron) passam. Molde: app_private.guard_layout_write
--    (20261104120000).
-- 3. TRUNCATE revogado de anon e authenticated nas três tabelas: ele pula o
--    trigger por linha e a RLS, e nenhum cliente o usa (mesma razão da
--    20261019180000 em settings).
--
-- Medido em produção em 2026-12-14 (leitura): 0 linhas em menus, então nenhuma
-- linha viva fere o CHECK e nenhum fluxo de loja muda.
--
-- Rollback (ordem): drop trigger menus_write_role_guard, menu_pages_write_role_guard
-- e menu_banners_write_role_guard; drop function app_private.guard_menu_write();
-- alter table public.menus drop constraint menus_slug_shape_check. O TRUNCATE
-- revogado não precisa voltar (nenhum cliente usa).
--
-- Idempotente. Pré-voo: supabase/tests/local-preflight/89-menus-slug-e-papel.sql.

begin;

alter table public.menus drop constraint if exists menus_slug_shape_check;
alter table public.menus add constraint menus_slug_shape_check
  check (slug ~ '^[a-z0-9-]{1,64}$');

create or replace function app_private.guard_menu_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_role text := auth.role();
  v_uid uuid;
  v_old_unit uuid;
  v_new_unit uuid;
begin
  -- Sem claims: confiável só quando a sessão não trocou para papel de API
  -- (migration, cron). O GUC `role` sobrevive ao SECURITY DEFINER.
  if v_role is null then
    if pg_catalog.current_setting('role', true) in ('anon', 'authenticated') then
      raise exception 'menu_write_forbidden' using errcode = '42501';
    end if;
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if v_role = 'service_role' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  v_uid := auth.uid();
  if v_role is distinct from 'authenticated' or v_uid is null then
    raise exception 'menu_write_forbidden' using errcode = '42501';
  end if;
  if app_private.is_platform_admin(v_uid) then
    return case when tg_op = 'DELETE' then old else new end;
  end if;

  if tg_table_name = 'menu_pages' then
    -- Sem unit_id próprio: a unidade vem do cardápio, antes e depois.
    if tg_op <> 'INSERT' then
      select m.unit_id into v_old_unit from public.menus m where m.id = old.menu_id;
      if not found then
        -- menu_id é NOT NULL com FK: só some na cascata do DELETE do cardápio,
        -- que já passou por este trigger em menus.
        if tg_op = 'DELETE' then
          return old;
        end if;
        raise exception 'menu_write_forbidden' using errcode = '42501';
      end if;
    end if;
    if tg_op <> 'DELETE' then
      select m.unit_id into v_new_unit from public.menus m where m.id = new.menu_id;
      if not found then
        raise exception 'menu_write_forbidden' using errcode = '42501';
      end if;
    end if;
  else
    if tg_op <> 'INSERT' then
      v_old_unit := old.unit_id;
    end if;
    if tg_op <> 'DELETE' then
      v_new_unit := new.unit_id;
    end if;
  end if;

  -- As duas unidades: mover a linha para outra unidade não escapa da regra.
  if (tg_op <> 'INSERT' and not app_private.is_unit_manager(v_uid, v_old_unit))
     or (tg_op <> 'DELETE' and not app_private.is_unit_manager(v_uid, v_new_unit)) then
    raise exception 'menu_write_forbidden' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end
$$;

comment on function app_private.guard_menu_write() is
  'Só owner, gerente ou platform_admin inserem, alteram ou apagam menus, menu_pages e menu_banners (42501 menu_write_forbidden), conferindo a unidade antiga e a nova; menu_pages resolve a unidade pelo cardápio. service_role e sessão sem claims de papel de API passam. A leitura segue pelas policies de membro.';
revoke all on function app_private.guard_menu_write() from public, anon, authenticated, service_role;

drop trigger if exists menus_write_role_guard on public.menus;
create trigger menus_write_role_guard
  before insert or update or delete on public.menus
  for each row execute function app_private.guard_menu_write();

drop trigger if exists menu_pages_write_role_guard on public.menu_pages;
create trigger menu_pages_write_role_guard
  before insert or update or delete on public.menu_pages
  for each row execute function app_private.guard_menu_write();

drop trigger if exists menu_banners_write_role_guard on public.menu_banners;
create trigger menu_banners_write_role_guard
  before insert or update or delete on public.menu_banners
  for each row execute function app_private.guard_menu_write();

revoke truncate on table public.menus, public.menu_pages, public.menu_banners
  from public, anon, authenticated;

commit;
