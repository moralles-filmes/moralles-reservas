-- Disposable PostgreSQL only (cluster local descartável ou supabase/postgres, sem rede).
-- Mínimo que a migration 20261214120000_menu_pdf.sql referencia: tenancy com
-- is_public, as três tabelas do módulo Cardápios na forma da 038, um
-- storage.objects mínimo, e os corpos ATUAIS de produção de get_menu_public
-- (038) e list_orphan_unit_assets (20260520000000), com a ACL da 085.
-- Recusa rodar depois da migration.
do $$
begin
  if exists (
    select 1 from pg_attribute
    where attrelid = to_regclass('public.menus') and attname = 'pdf_path' and not attisdropped
  ) then
    raise exception '87a: migration 20261214120000 já aplicada; use banco novo';
  end if;
end $$;

do $$
declare r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if not exists (select 1 from pg_roles where rolname = r) then
      execute format('create role %I nologin', r);
    end if;
  end loop;
end $$;

create table public.organizations(
  id uuid primary key,
  is_public boolean not null default true
);
create table public.units(
  id uuid primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  slug text not null unique,
  logo_url text,
  hero_image_url text,
  gallery_photos text[],
  is_public boolean not null default true
);

-- Forma da 038 (sem o trigger de updated_at, que não entra em nenhum caso).
create table public.menus (
  id              uuid primary key default gen_random_uuid(),
  unit_id         uuid not null references public.units(id) on delete cascade,
  slug            text not null unique,
  name            text not null,
  cover_image_url text,
  theme           jsonb not null default '{}'::jsonb,
  active          boolean not null default true,
  sort_order      int not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create table public.menu_pages (
  id          uuid primary key default gen_random_uuid(),
  menu_id     uuid not null references public.menus(id) on delete cascade,
  image_url   text not null,
  sort_order  int  not null default 0,
  created_at  timestamptz not null default now()
);
create table public.menu_banners (
  id          uuid primary key default gen_random_uuid(),
  unit_id     uuid not null references public.units(id) on delete cascade,
  type        text not null check (type in ('home', 'content')),
  image_url   text not null,
  link_url    text,
  active      boolean not null default false,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create schema if not exists storage;
create table if not exists storage.objects(
  bucket_id text,
  name text,
  metadata jsonb,
  created_at timestamptz default now()
);

-- ─── get_menu_public: corpo verbatim da 038 ───────────────────────────────────
create or replace function public.get_menu_public(p_slug text)
returns jsonb
language sql security definer stable
set search_path = public
as $$
  with m as (
    select mn.*
    from menus mn
    join units u        on u.id = mn.unit_id
    join organizations o on o.id = u.organization_id
    where mn.slug = p_slug
      and mn.active = true
      and u.is_public = true
      and o.is_public = true
    limit 1
  )
  select case
    when not exists (select 1 from m) then null
    else jsonb_build_object(
      'menu', (
        select jsonb_build_object(
          'id', m.id,
          'slug', m.slug,
          'name', m.name,
          'cover_image_url', m.cover_image_url,
          'theme', m.theme
        ) from m
      ),
      'unit', (
        select jsonb_build_object(
          'id', u.id,
          'name', u.name,
          'slug', u.slug,
          'logo_url', u.logo_url
        )
        from units u
        where u.id = (select unit_id from m)
      ),
      'pages', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'id', mp.id,
            'image_url', mp.image_url,
            'sort_order', mp.sort_order
          ) order by mp.sort_order, mp.created_at
        ), '[]'::jsonb)
        from menu_pages mp
        where mp.menu_id = (select id from m)
      ),
      'banners', jsonb_build_object(
        'home', (
          select coalesce(jsonb_agg(
            jsonb_build_object(
              'id', mb.id,
              'image_url', mb.image_url,
              'link_url', mb.link_url,
              'sort_order', mb.sort_order
            ) order by mb.sort_order, mb.created_at
          ), '[]'::jsonb)
          from menu_banners mb
          where mb.unit_id = (select unit_id from m)
            and mb.type = 'home'
            and mb.active = true
        ),
        'content', (
          select coalesce(jsonb_agg(
            jsonb_build_object(
              'id', mb.id,
              'image_url', mb.image_url,
              'link_url', mb.link_url,
              'sort_order', mb.sort_order
            ) order by mb.sort_order, mb.created_at
          ), '[]'::jsonb)
          from menu_banners mb
          where mb.unit_id = (select unit_id from m)
            and mb.type = 'content'
            and mb.active = true
        )
      )
    )
  end;
$$;
revoke all on function public.get_menu_public(text) from public;
grant execute on function public.get_menu_public(text) to anon, authenticated;

-- ─── list_orphan_unit_assets: corpo verbatim da 20260520000000 ────────────────
create or replace function list_orphan_unit_assets(grace_minutes integer default 60)
returns table (path text, bytes bigint, created_at timestamptz)
language sql
stable
security definer
set search_path = public, storage
as $$
  with bucket_objects as (
    select name as path,
           (metadata->>'size')::bigint as bytes,
           created_at
    from storage.objects
    where bucket_id = 'unit-assets'
      and created_at < now() - make_interval(mins => grace_minutes)
  ),
  referenced_urls as (
    select hero_image_url as url from units where hero_image_url is not null
    union all
    select logo_url from units where logo_url is not null
    union all
    select unnest(gallery_photos) from units where gallery_photos is not null and array_length(gallery_photos, 1) > 0
    union all
    select cover_image_url from menus where cover_image_url is not null
    union all
    select image_url from menu_pages where image_url is not null
    union all
    select image_url from menu_banners where image_url is not null
  ),
  referenced_paths as (
    select distinct substring(url from '/storage/v1/object/public/unit-assets/(.*)$') as path
    from referenced_urls
    where url like '%/storage/v1/object/public/unit-assets/%'
  )
  select bo.path, bo.bytes, bo.created_at
  from bucket_objects bo
  left join referenced_paths rp on rp.path = bo.path
  where rp.path is null
  order by bo.created_at asc;
$$;
revoke all    on function public.list_orphan_unit_assets(integer) from public, anon, authenticated;
grant  execute on function public.list_orphan_unit_assets(integer) to service_role;

-- ─── Fixtures ─────────────────────────────────────────────────────────────────
-- Org A pública; UA1 pública com M1 ativo e M2 inativo; UA2 da mesma org.
insert into public.organizations values ('a0d87000-0000-4000-8000-00000000000a', true);
insert into public.units(id, organization_id, name, slug, is_public) values
  ('a0d87000-0000-4000-8000-0000000000a1','a0d87000-0000-4000-8000-00000000000a','UA1','ua1-87', true),
  ('a0d87000-0000-4000-8000-0000000000a2','a0d87000-0000-4000-8000-00000000000a','UA2','ua2-87', true);
insert into public.menus(id, unit_id, slug, name, active, cover_image_url) values
  ('a0d87000-0000-4000-8000-0000000000e1','a0d87000-0000-4000-8000-0000000000a1','m87-ativo','Ativo', true,
   'https://x.supabase.co/storage/v1/object/public/unit-assets/a0d87000-0000-4000-8000-0000000000a1/menu_cover-1.jpg'),
  ('a0d87000-0000-4000-8000-0000000000e2','a0d87000-0000-4000-8000-0000000000a1','m87-inativo','Inativo', false, null);
