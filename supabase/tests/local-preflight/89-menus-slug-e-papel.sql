-- Pré-voo da migration 20261214130000_menus_slug_e_papel.sql.
-- Ordinais 8901–8916 e controles C-89-1 (8999) e C-89-2 (8998). Cada caso
-- desfaz o que escreve (subtransação), então o arquivo é re-runnable. Aborta
-- no fim se algum falhar. Sem a migration o arquivo recusa rodar (RED).
do $$
begin
  if to_regprocedure('app_private.guard_menu_write()') is null then
    raise exception '89: guard_menu_write ausente (migration 20261214130000 não aplicada)';
  end if;
end $$;

create temp table t_res(ord int primary key, caso text, ok boolean, detalhe text);

-- Executa p_sql como p_who e desfaz. p_who:
--   'postgres'            dono, sem claims (migration/cron)
--   'service_role'        papel service_role com claims de service_role
--   'anon_jwt'            authenticated SEM claims
--   <uuid>                authenticated com sub = uuid
-- Devolve 'ok' (ou p_probe, se dado) ou SQLSTATE:mensagem.
create function pg_temp.run_as(p_who text, p_sql text, p_probe text default null) returns text
language plpgsql as $$
declare v text;
begin
  begin
    if p_who = 'service_role' then
      perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
      set local role service_role;
    elsif p_who = 'anon_jwt' then
      perform set_config('request.jwt.claims', '', true);
      set local role authenticated;
    elsif p_who <> 'postgres' then
      perform set_config('request.jwt.claims',
        json_build_object('sub', p_who, 'role', 'authenticated')::text, true);
      set local role authenticated;
    end if;
    execute p_sql;
    reset role;
    if p_probe is not null then execute p_probe into v; else v := 'ok'; end if;
    raise exception using errcode = 'P0089', message = coalesce(v, '<null>');
  exception
    when sqlstate 'P0089' then reset role; return sqlerrm;
    when others then reset role; return sqlstate || ':' || sqlerrm;
  end;
end $$;

do $$
declare
  owner_a  text := 'a0d89000-0000-4000-8000-0000000000b1';
  ger_a    text := 'a0d89000-0000-4000-8000-0000000000b2';
  oper_a   text := 'a0d89000-0000-4000-8000-0000000000b3';
  ger_b    text := 'a0d89000-0000-4000-8000-0000000000b4';
  padm     text := 'a0d89000-0000-4000-8000-0000000000b9';
  m1       text := 'a0d88000-0000-4000-8000-0000000000e1';
  ua1      text := 'a0d88000-0000-4000-8000-0000000000a1';
  ua2      text := 'a0d88000-0000-4000-8000-0000000000a2';
  upd_m1   text;
  denied   text := '42501:menu_write_forbidden';
  r text;
begin
  upd_m1 := format('update public.menus set name = %L where id = %L', 'Novo', m1);

  r := pg_temp.run_as(ger_a, upd_m1);
  insert into t_res values (8901, 'gerente atualiza o cardápio', r = 'ok', r);

  r := pg_temp.run_as(owner_a, format(
    'insert into public.menus(unit_id, slug, name) values (%L, %L, %L)', ua1, 'm89-novo', 'Novo'));
  insert into t_res values (8902, 'owner cria cardápio', r = 'ok', r);

  r := pg_temp.run_as(oper_a, upd_m1);
  insert into t_res values (8903, 'operador não atualiza menus', r = denied, r);

  r := pg_temp.run_as(oper_a, format(
    'insert into public.menu_pages(menu_id, image_url) values (%L, %L)', m1, 'https://x/y.jpg'));
  insert into t_res values (8904, 'operador não insere menu_pages', r = denied, r);

  r := pg_temp.run_as(oper_a, format(
    'delete from public.menu_banners where id = %L', 'a0d89000-0000-4000-8000-0000000000d1'));
  insert into t_res values (8905, 'operador não apaga menu_banners', r = denied, r);

  r := pg_temp.run_as(ger_b, upd_m1);
  insert into t_res values (8906, 'gerente de outra unidade recusado', r = denied, r);

  r := pg_temp.run_as(ger_a, format('update public.menus set unit_id = %L where id = %L', ua2, m1));
  insert into t_res values (8907, 'gerente não move cardápio para unidade alheia', r = denied, r);

  r := pg_temp.run_as(padm, upd_m1);
  insert into t_res values (8908, 'platform admin sem membership passa', r = 'ok', r);

  r := pg_temp.run_as('service_role', upd_m1);
  insert into t_res values (8909, 'service_role passa', r = 'ok', r);

  r := pg_temp.run_as('postgres', upd_m1);
  insert into t_res values (8910, 'sessão sem claims (migration/cron) passa', r = 'ok', r);

  r := pg_temp.run_as('anon_jwt', upd_m1);
  insert into t_res values (8911, 'authenticated sem claims recusado', r like '42501:%', r);

  r := pg_temp.run_as(ger_a, format('delete from public.menus where id = %L', m1),
    format('select count(*)::text from public.menu_pages where menu_id = %L', m1));
  insert into t_res values (8912, 'gerente apaga cardápio e a cascata leva as páginas', r = '0', r);

  r := pg_temp.run_as(ger_a, format(
    'insert into public.menu_pages(menu_id, image_url) values (%L, %L)', m1, 'https://x/y.jpg'));
  insert into t_res values (8913, 'gerente insere menu_pages', r = 'ok', r);
end $$;

-- 8914: forma do slug.
do $$
declare
  m1 text := 'a0d88000-0000-4000-8000-0000000000e1';
  ok_r text; bad record; falhas text := '';
begin
  ok_r := pg_temp.run_as('postgres', format('update public.menus set slug = %L where id = %L', 'abc-123', m1));
  for bad in select * from unnest(array['ABC', 'a b', E'a\nb', '', repeat('a', 65)]) s loop
    if pg_temp.run_as('postgres', format('update public.menus set slug = %L where id = %L', bad.s, m1))
       not like '23514:%' then
      falhas := falhas || format('[%s]', bad.s);
    end if;
  end loop;
  insert into t_res values (8914, 'slug: abc-123 aceito, fora da forma recusado',
    ok_r = 'ok' and falhas = '', format('ok=%s falhas=%s', ok_r, falhas));
end $$;

-- 8915: ACL e forma do guard.
insert into t_res
select 8915, 'ACL/forma do guard',
       p.prosecdef
       and p.proconfig = array['search_path=""']
       and not has_function_privilege('anon', p.oid, 'execute')
       and not has_function_privilege('authenticated', p.oid, 'execute')
       and not has_function_privilege('service_role', p.oid, 'execute')
       and not exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0),
       format('secdef=%s cfg=%s acl=%s', p.prosecdef, p.proconfig, p.proacl)
from pg_proc p where p.oid = 'app_private.guard_menu_write()'::regprocedure;

-- 8916: um trigger por tabela, BEFORE INSERT/UPDATE/DELETE por linha, habilitado.
insert into t_res
select 8916, 'triggers nas três tabelas',
       count(*) = 3 and bool_and(t.tgtype = 31 and t.tgenabled = 'O'
         and t.tgfoid = 'app_private.guard_menu_write()'::regprocedure),
       string_agg(format('%s type=%s en=%s', t.tgname, t.tgtype, t.tgenabled), '; ')
from pg_trigger t
where (t.tgrelid, t.tgname) in (
  ('public.menus'::regclass, 'menus_write_role_guard'),
  ('public.menu_pages'::regclass, 'menu_pages_write_role_guard'),
  ('public.menu_banners'::regclass, 'menu_banners_write_role_guard'));

-- 8917–8924: ramos que o 8901–8913 não cobrem (revisão da branch e rls-auditor).
do $$
declare
  ger_a  text := 'a0d89000-0000-4000-8000-0000000000b2';  -- gerente UA1, operador UA2
  oper_a text := 'a0d89000-0000-4000-8000-0000000000b3';
  padm   text := 'a0d89000-0000-4000-8000-0000000000b9';
  m1     text := 'a0d88000-0000-4000-8000-0000000000e1';
  m3     text := 'a0d89000-0000-4000-8000-0000000000e3';  -- cardápio de UA2
  ua1    text := 'a0d88000-0000-4000-8000-0000000000a1';
  ua2    text := 'a0d88000-0000-4000-8000-0000000000a2';
  page   text := 'a0d89000-0000-4000-8000-0000000000c1';
  banner text := 'a0d89000-0000-4000-8000-0000000000d1';
  denied text := '42501:menu_write_forbidden';
  r1 text; r2 text; r3 text;
begin
  r1 := pg_temp.run_as(padm, format('insert into public.menu_pages(menu_id, image_url) values (%L, %L)', m1, 'https://x/p.jpg'));
  r2 := pg_temp.run_as(padm, format('update public.menu_banners set active = true where id = %L', banner));
  insert into t_res values (8917, 'platform admin escreve em menu_pages e menu_banners',
    r1 = 'ok' and r2 = 'ok', format('pages=%s banners=%s', r1, r2));

  r1 := pg_temp.run_as(ger_a, format('update public.menu_banners set active = true where id = %L', banner));
  insert into t_res values (8918, 'gerente atualiza banner', r1 = 'ok', r1);

  r1 := pg_temp.run_as(oper_a, format('update public.menu_pages set sort_order = 9 where id = %L', page));
  r2 := pg_temp.run_as(oper_a, format('delete from public.menu_pages where id = %L', page));
  r3 := pg_temp.run_as(oper_a, format('insert into public.menus(unit_id, slug, name) values (%L, %L, %L)', ua1, 'm89-oper', 'X'));
  insert into t_res values (8919, 'operador não altera nem apaga página nem cria cardápio',
    r1 = denied and r2 = denied and r3 = denied, format('upd=%s del=%s ins=%s', r1, r2, r3));

  r1 := pg_temp.run_as(ger_a, format('update public.menu_pages set menu_id = %L where id = %L', m3, page));
  insert into t_res values (8920, 'gerente não move página para cardápio de unidade onde é operador', r1 = denied, r1);

  r1 := pg_temp.run_as(ger_a, format('update public.menu_banners set unit_id = %L where id = %L', ua2, banner));
  insert into t_res values (8921, 'gerente não move banner para unidade onde é operador', r1 = denied, r1);

  r1 := pg_temp.run_as(ger_a, format('update public.menus set name = %L where id = %L', 'X', m3));
  insert into t_res values (8922, 'papel misto: gerente de UA1 é recusado no cardápio de UA2', r1 = denied, r1);

  -- authenticated com claims '{}' (sem role nem sub).
  begin
    perform set_config('request.jwt.claims', '{}', true);
    set local role authenticated;
    execute format('update public.menus set name = %L where id = %L', 'X', m1);
    r1 := 'ok';
    raise exception using errcode = 'P0089';
  exception
    when sqlstate 'P0089' then reset role;
    when others then r1 := sqlstate || ':' || sqlerrm; reset role;
  end;
  insert into t_res values (8923, 'authenticated com claims {} recusado', r1 = denied, r1);

  -- menu_id inexistente: a mesma recusa de unidade alheia (sem oráculo), antes da FK.
  r1 := pg_temp.run_as(ger_a, format('insert into public.menu_pages(menu_id, image_url) values (%L, %L)',
    'a0d89000-0000-4000-8000-0000000000ff', 'https://x/p.jpg'));
  insert into t_res values (8924, 'menu_id inexistente recebe a mesma recusa', r1 = denied, r1);
end $$;

-- 8925: TRUNCATE pula trigger por linha e RLS; revogado de anon/authenticated nas três tabelas.
insert into t_res
select 8925, 'TRUNCATE revogado de anon e authenticated',
       bool_and(not has_table_privilege(r.rol, t.tbl, 'TRUNCATE')),
       string_agg(format('%s/%s=%s', r.rol, t.tbl, has_table_privilege(r.rol, t.tbl, 'TRUNCATE')), ' ')
from unnest(array['anon','authenticated']) r(rol)
cross join unnest(array['public.menus','public.menu_pages','public.menu_banners']) t(tbl);

-- C-89-3 (8997), controle positivo: sem o trigger de menu_pages, o move do 8920 passa.
do $$
declare r text;
begin
  begin
    alter table public.menu_pages disable trigger menu_pages_write_role_guard;
    r := pg_temp.run_as('a0d89000-0000-4000-8000-0000000000b2',
      format('update public.menu_pages set menu_id = %L where id = %L',
        'a0d89000-0000-4000-8000-0000000000e3', 'a0d89000-0000-4000-8000-0000000000c1'));
    raise exception using errcode = 'P0089';
  exception
    when sqlstate 'P0089' then null;
  end;
  insert into t_res values (8997, 'C-89-3 sem trigger em menu_pages a página muda de unidade', r = 'ok', r);
end $$;

-- C-89-1 (8999), controle positivo: sem o trigger, o update do operador (8903)
-- passa. Desfeito por rollback; confere que o trigger volta habilitado.
do $$
declare r text; v_en "char";
begin
  begin
    alter table public.menus disable trigger menus_write_role_guard;
    r := pg_temp.run_as('a0d89000-0000-4000-8000-0000000000b3',
      format('update public.menus set name = %L where id = %L', 'X', 'a0d88000-0000-4000-8000-0000000000e1'));
    raise exception using errcode = 'P0089';
  exception
    when sqlstate 'P0089' then null;
  end;
  select tgenabled into v_en from pg_trigger
   where tgrelid = 'public.menus'::regclass and tgname = 'menus_write_role_guard';
  insert into t_res values (8999, 'C-89-1 sem trigger o operador passa (e o trigger volta)',
    r = 'ok' and v_en = 'O', format('r=%s en=%s', r, v_en));
end $$;

-- C-89-2 (8998), controle positivo: sem o CHECK, o slug com quebra de linha passa.
do $$
declare r text;
begin
  begin
    alter table public.menus drop constraint menus_slug_shape_check;
    r := pg_temp.run_as('postgres',
      format('update public.menus set slug = %L where id = %L', E'a\nb', 'a0d88000-0000-4000-8000-0000000000e1'));
    raise exception using errcode = 'P0089';
  exception
    when sqlstate 'P0089' then null;
  end;
  insert into t_res values (8998, 'C-89-2 sem CHECK o slug com quebra passa', r = 'ok', r);
end $$;

select ord, caso, case when ok then 'PASSOU' else 'FALHOU' end as veredito, detalhe from t_res order by ord;

do $$
declare v_ok int; v_tot int;
begin
  select count(*) filter (where ok), count(*) into v_ok, v_tot from t_res;
  raise notice 'GREEN89 %/%', v_ok, v_tot;
  if v_ok <> v_tot or v_tot <> 28 then
    raise exception '89: % de % casos passaram (esperado 28/28)', v_ok, v_tot;
  end if;
end $$;
