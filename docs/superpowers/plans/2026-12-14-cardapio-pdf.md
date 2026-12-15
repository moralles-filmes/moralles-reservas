# Cardápio em PDF — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** O gerente sobe um PDF no cardápio, e a IA (WhatsApp e Instagram) manda o link fixo `/m/<slug>/pdf` quando o cliente pede o cardápio ou pergunta o que vem nos pratos.

**Architecture:** Coluna `menus.pdf_path` (caminho no bucket `unit-assets`, travado por CHECK ao prefixo da própria unidade), exposta pela RPC pública `get_menu_public` e contada pela limpeza de órfãos. O painel sobe/troca/remove o arquivo, e o portal ganha botão e a rota `/m/<slug>/pdf`, que redireciona para o arquivo atual. O prompt do agente ganha uma linha com esse link quando o cardápio ativo tem PDF.

**Tech Stack:** Postgres/Supabase (migration + harness `supabase/tests/local-preflight/`), Vite + React + TanStack Query, Vitest, Edge Functions Deno (`_shared/agent/system-prompt.ts`).

**Spec:** `docs/superpowers/specs/2026-12-14-cardapio-pdf-design.md`

## Global Constraints

- Coluna é `pdf_path` (caminho, não URL): `<unit_id>/menu_pdf-<digitos>.pdf`. A spec diz `pdf_url`; a Task 1 atualiza a spec (caminho elimina o host forjável sem depender do Vault).
- Upload: só `application/pdf`, até **15 MB** (`15 * 1024 * 1024`), `AssetKind` `menu_pdf`, extensão sempre `pdf`.
- Link enviado pela IA: `<appBaseUrl>/m/<slug>/pdf`, montado pelo slug, nunca pelo caminho salvo.
- Linha do prompt, texto exato: `- Cardápio em PDF (envie quando o cliente pedir o cardápio ou perguntar o que vem nos pratos): <link>`. Sem PDF, prompt idêntico ao atual (snapshot de `agent-turn-parity` não muda).
- Copy do portal: botão `Ver cardápio em PDF`. Copy do painel: título `Cardápio em PDF`.
- Migration: `revoke all ... from public, anon, authenticated` depois de cada `create or replace function`, e regrant (`get_menu_public` → `anon, authenticated`; `list_orphan_unit_assets` → `service_role`). Sem URL do projeto nem segredo no arquivo.
- Cor só por token, nunca hex/`bg-white`. `cn()` para classes condicionais.
- Typecheck é `npm run typecheck` (`tsc -b --noEmit`).

## Review Focus

1. **Limpeza semanal apagando PDF referenciado** — PDF salvo não pode aparecer em `list_orphan_unit_assets`. Teste: caso 8709 + controle C-87-2 (Task 1).
2. **Caminho de outra unidade ou com host/traversal** (`<outra_unit>/menu_pdf-1.pdf`, `https://x/...`, `<unit>/../<outra>/menu_pdf-1.pdf`) — recusado pelo CHECK com `23514`. Teste: 8702–8705 + C-87-1 (Task 1); e `isMenuPdfPath` recusa os mesmos no front (Task 2).
3. **`/m/<slug>/pdf` de cardápio sem PDF, inativo ou de loja não pública** — vai para `/m/<slug>`, nunca tela em branco nem loop. Teste: `menuPdfRedirectTarget` (Task 2).
4. **Trocar o PDF A→B→C antes de salvar, ou remover** — o antigo e os intermediários somem do bucket; o salvo fica. Teste: `staleMenuAssetPaths` (Task 2), ligado no painel (Task 3).
5. **Arquivo `cardapio` sem extensão ou `.PDF`** — caminho gravado termina em `.pdf` (senão o CHECK recusa o save). Teste: `unitAssetPath` (Task 2).

---

### Task 1: Migration `pdf_path` + pré-voo 87

**Files:**
- Create: `supabase/migrations/20261214120000_menu_pdf.sql`
- Create: `supabase/tests/local-preflight/87a-menu-pdf-bootstrap.sql`
- Create: `supabase/tests/local-preflight/87-menu-pdf.sql`
- Modify: `supabase/tests/local-preflight/README.md` (tabela de arquivos + seção `### 87 — Cardápio em PDF`)
- Modify: `docs/superpowers/specs/2026-12-14-cardapio-pdf-design.md` (`pdf_url` → `pdf_path`, item 1 descreve o CHECK do caminho)

**Interfaces:**
- Produces: `menus.pdf_path text null`, constraint `menus_pdf_path_shape_check`: `pdf_path is null or pdf_path ~ ('^' || unit_id::text || '/menu_pdf-[0-9]+\.pdf$')`. `get_menu_public(p_slug text)` devolve `menu.pdf_path`. `list_orphan_unit_assets(integer)` conta `menus.pdf_path` como referenciado.

- [ ] **Step 1: Bootstrap `87a`.** No molde do `86a`: recusa rodar se `menus.pdf_path` já existe; cria (se não existirem) os papéis `anon`, `authenticated`, `service_role`; `organizations(id, is_public)`, `units(id, organization_id, name, slug, logo_url, hero_image_url, gallery_photos text[], is_public)`, `menus`, `menu_pages`, `menu_banners` com as colunas da migration 038; `storage.objects(bucket_id text, name text, metadata jsonb, created_at timestamptz)`; os corpos ATUAIS de `get_menu_public` (038) e `list_orphan_unit_assets` (`20260520000000`) copiados verbatim, com a ACL de produção (085). Fixtures: org pública A com unidades UA1 (pública) e UA2; menu ativo M1 em UA1 (slug `m87-ativo`), menu inativo M2 em UA1 (slug `m87-inativo`); ids `a0d87000-…`.

- [ ] **Step 2: Casos `87` (ordinais 8701–8711, controles 8798/8799).** Molde do `86`: recusa rodar sem a migration; `t_res`; cada caso em subtransação; aborta no fim se algum falhar.
  - 8701 `update menus set pdf_path = '<UA1>/menu_pdf-1734000000.pdf'` em M1 passa.
  - 8702 caminho de UA2 em M1 → `23514`. 8703 URL completa `https://x.supabase.co/storage/v1/object/public/unit-assets/<UA1>/menu_pdf-1.pdf` → `23514`. 8704 `<UA1>/menu_pdf-1.png` → `23514`. 8705 `<UA1>/../<UA2>/menu_pdf-1.pdf` → `23514`.
  - 8706 `pdf_path = null` passa.
  - 8707 com PDF em M1, `get_menu_public('m87-ativo') -> 'menu' ->> 'pdf_path'` = o caminho; 8708 `get_menu_public('m87-inativo')` é `null`.
  - 8709 com `storage.objects` contendo `<UA1>/menu_pdf-1734000000.pdf` (referenciado) e `<UA1>/menu_pdf-1.pdf` (solto), ambos com `created_at` de 2 h atrás: `list_orphan_unit_assets(60)` traz só o solto.
  - 8710 ACL: `anon` executa `get_menu_public`, `PUBLIC` não; `list_orphan_unit_assets` só `service_role` (nem `anon`/`authenticated`/`PUBLIC`).
  - 8711 uma constraint `menus_pdf_path_shape_check` e uma coluna `pdf_path` depois de aplicar a migration duas vezes.
  - C-87-1 (8799): `alter table menus drop constraint menus_pdf_path_shape_check` num subbloco desfeito → o update do 8702 passa (prova que o 8702 mede o CHECK).
  - C-87-2 (8798): recria o corpo antigo de `list_orphan_unit_assets` num subbloco desfeito → o caminho referenciado do 8709 aparece como órfão.

- [ ] **Step 3: RED.** Cluster descartável com o Postgres 17 do scoop (sem rede; porta livre), na raiz do repo:

```bash
PGB="$USERPROFILE/scoop/apps/postgresql17/current/bin"; D="$TEMP/pg87"; rm -rf "$D"
"$PGB/initdb" -D "$D" -U postgres -A trust -E UTF8 >/dev/null && "$PGB/pg_ctl" -D "$D" -o "-p 54387 -c listen_addresses=localhost" -l "$D.log" start
P() { PGCLIENTENCODING=UTF8 "$PGB/psql" -h localhost -p 54387 -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 -f "$1"; }
P supabase/tests/local-preflight/87a-menu-pdf-bootstrap.sql
P supabase/tests/local-preflight/87-menu-pdf.sql
```
Expected: o `87` aborta com "migration 20261214120000 não aplicada".

- [ ] **Step 4: Migration.** `begin; … commit;`. `alter table public.menus add column if not exists pdf_path text`; constraint recriada idempotente (`drop constraint if exists` + `add constraint`). `create or replace` de `get_menu_public` = corpo da 038 com `'pdf_path', m.pdf_path` no objeto `menu`. `create or replace` de `list_orphan_unit_assets` = corpo da `20260520000000` com `union select pdf_path from menus where pdf_path is not null` dentro de `referenced_paths`. Revokes/grants conforme Global Constraints. Comentário de cabeçalho explicando o porquê de cada parte (em especial: sem o item da limpeza, o worker de domingo apaga todo PDF).

- [ ] **Step 5: GREEN.** `P supabase/migrations/20261214120000_menu_pdf.sql`, depois o `87` (esperado 13/13), reaplicar a migration e rodar o `87` de novo (13/13). Parar o cluster: `"$PGB/pg_ctl" -D "$D" stop`.

- [ ] **Step 6: Gates estáticos.** `npx vitest run scripts/function-acl-allowlist.test.ts scripts/migration-static-guard.test.ts` → PASS.

- [ ] **Step 7: README do harness e spec.** Linha `87a`/`87` na tabela e seção `### 87 — Cardápio em PDF` (comandos do Step 3/5, o que cada ordinal prova, resultado medido com data, o que NÃO prova: PostgREST e policy de Storage). Spec: `pdf_url` → `pdf_path`.

- [ ] **Step 8: Commit** `feat(cardapio): coluna pdf_path, RPC pública e limpeza de órfãos` com os 5 arquivos.

### Task 2: Regras puras do PDF + upload

**Files:**
- Create: `src/lib/menu-pdf.ts`, `src/lib/menu-pdf.test.ts`
- Create: `src/lib/unit-asset-rules.ts`, `src/lib/unit-asset-rules.test.ts`
- Modify: `src/hooks/useUnitAssetUpload.ts`

**Interfaces:**
- Produces (`unit-asset-rules.ts`): `type AssetKind` (move de `useUnitAssetUpload`, + `"menu_pdf"`; o hook reexporta), `validateUnitAssetFile(kind: AssetKind, file: { type: string; size: number }): string | null` (mensagem de erro ou null), `unitAssetPath(unitId: string, kind: AssetKind, fileName: string, now: number): string`, `MENU_PDF_MAX_BYTES = 15 * 1024 * 1024`.
- Produces (`menu-pdf.ts`): `isMenuPdfPath(path: unknown, unitId?: string): path is string`, `menuPdfLink(origin: string, slug: string): string` (`${origin}/m/${slug}/pdf`), `menuPdfRedirectTarget(input: { slug: string; pdfPath: unknown; publicUrlOf: (path: string) => string }): string`, `staleMenuAssetPaths(input: { saved: string | null; previous: string | null; uploadedThisSession: Iterable<string> }): string[]`.

- [ ] **Step 1: Testes que falham.**
  - `validateUnitAssetFile("menu_pdf", {type:"application/pdf", size: 15*1024*1024})` → `null`; size `+1` → `"Arquivo muito grande. Limite: 15MB."`; `type:"image/png"` → `"Formato não suportado. Envie um PDF."`; `validateUnitAssetFile("menu_cover", {type:"application/pdf", size:1})` → `"Formato não suportado. Use JPG, PNG, WebP ou AVIF."` (imagens seguem como hoje).
  - `unitAssetPath("u1","menu_pdf","cardapio",1700)` → `"u1/menu_pdf-1700.pdf"`; `"Menu.PDF"` → `.pdf`; `unitAssetPath("u1","menu_cover","a.JPG",1)` → `"u1/menu_cover-1.jpg"`.
  - `isMenuPdfPath` aceita `"<uuid>/menu_pdf-1.pdf"`; recusa URL completa, `.png`, `"<uuid>/../x/menu_pdf-1.pdf"`, não-string, e caminho de outro `unitId` quando informado.
  - `menuPdfRedirectTarget({slug:"s", pdfPath:"<uuid>/menu_pdf-1.pdf", publicUrlOf: p => "https://cdn/"+p})` → `"https://cdn/<uuid>/menu_pdf-1.pdf"`; `pdfPath: null` → `"/m/s"`; `pdfPath: "https://evil/x.pdf"` → `"/m/s"`; `publicUrlOf` devolvendo `"javascript:alert(1)"` → `"/m/s"`.
  - `staleMenuAssetPaths({saved:"C", previous:"A", uploadedThisSession:["B","C"]})` → `["A","B"]` (ordem indiferente, sem duplicata); `saved:null, previous:"A"` → `["A"]`; `saved:"A", previous:"A", uploadedThisSession:[]` → `[]`.
- [ ] **Step 2:** `npx vitest run src/lib/menu-pdf.test.ts src/lib/unit-asset-rules.test.ts` → FAIL (módulos inexistentes).
- [ ] **Step 3: Implementar.** `menuPdfRedirectTarget` passa o URL por `isSafeHttpUrl` de `@/lib/utils`. Regex do caminho igual ao CHECK da Task 1 (uuid + `/menu_pdf-[0-9]+\.pdf$`). O hook usa `validateUnitAssetFile` e `unitAssetPath`, e `contentType: file.type`; o toast de erro genérico vira `"Erro ao enviar arquivo."`.
- [ ] **Step 4:** mesmos testes → PASS; `npm run typecheck` → 0 erros.
- [ ] **Step 5: Commit** `feat(cardapio): regras de upload e link do PDF`.

### Task 3: Painel — enviar, trocar e remover o PDF

**Files:**
- Modify: `src/types/reserva.ts` (`Menu.pdf_path: string | null`)
- Modify: `src/hooks/useMenus.ts` (`useUpdateMenu` aceita `pdf_path`, captura o anterior e apaga o que ficou velho; `useDeleteMenu` inclui o PDF)
- Modify: `src/lib/storage.ts` (`deleteUnitAssetsByPaths(paths: string[], unitId: string): Promise<void>` — filtra `startsWith(unitId + "/")`, destrutura `{ error }` e loga)
- Modify: `src/pages/gestao/cardapios/MenuDetail.tsx` (`ShareTab`)

**Interfaces:**
- Consumes: Task 2 (`validateUnitAssetFile`, `isMenuPdfPath`, `menuPdfLink`, `staleMenuAssetPaths`, `useUnitAssetUpload` com `kind: "menu_pdf"` devolvendo `{ publicUrl, path }`).

- [ ] **Step 1:** `useUpdateMenu`: quando `patch.pdf_path !== undefined`, lê o `pdf_path` anterior antes do update (como faz com a capa) e, depois do update bem-sucedido, chama `deleteUnitAssetsByPaths(staleMenuAssetPaths({ saved: patch.pdf_path, previous, uploadedThisSession: [] }), data.unit_id)`. `useDeleteMenu`: seleciona também `pdf_path, unit_id` e apaga o PDF por caminho junto com capa e páginas.
- [ ] **Step 2:** `ShareTab`: bloco "Cardápio em PDF" abaixo de "Detalhes do cardápio". Sem PDF: botão "Enviar PDF" (`accept="application/pdf"`). Com PDF: nome curto, link "Abrir" (URL pública do arquivo), "Trocar" e "Remover". Texto de apoio: "A IA envia este PDF quando o cliente pede o cardápio. Link fixo: <menuPdfLink(origin, slug)>". `pdfPath` entra no estado local, no `dirty` e no payload do Salvar; `uploadedRef` guarda os caminhos enviados na sessão, e depois do save apaga `staleMenuAssetPaths({ saved, previous: null, uploadedThisSession })` (o anterior do banco o hook já apaga). Erro de validação vem do toast do hook.
- [ ] **Step 3:** `npm run typecheck` e `npx eslint src/hooks/useMenus.ts src/lib/storage.ts src/pages/gestao/cardapios/MenuDetail.tsx` → limpos.
- [ ] **Step 4: Verificação no app** (skill `run`, `npm run dev`, unidade de teste local/preview, nunca loja real): enviar PDF → salvar → `menus.pdf_path` preenchido; trocar duas vezes antes de salvar → no bucket só fica o salvo; remover → coluna nula e arquivo apagado; PNG renomeado para `.pdf` com tipo de imagem é recusado.
- [ ] **Step 5: Commit** `feat(cardapio): PDF no painel do cardápio`.

### Task 4: Portal — botão e rota `/m/<slug>/pdf`

**Files:**
- Create: `src/pages/MenuPdfRedirect.tsx`
- Modify: `src/App.tsx` (rota `/m/:slug/pdf` lazy, antes de `/m/:slug`)
- Modify: `src/pages/MenuPortal.tsx` (tipo `menu.pdf_path?: string | null`; botão)

**Interfaces:**
- Consumes: `menuPdfRedirectTarget`, `isMenuPdfPath` (Task 2); RPC `get_menu_public` (Task 1).

- [ ] **Step 1:** `MenuPdfRedirect`: `useQuery(["menu-public", slug])` com a mesma chamada do `MenuPortal` (extrair a função de fetch para reaproveitar, sem duplicar), e ao resolver `window.location.replace(menuPdfRedirectTarget({ slug, pdfPath: data?.menu?.pdf_path, publicUrlOf: p => supabase.storage.from("unit-assets").getPublicUrl(p).data.publicUrl }))`. Erro ou `null` → mesmo destino `/m/<slug>`. Enquanto carrega: spinner centralizado com tokens.
- [ ] **Step 2:** `MenuPortal`: quando `isMenuPdfPath(menu.pdf_path)`, botão "Ver cardápio em PDF" (link `<a href={"/m/" + slug + "/pdf"}>`) logo abaixo do nome, com as variáveis de tema do cardápio (`--menu-accent`).
- [ ] **Step 3:** `npx vitest run src/lib/theme-routes.test.ts` → PASS (prefixo `/m/` já cobre a rota nova); `npm run typecheck`; eslint nos tocados.
- [ ] **Step 4: Verificação no app:** `/m/<slug>/pdf` com PDF abre o arquivo; sem PDF e com cardápio inativo cai em `/m/<slug>`; botão aparece só com PDF.
- [ ] **Step 5: Commit** `feat(cardapio): botão e link fixo do PDF no portal`.

### Task 5: IA — linha do PDF no prompt

**Files:**
- Modify: `supabase/functions/_shared/agent/system-prompt.ts:579-593` e `:708`
- Test: `src/lib/agent-turn-parity.test.ts`

- [ ] **Step 1: Testes que falham** em `agent-turn-parity.test.ts`:
  - `cardápio ativo com PDF: o prompt traz o link fixo /pdf` — semeia `seedRichUnit` + `pdf_path: '<unit>/menu_pdf-1.pdf'` no menu; espera o prompt conter `- Cardápio em PDF (envie quando o cliente pedir o cardápio ou perguntar o que vem nos pratos): https://app.fixture.invalid/m/cardapio-exemplo/pdf`, continuar contendo a linha do cardápio digital e NÃO conter `menu_pdf-1.pdf`.
  - `cardápio sem PDF: nenhuma linha de PDF` — `seedRichUnit` puro, o prompt não contém `Cardápio em PDF`.
- [ ] **Step 2:** `npx vitest run src/lib/agent-turn-parity.test.ts` → o primeiro FAIL, o resto PASS (snapshot intacto).
- [ ] **Step 3:** a query passa a `select("slug, pdf_path")`; `menuPdfUrl` só quando `typeof activeMenu.pdf_path === "string" && activeMenu.pdf_path.length > 0`; nova linha logo após a do cardápio digital, com o texto exato das Global Constraints.
- [ ] **Step 4:** `npx vitest run src/lib/agent-turn-parity.test.ts src/lib/agent-store-data-static-guard.test.ts` → PASS sem `-u`; `deno check supabase/functions/webhook-whatsapp/index.ts` → OK.
- [ ] **Step 5: Commit** `feat(agente): IA envia o link do cardápio em PDF`.

### Task 6: Gates da branch

- [ ] **Step 1:** `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `node scripts/check-padrao.mjs`, `node scripts/check-portabilidade.mjs` → todos verdes.
- [ ] **Step 2:** `node scripts/ef-import-graph.mjs supabase/functions/_shared/agent/system-prompt.ts` → lista de EFs para redeploy; `deno check` em cada uma.
- [ ] **Step 3:** gates `saas-shield-br:migration-validator` e `saas-shield-br:rls-auditor` na migration; review da branch inteira.
- [ ] **Step 4:** `supabase migration list --linked` confirma que `20261214120000` é mais nova que a última remota (senão renumerar).
- [ ] **Step 5: Deploy, só com autorização do dono, nesta ordem:** `supabase db push` → conferir `get_menu_public` e a coluna em produção → redeploy das EFs da Step 2 → merge/push em `main` (frontend). O PDF só aparece para a IA depois que o gerente subir um arquivo, então nenhuma loja muda de comportamento até lá.
