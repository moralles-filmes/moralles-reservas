-- Pré-voo da migration 20261214120000_menu_pdf.sql (cardápio em PDF).
-- Ordinais 8701–8711 e controles C-87-1 (8799) e C-87-2 (8798). Cada caso
-- desfaz o que escreve (subtransação), então o arquivo é re-runnable. Aborta
-- no fim se algum falhar. Sem a migration o arquivo recusa rodar (RED).
do $$
begin
  if not exists (
    select 1 from pg_attribute
    where attrelid = 'public.menus'::regclass and attname = 'pdf_path' and not attisdropped
  ) then
    raise exception '87: menus.pdf_path ausente (migration 20261214120000 não aplicada)';
  end if;
end $$;

create temp table t_res(ord int primary key, caso text, ok boolean, detalhe text);

-- Grava p_path no pdf_path do menu p_menu e desfaz. Devolve 'ok' ou SQLSTATE.
create function pg_temp.try_pdf(p_menu uuid, p_path text) returns text
language plpgsql as $$
declare v text;
begin
  begin
    update public.menus set pdf_path = p_path where id = p_menu;
    if not found then v := 'zero_linhas'; else v := 'ok'; end if;
    raise exception using errcode = 'P0087', message = v;
  exception
    when sqlstate 'P0087' then return sqlerrm;
    when others then return sqlstate;
  end;
end $$;

-- Órfãos devolvidos por list_orphan_unit_assets(60) com o PDF referenciado
-- gravado em M1 e dois objetos PDF no bucket (um referenciado, um solto).
create function pg_temp.orphans_with_pdf() returns text
language plpgsql as $$
declare v text;
begin
  begin
    update public.menus set pdf_path = 'a0d87000-0000-4000-8000-0000000000a1/menu_pdf-1734000000.pdf'
     where id = 'a0d87000-0000-4000-8000-0000000000e1';
    insert into storage.objects(bucket_id, name, metadata, created_at) values
      ('unit-assets', 'a0d87000-0000-4000-8000-0000000000a1/menu_pdf-1734000000.pdf', '{"size":10}', now() - interval '2 hours'),
      ('unit-assets', 'a0d87000-0000-4000-8000-0000000000a1/menu_pdf-1.pdf',          '{"size":10}', now() - interval '2 hours');
    select coalesce(string_agg(path, ',' order by path), '') into v from public.list_orphan_unit_assets(60);
    raise exception using errcode = 'P0087', message = v;
  exception
    when sqlstate 'P0087' then return sqlerrm;
  end;
end $$;

do $$
declare
  m1 uuid := 'a0d87000-0000-4000-8000-0000000000e1';
  ua1 text := 'a0d87000-0000-4000-8000-0000000000a1';
  ua2 text := 'a0d87000-0000-4000-8000-0000000000a2';
  r text;
begin
  r := pg_temp.try_pdf(m1, ua1 || '/menu_pdf-1734000000.pdf');
  insert into t_res values (8701, 'caminho da própria unidade aceito', r = 'ok', r);

  r := pg_temp.try_pdf(m1, ua2 || '/menu_pdf-1734000000.pdf');
  insert into t_res values (8702, 'caminho de outra unidade recusado', r = '23514', r);

  r := pg_temp.try_pdf(m1, 'https://x.supabase.co/storage/v1/object/public/unit-assets/' || ua1 || '/menu_pdf-1.pdf');
  insert into t_res values (8703, 'URL completa recusada', r = '23514', r);

  r := pg_temp.try_pdf(m1, ua1 || '/menu_pdf-1.png');
  insert into t_res values (8704, 'extensão não-pdf recusada', r = '23514', r);

  r := pg_temp.try_pdf(m1, ua1 || '/../' || ua2 || '/menu_pdf-1.pdf');
  insert into t_res values (8705, 'traversal recusado', r = '23514', r);

  r := pg_temp.try_pdf(m1, null);
  insert into t_res values (8706, 'null aceito (remover PDF)', r = 'ok', r);
end $$;

-- 8707/8708: a RPC pública devolve o caminho do menu ativo; inativo segue null.
do $$
declare v_ativo text; v_inativo jsonb;
begin
  begin
    update public.menus set pdf_path = 'a0d87000-0000-4000-8000-0000000000a1/menu_pdf-1734000000.pdf'
     where id = 'a0d87000-0000-4000-8000-0000000000e1';
    update public.menus set pdf_path = 'a0d87000-0000-4000-8000-0000000000a1/menu_pdf-1734000001.pdf'
     where id = 'a0d87000-0000-4000-8000-0000000000e2';
    set local role anon;
    v_ativo := public.get_menu_public('m87-ativo') -> 'menu' ->> 'pdf_path';
    v_inativo := public.get_menu_public('m87-inativo');
    raise exception using errcode = 'P0087';
  exception
    when sqlstate 'P0087' then null;
  end;
  reset role;
  insert into t_res values (8707, 'get_menu_public devolve pdf_path (anon)',
    v_ativo = 'a0d87000-0000-4000-8000-0000000000a1/menu_pdf-1734000000.pdf', coalesce(v_ativo, '<null>'));
  insert into t_res values (8708, 'menu inativo segue null', v_inativo is null, coalesce(v_inativo::text, '<null>'));
end $$;

-- 8709: o PDF referenciado NÃO é órfão; o solto é.
do $$
declare r text;
begin
  r := pg_temp.orphans_with_pdf();
  insert into t_res values (8709, 'limpeza poupa o PDF salvo e lista o solto',
    r = 'a0d87000-0000-4000-8000-0000000000a1/menu_pdf-1.pdf', r);
end $$;

-- 8710: ACL das duas funções.
insert into t_res
select 8710, 'ACL get_menu_public e list_orphan_unit_assets',
       has_function_privilege('anon', g.oid, 'execute')
       and has_function_privilege('authenticated', g.oid, 'execute')
       and not exists (select 1 from aclexplode(coalesce(g.proacl, acldefault('f', g.proowner))) a where a.grantee = 0)
       and has_function_privilege('service_role', o.oid, 'execute')
       and not has_function_privilege('anon', o.oid, 'execute')
       and not has_function_privilege('authenticated', o.oid, 'execute')
       and not exists (select 1 from aclexplode(coalesce(o.proacl, acldefault('f', o.proowner))) a where a.grantee = 0),
       format('menu=%s orphan=%s', g.proacl, o.proacl)
from pg_proc g, pg_proc o
where g.oid = 'public.get_menu_public(text)'::regprocedure
  and o.oid = 'public.list_orphan_unit_assets(integer)'::regprocedure;

-- 8711: uma coluna e uma constraint (a migration roda mais de uma vez).
insert into t_res
select 8711, 'coluna e constraint únicas',
       (select count(*) from pg_attribute where attrelid = 'public.menus'::regclass and attname = 'pdf_path' and not attisdropped) = 1
       and (select count(*) from pg_constraint where conrelid = 'public.menus'::regclass and conname = 'menus_pdf_path_shape_check') = 1,
       (select string_agg(conname, ',') from pg_constraint where conrelid = 'public.menus'::regclass and contype = 'c');

-- C-87-1 (8799), controle positivo: sem o CHECK, o caminho de outra unidade
-- do 8702 passa. Prova que 8702–8705 medem a constraint. Desfeito por rollback.
do $$
declare r text;
begin
  begin
    alter table public.menus drop constraint menus_pdf_path_shape_check;
    r := pg_temp.try_pdf('a0d87000-0000-4000-8000-0000000000e1', 'a0d87000-0000-4000-8000-0000000000a2/menu_pdf-1734000000.pdf');
    raise exception using errcode = 'P0087';
  exception
    when sqlstate 'P0087' then null;
  end;
  insert into t_res values (8799, 'C-87-1 sem CHECK o caminho alheio passa', r = 'ok', r);
end $$;

-- C-87-2 (8798), controle positivo: o corpo da limpeza sem o trecho do PDF
-- (marcadores -- <pdf> / -- </pdf>) lista o PDF salvo como órfão. Desfeito por rollback.
do $$
declare v_def text; v_sab text; r text;
begin
  v_def := pg_get_functiondef('public.list_orphan_unit_assets(integer)'::regprocedure);
  v_sab := regexp_replace(v_def, '-- <pdf>.*-- </pdf>', '', 's');
  if v_sab = v_def then
    raise exception 'C-87-2: marcadores <pdf> ausentes no corpo';
  end if;
  begin
    execute v_sab;
    r := pg_temp.orphans_with_pdf();
    raise exception using errcode = 'P0087';
  exception
    when sqlstate 'P0087' then null;
  end;
  insert into t_res values (8798, 'C-87-2 sem o trecho do PDF a limpeza apaga o salvo',
    r like '%menu_pdf-1734000000.pdf%', r);
end $$;

select ord, caso, case when ok then 'PASSOU' else 'FALHOU' end as veredito, detalhe from t_res order by ord;

do $$
declare v_ok int; v_tot int;
begin
  select count(*) filter (where ok), count(*) into v_ok, v_tot from t_res;
  raise notice 'GREEN87 %/%', v_ok, v_tot;
  if v_ok <> v_tot or v_tot <> 13 then
    raise exception '87: % de % casos passaram (esperado 13/13)', v_ok, v_tot;
  end if;
end $$;
