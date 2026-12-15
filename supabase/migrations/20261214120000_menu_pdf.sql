-- Cardápio em PDF (spec docs/superpowers/specs/2026-12-14-cardapio-pdf-design.md).
--
-- 1. menus.pdf_path: CAMINHO do arquivo no bucket `unit-assets`
--    (`<unit_id>/menu_pdf-<ts>.pdf`), não URL. A IA manda ao cliente final o
--    link fixo /m/<slug>/pdf, que redireciona para este arquivo; guardar só o
--    caminho, travado ao prefixo da própria unidade, impede que um membro
--    aponte o link para outro site ou para o arquivo de outra loja. O host
--    sai do client Supabase no front, nunca do banco.
-- 2. get_menu_public devolve `menu.pdf_path` (portal e rota /m/<slug>/pdf).
--    Corpo idêntico ao da 038, mais o campo.
-- 3. list_orphan_unit_assets conta menus.pdf_path como referenciado. SEM
--    ISSO o worker semanal cleanup-orphan-assets apaga todo PDF salvo.
--    Corpo idêntico ao da 20260520000000, mais o trecho entre os marcadores
--    `-- <pdf>` / `-- </pdf>` (o pré-voo 88 os usa no controle C-88-2).
--
-- Rollback (ordem obrigatória; funções SQL não rastreiam dependência de coluna):
--   1. restaurar get_menu_public com o corpo da 038 e a ACL da 085 (revoke de
--      public + grant a anon, authenticated) e list_orphan_unit_assets com o
--      corpo da 20260520000000 — NÃO restaurar só a limpeza com PDFs salvos: o
--      worker de domingo os apagaria;
--   2. alter table public.menus drop constraint menus_pdf_path_shape_check;
--   3. alter table public.menus drop column pdf_path;
--   4. apagar os PDFs do bucket só depois de confirmar que a feature saiu.
--   Dropar a coluna antes do passo 1 derruba /m/<slug> (42703 em runtime).
--
-- Idempotente. Pré-voo: supabase/tests/local-preflight/88-menu-pdf.sql.

begin;

alter table public.menus add column if not exists pdf_path text;

alter table public.menus drop constraint if exists menus_pdf_path_shape_check;
alter table public.menus add constraint menus_pdf_path_shape_check
  check (pdf_path is null or pdf_path ~ ('^' || unit_id::text || '/menu_pdf-[0-9]+\.pdf$'));

comment on column public.menus.pdf_path is
  'Caminho do PDF do cardápio no bucket unit-assets (<unit_id>/menu_pdf-<ts>.pdf). A IA envia o link fixo /m/<slug>/pdf.';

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
          'theme', m.theme,
          'pdf_path', m.pdf_path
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

revoke all on function public.get_menu_public(text) from public, anon, authenticated;
grant execute on function public.get_menu_public(text) to anon, authenticated;

create or replace function public.list_orphan_unit_assets(grace_minutes integer default 60)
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
    -- <pdf>
    union
    select pdf_path from menus where pdf_path is not null
    -- </pdf>
  )
  select bo.path, bo.bytes, bo.created_at
  from bucket_objects bo
  left join referenced_paths rp on rp.path = bo.path
  where rp.path is null
  order by bo.created_at asc;
$$;

revoke all on function public.list_orphan_unit_assets(integer) from public, anon, authenticated;
grant execute on function public.list_orphan_unit_assets(integer) to service_role;

commit;
