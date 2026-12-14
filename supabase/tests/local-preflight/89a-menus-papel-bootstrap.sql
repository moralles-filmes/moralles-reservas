-- Disposable PostgreSQL only. Roda DEPOIS de 88a + migration 20261214120000 no
-- mesmo banco (ver a seção 89 do README). Acrescenta o que a migration
-- 20261214130000_menus_slug_e_papel.sql referencia: auth.uid()/auth.role()
-- lendo request.jwt.claims (forma do 81a), unit_members, platform_admins,
-- app_private.is_unit_manager (verbatim da 20261030120000) e
-- app_private.is_platform_admin (forma do 81a), grants de tabela do módulo
-- Cardápios para authenticated e service_role, e as fixtures de papel.
-- Sem RLS nas tabelas do módulo: o 89 mede só o trigger de papel.
-- Recusa rodar depois da migration.
do $$
begin
  if to_regprocedure('app_private.guard_menu_write()') is not null then
    raise exception '89a: migration 20261214130000 já aplicada; use banco novo';
  end if;
  if to_regclass('public.menus') is null then
    raise exception '89a: rode antes 88a e a migration 20261214120000';
  end if;
end $$;

create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.sub', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  )::uuid
$$;
create or replace function auth.role() returns text language sql stable as $$
  select coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role')
  )::text
$$;
grant usage on schema auth to anon, authenticated, service_role;

create table public.unit_members(
  user_id uuid not null,
  unit_id uuid not null references public.units(id) on delete cascade,
  role text not null check (role in ('owner','gerente','operador')),
  primary key (user_id, unit_id)
);
create table public.platform_admins(user_id uuid primary key);

create schema if not exists app_private;

create or replace function app_private.is_unit_manager(p_user_id uuid, p_unit_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.unit_members m
     where m.user_id = p_user_id and m.unit_id = p_unit_id and m.role in ('owner', 'gerente'))
$$;
revoke all on function app_private.is_unit_manager(uuid, uuid) from public, anon, authenticated, service_role;

create function app_private.is_platform_admin(p_user_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_admins where user_id = p_user_id);
$$;
revoke all on function app_private.is_platform_admin(uuid) from public;
grant execute on function app_private.is_platform_admin(uuid) to authenticated, service_role;

-- ALL, como os default privileges do Supabase (inclui TRUNCATE): é o que a
-- migration tem de revogar, e o 8925 mede.
grant all on public.menus, public.menu_pages, public.menu_banners
  to anon, authenticated, service_role;

-- ─── Fixtures ─────────────────────────────────────────────────────────────────
-- UA1/UA2 e o menu ativo M1 vêm do 88a (a0d88000-…).
insert into public.unit_members(user_id, unit_id, role) values
  ('a0d89000-0000-4000-8000-0000000000b1','a0d88000-0000-4000-8000-0000000000a1','owner'),
  ('a0d89000-0000-4000-8000-0000000000b2','a0d88000-0000-4000-8000-0000000000a1','gerente'),
  ('a0d89000-0000-4000-8000-0000000000b3','a0d88000-0000-4000-8000-0000000000a1','operador'),
  ('a0d89000-0000-4000-8000-0000000000b4','a0d88000-0000-4000-8000-0000000000a2','gerente'),
  -- o gerente de UA1 é operador em UA2 (papel misto, casos 8920–8922)
  ('a0d89000-0000-4000-8000-0000000000b2','a0d88000-0000-4000-8000-0000000000a2','operador');
insert into public.platform_admins values ('a0d89000-0000-4000-8000-0000000000b9');

-- M3: cardápio de UA2, destino dos casos que cruzam unidade.
insert into public.menus(id, unit_id, slug, name) values
  ('a0d89000-0000-4000-8000-0000000000e3','a0d88000-0000-4000-8000-0000000000a2','m89-ua2','UA2');
insert into public.menu_pages(id, menu_id, image_url) values
  ('a0d89000-0000-4000-8000-0000000000c1','a0d88000-0000-4000-8000-0000000000e1',
   'https://x.supabase.co/storage/v1/object/public/unit-assets/a0d88000-0000-4000-8000-0000000000a1/menu_page-1.jpg');
insert into public.menu_banners(id, unit_id, type, image_url) values
  ('a0d89000-0000-4000-8000-0000000000d1','a0d88000-0000-4000-8000-0000000000a1','home',
   'https://x.supabase.co/storage/v1/object/public/unit-assets/a0d88000-0000-4000-8000-0000000000a1/menu_banner_home-1.jpg');
