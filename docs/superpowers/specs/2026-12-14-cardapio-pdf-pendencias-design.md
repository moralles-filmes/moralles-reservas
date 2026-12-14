# Cardápio em PDF — pendências antes do deploy

Aprovado pelo dono em 2026-12-14 ("pode incluir o F, segue com tudo"). Complementa
`2026-12-14-cardapio-pdf-design.md`; origem: revisão da branch `feat/cardapio-pdf` e
gates `saas-shield-br` (migration-validator, rls-auditor).

## Por quê
Fechar o que a revisão deixou antes do primeiro deploy. Fato medido em produção
(2026-12-14, leitura): **0 linhas em `menus`**. Nenhuma loja usa cardápio ainda, então
travas novas no módulo não afetam dado real, e é o momento mais barato de pô-las.

## Abordagens
Cada item tem uma forma óbvia; a única escolha real foi de escopo (F1/F2 agora ou numa
sessão separada). O dono escolheu agora.

## Design
- **A. Upload de PDF pelo conteúdo, não pelo tipo informado.** `menu_pdf` aceita
  `file.type` `application/pdf`, vazio ou `application/octet-stream` (arquivo sem
  extensão, alguns pickers Android), e SEMPRE exige que os 5 primeiros bytes sejam
  `%PDF-`; senão "O arquivo não é um PDF válido.". Upload sempre com
  `contentType: "application/pdf"`. Input com `accept="application/pdf,.pdf"`.
- **B. Link fixo com PDF apagado.** Antes do redirect, `HEAD` na URL pública do
  arquivo (timeout 4 s). 400/404 → `/m/<slug>`. 2xx → o PDF. Outro status, erro de
  rede ou timeout → o PDF mesmo assim (melhor esforço; a alternativa esconderia um
  arquivo que provavelmente existe). Decisão em função pura testável.
- **C. Link no painel.** Mostra o caminho `/m/<slug>/pdf`, clicável (abre no site
  atual), sem domínio: o painel não conhece o `APP_BASE_URL` que a IA usa.
- **D. Erro ao ler o cardápio no prompt.** `{ error }` do select de `menus` vira
  `args.log("warn", { evt: "agent_menu_read_failed", unit_id, reqId })`, como o
  giftback. Comportamento mantido: sem dado, sem linhas de cardápio.
- **E. Rollback documentado.** Cabeçalho da migration `20261214120000` e descrição do
  PR: restaurar `get_menu_public` (038 + ACL 085) e `list_orphan_unit_assets`
  (20260520000000) ANTES de `drop constraint` e `drop column`; PDFs do bucket só
  depois de confirmar que a feature saiu.
- **F1. Slug do cardápio com forma travada.** CHECK `menus_slug_shape_check`:
  `slug ~ '^[a-z0-9-]{1,64}$'` (o gerador do painel produz `[a-z2-9]{8}` + sufixo
  base36). No prompt, slug que não casa a mesma regex omite as duas linhas de
  cardápio (defesa em profundidade: o slug é interpolado no prompt).
- **F2. Escrita no módulo Cardápios só por owner, gerente ou platform_admin.** Trigger
  `app_private.guard_menu_write()` (molde `guard_layout_write`) em `menus`,
  `menu_pages` e `menu_banners`, BEFORE INSERT/UPDATE/DELETE, `42501
  menu_write_forbidden`, conferindo unidade antiga e nova; `menu_pages` resolve a
  unidade pelo cardápio (pai ausente no DELETE = cascata, passa). `service_role` e
  sessão sem claims de papel de API passam. Leitura segue pelas policies de membro.
  Coerente com AGENTS.md §7 (operador não configura) e com o `GestaoGuard`, que já
  tira o operador do painel.

## Fora do escopo
- `search_path` vazio nas RPCs (hardening à parte).
- Trava de MIME/tamanho no bucket `unit-assets` (afeta todas as imagens).
- Escolher entre vários cardápios ativos.

## Deploy
Migrations `20261214120000` e a nova (F) por `supabase db push`, redeploy de
`webhook-whatsapp` e `process-instagram-inbound`, verificação numa unidade de teste,
merge em `main`. Tudo com autorização do dono.
