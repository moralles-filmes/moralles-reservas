# Pré-voo local — replay de migration contra Postgres real, sem Docker

Este diretório existe porque a Fase 6b fez exatamente este trabalho (a 089 real
aplicada verbatim, casos FK-A..FK-G, 11/11) e **não deixou nada commitado**. A
Fase 6c teve de reconstruir o ambiente do zero para rodar NOTE-A..NOTE-D. Da
terceira vez em diante, é só rodar.

**O que este ambiente prova:** comportamento de trigger, CHECK, FK, ordem de
execução, idempotência de migration.
**O que ele NÃO prova:** `verify_jwt` e PostgREST — isso depende de Supabase de
verdade. É por isso que o caso `NOTE-E` de
[../whatsapp-instances.integration.md](../whatsapp-instances.integration.md)
continua pendente mesmo com NOTE-A..NOTE-D verdes.

**Sobre RLS, grants e ACL:** a frase anterior deste README dizia que o ambiente
não os provava. Aquilo descrevia o conjunto de ARQUIVOS que existia, não um
limite do ambiente — o `00-bootstrap.sql` já cria os papéis
`anon`/`authenticated`/`service_role`, então `set local role` mais
`set local request.jwt.claims` exercitam policy, grant de tabela e ACL de função
de verdade. É o que `09-advisor-hardening.sql` faz. O que segue fora do alcance
local é a **exposição PostgREST**: essa metade é do
[../../../scripts/audit-function-acl.ts](../../../scripts/audit-function-acl.ts)
contra o projeto real.

**Sem `pg_cron` e sem `pg_net`, de propósito:** treze migrations legadas embutem
a URL de produção nos wrappers de cron, e um replay com as duas extensões
presentes agendaria jobs apontando para lá.

## Os arquivos

| Arquivo | O que é |
|---|---|
| `00-bootstrap.sql` | O mínimo que as migrations REFERENCIAM: papéis, auth, tenancy, canais, `processed_messages`, `notifications_sent` e um stub local explícito do Vault. Escrito à mão — não simula cifra/RLS/PostgREST. |
| `00a-whatsapp-legacy-seed.sql` | Três topologias legadas para provar o backfill conservador de `is_active`: único canal, único connected e ambiguidade. |
| `01-audit.sql` | `audit_log` e `audit_trigger_func()` **extraídos verbatim** das migrations 009 e 013. Não é transcrição livre: a 087 pendura o trigger de auditoria em `whatsapp_instances`, e o `DELETE` do caso NOTE-B passa por ele. |
| `02-seed.sql` | Duas organizações, cinco instâncias com ids fixos. A segunda organização existe só para o caso NOTE-D3 (tenant cruzado). |
| `03-notes-b-c-d.sql` | NOTE-B, NOTE-C (7 casos) e NOTE-D (4 + 1 controle negativo). Cada caso numa subtransação; grava veredito em `t_res`. |
| `04-controles.sql` | Os dois **controles positivos**. Sem eles, "passou" não distingue *a guarda funciona* de *o teste não testa nada*. |
| `05-ciclo-custo-e-fim.sql` | COST-1..4, END-1..4, CORR-1..2 e CYCLE-1..3 — comportamento das RPCs `set_whatsapp_instance_cost` (104) e `confirm_whatsapp_instance_end` (104 + 105), e a colisão dos dois índices que produzem `23505`. `CYCLE-3` é o que mostra por que "existe linha com esta `cycle_start`?" é uma aproximação insuficiente e o discriminador tem de ser o ciclo OPEN. Mesmo padrão: cada caso numa subtransação, veredito em `t_res`. |
| `06-controles-104.sql` | Os **três controles positivos** (104 e 105). Sem eles, "COST-2 passou", "END-1 passou" e "END-4 passou" não distinguem a guarda funcionando de teste sem força. |
| `07-whatsapp-multiprovider.sql` | MP-1..18 + MP-5b/5c: backfill, CHECK/uniqueness, Vault RPC, claim fence/double-click, intenção/cutover, status Z-API/UazAPI, provider correto no ledger, dedupe por provider e ACL estática. |
| `08-whatsapp-conversation-parity.sql` | CP: append idempotente com `last_message_at` monotônico, mensagem humana + handoff/lock atômicos, resolver de conversa serializado, validação de shape/tenant, liberação cercada do claim, cutover fail-closed sem prova de eco e ACL. |
| `09a-advisor-bootstrap.sql` | O que a sequência do advisor precisa e o `00-bootstrap.sql` não tem: `unit_members`, `customers`, `reservations`, `waitlist`, `settings`, `is_public` nas duas tabelas de tenancy, `auth.uid()` lendo as duas formas de GUC, e as **oito funções extraídas verbatim de produção** (os 3 helpers, as 4 SECURITY DEFINER que os chamam pelo nome — na forma PRÉ-106 — e `next_waitlist_code`, que `enter_waitlist` chama). Reproduz também a ACL de produção de cada uma, revogando de PUBLIC antes de conceder: ACL local mais larga que a real esvaziaria o snapshot de `proacl` do ACL-5. Substitui o `02-seed.sql` nesta sequência — o `02` insere em `whatsapp_instances`, que só existe depois da 087. Traz ainda a **fixture `acl_probe`**, com a policy do ACL-1 escrita na forma das reais (`is_unit_member(auth.uid(), unit_id)` — sem qualificar o schema, sem cláusula `TO`, como a 014 escreveu `waitlist_member_select`) e a **procedência dela gravada em `t_probe_prov`**: o OID que esse nome resolveu, o schema (`public`) e o OID da própria linha de `pg_policy`. A fixture mora aqui, e não no `09`, porque precisa NASCER ANTES da 106 — é esse o fato que o ACL-1 mede. Por isso o arquivo **recusa rodar se a 106 já foi aplicada**: o `create or replace` dele reporia um segundo helper em `public`, a fixture apontaria para o sósia e o ACL-1 ficaria verde medindo nada. |
| `09-advisor-hardening.sql` | ACL-1..ACL-5, ACL-1b, ACL-3b/3c/3d e CONTROLE-16 da migration 106: policy **criada antes do move** continuando a avaliar depois dele (mesmo OID, mesma linha de `pg_policy`, `public.is_unit_member` já inexistente), os quatro corpos reescritos resolvendo o helper, o caminho anon da fila ponta a ponta, idempotência medida **através de duas execuções** do arquivo, e os lados negativos — `ACL-1b` (não-membro vê zero, tenant cruzado não vaza) e `ACL-3b/3c/3d`, o lado de NEGAR das outras três funções: recusa cross-org na anonimização, recusa a não-membro no painel de Entregas, e agregado de outra organização não voltando na listagem de clientes. Nada aqui cria ou recria a policy da fixture; o arquivo **recusa rodar antes da 106 ou sem o `09a`**. `CONTROLE-16` é o controle positivo do ACL-1 e vive neste arquivo, não no `10`, pela razão que o `CONTROLE-8` já usa no `11`: desfaz a sabotagem por rollback de subtransação e não deixa resíduo nenhum. |
| `10-controles-106.sql` | Os **quatro controles positivos** da 106. CONTROLE-6 reintroduz o defeito central da fase; CONTROLE-7 mede qual grant sustenta as policies; CONTROLE-9 sabota `is_unit_member`; CONTROLE-10 sabota `is_org_member` e vê o agregado de outro tenant vazar. |
| `11-overloads-107.sql` | Task 5 (migration 107, Fase 2 do front de advisor): ACL-6 (ord 14) confere que os overloads de 2 argumentos sobrevivem à 107; CONTROLE-8 (ord 15) dropa o de 2 argumentos por engano, vê o call site real estourar, e restaura corpo + ACL de dentro do próprio caso. Roda no mesmo banco `advisor106`, ao final da sequência do advisor — não em banco separado. Os dois vivem no mesmo arquivo, com `ON_ERROR_STOP=1`: diferente de CONTROLE-6, CONTROLE-8 nunca deixa sabotagem residual para um reapply externo resolver, então não precisa da rede de segurança que os arquivos `NN-controles-*.sql` têm. |
| `12-customer-stats-108.sql` | STATS-1..8 (ordinais 17–24, migration 108): o guard de tenant da `get_customer_stats`. Permitir (membro lê o próprio cliente com os números certos, `platform_admin` **sem** linha em `unit_members` passa, `p_unit_id => null` segue agregando a org) e negar (cliente de outra org, sem sessão, e id inexistente caindo no MESMO ramo do proibido — senão a recusa vira oráculo de existência), mais ACL e idempotência através de duas execuções. **Traz as reservas**, que nenhum arquivo do harness tinha: sem elas todo agregado é zero e o controle positivo não distinguiria vazamento de "cliente sem reserva nenhuma". A segunda unidade da org A nasce **não pública** de propósito — os casos do `09` resolvem a unidade por `where is_public limit 1`, e uma segunda pública tornaria aquela escolha não-determinística. O corpo pré-108 **não** é recriado aqui: o `09a` já traz `get_customer_stats` desde a Task 5 da 107. |
| `13-controles-108.sql` | Os **dois controles positivos** da 108. CONTROLE-25 neutraliza só o `raise` de `forbidden` (delta mínimo sobre `pg_get_functiondef`) e vê o agregado da org B chegar ao membro da org A; CONTROLE-26 repõe o corpo `language sql` pré-108 inteiro e vê as DUAS regressões de uma vez — o vazamento cross-org e a chamada sem sessão devolvendo linha de zeros em vez de `42501`. **A sabotagem é o `raise`, não o `if`, e isso foi medido:** trocar `if v_org is null` por `if false and v_org is null` não neutraliza nada, porque `and` liga mais forte que `or` e o segundo disjunto (`not (is_platform_admin or is_org_member)`) continua verdadeiro — o raise dispararia igual e o controle ficaria verde tendo sabotado coisa nenhuma. Reaplicar a 108 restaura, como no CONTROLE-6. |
| `14-public-code-lookup-109.sql` | CODE-1..CODE-8 (ordinais 27–34, migration 109): a RPC pública `resolve_tracking_token_by_code`. O caminho de ACHAR (código certo, unidade certa e pública) devolve o token; os três casos de NÃO achar — unidade errada, unidade não pública, código inexistente — têm de devolver `null` indistinguivelmente entre si, senão a recusa vira oráculo cross-tenant. Mede também a AUSÊNCIA de `get_reservation_by_code` (dropada por esta migration), a ACL (`anon`/`authenticated` executam, `PUBLIC` não) e idempotência através de duas execuções. |
| `15-controles-109.sql` | Os **dois controles positivos** (ordinais 35–36) da 109. Sabotam o corpo real a partir de `pg_get_functiondef` — CONTROLE-9 remove o gate `is_public` e vê CODE-3 resolver uma unidade privada; CONTROLE-10 remove o casamento `unit_id` e vê CODE-2 resolver o código de outra unidade. As duas asserções são sobre o UUID que voltou, nunca sobre "não estourou": guarda quebrada aqui devolve dado, não erro. |
| `16-inbound-events-111.sql` | INBOUND-1..7 (ordinais 37–43, migration 111, Fase C): a fila durável `whatsapp_inbound_events`. Corpo com octeto NUL voltando byte a byte (o motivo de `raw_body` ser `bytea`), dedupe de entrega escopado por canal, entregas legadas com `delivery_id` NULL coexistindo, CHECK de `delivery_id` e de `provider` com contra-caso em cada um, cascade do canal sem abortar o DELETE, e a postura do gate (RLS forçada, zero policies, flag `false`, zero canais optados). **Roda em banco PRÓPRIO** e com seed `00a` — ver a seção "Rodar" dele. Cada caso se desfaz por rollback de subtransação, então o arquivo é re-runnable e não deixa linha na tabela. |
| `17-controles-111.sql` | Os **cinco controles positivos** (ordinais 44–48) da 111. C-111-1 troca `raw_body` para `text`; C-111-2 troca o unique parcial por `nulls not distinct`; C-111-3 dropa o CHECK de `delivery_id`; C-111-4 troca `on delete cascade` por `restrict`; C-111-5 dropa o CHECK de `provider`. **Aqui o restore mora dentro de cada controle e isso não é escolha** — ver a nota "Por que reaplicar a 111 não restaura" abaixo. |
| `18-inbound-claim-113.sql` | CLAIM-1..6, FIN-1..4 e ACL-113 (ordinais 49–55, 63, 80–81 e 83, migration 113, Fase C): a cerca de UUID que impede DUAS execuções da mesma linha — que nesta fase significa duas IAs respondendo ao mesmo cliente. Claim exclusivo, takeover de lease vencido com crachá novo, finalização recusada com crachá errado, incremento de `attempts` e `next_attempt_at` montados pelo relógio do BANCO, recusa terminal de 401 morrendo em `done` (e não em `dead`, que reteria o corpo cru por 30 dias), o takeover GASTANDO uma tentativa (CLAIM-5) enquanto o claim normal não gasta (CLAIM-6), a finalização com erro NULO preservando o `last_error` anterior em vez de apagá-lo (FIN-4), e o ACL efetivo das duas RPCs. **Continua o banco da 111** — ver a seção "Sequência da migration 113". |
| `19-controles-113.sql` | Os **nove controles positivos** (ordinais 56–62, 82 e 84) da 113. C-113-1 tira a cerca `claim_id` da finalização; C-113-2 tira a perna do takeover; C-113-3 tira o filtro de status do claim; C-113-4 encurta o lease para 9 s; C-113-5 incrementa `attempts` em todo ramo; C-113-6 lê o atraso como milissegundos; C-113-7 dropa e recria a função sem repetir o `revoke`; C-113-8 devolve o claim à forma anterior à Task 8, sem o incremento do takeover; C-113-9 devolve o `last_error` à sobrescrita cega, provando que finalizar com erro NULO apagaria a evidência. Cada um mede também que os casos VIZINHOS continuam verdes. O critério **não é "um caso"**: o C-113-3 derruba dois (CLAIM-2 e CLAIM-4) e está certo, porque a sabotagem quebra genuinamente as duas propriedades e cada veredito nomeia o defeito real — o que se exige é vermelho localizado, com mensagem apontando para o lugar certo. |
| `20-inbound-sweep-113.sql` | SWEEP-1..6, PURGE-1..2 e ACL-SWEEP (ordinais 64–72, migration 113, Fase C): a SELEÇÃO das linhas devidas e a PURGA. Linha devida selecionada, agendada para o futuro fora, lease vencido dentro, lease vivo fora, a seleção **não escrevendo nada** (as cinco colunas intactas), a linha antiga passando na frente da recém-tocada, as duas janelas de retenção (7 d para `done`, 30 d para `dead`) com contra-caso em cada uma, e o ACL efetivo das duas RPCs. **Continua o banco da 111/113** — ver a seção "Sequência da migration 113". |
| `21-controles-113-sweep.sql` | Os **sete controles positivos** (ordinais 73–79) da seleção e da purga. C-SWEEP-1 tira o filtro `next_attempt_at <= now()`; C-SWEEP-2 tira a perna do lease vencido; **C-SWEEP-3 reintroduz o desenho recusado** (a seleção que reivindica EM LOTE, marcando 20 linhas `processing` de uma vez); C-SWEEP-4 volta a ordem para `next_attempt_at`; C-SWEEP-5 iguala a janela de `done` à de `dead`; C-SWEEP-6 tira a perna de `dead`; C-SWEEP-7 dropa e recria a purga sem repetir o `revoke`. Cada um mede também que os vizinhos continuam verdes. O C-SWEEP-2 derruba DOIS casos (SWEEP-3 e SWEEP-6) e está certo: a linha "envenenada" do SWEEP-6 é, por fidelidade ao cenário, um `processing` com lease vencido — e o veredito dele nomeia o takeover, não a ordem. |
| `22a-ad-touchpoints-bootstrap.sql` | O que a 115 (Fase D) referencia e o `00` não tem: **default privileges** que emulam o Supabase (ALL nas tabelas novas de `public` para `anon`/`authenticated`/`service_role` — é o que dá ao `service_role` o INSERT do TP-1b e o que o `revoke` de tabela da 115 tem de tirar; sem eles o TP-10 fica cego), `customers` fiel MÍNIMO com RLS e uma policy PERMISSIVA de fixture para `authenticated` (não é a de produção), três clientes (dois da org A, um da org B) e o grant de tabela em tudo que já existia em `public`, sem o qual o `service_role` do TP-1b não leria `units`/`whatsapp_channels`. **Recusa rodar depois da 115**: a tabela nasceria sem os default privileges e o TP-1b/TP-10 mediriam outra coisa. |
| `22-ad-touchpoints-115.sql` | TP-1..TP-11, TP-1b, TP-4b e TP-6b (ordinais 85–96, 102 e 103, migration 115): a tabela `whatsapp_ad_touchpoints`. Imutabilidade (nenhum UPDATE, nem o que não muda nada) com a única exceção da coerção do `set null` de `channel_id`, coerência de tenant entre as três FKs, cliente anonimizado recusado com o SQLSTATE dedicado `P0A15` (TP-6b), CHECKs de `provider` e da rede de 64 KiB, dedupe `(provider, provider_message_id)`, a purga LGPD disparada por soft delete feito com o papel REAL `authenticated` (TP-9), a gravação com o papel REAL `service_role` (TP-1b), RLS, a tabela sem privilégio para `anon`/`authenticated`, ACL/forma das funções (TP-10) e idempotência através de duas execuções (TP-11). **Banco PRÓPRIO** `fased115` — ver a seção "Sequência da migration 115". |
| `23-controles-115.sql` | Os **seis controles positivos** (ordinais 97–101 e 104) da 115. C-115-1/2/3/6 sabotam o guard por **delta mínimo** sobre `pg_get_functiondef`, recortando o trecho entre os marcadores `-- <x>`/`-- </x>` do corpo (`excecao-set-null`, `coerencia-tenant`, `guarda-update`, `cliente-vivo`); C-115-4 torna a purga `security invoker`; C-115-5 dropa e recria o guard sem o `revoke`. Restore dentro de cada controle, conferido contra o catálogo. |
| `24-concorrencia-115.sh` | A serialização do `for share` do guard da 115 contra uma anonimização **concorrente**, com DUAS sessões reais de `psql` (Git Bash; `PGBIN`, `PGPORT`, `PGDB`). CONC-1: a anonimização segura o lock e o INSERT espera e é recusado com `P0A15`; CONC-2: o INSERT segura o lock e a anonimização espera e apaga a linha; CONC-3: controle de tempo (sem concorrência, < 1 s); CONC-4: **controle positivo** — guard sem `for share`, a linha sobrevive; restaura reaplicando a 115 e confere o `md5` do guard. Roda no banco da 115, depois do `23`. |
| `61a-datafy-partner-bootstrap.sql` | O que o `61` precisa e o `00` não tem: **default privileges** de tabela E de função emulando o Supabase (sem eles o C9 fica cego, medindo só o grant implícito a PUBLIC), grant de tabela em tudo que já existe em `public` (o `service_role` do C11 lê `units` pelo guard INVOKER) e o CHECK de `whatsapp_channels.provider` na forma da 110, que libera `datafy`. **Recusa rodar depois da migration.** |
| `61-datafy-partner-onboarding.sql` | 25 casos e **seis controles positivos** (ordinais 105–135, C14 por último) da migration `20261014120000_datafy_partner_onboarding.sql` (Datafy parceiro): liberação (uma ativa por unidade, coerência, canal consumido da mesma unidade), onboarding (um aberto por unidade, uma liberação por onboarding vivo, credenciais que não sobrevivem ao fechamento, canal exigido depois de `open`, vínculos de tenant imutáveis), o CLAIM cercado (clique duplo, retomada do vencido com `must_reconcile` e registro do passo do dono morto, lease pelo TTL do dono, `failed` que não resolve a incerteza, cerca velha → 40001, unidade alheia → 42501, TTL 30..900 por igualdade), o índice único de `phone_number_id` lendo o número como o núcleo lê (aparado, vazio fora), ACL/RLS, `service_role` real, cascade e idempotência através de execuções. Os controles se desfazem sozinhos e por isso rodam sob ON_ERROR_STOP. **Banco PRÓPRIO** `datafy61`. |
| `61b-concorrencia-datafy-onboarding.sh` | O CLIQUE DUPLO com DUAS sessões reais (Git Bash; `PGBIN`, `PGPORT`, `PGDB`). CONC-61-1: A segura o claim, B espera e recebe `claimed = f` sem cerca; CONC-61-2: controle de tempo; CONC-61-3: **controle positivo** — claim sem `for update`, os DOIS levam; restaura reaplicando a migration e confere o `md5`. Roda no banco do `61`, depois dele. |
| `66-instance-delete.sql` | DEL-1..14 (ordinais 301–310, 313 e 316–318, migration `20261016180000`): a RPC `delete_whatsapp_instance_without_cost`. Encerrada sem custo e sem alerta aberto é apagada com o ciclo em cascata (e um retrato dele no `audit_log`), as notas (inclusive a `DELETE` nova) ficam com `instance_id` nulo e `instance_ref` intacto, e o `audit_log` grava o DELETE; custo atual, custo só em ciclo, custo anulado depois (histórico no `audit_log`), alerta `OPEN` ou `ACKNOWLEDGED`, estado não encerrado, id inexistente, motivo vazio e ator nulo são recusados sem apagar, e a precedência `not_ended` > `has_cost` > `open_alerts` é medida (DEL-12, DEL-13); o retrato do ciclo no `audit_log` é conferido com `organization_id` e `unit_id` da instância; ACL só `service_role`; migration aplicada duas vezes sem duplicar. Roda no banco `fase6c` da sequência base. |
| `67-controles-instance-delete.sql` | CONTROLE-DEL-1..4 (ordinais 311, 312, 314, 315): tira do corpo real a checagem de custo em ciclo, a de estado, a de alerta aberto e a de custo no histórico, vê a instância de DEL-3/DEL-4/DEL-10/DEL-11 ser apagada, e desfaz a sabotagem por rollback de subbloco — sem reapply. Rodar sem `ON_ERROR_STOP`. |
| `68-audit-log-member-allowlist.sql` | AUD-1..5 e CONTROLE-AUD-1 (ordinais 321–325 e 331, migration `20261016181000`): a policy `unit_member_read_audit` de `audit_log` com lista de tabelas. Membro da org lê `customers`/`reservations`/`unit_members` (pelas duas pernas, unidade e organização) e não lê `whatsapp_instances`/`whatsapp_implementations`/`organization_entitlement_overrides`/`whatsapp_instance_cycles` (o retrato dos ciclos que a RPC de exclusão grava); membro de outra org não lê nada da org A; platform admin lê as sete; migration aplicada duas vezes deixa uma policy. O controle recria a policy antiga num subbloco desfeito e vê o vazamento reaparecer. RLS de verdade (`set local role authenticated` + `request.jwt.claims`), banco **`aud67`** da sequência do advisor (00 → 01 → 09a → 106). O arquivo monta o estado de produção anterior à migration e a aplica (`\i`, duas vezes): rodar da raiz do repo. |
| `79a-instagram-bootstrap.sql` | Base do 79 (módulo Instagram): **default privileges** de tabela e de função emulando o Supabase (sem eles o IG-1.5 fica cego), grant de tabela no que já existe em `public`, USAGE do schema `auth` para os papéis de API (o trigger de carimbo é INVOKER e resolve `auth.uid()` pelo nome), RLS de `unit_members` com as duas policies de produção e as fixtures `a0d79000-…` (org A/UA com owner, gerente e operador; org B/UB com gerente; platform_admin sem membership). **Recusa rodar depois das migrations do Instagram.** |
| `79-instagram-module.sql` | Casos e controles positivos do módulo Instagram (ordinais 7901–7999 e 79101–79199, ver a seção 79). Task 1.1: IG-1.1..IG-1.6 (7901–7906) e C-IG-1.1..C-IG-1.6 (7908–7913). Banco **próprio** `ig79`. |
| `88a-menu-pdf-bootstrap.sql` | Base do 88 (cardápio em PDF): `organizations`/`units` com `is_public`, `menus`/`menu_pages`/`menu_banners` na forma da 038, `storage.objects` mínimo e os corpos de produção de `get_menu_public` (038) e `list_orphan_unit_assets` (20260520000000) com a ACL da 085. Cria os papéis de API se faltarem (roda em cluster Postgres puro). **Recusa rodar depois da migration.** |
| `88-menu-pdf.sql` | 8801–8811 e os controles C-88-1/C-88-2 da migration `20261214120000_menu_pdf.sql` (ver a seção 88). |
| `89a-menus-papel-bootstrap.sql` | Base do 89: roda **depois** de `88a` + `20261214120000` no mesmo banco e acrescenta `auth.uid()`/`auth.role()` (forma do `81a`), `unit_members`, `platform_admins`, `app_private.is_unit_manager` (verbatim da `20261030120000`), `app_private.is_platform_admin`, grants ALL do módulo como os default privileges do Supabase (inclui TRUNCATE) e as fixtures de papel (gerente de UA1 também operador de UA2; cardápio M3 em UA2). Sem RLS no módulo: mede só o trigger. **Recusa rodar depois da migration.** |
| `89-menus-slug-e-papel.sql` | 8901–8925 e os controles C-89-1/C-89-2/C-89-3 da migration `20261214130000_menus_slug_e_papel.sql` (ver a seção 89). |

## Rodar

**Versão mínima: PostgreSQL 15.** Não é preferência — `17-controles-111.sql`
usa `create unique index ... nulls not distinct` (C-111-2), sintaxe que só existe
a partir do 15. Num servidor mais velho aquele controle cai no `when others` com
erro de sintaxe e reporta `FALHOU` **sem que haja nada errado com a migration**:
falso-vermelho que se lê como defeito da 111. O restante dos arquivos não usa
sintaxe posterior ao 13. Medido no **PostgreSQL 18.4** (`scoop`), que é onde a
suíte inteira roda verde.

**`PGCLIENTENCODING=UTF8` não é opcional.** O `psql` do Windows, sem essa
variável, converte errado a entrada de arquivo `-f` e grava todo texto acentuado
**duplamente codificado** — mesmo reportando `client_encoding = UTF8` no `show`.
Medido: o `comment on schema app_private` da 106 tem 1317 caracteres / 1356 bytes
no arquivo, e sem a variável o banco guarda 1356 *caracteres* (cada acento virou
dois). Nenhum veredito depende disso (os casos comparam números e literais ASCII),
e produção não é afetada porque o `supabase db push` fala UTF-8; mas comentário e
mensagem de erro guardados errados são falso-vermelho esperando acontecer.

**Se o `pg_ctl start` disser "outro servidor pode estar executando", confira a
porta antes de tentar destravar.** `apps/postgresql/current/data` é junção para
`persist/postgresql/data`, que é o data dir da instância *default* do scoop — se
ela já estiver no ar (na 5432, normalmente), não existe segundo postmaster
possível sobre o mesmo diretório, e o `postmaster.pid` que parece resíduo é de um
servidor vivo. `cat "$USERPROFILE/scoop/apps/postgresql/current/data/postmaster.pid"`
mostra PID, data dir e porta nas primeiras linhas. Nesse caso o certo é **usar a
porta que já está no ar** trocando `-p 55432` pela dela, não parar a instância do
usuário: o banco desta suíte é descartável e conviver com os outros no mesmo
servidor não muda nenhum veredito.

```bash
export PGCLIENTENCODING=UTF8
PG="$USERPROFILE/scoop/apps/postgresql/current/bin"
"$PG/pg_ctl.exe" -D "$USERPROFILE/scoop/apps/postgresql/current/data" \
  -l /tmp/pg.log -o "-p 55432" start

"$PG/dropdb.exe"   -h 127.0.0.1 -p 55432 -U postgres --if-exists fase6c
"$PG/createdb.exe" -h 127.0.0.1 -p 55432 -U postgres fase6c
P() { "$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d fase6c -v ON_ERROR_STOP=1 "$@"; }

P -f supabase/tests/local-preflight/00-bootstrap.sql
P -f supabase/tests/local-preflight/00a-whatsapp-legacy-seed.sql
P -f supabase/tests/local-preflight/01-audit.sql
P -f supabase/migrations/20260801200000_087_whatsapp_instances.sql
P -f supabase/migrations/20260801200100_088_whatsapp_instance_cycles.sql
P -f supabase/migrations/20260801200300_090_whatsapp_instance_cycle_rpc.sql
P -f supabase/migrations/20260817170753_whatsapp_multiprovider_uazapi.sql
P -f supabase/migrations/20260901225539_generalize_whatsapp_channel_status.sql
P -f supabase/tests/local-preflight/02-seed.sql
P -f supabase/tests/local-preflight/07-whatsapp-multiprovider.sql
P -f supabase/migrations/20260905143453_whatsapp_conversation_provider_parity.sql
P -f supabase/tests/local-preflight/08-whatsapp-conversation-parity.sql

# NOTE-A: aplicar a 096 três vezes e conferir que a contagem não muda
P -f supabase/migrations/20260803120000_096_whatsapp_instance_notes.sql   # x3
P -c "select count(*) from whatsapp_instance_notes;"                      # 1

P -f supabase/tests/local-preflight/03-notes-b-c-d.sql
P -f supabase/tests/local-preflight/04-controles.sql   # SEM ON_ERROR_STOP
# 04 mexe na guarda de propósito — reaplicar a 096 restaura a versão real:
P -f supabase/migrations/20260803120000_096_whatsapp_instance_notes.sql

P -f supabase/migrations/20260807100000_104_whatsapp_cycle_cost_and_end.sql
P -f supabase/migrations/20260807110000_105_whatsapp_end_confirmation_first_wins.sql
P -f supabase/tests/local-preflight/05-ciclo-custo-e-fim.sql
P -f supabase/tests/local-preflight/06-controles-104.sql   # SEM ON_ERROR_STOP
# 06 mexe nas RPCs de propósito — reaplicar a 104 e DEPOIS a 105 restaura as
# reais. A ORDEM IMPORTA: a 105 supera a 104 em confirm_whatsapp_instance_end.
P -f supabase/migrations/20260807100000_104_whatsapp_cycle_cost_and_end.sql
P -f supabase/migrations/20260807110000_105_whatsapp_end_confirmation_first_wins.sql

P -c "select ord, caso, veredito from t_res order by ord;"
```

Ao terminar: `dropdb fase6c` e `pg_ctl stop`. Este banco é descartável e não
tem relação nenhuma com produção nem com o Supabase do projeto.

### Sequência da migration 106 (advisor)

Banco próprio e independente do `fase6c` — **não usa o `02-seed.sql`**, que
insere em `whatsapp_instances` e portanto exigiria a 087. O `09` declara `t_res`
com `ord int primary key`, enquanto o `03` e o `05` declaram sem chave primária:
os dois conjuntos de arquivos **não são intercambiáveis num mesmo banco**, e é
por isso que esta sequência tem banco próprio.

> **Ordem de deploy em produção.** As quatro Edge Functions da Task 2
> (`create-manual-reservation`, `update-reservation`, `send-cancellation`,
> `send-manual-message`) precisam estar deployadas e verificadas **antes** de a
> 106 ser aplicada. Elas chamavam `rpc("is_unit_member")`, que deixa de existir
> em `public`; com a versão antiga em memória, o lojista leva 403 na reserva
> manual, na edição de reserva, no aviso de cancelamento e na mensagem manual.
> Essa metade-aplicada é invisível no SQL — daí a nota estar aqui e no cabeçalho
> da migration.

```bash
export PGCLIENTENCODING=UTF8          # obrigatório; ver a nota na seção "Rodar"
"$PG/dropdb.exe"   -h 127.0.0.1 -p 55432 -U postgres --if-exists advisor106
"$PG/createdb.exe" -h 127.0.0.1 -p 55432 -U postgres advisor106
P() { "$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d advisor106 -v ON_ERROR_STOP=1 "$@"; }

P -f supabase/tests/local-preflight/00-bootstrap.sql
P -f supabase/tests/local-preflight/01-audit.sql
P -f supabase/tests/local-preflight/09a-advisor-bootstrap.sql

# ANTES da migration, o 09 tem de FALHAR — hoje pelo guard do topo do arquivo:
# `exige a migration 106 aplicada (app_private.is_unit_member nao existe)`.
# É o RED que dá sentido ao GREEN, e ele é EXPLÍCITO de propósito: enquanto a
# fixture `acl_probe` era criada dentro do `09`, o RED vinha de um acidente feliz
# (`schema "app_private" does not exist` na criação da policy). Com a fixture no
# `09a`, onde ela precisa estar, esse acidente sumiu — e sem o guard este arquivo
# rodaria inteiro contra o mundo PRÉ-migration: ACL-2/3/4 passariam (produção
# funciona hoje) e o ACL-5 gravaria em `t_acl_snap` um snapshot de ZERO funções,
# contra o qual a 1a passada de verdade reprovaria.
P -f supabase/tests/local-preflight/09-advisor-hardening.sql   # esperado: ERROR

P -f supabase/migrations/20260910120000_106_advisor_private_rls_helpers.sql
P -f supabase/tests/local-preflight/09-advisor-hardening.sql   # 1a passada
# ACL-5 mede idempotência ATRAVÉS DE DUAS EXECUÇÕES: a 1a grava o snapshot de
# `proacl` em t_acl_snap, a 2a compara. Reaplicar a 106 no meio é o que está
# sendo medido — as duas leituras num único `do $$` veriam o mesmo estado.
P -f supabase/migrations/20260910120000_106_advisor_private_rls_helpers.sql
P -f supabase/tests/local-preflight/09-advisor-hardening.sql   # 2a passada

"$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d advisor106 \
  -f supabase/tests/local-preflight/10-controles-106.sql   # SEM ON_ERROR_STOP
# O 10 desfaz a reescrita de enter_waitlist de propósito — reaplicar a 106
# restaura a versão real:
P -f supabase/migrations/20260910120000_106_advisor_private_rls_helpers.sql

P -c "select ord, caso, veredito from t_res order by ord;"   # 14 linhas, todas OK

# ── Task 5 (migration 107): dropar os dois overloads de RPC sem caller ──────
# 11-overloads-107.sql roda no MESMO banco advisor106, apendado ao fim desta
# sequência — não é "outro banco" como uma nota antiga deste README chegou a
# dizer. ACL-6/CONTROLE-8 não dependem da 107 ter rodado (nenhum dos dois toca
# os overloads de 1 argumento que ela dropa), então já dão OK aqui, ANTES da
# migration existir:
P -f supabase/tests/local-preflight/11-overloads-107.sql

P -f supabase/migrations/20260910121000_107_drop_dead_rpc_overloads.sql

# E continuam OK depois — é isso que prova que a 107 não encostou nos
# overloads de 2 argumentos:
P -f supabase/tests/local-preflight/11-overloads-107.sql

P -c "select ord, caso, veredito from t_res order by ord;"   # 16 linhas, todas OK

# ── Migration 108: guard de tenant na get_customer_stats ───────────────────
# ANTES da migration, o 12 tem de FALHAR pelo guard do topo do arquivo
# (`o corpo de public.get_customer_stats nao chama is_org_member`). É o RED que
# dá sentido ao GREEN, e é explícito pelo mesmo motivo do guard do `09`: sem ele
# STATS-1/6/7 passariam medindo o mundo pré-migration e o STATS-8 gravaria um
# snapshot do corpo SEM guard, contra o qual a 1a passada de verdade reprovaria.
P -f supabase/tests/local-preflight/12-customer-stats-108.sql   # esperado: ERROR

P -f supabase/migrations/20260921120000_108_customer_stats_tenant_guard.sql
P -f supabase/tests/local-preflight/12-customer-stats-108.sql   # 1a passada
# STATS-8 mede idempotência ATRAVÉS DE DUAS EXECUÇÕES, igual ao ACL-5:
P -f supabase/migrations/20260921120000_108_customer_stats_tenant_guard.sql
P -f supabase/tests/local-preflight/12-customer-stats-108.sql   # 2a passada

"$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d advisor106 \
  -f supabase/tests/local-preflight/13-controles-108.sql   # SEM ON_ERROR_STOP
# O 13 sabota o CORPO da get_customer_stats de propósito, e a 108 DEFINE o corpo
# (diferente da 106, que só move helpers) — então reaplicar restaura:
P -f supabase/migrations/20260921120000_108_customer_stats_tenant_guard.sql

P -c "select ord, caso, veredito from t_res order by ord;"   # 26 linhas, todas OK

# ── Migration 109: consulta publica por codigo ─────────────────────────────
# ANTES da migration, o 14 tem de FALHAR pelo guard do topo do arquivo
# (`public.resolve_tracking_token_by_code(text,uuid) ausente`). E o RED: rodado
# antes, CODE-2/3/4 passariam por acidente, porque a funcao inexistente faz tudo
# "falhar", e o CODE-8 gravaria snapshot de um mundo sem a funcao.
P -f supabase/tests/local-preflight/14-public-code-lookup-109.sql   # esperado: ERROR

P -f supabase/migrations/20260922150000_109_public_code_lookup.sql
P -f supabase/tests/local-preflight/14-public-code-lookup-109.sql   # 1a passada
# CODE-8 mede idempotencia ATRAVES DE DUAS EXECUCOES, igual ao STATS-8:
P -f supabase/migrations/20260922150000_109_public_code_lookup.sql
P -f supabase/tests/local-preflight/14-public-code-lookup-109.sql   # 2a passada

"$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d advisor106 \
  -f supabase/tests/local-preflight/15-controles-109.sql   # SEM ON_ERROR_STOP
# O 15 sabota o CORPO da resolve_tracking_token_by_code de proposito, e a 109
# DEFINE o corpo — entao reaplicar restaura:
P -f supabase/migrations/20260922150000_109_public_code_lookup.sql

P -c "select ord, caso, veredito from t_res order by ord;"   # 36 linhas, todas OK
```

**Ordinais casam com o número do NOME do caso, não com a ordem de execução** —
por isso o `order by ord` intercala casos do `09`/`11` com controles do `10`:

| ord | caso | arquivo |
|---|---|---|
| 1–5 | `ACL-1` .. `ACL-5` | `09` |
| 6, 7 | `CONTROLE-6`, `CONTROLE-7` | `10` |
| 8 | `ACL-1b` | `09` |
| 9 | `CONTROLE-9` | `10` |
| 10 | `CONTROLE-10` | `10` |
| 11, 12, 13 | `ACL-3b`, `ACL-3c`, `ACL-3d` | `09` |
| 14, 15 | `ACL-6`, `CONTROLE-8` | `11` |
| 16 | `CONTROLE-16` | `09` |
| 17–24 | `STATS-1` .. `STATS-8` | `12` |
| 25, 26 | `CONTROLE-25`, `CONTROLE-26` | `13` |
| 27–34 | `CODE-1` .. `CODE-8` | `14` |
| 35, 36 | `CONTROLE-9`, `CONTROLE-10` (da 109) | `15` |

**Os ordinais 8 e 9 já estavam ocupados** por `ACL-1b` e `CONTROLE-9` quando a
Task 5 chegou — uma nota anterior deste README reservava o 8 para o controle de
overload errado, escrita antes de `09a-advisor-bootstrap.sql`/`09`/`10`
existirem com essa numeração. `11-overloads-107.sql` usa 14 e 15, os primeiros
ordinais livres depois de `ACL-3d` (13). Ele também é o motivo de
`09a-advisor-bootstrap.sql` ter, além das oito funções da 106, mais quatro:
`get_reservation_by_code`/`get_customer_stats` (os dois overloads de cada) —
extraídas de produção via `supabase db dump --linked` (o MCP `execute_sql`
estava com o token expirado quando a Task 5 rodou; ver
`.superpowers/sdd/2026-08-17-advisor-warnings-hardening/task-5-report.md`).

**`ACL-6` (ord 14, em `11-overloads-107.sql`) chama `get_reservation_by_code`,
que a migration 109 dropa — reexecutar o `11` depois da 109 deixa esse caso
vermelho, e isso não é regressão da 107.** Na sequência linear deste README o
`11` roda antes da 108/109 e o veredito já está gravado em `t_res` quando a 109
chega, então nada quebra; mas qualquer reaplicação isolada do `11` depois da
109 encontra a função ausente. `CODE-6` mede a AUSÊNCIA da mesma função que o
`ACL-6` mede a PRESENÇA — os dois estão certos, cada um no seu momento da
sequência.

### Sequência da migration 111 (Fase C — fila de inbound)

**Banco PRÓPRIO**, pela mesma razão do `advisor106`: o `16` declara `t_res` com
`ord int primary key`, como o `09` e posteriores, e o `03`/`05` declaram sem
chave primária — os dois conjuntos não convivem num banco só.

É a sequência mais curta que produz veredito, e cada peça está aqui porque falta
dela quebra algo concreto:

- **`00-bootstrap.sql`** traz `organizations`, `units`, `whatsapp_channels` e
  `update_updated_at()`, que a 111 referencia (duas FKs e a coluna nova).
- **`00a-whatsapp-legacy-seed.sql`**, e não o `02-seed.sql`: os casos precisam de
  linha em `whatsapp_channels`, e é o `00a` que cria canais. O `02` insere em
  `whatsapp_instances`, que só existe depois da 087 — trazer a 087 seria
  sequência mais longa sem veredito novo.
- **A migration 061** (`platform_flags`): o bootstrap **não** cria essa tabela, e
  sem ela o seed da flag no fim da 111 estoura e a migration inteira falha.
- **Nada de 110.** O `provider` que os casos exercitam é o da própria tabela nova.
  A linha de canal referenciada nasce `provider = 'zapi'`, que o CHECK do
  bootstrap já aceita — evento `datafy` apontando para canal `zapi` é combinação
  sem sentido em produção e perfeitamente válida no banco, e é só disso que os
  casos dependem.

```bash
export PGCLIENTENCODING=UTF8          # obrigatório; ver a nota na seção "Rodar"
PG="$USERPROFILE/scoop/apps/postgresql/current/bin"
"$PG/dropdb.exe"   -h 127.0.0.1 -p 55432 -U postgres --if-exists fasec111
"$PG/createdb.exe" -h 127.0.0.1 -p 55432 -U postgres fasec111
P() { "$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d fasec111 -v ON_ERROR_STOP=1 "$@"; }

P -f supabase/tests/local-preflight/00-bootstrap.sql
P -f supabase/tests/local-preflight/00a-whatsapp-legacy-seed.sql
P -f supabase/migrations/20260716130000_061_platform_flags.sql

# ANTES da migration, o 16 e o 17 têm de FALHAR pelas guardas do topo
# (`tabela public.whatsapp_inbound_events ausente`). É o RED que dá sentido ao
# GREEN: rodado antes, INBOUND-2/4/5/6 passariam POR ACIDENTE, porque sem a
# tabela todo insert "falha" e todo caso negativo fica verde medindo nada.
P -f supabase/tests/local-preflight/16-inbound-events-111.sql   # esperado: ERROR
P -f supabase/tests/local-preflight/17-controles-111.sql        # esperado: ERROR

P -f supabase/migrations/20260924120000_111_whatsapp_inbound_events.sql
P -f supabase/tests/local-preflight/16-inbound-events-111.sql

"$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d fasec111 \
  -f supabase/tests/local-preflight/17-controles-111.sql   # SEM ON_ERROR_STOP
# NÃO reaplicar a 111 aqui: ela não restaura nada (ver a nota abaixo). Cada
# controle já se desfez sozinho.

P -c "select ord, caso, veredito from t_res order by ord;"   # 12 linhas, todas OK

# Idempotência da 111: aplicar 3x e conferir que a flag continua com UMA linha.
P -f supabase/migrations/20260924120000_111_whatsapp_inbound_events.sql   # x3
P -c "select count(*) from platform_flags where key = 'whatsapp_async_ingestion';"  # 1
P -f supabase/tests/local-preflight/16-inbound-events-111.sql   # segue 7/7 OK
```

Ao terminar: `dropdb fasec111`. Este banco é descartável e não tem relação
nenhuma com produção nem com o Supabase do projeto.

| ord | caso | arquivo |
|---|---|---|
| 0 | `GUARDA-17` (sentinela; **só aparece quando os pré-requisitos do `17` falham**) | `17` |
| 37–43 | `INBOUND-1` .. `INBOUND-7` | `16` |
| 44–48 | `C-111-1` .. `C-111-5` | `17` |

**Por que a guarda do `17` grava uma linha em vez de só levantar erro.** Este
arquivo roda SEM ON_ERROR_STOP de propósito (um erro no meio não deve sumir com
os vereditos seguintes) — então um `raise` na guarda imprime ERROR e o `psql`
SEGUE, e os cinco controles rodam e passam sobre zero caso INBOUND. A linha
`ord = 0` é o que faz essa falha aparecer em `select ord, caso, veredito from
t_res order by ord`, no topo, em vez de depender de o operador contar cinco
linhas onde esta tabela promete doze. Numa execução sadia ela não existe (a
guarda apaga sentinela de execução anterior), e sob ON_ERROR_STOP o `raise` que
vem depois aborta o arquivo como antes.

**Só o `INBOUND-3` depende de NULL coexistir, e isso é invariante do `16`.**
Todo caso que insere mais de uma linha no MESMO canal passa `delivery_id`
explícito e distinto, mesmo quando o id não tem relação com o que o caso mede.
Sem isso a sabotagem do C-111-2 (`nulls not distinct`) produz TRÊS vermelhos em
vez de um — medido: o INBOUND-5 (cinco linhas) e o INBOUND-6 (duas) colidiam
também, e os dois reportavam só `duplicate key value violates unique
constraint`, que no INBOUND-6 se lê como defeito de FK/cascade e manda
investigar o lugar errado. Controle positivo vale pelo vermelho ser
**localizado**. Caso novo ali segue a regra.

**Por que reaplicar a 111 não restaura — e por que os controles do `17` se
desfazem sozinhos.** Nos conjuntos anteriores o README manda reaplicar a
migration depois do arquivo de controles, porque lá a sabotagem é no corpo de
uma função e a migration a define com `create or replace`. A 111 é
`create table if not exists` + `create index if not exists` + `add column if not
exists`: com a tabela já existindo, reaplicá-la é **no-op** e não devolve o tipo
da coluna, o predicado do índice, o CHECK nem o `on delete cascade`. Uma
sabotagem esquecida ficaria de pé e faria todo caso posterior passar ou falhar em
silêncio sobre um schema que não é o da migration. Por isso cada controle captura
a definição real do catálogo antes de mexer, confere que a sabotagem mudou algo,
desfaz por rollback de subtransação (`raise ... using errcode = 'ZZ111'`, a
convenção do `CONTROLE-16`) e **verifica o restore contra o catálogo** — o
veredito só é `OK` se as três metades casarem.

**Dois resultados MEDIDOS que o rascunho desta fase supunha ao contrário.** Os
dois estão escritos nos arquivos, no ponto em que importam:

1. **Derrubar o predicado `where delivery_id is not null` do unique NÃO derruba o
   INBOUND-3.** NULL é distinto de NULL em índice unique por default, então com
   um unique cheio as entregas legadas continuam entrando. Quem derruba é
   `nulls not distinct` — e é essa a sabotagem do `C-111-2`. A versão briefada
   daquele controle teria ficado verde tendo sabotado coisa nenhuma.
2. **`on delete restrict` estoura `23001` (`restrict_violation`), não `23503`
   (`foreign_key_violation`).** Um handler escrito para `foreign_key_violation`
   — a escolha óbvia — não o captura. O `INBOUND-6` e o `C-111-4` capturam as
   duas condições; sem o controle, aquele handler morto seguiria no arquivo sem
   nunca ser exercitado, porque com `cascade` o ramo nem é alcançado.

### Sequência da migration 113 (Fase C — claim, finalização, seleção e purga)

**O mesmo banco da 111, continuado** — não um banco novo. O `19` exige que o `18`
tenha rodado e o `21` exige o `20` (os dois conferem vereditos em `t_res`), e o
`18`/`20` exigem a 111 aplicada. Quem já rodou a seção da 111 acrescenta a 113 e
segue; quem está começando roda a sequência inteira de uma vez, como abaixo.

A 113 tem QUATRO funções, e os arquivos se dividem pelo que cada par faz: o
`18`/`19` medem a CERCA (claim e finalização), o `20`/`21` medem a SELEÇÃO das
linhas devidas e a PURGA.

A **112 entra na sequência** por ser a migration entre a 111 e a 113, não porque
algum caso dependa dela: ela só cria o wrapper da varredura, que nenhum caso
chama (este harness não tem `pg_net`, de propósito).

```bash
export PGCLIENTENCODING=UTF8          # obrigatório; ver a nota na seção "Rodar"
PG="$USERPROFILE/scoop/apps/postgresql/current/bin"
"$PG/dropdb.exe"   -h 127.0.0.1 -p 55432 -U postgres --if-exists fasec113
"$PG/createdb.exe" -h 127.0.0.1 -p 55432 -U postgres fasec113
P() { "$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d fasec113 -v ON_ERROR_STOP=1 "$@"; }

P -f supabase/tests/local-preflight/00-bootstrap.sql
P -f supabase/tests/local-preflight/00a-whatsapp-legacy-seed.sql
P -f supabase/migrations/20260716130000_061_platform_flags.sql

# ANTES da 113, o 18/19/20/21 têm de FALHAR pelas guardas do topo. É o RED que dá
# sentido ao GREEN: rodado antes, CLAIM-2, FIN-1, SWEEP-2 e SWEEP-4 passariam POR
# ACIDENTE, porque sem as funções toda chamada "falha" e todo caso negativo fica
# verde medindo nada.
P -f supabase/tests/local-preflight/18-inbound-claim-113.sql   # esperado: ERROR
P -f supabase/tests/local-preflight/19-controles-113.sql       # esperado: ERROR
P -f supabase/tests/local-preflight/20-inbound-sweep-113.sql   # esperado: ERROR
P -f supabase/tests/local-preflight/21-controles-113-sweep.sql # esperado: ERROR

P -f supabase/migrations/20260924120000_111_whatsapp_inbound_events.sql
P -f supabase/migrations/20260924120100_112_inbound_sweep_trigger.sql
P -f supabase/migrations/20260924120200_113_inbound_claim_rpc.sql

P -f supabase/tests/local-preflight/16-inbound-events-111.sql
P -f supabase/tests/local-preflight/18-inbound-claim-113.sql
P -f supabase/tests/local-preflight/20-inbound-sweep-113.sql

"$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d fasec113 \
  -f supabase/tests/local-preflight/17-controles-111.sql   # SEM ON_ERROR_STOP
"$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d fasec113 \
  -f supabase/tests/local-preflight/19-controles-113.sql   # SEM ON_ERROR_STOP
"$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d fasec113 \
  -f supabase/tests/local-preflight/21-controles-113-sweep.sql   # SEM ON_ERROR_STOP
# NÃO reaplicar as migrations aqui: cada controle já se desfez sozinho.

P -c "select ord, caso, veredito from t_res order by ord;"   # 48 linhas, todas OK
```

Ao terminar: `dropdb fasec113`.

**Conte as 48 linhas, não confie em "nenhum FALHOU".** O `19` e o `21` rodam SEM
ON_ERROR_STOP de propósito, e plpgsql compila o bloco INTEIRO na primeira
execução: um erro de compilação (um SQLSTATE com 6 caracteres em vez de 5, por
exemplo) derruba o bloco antes de qualquer statement, então nem o `when others`
grava veredito. O `psql` imprime ERROR, segue, e a tabela fica com **39 linhas
todas OK** — nove a menos, a aparência exata de uma execução sadia sem aquele
arquivo de controles. Medido ao escrever este conjunto. É a mesma razão pela qual
cada guarda grava sentinela (`ord = 0` no `17`, `ord = -19` no `19`, `ord = -21`
no `21`) em vez de só levantar erro. **Ao acrescentar caso, atualize os dois
números deste parágrafo e o da linha `select` acima** — um contador velho aqui
esconde exatamente o defeito que ele existe para pegar.

| ord | caso | arquivo |
|---|---|---|
| −21 | `GUARDA-21` (sentinela; **só aparece quando os pré-requisitos falham**) | `21` |
| −19 | `GUARDA-19` (sentinela; idem) | `19` |
| 0 | `GUARDA-17` (sentinela; idem) | `17` |
| 37–43 | `INBOUND-1` .. `INBOUND-7` | `16` |
| 44–48 | `C-111-1` .. `C-111-5` | `17` |
| 49–55 | `CLAIM-1` .. `CLAIM-3`, `FIN-1` .. `FIN-3`, `ACL-113` | `18` |
| 56–62 | `C-113-1` .. `C-113-7` | `19` |
| 63 | `CLAIM-4` (linha terminal não é reivindicável) | `18` |
| 64–72 | `SWEEP-1` .. `SWEEP-6`, `PURGE-1`, `PURGE-2`, `ACL-SWEEP` | `20` |
| 73–79 | `C-SWEEP-1` .. `C-SWEEP-7` | `21` |
| 80, 81 | `CLAIM-5`, `CLAIM-6` (o takeover gasta tentativa; o claim normal não) | `18` |
| 82 | `C-113-8` | `19` |
| 83 | `FIN-4` (erro NULO preserva o `last_error` anterior) | `18` |
| 84 | `C-113-9` | `19` |

**As três sentinelas têm ordinais DIFERENTES de propósito.** Compartilhando o 0,
um arquivo de controles saudável apagaria a sentinela de outro que falhou — e a
falha desapareceria atrás de controles verdes, que é o mesmo modo de mascaramento
descrito no parágrafo acima. O `CLAIM-4` está em 63, fora da faixa do `18`, porque
foi acrescentado depois dos controles por um achado de revisão; os ordinais não
são contíguos por arquivo e não precisam ser.

**Por que o `18` compara instantes por IGUALDADE, e por que dois controles
existem só para provar isso.** `now()` é `transaction_timestamp()`, constante
dentro de um `do $$`, então `claimed_until = now() + interval '90 seconds'` é uma
asserção exata — e é ela que prende os 90 segundos do SQL ao gêmeo
`INBOUND_LEASE_TTL_MS` do núcleo em TypeScript, que o SQL não pode importar. A
escrita óbvia (`> now()`, "está no futuro") passaria com 9 segundos e com 9000. O
`C-113-4` (lease de 9 s) e o `C-113-6` (atraso de 30 lido como milissegundos)
medem as DUAS coisas: que a asserção real reprova a sabotagem, e que a frouxa
teria passado. Sem eles, trocar a igualdade por `> now()` numa limpeza futura não
derrubaria nada.

**Por que o `CLAIM-5` existe, e por que ele mede o TAKEOVER e não a
finalização.** `attempts` avançava só na finalização — e existe uma classe de
linha que nunca a alcança: o worker que começa e não termina (wall clock do
WORKER esgotado, isolate derrubado, `EdgeRuntime.waitUntil` cortado). O lease
vencia, o takeover servia a linha de novo, e `attempts` ficava parado para
sempre: ela nunca chegava a `dead`, logo nunca virava dead letter — e como
`purge_whatsapp_inbound_events` só alcança `done` e `dead`, o `raw_body`
(telefone e texto de cliente, PII) ficava retido indefinidamente. Nada travava e
nada alertava, porque a ordenação por `updated_at` devolve essa linha ao fim da
fila a cada serviço. O `CLAIM-5` mede o incremento na perna do takeover e o
valor DEVOLVIDO pelo `returning` (é dele que o Deno decide nem processar); o
`CLAIM-6` mede a contraparte — claim normal não gasta tentativa, senão toda
entrega nova começaria um degrau adiante. O `C-113-8` reintroduz a forma
anterior e vê o `CLAIM-5` ficar vermelho com o `CLAIM-6` verde. Consequência a
saber ao ler a coluna: **`attempts` conta TENTATIVAS GASTAS, não vereditos
gravados** — uma linha legitimamente lenta (lease vence, worker original ainda
vivo, finaliza depois) é contada duas vezes e morre um passo antes. É o lado
seguro do erro e é aceito de propósito.

**Um resultado MEDIDO no `C-113-7`: `create or replace function` NÃO reabre o
`EXECUTE` a PUBLIC.** O ACL fica preso ao objeto e sobrevive à substituição do
corpo, então migration que só troque implementação não precisa repetir o
`revoke`. Quem reabre é **DROP + CREATE** — e esse é o caminho provável de
acontecer de novo: alguém precisa mudar o tipo de retorno, descobre que
`create or replace` recusa, dropa, recria, e não repete o `revoke`. O controle
mede as duas metades; sem a primeira ele diria que o `ACL-113` tem força sem
dizer contra o quê.

**Por que a seleção do `20` ordena por `updated_at` e não por `next_attempt_at`, e
por que o `C-SWEEP-4` existe.** Quem escreve `next_attempt_at` é a FINALIZAÇÃO — e
a linha que precisa ceder a vez é justamente aquela cuja finalização falha por
motivo independente do payload (banco fora, `PGRST202` por Edge Function
deployada antes do `db push`). Nesse caso `attempts` e `next_attempt_at` nunca
avançam, a linha fica permanentemente devida com o `next_attempt_at` mais antigo
da tabela, e ordenar por ele a põe em primeiro lugar a cada minuto, para sempre,
comendo o orçamento de laço da varredura. `updated_at` é escrito pelo CLAIM, isto
é, pelo próprio ato de SERVIR a linha, então ser servida sempre lhe custa o lugar
na fila. O `SWEEP-6` monta as duas ordens em conflito (a envenenada com o
`next_attempt_at` mais ANTIGO e o `updated_at` mais NOVO) e o `C-SWEEP-4` prova que
a escrita do plano avermelharia exatamente esse caso.

**Dois resultados MEDIDOS ao escrever o `20`/`21`, os dois com a sabotagem
aplicada de forma PERSISTENTE (não só pelo controle):**

1. **O `SWEEP-6` precisa chamar a seleção UMA vez, com `with ordinality`.** Na
   versão de duas chamadas (uma para contar, outra para pegar a primeira), a
   sabotagem do `C-SWEEP-3` — a seleção que reivindica EM LOTE — o avermelhava com
   *"nao devolveu primeira linha nenhuma"*: a primeira chamada reivindicava tudo e
   a segunda voltava vazia. O vermelho era real, mas a mensagem mandava
   investigar a ORDEM quando o defeito era a ESCRITA. Com uma chamada só, a
   sabotagem do claim em lote avermelha **apenas** o `SWEEP-5`.
2. **`with ordinality` em vez de `array_agg` cru sobre o function scan.** É a
   forma documentada de capturar a ordem em que a função devolveu as linhas;
   depender da ordem em que um agregado consome o scan é apostar no plano.

**Quadro de sabotagem do `21`, medido linha a linha** (sabotagem persistida, `20`
reexecutado, 113 reaplicada para restaurar):

| controle | avermelha | continua verde |
|---|---|---|
| `C-SWEEP-1` (sem o filtro de tempo) | 65 (`SWEEP-2`) | 64, 66–72 |
| `C-SWEEP-2` (sem a perna do lease vencido) | 66 (`SWEEP-3`) **e** 69 (`SWEEP-6`, linha de base — o veredito nomeia o takeover) | 64, 65, 67, 68, 70–72 |
| `C-SWEEP-3` (seleção que reivindica em lote) | 68 (`SWEEP-5`) | 64–67, 69–72 |
| `C-SWEEP-4` (`order by next_attempt_at`) | 69 (`SWEEP-6`) | 64–68, 70–72 |
| `C-SWEEP-5` (30 dias também para `done`) | 70 (`PURGE-1`) | 64–69, 71, 72 |
| `C-SWEEP-6` (sem a perna de `dead`) | 71 (`PURGE-2`) | 64–70, 72 |
| `C-SWEEP-7` (drop + create sem o `revoke`) | 72 (`ACL-SWEEP`) | 64–71 |

### Sequência da migration 115 (Fase D — touchpoints CTWA)

**Banco PRÓPRIO `fased115`**, por duas razões. A primeira é a de sempre: o `22`
declara `t_res` com `ord int primary key`, como o `09` e posteriores, e não
convive com o `03`/`05`. A segunda é desta sequência: o `22a` tem de rodar
**ANTES** da 115 — são os default privileges dele que fazem a tabela nascer com
os grants do Supabase —, e ele recusa rodar num banco onde a tabela já existe.
Não dá para acrescentá-la a um banco que já tem a 115.

Nada de 061/110/111/113: a 115 referencia só `units`, `whatsapp_channels` (do
`00`) e `customers` (do `22a`), e os canais do `00a` servem de fixture. O canal
`dddd…02` é da unidade B1 e o cliente `cccc…03` da org B — são eles que os casos
de tenant cruzado usam.

**O servidor pode já estar no ar** na 55432 (outra sessão pode tê-lo subido): nesse
caso não rode `pg_ctl start`, e **não o pare** ao terminar — só crie e apague o
banco `fased115`. Se ele não estiver no ar, a seção "Rodar" diz como conferir a
porta antes de subir qualquer coisa — e vale também o caso inverso do que ela
descreve: em 2026-09-28 o `postmaster.pid` do data dir default dizia porta 55432
com um PID que **não existia mais** (resíduo), e o único Postgres no ar era de
OUTRO data dir, na 55433 e com senha. Conferir PID e porta antes de concluir
qualquer coisa vale nos dois sentidos.

```bash
export PGCLIENTENCODING=UTF8          # obrigatório; ver a nota na seção "Rodar"
PG="$USERPROFILE/scoop/apps/postgresql/current/bin"
"$PG/dropdb.exe"   -h 127.0.0.1 -p 55432 -U postgres --if-exists fased115
"$PG/createdb.exe" -h 127.0.0.1 -p 55432 -U postgres fased115
P() { "$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d fased115 -v ON_ERROR_STOP=1 "$@"; }

P -f supabase/tests/local-preflight/00-bootstrap.sql
P -f supabase/tests/local-preflight/00a-whatsapp-legacy-seed.sql
P -f supabase/tests/local-preflight/22a-ad-touchpoints-bootstrap.sql

# ANTES da 115, o 22 e o 23 têm de FALHAR pelas guardas do topo. É o RED que dá
# sentido ao GREEN: rodado antes, TP-5/6/6b/7 passariam POR ACIDENTE, porque sem
# a tabela todo insert "falha" e todo caso negativo fica verde medindo nada. O 23
# deixa a sentinela -23 gravada; a execução sadia dele a apaga.
P -f supabase/tests/local-preflight/22-ad-touchpoints-115.sql   # esperado: ERROR (guarda: tabela ausente)
P -f supabase/tests/local-preflight/23-controles-115.sql        # esperado: ERROR (guarda)

P -f supabase/migrations/20260927120000_115_whatsapp_ad_touchpoints.sql
P -f supabase/tests/local-preflight/22-ad-touchpoints-115.sql   # TP-11 = PENDENTE
# TP-11 mede idempotência ATRAVÉS DE EXECUÇÕES: a 1a passada grava a assinatura
# do catálogo, a 2a compara. Reaplicar a 115 no meio é o que está sendo medido.
P -f supabase/migrations/20260927120000_115_whatsapp_ad_touchpoints.sql
P -f supabase/migrations/20260927120000_115_whatsapp_ad_touchpoints.sql
P -f supabase/tests/local-preflight/22-ad-touchpoints-115.sql   # TP-11 = OK

"$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d fased115 \
  -f supabase/tests/local-preflight/23-controles-115.sql        # SEM ON_ERROR_STOP
# NÃO reaplicar a 115 aqui: cada controle já se desfez sozinho e conferiu o
# restore contra o catálogo.

P -c "select ord, caso, veredito from t_res order by ord;"      # 20 linhas, todas OK

# Concorrência do `for share`, com DUAS sessões — mesmo banco, depois do 23.
# Leva ~11 s (três casos esperam um pg_sleep(3)). Sai != 0 se algum falhar.
PGPORT=55432 PGDB=fased115 bash supabase/tests/local-preflight/24-concorrencia-115.sh
# esperado (tempos variam):
#   CONC-1  OK      INSERT esperou 2.05 s (>= 1.5); recusa: ERROR:  P0A15: whatsapp_ad_touchpoints: cliente cccccccc-0000-0000-0000-000000000001 anonimizado; sobraram 0; sessao A rc=0
#   CONC-2  OK      anonimizacao esperou 2.07 s (>= 1.5); sobraram 0 (esperado 0); rc A=0 B=0
#   CONC-3  OK      INSERT sem concorrencia levou 0.08 s (< 1); rc=0
#   CONC-4  OK      sem for share: anonimizacao levou 0.07 s, sobrou 1 (esperado 1); sabotou=t restaurou=t
#   4/4 OK
```

Ao terminar: `"$PG/dropdb.exe" -h 127.0.0.1 -p 55432 -U postgres fased115`. **Não
pare o servidor.**

**Conte as 20 linhas, não confie em "nenhum FALHOU".** O `23` roda SEM
ON_ERROR_STOP, e um erro de compilação de plpgsql derruba o bloco inteiro antes
de qualquer statement — nem o `when others` grava veredito. A tabela ficaria com
menos linhas, todas OK, que é a aparência exata de uma execução sadia. É a mesma
razão da sentinela `-23`: ordinal próprio, para que um `23` saudável nunca apague
a de outro arquivo de controles que falhou. **Ao acrescentar caso, atualize este
número e o do comentário do `select` acima.**

| ord | caso | arquivo |
|---|---|---|
| −23 | `GUARDA-23` (sentinela; **só aparece quando os pré-requisitos do `23` falham**) | `23` |
| 85–90 | `TP-1` .. `TP-6` | `22` |
| 91 | `TP-6b` (cliente anonimizado recusado) | `22` |
| 92–96 | `TP-7` .. `TP-11` | `22` |
| 97–101 | `C-115-1` .. `C-115-5` | `23` |
| 102 | `TP-1b` (o `service_role` grava) | `22` |
| 103 | `TP-4b` (DELETE da unidade com dupla cascata) | `22` |
| 104 | `C-115-6` | `23` |

**Quadro de sabotagem, medido com a sabotagem PERSISTIDA** (fora de
subtransação, `22` reexecutado, 115 reaplicada para restaurar — e o `22` volta a
14/14 OK depois de cada uma). O `TP-11` fica vermelho em TODAS as linhas, e isso
é o certo: ele compara a assinatura do catálogo, que é exatamente o que a
sabotagem mudou. Fora ele, o vermelho é localizado e a mensagem nomeia o defeito:

| sabotagem (controle) | avermelha | continua verde |
|---|---|---|
| guard sem `<excecao-set-null>` (`C-115-1`) | 88 (`TP-4`: "DELETE do canal abortou … e imutavel") | todos os outros, **inclusive 103** |
| guard sem `<coerencia-tenant>` (`C-115-2`) | 89 (`TP-5`), 90 (`TP-6`) | todos os outros |
| guard sem `<guarda-update>` (`C-115-3`) | 87 (`TP-3`: os sete UPDATEs aceitos) | todos os outros |
| purga `security invoker` (`C-115-4`) | 94 (`TP-9`: `42501 permission denied for table whatsapp_ad_touchpoints` — com o `revoke` de tabela o soft delete estoura; sem ele, era `depois=2`), 95 (`TP-10`: "purga deveria ser DEFINER") | todos os outros |
| guard dropado e recriado sem `revoke`, trigger recriado (`C-115-5`) | 95 (`TP-10`: anon, authenticated, PUBLIC) | todos os outros |
| guard sem `<cliente-vivo>` (`C-115-6`) | 91 (`TP-6b`) | todos os outros |

**Três resultados MEDIDOS ao escrever este conjunto**, cada um registrado no
arquivo, no ponto em que importa:

1. **O `TP-4b` NÃO passa pela exceção do `set null`** — o rascunho supunha que
   sim. No DELETE da unidade, as ações de FK disparadas pelo DELETE do canal
   entram na fila DEPOIS das ações irmãs do DELETE da unidade: o cascade direto
   apaga o touchpoint primeiro, e o `set null` chega a zero linhas (um trigger
   espião `before update or delete` registrou só o DELETE). Por isso ele segue
   verde sem `<excecao-set-null>`. O caso continua valendo — prova que o DELETE
   da unidade conclui —, mas quem prova a exceção é o `TP-4`, com o `C-115-1`.
2. **`text[] || 'literal'` sem cast estoura `22P02`.** O `TP-10` apendava
   literais crus a `v_falhas`; o Postgres resolve o literal como array
   (`malformed array literal`), e sob a sabotagem do `C-115-4` o caso ficava
   vermelho pelo `when others`, com uma mensagem que não nomeava o defeito. Os
   literais levam `::text`.
3. **`set search_path = ''` grava `{"search_path=\"\""}` em `proconfig`** no
   18.4 — o elemento `search_path=""`, que é o que o `TP-10` exige.

O recorte do `pg_temp.sem_trecho` (`-- <x>.*?-- </x>`, sem flag) também foi
medido: no ARE do Postgres `.` casa quebra de linha por default e a gula do RE
é a do primeiro quantificador, então cada recorte remove só o próprio trecho —
os outros três marcadores de abertura continuam no corpo (dois, no caso de
`guarda-update`, que contém `excecao-set-null`), e o `select … for share`, que
fica fora de todos os marcadores, sobrevive a todo recorte.

**Por que o restore mora dentro de cada controle.** Reaplicar a 115 restauraria
as FUNÇÕES (`create or replace function`, `drop trigger if exists` + `create
trigger`, os `revoke`) — o quadro acima foi restaurado assim. Mas ela NÃO
restaura a tabela, pela razão da nota "Por que reaplicar a 111 não restaura":
`create table if not exists`/`create index if not exists` são no-op sobre uma
tabela que já existe. Um arquivo de controles que dependa do reapply deixaria
de pé qualquer sabotagem futura de CHECK, FK ou índice; por isso cada controle
captura, sabota, confere que o catálogo mudou, mede o defeito, desfaz por
rollback de subtransação (`ZZ115`) e confere o restore. O veredito só é `OK` se
as três metades casarem.

**O que o pré-voo NÃO prova aqui:**

- **Exposição PostgREST** da tabela (nenhuma rota REST útil, dada a RLS forçada
  sem policies) — depende de Supabase de verdade.
- **O `rolbypassrls` do `postgres` de produção.** A purga é SECURITY DEFINER
  justamente para rodar como o dono e alcançar as linhas de uma tabela FORCE
  RLS; em produção o `postgres` tem `rolbypassrls = true` (medido lá em
  2026-09-27, spec §1.2 de
  [../../../docs/superpowers/specs/2026-09-27-datafy-fase-d-ctwa-referral-design.md](../../../docs/superpowers/specs/2026-09-27-datafy-fase-d-ctwa-referral-design.md)).
  Localmente o `postgres` é superusuário e ignora RLS de qualquer jeito, então o
  `TP-9` verde aqui não distingue as duas coisas.

A serialização do `for share` contra uma anonimização CONCORRENTE **não** está
nesta lista: o `22`/`23` são de sessão única e medem só a perna sequencial (`TP-6b`) e
o privilégio que o `for share` exige (`TP-1b`), mas o `24-concorrencia-115.sh`
mede a corrida com duas sessões reais, nas duas ordens (CONC-1 e CONC-2), com
controle de tempo (CONC-3) e controle positivo (CONC-4: sem o `for share`, a
linha sobrevive à anonimização).

### Sequência da migration Datafy parceiro (`20261014120000`)

**Banco PRÓPRIO `datafy61`**, pelas duas razões da 115: o `61` declara `t_res`
com `ord int primary key` e o `61a` tem de rodar **ANTES** da migration (são
os default privileges dele que fazem tabelas e RPCs nascerem com os grants do
Supabase; ele recusa rodar depois). Nada de 087/110/111: a migration
referencia só `organizations`, `units`, `whatsapp_channels` e
`update_updated_at()` (todos do `00`), e o `61a` traz da 110 apenas o CHECK de
provider que o C8 precisa.

`PG` e `PORT` são os da sua instalação. Esta sequência foi medida no
**PostgreSQL 18.6** do instalador oficial (`PG="/c/Program Files/PostgreSQL/18/bin"`),
num cluster descartável próprio (`initdb -A trust`, `PORT=55462`), para não
tocar o serviço Windows da 5432; com o `scoop` da seção "Rodar", use
`PG="$USERPROFILE/scoop/apps/postgresql/current/bin"` e `PORT=55432`.

```bash
export PGCLIENTENCODING=UTF8          # obrigatório; ver a nota na seção "Rodar"
PG="/c/Program Files/PostgreSQL/18/bin"   # ou o do scoop
PORT=55462                                # ou 55432
"$PG/dropdb.exe"   -h 127.0.0.1 -p "$PORT" -U postgres --if-exists datafy61
"$PG/createdb.exe" -h 127.0.0.1 -p "$PORT" -U postgres datafy61
P() { "$PG/psql.exe" -h 127.0.0.1 -p "$PORT" -U postgres -d datafy61 -v ON_ERROR_STOP=1 "$@"; }

P -f supabase/tests/local-preflight/00-bootstrap.sql
P -f supabase/tests/local-preflight/00a-whatsapp-legacy-seed.sql
P -f supabase/tests/local-preflight/61a-datafy-partner-bootstrap.sql

# ANTES da migration, o 61 tem de FALHAR pela guarda do topo (tabelas
# ausentes). É o RED que dá sentido ao GREEN: rodado antes, C1/C2/C3/C7/C8
# passariam POR ACIDENTE, porque sem tabelas e RPCs tudo "falha".
P -f supabase/tests/local-preflight/61-datafy-partner-onboarding.sql   # esperado: ERROR

P -f supabase/migrations/20261014120000_datafy_partner_onboarding.sql
P -f supabase/tests/local-preflight/61-datafy-partner-onboarding.sql   # C14 = PENDENTE
# C14 mede idempotência ATRAVÉS DE EXECUÇÕES: a 1a passada grava a assinatura
# do catálogo, a 2a compara. Reaplicar a migration no meio é o que se mede.
P -f supabase/migrations/20261014120000_datafy_partner_onboarding.sql
P -f supabase/migrations/20261014120000_datafy_partner_onboarding.sql
P -f supabase/tests/local-preflight/61-datafy-partner-onboarding.sql   # C14 = OK

# Clique duplo com DUAS sessões — mesmo banco, depois do 61. Leva ~10 s.
PGBIN="$PG" PGPORT="$PORT" PGDB=datafy61 bash supabase/tests/local-preflight/61b-concorrencia-datafy-onboarding.sh
# esperado (tempos variam):
#   CONC-61-1  OK      B esperou 2.08 s (>= 1.5); A=t B='f|' (esperado 'f|'); cerca da linha e de A=t; rc A=0 B=0
#   CONC-61-2  OK      claim sem concorrencia levou 0.16 s (< 1); claimed=t rc=0
#   CONC-61-3  OK      sem for update: A=t B=t (esperado os dois t; B esperou 2.11 s); sabotou=t restaurou=t
#   3/3 OK

P -c "select ord, caso, veredito from t_res order by ord;"   # 31 linhas, todas OK
```

Ao terminar: `"$PG/dropdb.exe" -h 127.0.0.1 -p "$PORT" -U postgres datafy61`.

**Conte as 31 linhas.** O `61` roda sob ON_ERROR_STOP e cada caso grava por
upsert, mas um erro de compilação de plpgsql derruba o bloco antes do `when
others`, e o arquivo abortaria com menos linhas. **Ao acrescentar caso,
atualize este número e o do comentário do `select` acima.**

| ord | caso | o que mede |
|---|---|---|
| 105 | `C1` | duas liberações ativas → 23505; revogada + consumida + nova ativa coexistem |
| 106 | `C2` | liberação com organização alheia → trigger (23514) |
| 107 | `C2b` | onboarding: organização alheia, liberação de outra unidade, UPDATE para unidade alheia |
| 108 | `C3` | dois onboardings abertos → 23505; `completed`/`abandoned` não contam |
| 109 | `C4` | claim livre leva com lease de 120 s exatos; o segundo imediato (mesmo passo ou outro) não leva e não recebe a cerca |
| 110 | `C5` | claim vencido retomado com `must_reconcile = t`; o dono antigo bate na cerca |
| 111 | `C5b` | a retomada registra o passo do DONO MORTO em `uncertain_steps` (mesmo pedindo outro passo), sem duplicar; o `failed` de quem retoma não o tira |
| 112 | `C5c` | lease pelo TTL do DONO: dono com 900 s, desafiante com 120 s, 200 s depois → `claimed = f` |
| 113 | `C6` | `uncertain` → reconciliação obrigatória, sem duplicar; por passo; sai com `reconciled_absent` |
| 114 | `C6b` | `failed` MANTÉM a incerteza (e atualiza `last_error`); `succeeded` e `reconciled_present` a resolvem |
| 115 | `C7` | cerca velha, passo errado, release repetido e cerca nula → 40001 |
| 116 | `C8` | `phone_number_id` repetido: datafy × datafy e official × datafy → 23505; zapi e sem chave entram |
| 117 | `C8b` | `"777"` × `" 777\n"` e `"888"` × `888` → 23505; `""`, `"  "` e JSON null repetidos entram |
| 118 | `C9` | RPCs só service_role, DEFINER, `search_path` vazio; trigger functions fechadas para PUBLIC/anon/authenticated; tabelas FORCE RLS sem policy, sem privilégio para anon/authenticated e sem TRUNCATE/REFERENCES/TRIGGER para o service_role |
| 119 | `C10` | linha fechada, passo/desfecho/código inválidos, inexistente (claim e release) → P0002; lease = 30 s / 900 s / 120 s para TTL 1 / 5000 / nulo |
| 120 | `C11` | o `service_role` real grava, reivindica, libera, consome a liberação e registra alerta |
| 121 | `C12` | CHECKs das três tabelas (cada perna da coerência do claim) e unique `(unit_id, alert_type)` |
| 122 | `C13` | DELETE da unidade cascateia liberação, onboarding e alerta sem abortar |
| 123 | `C15` | `completed`/`abandoned` com `channel_token` ou `webhook_secret` → 23514, no INSERT e na transição |
| 124 | `C16` | fora de `open`/`abandoned` sem `datafy_channel_id` → 23514; recriação (`channel_created` → `open`) passa |
| 125 | `C17` | organização, unidade (inclusive da MESMA organização) e liberação gravada imutáveis; anexar liberação depois passa |
| 126 | `C18` | segunda liberação viva para o mesmo onboarding → 23505 do índice `one_per_grant`; `abandoned` libera |
| 127 | `C19` | canal consumido de outra unidade ou inexistente → 23514 (UPDATE e INSERT) |
| 128 | `C20` | onboarding de outra unidade (ou unidade nula) → 42501 no claim e no release; o claim não é tocado |
| 129 | `C5-CTRL` | claim sem `<ttl>` → o C5 avermelha |
| 130 | `C5b-CTRL` | claim sem `<takeover-incerto>` → o C5b avermelha |
| 131 | `C5c-CTRL` | vivacidade pelo TTL do desafiante → o C5c avermelha |
| 132 | `C6b-CTRL` | release sem `<failed-mantem>` → o C6b avermelha |
| 133 | `C8-CTRL` | sem o índice → o C8 avermelha |
| 134 | `C8b-CTRL` | índice na forma crua, sem `btrim` → o C8b avermelha |
| 135 | `C14` | idempotência através de execuções (por último: pega controle que não restaurou) |

**Os controles de corpo de função rodam o MESMO caso** (`pg_temp.c5()`,
`c5b()`, `c5c()`, `c6b()`), e o veredito só é `OK` se o caso devolver FALHOU
**com o trecho que nomeia o defeito** — vermelho por outra razão (erro de
compilação, por exemplo) não conta.

**Quadro de sabotagem, medido com a sabotagem PERSISTIDA** (fora de
subtransação, `61` reexecutado, migration reaplicada — mais o `add constraint`
dos CHECKs e o índice real, que a reaplicação não restaura — e o `61` volta a
31/31 depois de cada uma). O `C14` fica vermelho em todas as linhas, pela
razão do `TP-11`; os controles cuja sabotagem já está aplicada ficam vermelhos
com `mudou=f` (não há o que sabotar duas vezes). Fora isso, o vermelho é
localizado e nomeia o defeito:

| sabotagem | avermelha |
|---|---|
| claim sem `<ttl>` | `C5`; `C5b` ("a retomada nem levou (ver C5)") |
| sem `whatsapp_channels_meta_phone_number_idx` | `C8`, `C8b` |
| release aceitando `p_claim_id` nulo | `C7` (`cerca nula=aceitou`) |
| claim sem a perna `p_step = any(uncertain)` | `C6`, `C6b`, `C5b` (os três dependem dela) |
| release que duplica a entrada incerta | `C6` |
| claim que devolve a cerca de quem segura | `C4`; `C5c` ("perdeu mas recebeu a cerca (ver C4)") |
| TTL sem `greatest`/`least` | `C10` (lease 1 s e 5000 s) |
| `grant execute` da claim a anon | `C9` |
| sem a trigger da liberação | `C2`, `C17` (pernas da liberação), `C19` |
| sem a trigger do onboarding | `C2b`, `C17` (pernas do onboarding) |
| sem o índice de uma liberação ativa | `C1` |
| sem o índice de um onboarding aberto | `C3` |
| `grant select` do onboarding a authenticated | `C9` |
| claim que não recusa linha fechada | `C10` |
| release sem a perna `claim_step` da cerca | `C7` (`passo errado=aceitou`) |
| release sem `<failed-mantem>` | `C6b`, `C5b` (a perna "failed de quem retoma") |
| claim sem `<takeover-incerto>` | `C5b` |
| vivacidade pelo TTL do desafiante | `C5c` |
| índice cru, sem `btrim` | `C8b` (espaço/quebra entra, vazios colidem) — o `C8` segue verde |
| sem o CHECK de credenciais no fechamento | `C15` |
| sem o CHECK de canal depois de `open` | `C16` |
| sem o índice `one_per_grant` | `C18` |
| guard da liberação sem a unidade do canal consumido | `C19` (o inexistente segue recusado) |
| guard da liberação sem imutabilidade | `C17` (`liberacao mudou de unidade passou`) |
| guard do onboarding sem imutabilidade | `C17` (as três pernas do onboarding) |
| claim sem conferir a unidade | `C20` |
| release sem conferir a unidade | `C20` |
| `truncate` do onboarding para service_role | `C9` |
| sem o CHECK de coerência do claim | `C12` (as quatro pernas) |

**Resultados MEDIDOS ao escrever este conjunto:**

1. **O C7 não pode depender do TTL.** Na primeira versão a cerca velha vinha de
   um claim retomado, e a sabotagem do `<ttl>` avermelhava o C7 com uma
   mensagem sobre a cerca. A perna do claim RETOMADO foi para o C5; o C7 tira a
   cerca velha de um claim liberado e tomado de novo.
2. **Tentativa negativa sem rollback próprio contamina a seguinte.** Com a
   trigger do onboarding removida, o C2b avermelhava com `23505` do índice de
   "um aberto por unidade"; com a da liberação removida, o C17 avermelhava na
   coerência do passo legítimo seguinte. Cada tentativa negativa roda na
   própria subtransação (`ZZ061`, `pg_temp.tenta`).
3. **`return` dentro do bloco COMMITA a subtransação.** Sair cedo de um caso
   por `return` deixaria as linhas dele de pé; sai-se pelo `ZZ061` e decide
   depois.
4. **plpgsql avalia de antemão todo campo de record citado numa expressão.**
   Um `case` que cita `r3.claimed` estoura `55000` quando `r3` não foi
   atribuído, mesmo num ramo que não seria escolhido — o C5b decide a saída
   cedo antes do `case`.

**O que NÃO se prova aqui:** exposição PostgREST, e o `rolbypassrls` do
`postgres` de produção — as RPCs são SECURITY DEFINER sobre tabelas FORCE RLS
e dependem dele (mesma ressalva da 115; aqui o `postgres` é superusuário). A
conferência de duplicata de `phone_number_id` em produção, que o índice exige
antes do `db push`, é leitura que o dono roda (Task 2 Step 4 do plano), com a
query normalizada do cabeçalho da migration.

## O que os dois controles do `04` fazem

**CONTROLE-1** reintroduz o CHECK `instance_id is not null` (a forma da 089) e
apaga a instância: o `DELETE` **aborta**. Removido o CHECK, o mesmo `DELETE`
conclui. Isso REPRODUZ o defeito F-01 em vez de argumentá-lo — sem ele,
"NOTE-B passou" não significaria nada.

**CONTROLE-2** troca a condição de `instance_id` da guarda pela da 089 (`<>`
puro) e repete o caso NOTE-C7: `NULL → uuid` **passa**. É a demonstração, contra
banco, de que a divergência deliberada da 096 é real e de que a 089 carrega o
defeito latente descrito no bloco "DIVERGÊNCIA DELIBERADA" da 096. Reaplicar a
096 restaura a guarda estrita e o mesmo `UPDATE` volta a ser recusado.

## O que os três controles do `06` fazem

**CONTROLE-3** remove da RPC de custo a condição `provider_cost_cents is null`
e mostra o custo já congelado sendo sobrescrito. **CONTROLE-4** remove do
encerramento o fecho do ciclo e mostra o ciclo ficando `OPEN` — é literalmente
o defeito §2.3 reintroduzido. Os dois se desfazem reaplicando a 104.

**CONTROLE-5** devolve à `confirm_whatsapp_instance_end` a sobrescrita de
`ended_by` e `end_confirmation_note` que a 105 corrige, **mantendo** o
`coalesce` de `ended_at` — e mostra a linha afirmando "encerrada em T1, por B,
com a nota de B", que é o registro falso. Manter `ended_at` intacto é o que
isola o que este controle mede. Restaurar exige reaplicar a **104 e depois a
105**, nesta ordem.

## O que os quatro controles do `10` fazem

**CONTROLE-6** reconstrói `enter_waitlist` a partir de `pg_get_functiondef` com
uma única troca — `app_private.is_` volta a `public.is_` — e chama a função como
membro autenticado: ela **estoura** com `function public.is_unit_member(uuid,
uuid) does not exist`. É o defeito central desta fase reproduzido em vez de
argumentado; sem ele, "ACL-2 passou" não significaria nada. Duas coisas o fazem
medir: a definição vem do banco (redigitada à mão, erraria o tipo de retorno e
falharia por outro motivo) e o claim JWT é setado (sem ele a função tomaria o
ramo anon e não chamaria helper nenhum).

**CONTROLE-7** responde **qual privilégio é load-bearing**, porque o rascunho
desta fase supôs errado. `USAGE` de schema não é: expressão de policy fica
guardada no catálogo já resolvida, e `USAGE` só governa procura de NOME. `EXECUTE`
de função é: ele é conferido na inicialização da expressão mesmo quando a função
é referenciada por identificador já resolvido — revogá-lo **estoura 42501**. É
por isso que a 106 move em vez de revogar.

**O `7a` mudou de forma na rodada 4, e a mudança é um fortalecimento.** Antes ele
revogava `usage` de `anon` para mostrar que a policy seguia avaliando. A 106
passou a **negar** esse `usage` a `anon` e `authenticated` (só `service_role`
recebe), então revogá-lo deixou de ser sabotagem — **a suíte inteira agora roda
nesse estado**, o que prova mais que o controle antigo provava. O `7a` virou a
afirmação explícita da postura entregue:
`has_schema_privilege('anon'|'authenticated', 'app_private', 'usage')` é `false`
nas duas. Quem prova que a postura é *suficiente* são os casos do `09` rodando ao
lado: `ACL-1` (policy `TO PUBLIC`), `ACL-1b` (tenant cruzado) e `ACL-4` (`anon`
entrando na fila ponta a ponta), todos verdes sem `usage`. O `7b` ficou intacto —
é ele o controle positivo de verdade.

O `7a` tem força: reconceder `usage` a `anon` e rodar o `10` devolve
`FALHOU: 7a postura=divergiu (usage concedido: anon=true, authenticated=false)`,
nomeando o papel. E reaplicar a 106 sobre um banco com a postura antiga
**converge** — os `revoke` dela derrubam o `usage` herdado.

**CONTROLE-9** sabota o **predicado de tenant**: troca o corpo de
`app_private.is_unit_member` por `select true` e confere que o não-membro passa a
VER linha em `acl_probe` — o defeito que o `ACL-1b` existe para pegar. Sem ele,
"ACL-1b passou" não distingue a guarda funcionando de teste sem força, e o
`ACL-1b` é justamente a asserção de isolamento multi-tenant desta migration.

**O restore do CONTROLE-9 mora dentro do próprio controle, não no reapply da
106** — diferente dos controles 6 e 7. A 106 só MOVE o helper
(`alter function ... set schema`, guardada por `to_regprocedure(...) is not
null`, que é NULL depois do move) e **nunca redefine o corpo**. Medido: sabotar,
reaplicar a 106 e reler `prosrc` devolve `select true` intacto. Por isso o caso
captura a definição real de `pg_get_functiondef` **antes** de sabotar, restaura a
partir dela, e **verifica** o restore (o não-membro tem de voltar a ver zero) —
o veredito só é `OK` se as duas metades casarem. O bloco também tem handler
`when others`: DDL em plpgsql roda na subtransação do bloco, então falha no meio
desfaz a sabotagem por rollback. Nenhum caminho deixa helper permissivo de pé —
o que importa aqui mais que nos outros dois, porque um helper permissivo
esquecido faria **todo caso posterior naquele banco passar em silêncio**.

Este é o 9, e não o 8, porque o 8 já pertencia a `ACL-1b` quando este arquivo
foi escrito. O controle de overload errado que a Task 5 acrescenta em
`11-overloads-107.sql` (`CONTROLE-8`, no nome — não no ordinal) usa 14 e 15; ver
a tabela de ordinais acima.

**CONTROLE-10** sabota o outro guard de tenant: `app_private.is_org_member`, que
é o de `anonymize_customer` e `get_customer_stats_bulk`. Ele mede pelo `ACL-3d`
porque ali um guard quebrado **não estoura — ele vaza formato de dado**: com o
helper devolvendo TRUE, `get_customer_stats_bulk` devolve a agregação do cliente
da outra organização junto com a do chamador (2 linhas em vez de 1). Recusa que
deixa de recusar é visível; agregado que aparece a mais é o que passa
despercebido. O `ACL-3b` ficaria vermelho pelo mesmo helper, então um controle
sobre `is_org_member` cobre os dois — não há um por função. Mesma disciplina de
restore do CONTROLE-9, e vale o mesmo aviso: **reaplicar a 106 não restauraria**,
porque ela só move o helper e nunca define o corpo.

Os dois controles de sabotagem cobrem `is_unit_member` (9) e `is_org_member`
(10). `is_platform_admin` fica sem controle de mutação de propósito: nas quatro
funções ele aparece sempre como o segundo termo de um `or`, sempre com
`platform_admins` vazia neste harness — sabotá-lo para TRUE tornaria todo
chamador super-admin e o que ficaria vermelho seriam os mesmos casos que 9 e 10
já cobrem, sem isolar nada de novo.

## O que o CONTROLE-16 do `09` faz

É o controle positivo do `ACL-1` — e o `ACL-1` é o único caso desta suíte que
sustenta a frase da 106 sobre as policies não precisarem de reescrita, que é o
que autoriza deixar **42 policies de produção intocadas** (24 delas `TO PUBLIC`).

A sabotagem disponível é uma só, e é justamente ela que demonstra a propriedade:
**depois do move não existe como escrever uma policy que resolva
`public.is_unit_member`**. O caso dropa a policy da fixture, observa a asserção do
`ACL-1` virar zero (o vermelho), e tenta reconstruí-la pelo nome antigo — o
`create policy` estoura `undefined_function`. Num mundo em que policy dependesse
de nome, a fixture não poderia nem existir neste banco.

**O restore é rollback de subtransação, não um `create policy` de volta**, e a
escolha é o ponto: recriar a policy a resolveria pelo endereço NOVO, e a 2a
passada do `09` (a que o `ACL-5` exige) leria uma policy nascida DEPOIS do move —
o controle reintroduziria, pela porta de trás, exatamente o defeito de evidência
que ele existe para fechar. Um `raise` com SQLSTATE próprio desfaz o `drop` e
devolve a MESMA linha de `pg_policy`; quem confere isso é o `ACL-1`, comparando
com o OID gravado pelo `09a`. Variável de plpgsql não é transacional, então os
valores observados durante a sabotagem sobrevivem ao rollback e dá para julgar
depois de desfazer.

Por não deixar resíduo, ele roda sob `ON_ERROR_STOP=1` junto dos casos, em vez de
morar num `NN-controles-*.sql` — mesma situação do `CONTROLE-8` no `11`.

**Achado colateral, e vale para ler qualquer veredito:** os handlers
`when others` do `09` gravam com `on conflict (ord) do update`. O `delete from
t_res where ord = N` do início de cada caso é DESFEITO pelo próprio `exception`
que o handler está tratando (em plpgsql o handler roda depois do rollback da
subtransação do bloco), então, na 2a passada, caso que estoura tentava inserir um
ordinal já gravado e morria com `duplicate key`. Sob `ON_ERROR_STOP=1` isso
**abortava o arquivo** — sumiam o veredito do caso que falhou e os de todos os
seguintes, exatamente quando alguém precisa deles. Não foi deduzido: apareceu ao
sabotar a fixture de propósito para ver o `CONTROLE-16` ficar vermelho.

## O que CORR-1 e CORR-2 NÃO provam

Os dois casos **reescrevem o `UPDATE` à mão em SQL**. Eles provam a metade do
banco: que o CHECK `whatsapp_cycles_closed_needs_cost_chk` aceita custo e status
mudando juntos, e que o predicado `status = 'PENDING_REVIEW'` casa (CORR-1) e
deixa de casar (CORR-2).

Eles **não exercitam a Edge Function**. Se o `UPDATE` real de
`correct_cycle_cost` perdesse o `.eq("status", "PENDING_REVIEW")` ou a
conferência de zero linhas — lembrando que `UPDATE` do Supabase JS que casa zero
linhas devolve `error: null` —, nenhum caso deste diretório ficaria vermelho.

Essa metade é fechada por
[../../../src/lib/whatsapp-instance-ef-write-guard.test.ts](../../../src/lib/whatsapp-instance-ef-write-guard.test.ts),
guardrail **estático textual** sobre a fonte da EF: os `index.ts` importam
`deno.land`/`esm.sh` e chamam `serve()` no carregamento, então o vitest não
consegue importá-los. É uma afirmação mais estreita que "a EF foi testada" — *o
predicado não pode sumir sem teste vermelho* — e é o que existe.

O mesmo par (caso de banco aqui + guardrail estático lá) cobre `CYCLE-1`/`CYCLE-2`
e a guarda de unidade duplicada do `update_instance`.

## Catálogo e ledger de templates WhatsApp — 25/26

Use um **projeto Supabase local descartável e próprio**, com Auth/GoTrue e
PostgREST, sem link remoto. Não copie o histórico do produto: migrations antigas
contêm cron/URLs de produção e não são replayáveis. O arquivo de produto desta
fase é `20261003225857_whatsapp_template_catalog.sql`, gerado pelo Supabase CLI.

`25-template-bootstrap.sql` fornece somente organizations, três units em duas
orgs, membros/admins, canais, customers, reserva/fila/voucher, textos legados,
settings e audit. As policies iniciais de reservation/waitlist templates são
somente de membro, como no histórico; a migration de produto acrescenta a
contraparte platform admin. Settings já inclui ambos. Não é um replay do RLS
completo de produção. Auth instalado é preservado:
`auth.users`, `auth.uid()` e `auth.role()` só são criados se ausentes. Em um
Postgres standalone isso permite testar SQL, **sem comprovar JWT/PostgREST**.

Ordem para a stack local já inicializada (nomes scratch gerados pelo CLI):

1. Gere `template_test_bootstrap` **no workdir scratch**, copie o `25` para o
   arquivo recém-gerado e aplique com `supabase db push --local --workdir <scratch>`.
2. Execute `26-template-catalog.sql` com `ON_ERROR_STOP=1` antes do schema de
   produto. O RED esperado é `42P01`, relation `whatsapp_template_accounts` absent.
3. Gere `template_catalog_fixture` no mesmo workdir scratch, copie **somente** a
   migration de produto para esse arquivo e aplique por `db push --local`.
   O timestamp scratch posterior ao bootstrap mantém a ordem das dependências;
   o arquivo de produto conserva seu timestamp original no Git.
4. Execute o `26` de novo. Todos os asserts precisam passar e o `ROLLBACK` final
   deve deixar as fixtures intactas. Os claims nesse SQL são contexto de teste,
   nunca evidência de assinatura de JWT.
5. Gere outra migration scratch com o **mesmo DDL de produto** e reaplique por
   `db push --local`. Compare colunas, constraints, índices, funções, triggers,
   RLS e ACL antes/depois. Teste rollback de DDL em subtransação com uma exceção
   deliberada e confira a assinatura do catálogo restaurada.

Exemplo de execução do SQL no contêiner próprio, em PowerShell:

```powershell
$env:PGCLIENTENCODING = 'UTF8'
Get-Content -Raw supabase/tests/local-preflight/26-template-catalog.sql |
  & $taskDocker exec -i supabase_db_moralles-templates-20261003 `
    psql -U postgres -d postgres -X -v ON_ERROR_STOP=1
```

Os casos verificam FORCE RLS/ausência de policies/grants privados, WABA única
independente de provider, coerência org/unit/canal/recurso, exactly-one/kind,
transport e UUID de notificação fixos, hash-only de token, revisão SQL de
consentimento, evidência append-only, custo por binding/generation/admin,
adoção sticky por unidade, exclusão de canal sem perder fence/ledger/recibo,
aceite tardio, correlação única de recibo, anonimização verificada e a exceção
estreita de cascade quando a unidade já foi removida. Também cobrem TTL zero,
refresh pre-POST de epoch/render seguro, freeze pós-POST e gerações distintas de
conta versus vínculo. Fila preserva customer_id compatível ou resolve telefone
canônico dentro da organização quando NULL, sem criar cliente; DDD 55 é mantido.
O fallback de canal segue created_at ASC, como o envio atual. Textos antigos permanecem.
O revoke também limpa defaults de service_role: somente CRUD nas tabelas de
serviço, SELECT nas adoções, nenhum acesso aos permits; TRUNCATE/TRIGGER/REFERENCES são negados.

A fixture contém somente colunas consumidas por estes guards. Slug de org/unit,
data/hora/pessoas/código de reserva e código/desconto/validade de voucher precisam
ser acrescentados pelas próximas tasks antes de testar elegibilidade e payloads
completos; esta suíte não comprova esses fluxos futuros.

Além do `26`, a validação de integração precisa criar usuários fake **no GoTrue
local**, obter JWT reais e chamar PostgREST com anon, service role e cada papel
(owner/gerente/operador/platform_admin/outro tenant). Assert HTTP/code **e efeito
no banco**: UPDATE/DELETE anon nas tabelas legadas pode retornar `200 []` pelo RLS;
isso não é autorização nem prova de mudança. Tabelas internas devem negar grants
a todos esses usuários, incluindo platform admin; manutenção só passa pela RPC
`maintain_whatsapp_legacy_template` com JWT authenticated de admin real, audit
derivado de `auth.uid()` e permit consumido. Service role não executa essa RPC.
Teste owner/gerente editando texto não oficial e configuração `table_ready`,
operador negado para configuração e chaves settings não relacionadas preservadas.
O envio manual de mesa/atendimento e `after_rating` não passam por esse catálogo.

Teste também duas sessões reais inserindo decisões para o mesmo
unit/customer/purpose: a segunda deve esperar o lock do cliente e receber revisão
SQL seguinte, mesmo com `observed_at` anterior. A liberação de adoção via RPC
administrativa e a purga automática de anonimização pertencem às próximas tasks;
este schema já fornece os guards necessários.
O marcador posting_started_at não pode mudar após ser preenchido: ele sustenta o
freeze de epoch/render em todas as atualizações posteriores. Retry com rejeição
comprovada exigirá autorização SQL estreita nas próximas tasks, sem reset genérico.
Jobs de catálogo derivam organization_id da conta, preservam a conta por FK
NO ACTION DEFERRABLE e têm cascade independente pela organização para privacidade.
Autor de submission_authorized_at fica protegido por FK RESTRICT: a remoção do
usuário exige revogar explicitamente timestamp e ator juntos, sem reassinar a decisão.

Chaves/JWT locais são lidos privadamente de arquivo scratch e nunca impressos,
gravados no router ou commitados. Os resultados locais não comprovam o ACL/RLS
do banco de produção, Security Advisor, homologação Datafy/Meta ou rollout.

### Claims/transições de automação e catálogo — Task 4

**Ordem para os arquivos atuais de 27–60:** os números e as seções Task4/5/9b
abaixo identificam a origem histórica dos gates, não uma ordem executável apenas
com as migrations daquela época. SQL27 e SQL35 resolvem o overload privado
`app_private.whatsapp_automation_post_core` de sete argumentos, introduzido por
`20261005170415_whatsapp_automation_resource_post_confirm.sql`. SQL29 também usa
o envelope completo de sync ampliado por workers. Não fabrique corpos antigos,
altere seeds ou dispense assertions para executar esses gates antes da dependência.

Depois de bootstrap25/catalog26, aplique as migrations na ordem da tabela.
Cada aplicação/reaplicação continua pelo fluxo CLI local revisado: scratch novo,
conteúdo/hash exatos, dry-run restrito ao delta e comparação de catálogo/ACL.
Reaplique cada migration antes da próxima; reaplicar um predecessor depois de
instalar um sucessor pode regredir os corpos das funções.

| Etapa | Migration fonte, após seus pré-requisitos | Gates atuais antes de avançar |
|---|---|---|
| Claims | `20261004002728_whatsapp_automation_claims.sql` | Aplicar/reaplicar e comparar catálogo; 27/28 ficam pendentes |
| Preferências | `20261004014032_whatsapp_message_preferences.sql` | Aplicar/reaplicar e comparar catálogo; 29/30 ficam pendentes |
| Workers | `20261004025039_whatsapp_template_workers.sql` | Quarentena imediata dos schedules; 31/32 |
| Eventos | `20261004165825_whatsapp_template_event_authority.sql` | 33/34 |
| Pré-requisitos de dispatch | `20261004184738_whatsapp_automation_dispatch_prerequisites.sql` | Aplicar/reaplicar e comparar catálogo; 35/36/37 ficam pendentes |
| Aceite | Setup38 antes de `20261005145913_whatsapp_automation_acceptance_repair.sql` | 38/39/40 |
| Recursos | Bridge41 duas vezes antes de `20261005170415_whatsapp_automation_resource_post_confirm.sql` | Após aplicação/reaplicação: 27/28, 29/30, 35/36/37, então 41/42/43 |
| Outbox em diante | Bootstraps/deltas das seções 44–60, na ordem documentada | 45–60 conforme cada seção; nenhum gate anterior é dispensado |

Aplicação de DDL e igualdade de catálogo não significam aprovação dos gates
pendentes. Registre-os separadamente e só os marque aprovados após execução
completa com resultado nativo aprovado; uma revisão de fonte, syntax check ou
teste Request não substitui SQL, JWT genuíno ou espera observada. Falha interrompe
a sequência e preserva os logs. Execute 36/37 com preservação/restauração do
baseline exato de flags, inclusive ausência, SQL NULL e JSON null. Mantenha
quarentena, ownership do runtime, guards e leitura de chaves exclusiva de ROOT.

`27-template-claims.sql` roda no estágio de recursos acima, com bootstrap25,
catálogo, claims e todos os deltas intermediários já instalados. Seus dados,
funções temporárias e controles mutantes terminam em rollback. Fixture 25 contém
somente as colunas legadas usadas pelo contrato, incluindo platform_flags,
notifications_sent com as FKs reais e last_health_check_at; não é replay do schema
de produção. Nenhuma coluna voucher_id é inventada em notifications_sent.

O teste verifica chave unit/kind/recurso, ledger com flag OFF, FK de notificação
legada aceita, recusa uniforme de recurso ausente/alheio, claim sem tentativa,
fence errado, retry Datafy apenas por não-aceite preproxy documentado, máximo
cinco POSTs, lease vencida sem takeover de POST e aceite tardio no fence original.
Verifica DNC, consent revision operacional, identidade alterada, promoção text
bloqueada sem autorização individual atual, expiry original, requeue restrito a
blocked/paused sem POST, seleção máxima de 20 sem claim coletivo, batch de gestão
atômico, snapshot completo por geração da conta + epochs e preservação de RED
quando o GET omite quality. RED impede MARKETING; UTILITY aprovado fica utilizável
após GET válido, e sync_required bloqueia ambos. Controles positivos removem UNIQUE/fence e trocam o
relógio por now(); a assertion correspondente precisa detectar cada mutação, que
é revertida dentro de uma subtransação antes de continuar.

`whatsapp_template_accounts.reconciliation_revision` só identifica/coalesce
tarefas de catálogo e nunca é fence do snapshot. O batch incrementa sob lock da
conta somente por eventos novos. O teste remove eventos antigos depois de uma
tarefa sync done e prova revisão inédita na tarefa seguinte; dedupe e tentativa
de reduzir a coluna não reutilizam identidade. A retenção futura de 90 dias não
pode converter esse contador em count(eventos ainda retidos).

`28-template-concurrency.sh` executa duas sessões reais e exige exatamente um
owner. Depois segura o lock do customer além de uma lease curta de teste e
confere que prepare retorna false sem marker/attempt. Outra corrida troca a conta
do binding enquanto enqueue aguarda o lock da conta original, exigindo recusa
sem criar tarefa com pins misturados. A lease de produção
continua 90 segundos e usa clock_timestamp() após adquirir os locks. Para o
runtime Docker isolado deste desenvolvimento:

```bash
TASK_DOCKER='/caminho/docker' \
TASK_DB_CONTAINER='supabase_db_moralles-templates-20261003' \
bash supabase/tests/local-preflight/28-template-concurrency.sh
```

Alternativamente use psql com PGHOST=127.0.0.1/PGPORT=55452 apontando ao mesmo
banco descartável. O script cria um tenant fake próprio, preserva/restaura a flag
local e limpa somente seus dados; nunca usa provider, cron ou banco remoto.
Teste JWT/PostgREST separado deve obter JWT reais GoTrue de cada papel e conferir
que as 13 RPCs service-only negam anon/owner/gerente/operador/platform_admin/
outsider. Adoção no setup SQL claims-context prova o trigger; não substitui a
futura RPC de release autenticada. Permit de reset em app_private não recebe
grant de caller algum, inclusive service_role; nunca existe bypass por GUC,
actor_id do body ou estado novo isoladamente.

### Preferências promocionais e slots — Task 5

`29-template-preferences.sql` roda no estágio de recursos da tabela acima,
após fixture25, migrations de Tasks3/4, preferências, workers e demais deltas até
`20261005170415_whatsapp_automation_resource_post_confirm.sql`. Termina em rollback e cobre
o prepare/finish reais, opt-in desconhecido, DNC, revisão SQL, token somente hash
com TTL90 dias, GET sem alteração do domínio, POST idempotente unit-scoped,
revogação/expiração, slot concorrente, janela capturada e anonimização.
`27-template-claims.sql` agora testa a proteção real de consentimento desconhecido.

`30-template-preferences-concurrency.sh` usa duas sessões PostgreSQL para prepare
versus prepare, lease expirada com marcador, finish versus prepare, opt-out
versus prepare, opt-outs simultâneos, anonimização versus prepare e rate gate
atômico. O mesmo modo Docker/loopback da Task4 é obrigatório; o script limpa
seu tenant fictício e restaura a flag que encontrou, sem provider ou banco remoto.

```bash
TASK_DOCKER='/caminho/docker' \
TASK_DB_CONTAINER='supabase_db_moralles-templates-20261003' \
bash supabase/tests/local-preflight/30-template-preferences-concurrency.sh
```

A EF pública `whatsapp-message-preferences` usa a mesma factory pura testada com
Requests reais; `verify_jwt=false` autoriza exclusivamente a capability de saída.
GET recebe `x-preference-token`, sem query e sem mudança de token/consentimento/
cliente/slot. POST exige origem exata configurada em `WHATSAPP_PREFERENCE_ORIGINS`,
JSON limitado a2048 bytes lidos do stream e apenas `{token,action:'opt_out'}`.
OPTIONS não exige token; respostas usam no-store e no-referrer. O token tem
32 bytes aleatórios/base64url canônico43 caracteres, SHA256 e90 dias via SQL.
Revogação administrativa é interna; opt-out não consome nem revoga o link.

Todas as seis novas RPCs são service-only, sem leitura SQL direta pelo frontend.
Rate gate guarda apenas bucket hash técnico privado, usa UPSERT atômico e
limpa buckets vencidos há5 minutos. Default30/60s; limites internos SQL1..100
requisições e10..300s, nunca derivados do body público. Erro de banco fecha503.
Contador técnico pode avançar no GET, separado do domínio read-only. Contexto
forwarded é pacing suplementar; não prova identidade. Nenhum check_rate_limit
legado foi alterado.

Política global privada default7 dias/bounds1..30 não recebe grants diretos,
inclusive service_role. A duração é capturada no slot e não muda retroativamente;
writer autenticado platform_admin e auditoria pertencem à Task13. Prepare segue
customer→account→binding→channel→template→preferência/slot→job; finish promocional
segue customer→slot→job e permite aceite tardio com pins históricos. Claim/requeue
não escrevem slots. Marcador de POST/uncertain protege reserva mesmo com lease
expirada. Rejeição documentada ou local_preflight_refused libera atomicamente;
timeout/500 mantém uncertain. Recusa local só aceita os cinco motivos fechados,
fence/lease originais vivos e nenhum provider ID, e consome permit privado único
para desfazer apenas a tentativa preparatória. Task9 fornece o switch confiável
postAttempted imediatamente antes de chamar adapter/rede.

Exclusão de voucher/fila/job preserva o slot e seu job_id técnico obrigatório e
único, sem FK para o job: INSERT continua validando job real e escopo. Slot órfão
accepted/uncertain mantém a janela capturada; reserved órfão protege até window_until
mesmo com lease vencida. Só prepare ordenado pode recuperar a reserva órfã vencida
via permit estreito. DELETE direto continua negado; privacidade customer/unit limpa
também órfãos. SQL29 cobre ambas as cascatas nos três estados, bloqueio da promoção
seguinte, recuperação após janela e cleanup hard/soft de cliente e de unidade.

Após erasure, zero POST comprovado pode finalizar sob as mesmas guardas/permit:
blocked/customer_not_alive, reduz só a tentativa preparada e limpa marcador/fence,
preservando timestamp de erasure, NULL customer/render, identidade e TTL. Requeue e
prepare permanecem negados; fence alheio, lease vencida, uncertain e provider ID
não permitem reset. SQL29 executa esses caminhos reais sem restaurar dados pessoais.

Trigger de deleted_at remove tokens/evidências/slots e apaga safe_log_body mesmo
em accepted/uncertain, preservando fence/marcador/provider ID e timestamps
técnicos. Exceção de freeze é SQL-verificada e não permite restaurar texto.
notifications_sent não tem body/customer_id/voucher_id; nenhum campo foi inventado
nem cleanup legado ampliado. Teste JWT/PostgREST separado deve obter JWT reais
own/foreign owner, gerente, operador e platform_admin: todos negados nas RPCs e
stores internos; service-only positivos, handler/SQL real e domínio GET estável.
Isto não prova configuração de origem, homologação ou ACL de produção.

### Task6 — catálogo WABA e worker interno

Aplicar `20261004025039_whatsapp_template_workers.sql` antes de publicar
`manage-channels`/`process-whatsapp-templates`. A migration insere catálogo e
flag de despacho OFF com `ON CONFLICT DO NOTHING`, sem alterar flags já
existentes. O cron exclusivo `whatsapp-template-workers` roda a cada cinco
minutos, lê `project_url`/`internal_api_key` do Vault e não altera cron promocional.
A EF exige `requireInternalAuth`; no máximo20 claims por invocação, sequenciais
por conta, com prazo conferido somente antes do próximo job.

**Pré-requisito de qualquer piloto/flag ON:** configurar secret de ambiente
`WHATSAPP_TEMPLATE_ALERT_URL` com endpoint HTTPS de monitoramento autorizado e
provar entrega de alerta real no ambiente de homologação. URL com userinfo,
HTTP, fragmento ou redirecionamento é recusada. Ausência retorna `unconfigured`;
erro retorna `delivery_failed`; persistência dos jobs, log técnico e503 mantêm
o impedimento observável, mas nenhum deles significa alerta entregue. Não
colar a URL real em Git, logs ou relatório. Testes locais usam somente HTTP fake.

Alerta contém contagens failed/uncertain, ID técnico e idade da não-terminal
mais antiga, sem dados pessoais. A idade não tem janela de90 dias; paused e
needs_review permanecem observáveis. Limiar7050s deriva da escada de retry,
intervalos de cron e leases; não atribui automaticamente falha ao scheduler.
Purga limita500 eventos sanitizados processed/ignored e500 jobs terminais por
execução, somente após90 dias; queued/claimed/posting/uncertain/paused/needs_review
permanecem. `submission_attempted_at` no target sobrevive à purga de jobs e
impede um CREATE repetido quando um GET posterior retorna ausente.

Descoberta Datafy usa GET `/me` pelo registry com origem fixa, phone anchor e
revisão corrente. Canal connected inativo pode preparar; nenhuma descoberta,
GET, aprovação ou reutilização ativa canal, submissão ou despacho. Meta direta
continua sem suporte a templates. Catálogo OFF permite GET de conta já conhecida;
conta nova sem catálogo não entra no cron. Somente definições ativasv1 são seeded.

`begin_whatsapp_template_sync` retorna envelope completo com capture_id único,
account_generation, binding_id, binding_generation, credential_revision e lista
completa de epochs. `publish` recebe esse envelope íntegro; array antigo é
recusado. GET pode usar um binding autorizado da conta e CREATE outro binding
explicitamente fixado no job. Nenhuma credencial é persistida na captura.

O GET escolhe deterministicamente um binding verificado/corrente; o enqueue
inicial resolve separadamente um binding corrente com submissão explicitamente
autorizada. A ordem dos UUIDs não pode exigir autorizar também o binding de GET.
Enqueue SQL revalida autorização/flag; prepare, finalCheck e confirm preservam
a autoridade própria do binding fixado no job de CREATE.

`prepare_whatsapp_template_provision` é claimed-only e consome uma tentativa.
Após releitura de `enforced.sending`, credencial/revisão e flags, o último await
antes do adapter é `confirm_whatsapp_template_post`: fence/lease/capture atuais,
sem renovar lease ou consumir tentativa. `post_capture_id` é imutável com o
marcador; somente os resets estreitos existentes podem limpá-lo. Expiração
conserva a evidência para revisão. Timeout/erro após invocar adapter é uncertain,
sem outro POST; GET exato pode reconciliar a evidência com o fence original.

Recusa local comprovada antes do adapter aceita somente
`final_service_suspended|final_channel_changed|final_gate_paused`, usando fence e
lease vivos. Reduz apenas a tentativa preparatória, limpa marcador/capture e
mantém `submission_attempted_at`. O job fica paused/needs_review; ação explícita
same-job de gestão pertence à Task13, não há retry automático novo. A única
escada automática de CREATE é a rejeição pré-proxy429 documentada, mesmo job
com novo fence. rejected/accepted/uncertain não autorizam recriação por nova revisão.

`complete_whatsapp_template_sync_job` exige publicação atual e revalida revisão
após os locks. Falha de load antesbegin também invalida epochs/sync_required.
Uma falha ainda com posse pode invalidar conservadoramente uma publicação mais
nova e exigir GET extra; fence perdido/expirado não pode escrever. Ordem:
account→bindings ordenados→channels ordenados→templates→job. Finish de evidência
mantém job-only; trigger de revisão do canal nunca trava pais. Substituição Vault
same-pointer avança revisão antes do segredo por permit transacional/fence exato.

Somente após publicação corrente válida, complete coalesce syncs antigos sem
POST que estejam queued ou claimed com lease expirado. Trava os jobs em ordem
de UUID sob o lock da conta e confere clock_timestamp após cada lock; preserva
claims vivos, fences históricos e toda evidência de provision uncertain. Um
evento durante GET recusa a publicação/conclusão e impede esse coalesce.

```bash
# Harness mínimo já aplicado via CLI --local --workdir isolado, nunca produção.
psql "$TEST_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f supabase/tests/local-preflight/31-template-workers.sql
TASK_DOCKER='/caminho/docker' \
TASK_DB_CONTAINER='supabase_db_moralles-templates-20261003' \
bash supabase/tests/local-preflight/32-template-workers-concurrency.sh
```

SQL27/29 passam envelope integral; SQL27 também usa GET completo antes de
finalizar sync ou preparar CREATE, com alvosv1 ausentes em conta própria para
preservar suas assertions de retry/fence. SQL31 cobre ACL SQL, capturas, rotações,
zeroPOST, lease, retenção, recuperação de sync abandonado com provision posterior
e evento durante GET, além de futuro replay vedado; SQL32 executa quatro corridas
reais, incluindo Vault same-pointer. GoTrue JWT/PostgREST complementa SQL com
usuários locais reais (owner/gerente/operador/platform_admin/outsider e anon),
recusas e positivos service-only. O fixture mínimo não prova ACL, Advisor,
cron, billing, providers ou atendimento em produção.

### Task9b — pré-configuração e autoridade final de automação

Os comandos 35–37 abaixo executam somente no estágio de recursos da tabela
atual de 27–60, após bridge41 e migration/reaplicação `20261005170415`.
A aplicação do delta de dispatch nesta seção deixa esses três gates pendentes;
ela não comprova sua execução nem autoriza marcá-los aprovados.

O delta `20261004184738_whatsapp_automation_dispatch_prerequisites.sql` usa a
coluna real nullable `reservations.applied_discount_percent` (bootstrap25).
Copie o arquivo completo para a migration de mesmo nome no runtime próprio
antes de `supabase db push --local --workdir`; nunca aplique o arquivo vazio de
setup, o projeto linked ou o histórico completo de produção. Para reaplicar,
gere outra migration pelo CLI no runtime e copie o mesmo conteúdo, conferindo
o hash. O dry-run deve conter exclusivamente esses deltas locais revisados.

```powershell
$taskRuntime = '.superpowers/sdd/2026-10-13-datafy-parceiro-conexao-self-service/local-runtime'
$taskDocker = node supabase/tests/local-preflight/local-runtime-paths.mjs --docker
# Confira project_id=moralles-templates-20261003 e portas API55451/DB55452
# no config.toml e no label/port mapping do container antes da execução.
Get-Content -Raw supabase/tests/local-preflight/35-automation-dispatch-prerequisites.sql |
  & $taskDocker exec -i supabase_db_moralles-templates-20261003 psql -U postgres -d postgres -X -v ON_ERROR_STOP=1
$env:TASK_DOCKER=$taskDocker
$env:TASK_DB_CONTAINER='supabase_db_moralles-templates-20261003'
& 'C:/Program Files/Git/bin/bash.exe' supabase/tests/local-preflight/36-automation-dispatch-prerequisites-concurrency.sh
# Exige autorização para a leitura apenas em memória das chaves LOCAIS geradas.
node supabase/tests/local-preflight/37-automation-dispatch-prerequisites-jwt.mjs
```

SQL35 executa em transação com rollback: 1.024 combinações de nulos contra os
CHECKs reais (exatamente três formas incompletas), identidade com flag OFF,
permit privado com ator/transação/tupla exatos, recusa inicial cercada e TTL real.
Confirmação operacional e promocional inclui slot próprio, custo capturado
expirado apesar de alternativa válida, ator removido, consentimento, publicação,
template e snapshots de job/slot sem mutação. O controle de mutação altera só
o vínculo ao custo capturado no núcleo privado real e desfaz na subtransação.
Rollback estrutural remove função/CHECK/default transacionalmente e compara
corpo/ACL/CHECK/default restaurados; não é sinônimo de reaplicação idempotente.

SQL36 observa sessões realmente bloqueadas e exige conclusão de ambas: enqueue,
prepare concorrente/rotação, confirm após lease/rotação/opt-out/anonimização/sync
e recusa inicial após espera pelo job. Timeout nunca conta como teste aprovado.
As sessões28/30/32/34 preservam as provas anteriores e não substituem SQL36.

SQL37 usa GoTrue real para owner/gerente/operador/platform_admin/outsider, anon e
JWT service nos endpoints PostgREST. Antes de ler chaves locais em memória,
valida projeto, label Docker, porta DB55452 e API127.0.0.1:55451; não imprime
tokens, chaves ou corpos HTTP. Testa RPCs service-only, schema/permit privados,
forja REST de pins, positivos e recebimento de status503/códigoPT503 em até5s.
Abort/timeout falha o teste. Execute só com autorização para essa leitura local.
A fixture SQL `request.jwt.claims` é preparação de dados, **não prova JWT ou
initializer público**. Task13 deve provar seu próprio initializer autenticado.

`initial_credential_revision` é fato histórico: permanece NULL em linhas
anteriores e imutável nas novas. Após vinculação, prepare/confirm comparam a
revisão verificada atual do binding com a do canal; Task13 deverá revalidar
explicitamente a identidade existente sem reescrever esse fato histórico.
Task9b não inclui dispatcher, produtor ou inicializador administrativo.

### Task9c — projeções atômicas locais do aceite (38–40)

Os resultados das execuções locais ficam no relatório de evidências do scratch
`.superpowers/sdd/2026-10-03-whatsapp-templates-programados/task-9c-resume-final-evidence.md`.

O setup `38-automation-acceptance-testsetup.mjs` é um delta exclusivo do projeto
descartável `moralles-templates-20261003`, depois do bootstrap25 e deltas anteriores.
Recusa overrides/context Docker remoto; exige named-pipe local, container próprio
Running, label exata e porta DB55452 antes de enviar SQL. Não lê chaves, arquivos
de ambiente ou Auth; não usa HTTP nem reaplica migrations históricas completas.

```powershell
node supabase/tests/local-preflight/38-automation-acceptance-testsetup.mjs --source-check
node supabase/tests/local-preflight/38-automation-acceptance-testsetup.mjs
```

O primeiro comando verifica apenas a extração de oito statements originais da
migration de paridade: CREATE/REVOKE/GRANT/COMMENT de `append_conversation_message`
e `get_or_create_whatsapp_conversation`. Não é prova SQL/ACL. O segundo aplica
duas vezes o mesmo setup em transações e confere corpos, ACLs e catálogo. Cria o
schema mínimo de conversations, sem unique unit/customer inventada, e corrige
somente os deltas documentados de notifications: unit RESTRICT, canal SET NULL,
provider com Datafy e unique parcial waitlist/kind. Schema inesperado ou órfãos
causam falha; o script não limpa dados para forçar aprovação.

Depois do setup, copiar **somente** a migration nova gerada pela CLI
`20261005145913_whatsapp_automation_acceptance_repair.sql` para o workspace local
já preparado e usar `supabase db push --local --workdir <workspace-local>`.
Conferir o dry-run e o hash antes da aplicação; nunca aplicar todo o histórico
de produto. Executar `38-automation-acceptance-repair.sql` por stdin do psql no
mesmo container validado, com `-X -v ON_ERROR_STOP=1`, e preservar a saída/exit code.

SQL38 usa os helpers reais importados para verificar notificação/histórico no
mesmo commit, pins/unique/FK, conservação de delivered/read/failure, dedupe,
rollback de append e reparo técnico após o trigger real de apagamento. O arquivo
inteiro termina em ROLLBACK, portanto conserva inclusive a ausência e o valor
original de flags (não as altera). `reconciled` aqui significa projeção local;
recibos reais e callback antecipado continuam Task12. As provas de duas sessões
39 e JWT/REST40 verificam concorrência e identidade por caminhos distintos.
Nenhum destes comandos ou scripts isolados atesta a tarefa completa,
RLS integral de produção, fornecedor real ou atendimento.
# Task9c acceptance continuation gates (38–40)

Do not execute until MAIN confirms the existing `moralles-templates-20261003`
stack READY. The only API is `http://127.0.0.1:55451`, database port `55452`.
No reset/full history replay or linked/root project command is permitted.

1. Run the reviewed `38-automation-acceptance-testsetup.mjs` (source-check alone
   is not SQL/ACL/body proof).
2. Copy only the exact root `20261005145913_whatsapp_automation_acceptance_repair.sql`
   to this task's `local-runtime/supabase/migrations`, compare SHA256, and use
   `supabase db push --dry-run --local --workdir` with that exact runtime. Require
   the exact reviewed pending list before the corresponding local push. MAIN110
   below extends this package to the acceptance and resource migrations only.
3. Run SQL38 with ON_ERROR_STOP and retain its ROLLBACK/assertion output.
4. Run `39-automation-acceptance-repair-concurrency.sh` with the fixed
   `TASK_DOCKER` Desktop executable and
   `TASK_DB_CONTAINER=supabase_db_moralles-templates-20261003`. It observes actual
   blocked sessions, both native exits, erasure acquisition orders, two repairs,
   customer/slot-before-job NOWAIT controls, two specifically observed advisory
   waits, cross-conversation repeats after a real deferral, and transaction rollback. Outputs
   remain under this plan's safe scratch directory. It never writes a flag.
5. Review the exact `40-automation-acceptance-repair-jwt.mjs` before execution.
   The script verifies local named pipe, running project/container and port
   before reading generated local keys into memory. Genuine GoTrue users cover
   owner/gerente/operador/platform admin without membership/foreign/outsider;
   anon and all JWT roles must be denied service-only repair and direct writes.
   Service POSTgREST calls exercise finish/repair/idempotence after a second
   legitimate conversation becomes newer, with one event across the exact pair.
   No token, password,
   key, response body or raw process error is printed. Flags remain untouched,
   preserving original absence and exact JSON. Request-loader endpoint controls
   are separate from this direct RPC gate.

Node/Bash syntax and lint establish only script validity; they do not replace
SQL38/39/40 execution or identical migration reapplication evidence.

MAIN109 adds no conversation uniqueness or persistent pin. The repair uses the
historical unit/customer advisory key before searching the pair for its stable
event; only an absent event reaches the real get/create and append helpers.
SQL38 covers foreign-unit/customer decoys, A already containing the event, newer
B, and repetition after real notification-conflict deferral, preserving complete
notification/conversation snapshots. The setup's shared catalog guard rejects a
unique unit/customer pair in either key order, including partial/INCLUDE variants,
using pg_index key attributes; temporary SQL controls exercise the same guard.
It never drops an unknown real index. The expected unit/wa_chat_lid partial unique
remains unchanged. Source-check prints guard/control hashes but executes no SQL.

For a guarded RED/GREEN run, first verify MAIN readiness, owned stack,
reviewed exact sources and hashes. Save the installed new function body, then use
one isolated psql transaction to install only the reviewed old CREATE FUNCTION
body from the scratch snapshot (no migration replay/COMMIT), run SQL38 with its
outer BEGIN/ROLLBACK removed, and require the new cross-conversation assertion
to fail. ON_ERROR_STOP plus session exit rolls back both old body and fixtures.
Abort if it passes or fails for another reason; verify the installed new body is
unchanged. Then execute unmodified SQL38 against the new body and require all
assertions plus ROLLBACK, followed by reviewed39/40 and exact reapplication proof.
The old snapshot, hashes and detailed controlled procedure live in
`.superpowers/sdd/2026-10-03-whatsapp-templates-programados/task-9c-history-dedupe-fix-report.md`.
No SQL RED/GREEN, index refusal, race or JWT result is claimed before execution.

# Task9c final resource continuation (41–43)

The offline runtime suite uses scripted RPC outcomes and actual imported factories/
Request handlers. It does not execute or emulate the shared SQL authority core.

After MAIN READY, review exact hashes and the existing own-stack guards, then run:

```powershell
node supabase/tests/local-preflight/41-automation-resource-confirm-testsetup.mjs --source-check
node supabase/tests/local-preflight/41-automation-resource-confirm-testsetup.mjs
node supabase/tests/local-preflight/43-automation-resource-confirm-jwt.mjs
```

The source-check reads only two historical DDL fragments and hashes the generated
bridge; it never starts Docker or executes SQL. The actual setup requires the
fixed Desktop executable, local named pipe, running exact project/container and
DB55452, refuses daemon/argument overrides, uses SQL stdin/ON_ERROR_STOP and
timeouts, and applies the same bridge twice in transactions. It never reads keys,
uses HTTP, changes old seeds, replays whole historical migrations or supplies RPC
standins. New voucher_rules uses the actual full historical small DDL and actual
after_rating min_rating CHECK, without producer/cron/policy/backfill replay.

Before the SQL gates, copy only the reviewed root migrations
`20261005145913_whatsapp_automation_acceptance_repair.sql` and
`20261005170415_whatsapp_automation_resource_post_confirm.sql` into the prepared
local runtime. Compare exact SHA256. The own-runtime CLI dry-run must match the
reviewed pending list (these two, or the resource migration alone if acceptance
was already applied); no unrelated delta may proceed. Use the existing guarded
`supabase db push --local --workdir <workspace-local>` only after that verification.
Do not reset, include full history, use root/linked project or run production.

Run SQL41 by stdin with `-X -v ON_ERROR_STOP=1` in the same validated container;
it ends in ROLLBACK and restores original flag absence/value transactionally.
Run `42-automation-resource-confirm-concurrency.sh` through Bash with no arguments.
Its own fixed guards reject alternate daemons/containers, observe actual blocking
PIDs and collect both native session exits before cleanup. It crosses customer
lease, resource-relation TTL, cost-parent validity and template freshness waits,
and verifies a current source committed after the parent wait is freshly read.
Job NOWAIT controls establish customer/cost waits before job acquisition. Confirm
must remain readonly, with no fence/claim renewal, resource row lock or provider
POST. It restores the exact original dispatch flag row, including absence/JSON,
using psql's literal quoting; local fixture cleanup first uses actual privacy
erasure to remove its reserved slot. Raw session outputs stay in SDD scratch.

Script43 must be reviewed before execution. Only after the own-stack guards does
it read generated local keys into memory. Real GoTrue sessions cover anon, owner,
gerente, operador, platform admin without membership, foreign member and outsider;
all are denied the service-only public six-argument RPC. The installed SDK and
actual PostgREST projections cover strict closed results, time/timestamptz/null
equality, unknown operational customer, invalid schema, wrong fence, current
source drift and readonly job, plus private7 ACL/nonexposure. No key/password/
token/raw response/error is printed, redirects and remote origins are refused,
users/resources and exact original flag row are cleaned even after a failure.

Bridge exceptions are deliberate: new units.slug/timezone, reservation date/time/
source/party_size/reservation_code, waitlist.party_size/created_at, voucher code/
discount_percent/issued_at/created_at/expires_at stay nullable while production
DDL marks them NOT NULL. New nullable fields already nullable in production are
payment_status, satisfaction_rating, waitlist.code/seated_at and vouchers.rule_id.
ADD happens without defaults first; appropriate timezone/source/created/issued
defaults affect future inserts only. No business fact or timestamp is backfilled.
All41–43 seeds supply their real fields explicitly; NULL/missing mandatory current
facts refuse, and an expected NULL in required domain returns snapshot_invalid.

Inherited25 deviations remain: confirmed reservation default without status CHECK,
customer.org/reservation.unit CASCADE where historical production uses RESTRICT,
nullable waitlist.customer_name and missing defaults on several old UUID keys.
Existing customer.name is NOT NULL in this fixture; current-real-NULL name parity
is not claimed (runtime capture/equality tests and SQL expected NULL difference are
separate). Customer normalization and waitlist seated_at timestamp triggers are
not imported by41: seeds explicitly supply phone and seated_at. RLS, full NN/FK/
trigger/history/Advisor parity are outside this bridge. Existing data, old status/
defaults/FKs, unknown indexes and35–40 fixtures are not rewritten to force parity.
Added checks/unique keys/new rule FK reject bad existing rows/duplicates/orphans;
their catalog checks and two-pass idempotence require actual SQL execution.

SQL41 covers six real kinds, every captured field drift, closed expected schema,
DDD55, typed dates/time/timestamps, setting absence versus JSONnull, raw-null
unit/customer assertions, lowercase IANA positives/invalid negative, and current
start/day/benefit expiry with matching facts. It compares old public5/private6
positive/negative/invalid-flag ordering and new private7/public6 ACLs; superuser
catalog checks do not replace real JWT43. Its positive reminder fixture explicitly
refuses a BRT run at or after23:50 to avoid silently crossing the fixture's day.

Required local verification:35/36/JWT37, setup38/SQL38/race39/JWT40 regressions, setup41
two passes, SQL41/race42/JWT43, exact migration reapplication/body/ACL, and the
reviewed MAIN109 old-body RED rollback followed by current-body GREEN. Known
36/37 flag-cleanup debt belongs to Task15; scratch wrapper protection does not
permanently repair those scripts. Retain all
native exits. Source/syntax/lint/Vitest/Deno results are not these DB gates.

The new VOLATILE private seven-argument core is the single authority implementation;
the old six-argument boolean wrapper delegates with SQL NULL, leaving old public5
interfaces unchanged. Final time is sampled after all relation reads/waits, then
ownership/lease negatives precede legacy malformed-flag errors. Authority expiring
during reads is conservatively refused without renewal. Snapshot assertions are
transient and equality-only; no PII/pin/snapshot store was added. The last awaited
RPC closes the observed async resource window, but ordinary resource writers have
no shared row lock: SQL read/commit to external POST remains a concurrency window.

## Task10 — original reservation producers and delegated outbox (44–47)

Run only after Task9c 35–43 is verified on the existing owned local runtime.
Task10 adds no cron and no backfill. Confirmation, reminder and survey keep their
original facts/selectors; existing automation ledgers win before activation reads.
Sticky adoption with activation OFF stays managed and cannot call legacy send.
The enqueue-only internal endpoint accepts exactly action/kind/resource_id/unit_id/
outbox_id for confirmation. It records/observes the intent without claiming,
preparing, sending, repairing acceptance or sending email.

The actual worker forwards its outbox id. An initial SQL token winner may enqueue,
pin the job before dispatch, and perform the existing independent email work.
An existing ledger with an unclaimed initial opportunity permits email only.
Later polls consume the SQL five-key DTO without dispatch/email or attempt growth.
The original token survives polling/recovery; it is invocation authority, not a
lease or delivery proof. A token-only crash before enqueue can omit the initial
email, and repeating plain internal calls can repeat email as in the baseline.
This is not an exactly-once email guarantee. Plain managed/dependency calls are
email-only; supported scheduled resend handles an existing job only.

The migration is `20261006003631_whatsapp_outbox_automation_delegation.sql`.
Stage it into the owned runtime only after source review and exact hash comparison;
inspect the local CLI dry-run and apply only the reviewed pending migration with
the existing guarded `supabase db push --local --workdir <workspace-local>`.
No root/linked/production/reset/full-history command belongs to these gates.
Bootstrap44 must precede it: literal legacy028 outbox DDL, real confirmation trigger
and helpers, exact085/106 ACL, catalog drift checks, no Auth stub or old fact repair.
Inherited41 reservations.source remains nullable with its existing default/check.
Reapply44 and the new migration and compare catalogs/ACL; a second run is not
permission to overwrite drift. The two markers are nullable UUIDs, without FK.

45 executes SQL controls inside ROLLBACK: thirteen stored states and exact DTO,
SQL60 pending schedule without attempt growth, current terminal proof, original
owner/wrong-token controls, no-job acceptance proof, private typed twelve-field
one-use permits, rollback/forgery/transaction mismatch, managed SDK CAS time,
never-adopted dependency defer, legacy helpers and operational table/RPC ACL.
Direct role changes here are SQL ACL controls, not JWT proof.

46 uses genuinely independent PostgreSQL sessions and observed blocking PIDs:
initial winner/loser, job SHARE before outbox lock, recovery while job is locked,
original finish waiting for recovery, SKIP LOCKED progress and clamp0..20.
Its owner-only fixture ages rows through exact typed permits; this seeds age,
not service authority or a second recovery implementation. It drains both own
sessions before cleanup and preserves any native failure. Recovery reads only
outbox, uses SQL two-minute age, and never grants a new initial token.

47 uses real local GoTrue sessions, PostgREST and the installed SDK. It compares
identical table42501 responses for matching/foreign/missing/forged resources for
anon, owner, gerente, operador, platform admin without membership, foreign member
and outsider, plus genuine service guard positives/negatives and closed DTOs.
The outbox table explicitly revokes all four roles, granting service only SELECT,
INSERT, UPDATE and DELETE; FORCE RLS/no policies alone does not prevent a definer
BEFORE INSERT trigger from becoming a scope oracle.

Review46/47 before execution. Both reject arguments and daemon overrides and pin
the Docker executable, exact `npipe:////./pipe/dockerDesktopLinuxEngine`, project
`moralles-templates-20261003`, running exact container and database port55452.
47 additionally pins `http://127.0.0.1:55451`, rejects redirects/remote origins and
reads local generated keys only after guards; keys/tokens are never printed.
Both clean only their fixtures and restore the exact original flag absence,
JSON null or SQL NULL through explicit typed fields, never populate_recordset.
No provider is contacted. Node/Bash syntax, Vitest, lint and cached Deno checks
are offline source validation and do not establish any SQL/JWT/race result.

### Task11 — existing waitlist producers and atomic scheduled voucher issuer (48–51)

Only MAIN executes this package after the literal14 source freeze and review.
`48-waitlist-voucher-testsetup.mjs --source-check` is offline extraction only.
Without that argument, 48 pins the exact Docker executable, Linux npipe,
`moralles-templates-20261003` running container and DB55452. It requires bridge41,
adds only nullable `customers.birthday date` if absent, and installs the exact
`get_waitlist_for_feedback(date,uuid)` body/config/ACL from real048 if absent.
Existing shape/body/ACL drift refuses. It applies twice and compares the entire
inherited column/index/constraint/function/ACL snapshots and legacy NULL counts.
No UUID default repair, old25/35–40 retrofit, historical migration replay,
expire_vouchers stand-in, auth stub, cron, pg_net or production NN/RLS claim.

Apply the reviewed `20261009003452_whatsapp_scheduled_voucher_issuer.sql` only via
`supabase db push --local` in the controller-owned project. Repeat the authorized
idempotence gate and compare installed body/config/ACL before executing 49–51.

49 is transactional SQL with complete owned seeds and final ROLLBACK. It checks
the eleven stored fields, actual fresh UUID/fact/BRT expiry, same ledger and exact
168-hour deadline, both unknown23505 conflicts, typed seven-key assertions,
actual rule/customer/unit/org/adoption/day negatives, malformed configuration,
AFTER-job errors including23505 rolling back both artifacts, bound/paused and
preconfiguration outcomes, and real048 feedback selection. Arithmetic vectors
execute expressions extracted from the installed issuer in three session zones;
the Request tests exercise the unchanged TypeScript helper separately. Neither
vector test substitutes the SQL clock nor claims historical eligibility is
serializable. The actual current issuer execution is checked separately.

50 is Bash with independent native psql sessions. It requires observed blocking
PIDs for competing issue, global code, customer clock wait, erasure before/after
issuance, rule update/delete and enqueue configuration. It checks the early locks
with independent NOWAIT probes and preserves both native exits and raw sessions.
The initial issue instant must follow an observed customer wait; the configuration
wait occurs after that instant and before the final day comparison. Unknown
conflicts return zero rows, never reread/reissue an old winner. Response omission
preserves the committed pair but grants no producer recovery by code/day.

51 uses real GoTrue sessions, PostgREST and installed SDK against API55451 only.
Anon, owner/gerente/operador, platform admin without membership, foreign member
and outsider all receive the same EXECUTE42501 before matching/foreign/missing
resource variants. Service has positive and negative issuer controls, exact DTO
and persisted fields, and zero-row conflict behavior. Private schema stays
unexposed. Generated local keys are read in memory only after runtime guards;
redirects/nonlocal URLs are refused. 50/51 remove only owned fixtures and restore
exact flag absence/SQL NULL/JSON null. No provider endpoint is contacted.

The physical BRT midnight method remains optional corroboration: only if reviewed
scripts and seeds are ready near the actual boundary, MAIN may use the adjudicated
two observed waits bounded to35s lock/45s statement; never wait until tomorrow or
replace a clock. Same-day waits and source-order controls do not claim a physical
crossing. Final check→physical commit and commit→POST remain separate boundaries.
The existing dispatcher owns final resource/consent/expiry/cost checks and retries.
Business eligibility remains the existing producer's read-time selection. Suppressed
birthday/giftback benefits remain voucher-only, suspended frequency remains skipped,
and never-adopted/after_rating/manual behavior is preserved. No backlog or replay
authority is introduced.

### Task12 — durable receipts and bounded worker (52–55)

ROOT runs 52 only after the established 25/41/48 schema bridge; it verifies
dependencies and persisted quarantine, then persistently adds only the historical
nullable-text `whatsapp_channels.external_instance_id` column (MAIN133; source
20260817170753:46). It asserts type, nullability, no default and retained RLS/FORCE
RLS; reapplication is harmless. All other prerequisites, including the real Vault
writer/revision trigger, are assertions. This disposable bridge does not establish
full production schema parity or replay historical migrations.
Apply the CLI-created 20261009135808 migration using the existing local CLI flow,
quarantine both exact worker schedules again, then run 53, 54 and 55 sequentially.
No Edge worker may be running; flag OFF alone is insufficient for maintenance.

53 rolls back SQL fixtures and checks admission, allocation, repair, retention and
authorized projection. 54 uses independent PostgreSQL sessions, observed blockers
and native outcomes; raw logs survive cleanup. SKIP LOCKED controls prove fast
retention/selection, not a mandatory wait. Unsupported isolation controls include
eligible old rows and require exact 0A000 before effects. Same-day waits prove
post-lock clocks, not physical midnight. 55 uses real loopback GoTrue/PostgREST/SDK
with all membership roles, platform admin, foreign/outsider, anon and service JWTs;
only ROOT may read the generated local keys in memory. No provider is contacted.

Focused Request tests use actual entrypoints and internal dispatcher hops with
synthetic I/O. They do not replace 52–55, actual ACL inspection, migration reapply,
cron restoration or the independent review. Preserve each native log and report
unexecuted gates explicitly; full repository suites remain Task15.


### Task13 — authenticated template management (56–59)

ROOT runs 56 only on its previously approved local 25/41/48/52 bridge and Task12
migrations. It is assertions only: no history replay, Auth replacement, policies
or schema repair. The actual CLI-created migration is
20261009153435_whatsapp_template_management.sql. Apply with the established local
CLI flow, inspect actual ACL/catalog drift, reapply, then run 57–59 sequentially.
Before any fixture, quarantine both worker schedule names, verify no Edge runtime,
HTTP queue or in-flight worker, and preserve the exact prior flags/frequency/Auth
baseline. Flags OFF alone do not quarantine maintenance.

57 is a transaction with rollback: nine exact authenticated ACLs, real SQL actors,
selected consent origins/revisions/absence/denial, independent grants, original
intent preservation, exact typed permits, durable zero-POST evidence, one prepare
and exclusive stop under provider drift. It preserves the actual post/receipt
predecessors; no trigger or policy is disabled to obtain a positive result.

58 uses independent local PostgreSQL sessions and records actual lock waits plus
native outcomes under application_name management58_<case>_holder|waiter. It
covers initialization/revalidation versus prepare, consent serialization, secret
rotation, unhealthy stop, TEXT bootstrap, original TTL, resource reassignment,
soft erasure, cost expiry and catalog correction/claim/one-use prepare. The sync
case requests the later of two eligible bindings in the same account and proves
that the original RPC chooses the earlier one, then refuses a selected-channel
revision change observed while waiting. Temporary catalog flags are changed and
restored in the same transaction. Raw observed-session logs survive cleanup.

59 is an executable ROOT-only genuine GoTrue/PostgREST/SDK gate; invoke Node with
no stdin or arguments. Before reading the fixed local-status file once into
memory, it verifies the local Docker pipe, exact project/container, API55451,
DB55452, local config, quarantine and unauthenticated local GoTrue health. Its
fetch allowlist permits only local Auth/REST and rejects redirects. No provider
transport, worker, server or activation is involved. It tests all roles including
admin without membership, direct-table/private-schema denial, actual individual
consent, correction using real zero-POST proof, stop through provider drift and
the import-safe production Request factory using the original genuine JWT.

Fixtures use Task57/Task58/Task59 names, random owned IDs and only
 task59-<role>-<uuid>@example.invalid Auth emails. Cleanup removes audits only for
owned actors before removing parents (audit org/unit FKs SET NULL), conversations
for owned units before organization cascade, own notifications, and only created
Auth users. 59 captures/restores the exact prior global frequency, including on
failure. Never delete preexisting Auth users, audits, Vault names or unrelated
organizations. ROOT independently confirms preservation and restores only its
original cron after the entire package passes.

Focused Request/core/ACL tests, tsc -b, changed-file lint, cached real Deno check,
node --check and bash -n are author-native checks. They do not claim SQL/JWT/race
execution, migration reapplication or independent review; those remain ROOT gates.

### Task16 — pending correlated receipt retention (60)

ROOT runs 60 only on the established disposable local 25/41/48/52 bridge and
Task12/Task13 migrations, after verifying exact worker cron quarantine, no Edge
runtime and no queued/in-flight HTTP work. Preserve unrelated data and the exact
prior schedules; flags OFF alone do not stop maintenance. No provider is called.

First run `60-automation-pending-receipt-retention.sql` against the predecessor
purge function from 20261009135808: the expected RED is
`FAIL60 old pending correlated conflict receipt survives unchanged`. The file
uses ON_ERROR_STOP and a transaction, so a failed session must be closed/rolled
back before proceeding. Do not disable triggers/policies or alter timestamps in
unrelated rows. Apply the CLI-created additive migration
`20261009220823_whatsapp_automation_pending_receipt_retention.sql` through the
reviewed local `supabase db push` flow, then run 60 again for GREEN. Capture native
logs, inspect catalog/ACL before and after reapplication, and rerun 53 plus the
existing ACL gate31. Restore only the exact original schedules after all gates
and fixture cleanup succeed. This gate does not authorize a production migration.

60 rolls back every fixture. It creates a real notification natural-key conflict,
records acceptance through real RPCs and uses the recorder for a fresh control.
Historical receipts are explicitly synthetic INSERT preconditions, with scope
triggers enabled: received_at is immutable, and the recorder always observes the
current clock. It proves retained receipts remain repairable with observation/native
timestamps and one posting attempt. Reconciled jobs retain later pending evidence;
processed/unmatched evidence expires, fresh observations survive, and eligibility
filtering precedes the bounded receipt limit. Other unit/provider fixtures use
valid corresponding channels because the real scope trigger requires those pairs.
Native service execution, public/client denial and private authority ACL assertions
remain part of the SQL gate. ROOT separately checks unchanged catalog ACLs.

No new concurrency harness is added: this correction introduces only nonlocking
job existence reads in the receipt candidate/final-delete predicates and preserves
the existing parent → job → receipt lock order, READ COMMITTED guard and SKIP LOCKED
budgets. Gate54 documents the preexisting admission/purge ordering tests. Gate60
does not claim to exercise concurrent sessions; any further race gate must use
observed barriers/lock waits and owned IDs rather than arbitrary sleeps.

### Datafy parceiro — autoridade final e concorrência (62/63)

Após o bootstrap 00/00a/61a e a migration 20261014120000, aplicar 62a e 63a
antes da migration 20261014170540. Este é um harness PostgreSQL descartável,
não um ambiente Supabase/PostgREST. A migration usa `LOCK TABLE` e contém seu
próprio `BEGIN`/`COMMIT`: executar com `psql -X -v ON_ERROR_STOP=1`, sem `-1`,
inclusive na reaplicação, para não mascarar a ausência da transação no arquivo.
Aplicação real continua exclusivamente pelo fluxo revisado de `supabase db push`.

`62-datafy-subscription-claim.sql` cobre 14 grupos de lease, identidade,
finisher e recuperação. `63-datafy-final-authority.sql` cobre primeira
configuração, assinatura obrigatória do self-service, autorização final com
TTL/fence/grant, ausência definitiva, WABA compartilhada e ACL efetiva; inclui
controles positivos que retiram guardas dentro de subtransações revertidas.
Ambos terminam em rollback. Reexecutar também os 31 casos do 61.

`node supabase/tests/local-preflight/63b-datafy-concurrency.mjs` usa somente
`127.0.0.1:55463/task7_datafy`, usuário postgres, e aceita o caminho do psql
como primeiro argumento. Primeiro aplica a migration crua duas vezes, sem
transação externa. Duas sessões reais observam B esperando em Lock antes
de liberar o commit de A: canal/canal entre organizações, duas units da mesma
organização e template/canal nas duas direções. Também verifica rollback do
backfill contraditório; remove apenas seus IDs sintéticos ao terminar. Não
faz chamadas à Datafy e não demonstra atomicidade distribuída com o provider.

### Alertas operacionais externos (64)

Em cluster PostgreSQL descartável vazio, sem pg_net/pg_cron, rode:

```powershell
& 'C:/Program Files/PostgreSQL/18/bin/psql.exe' -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 55464 -U postgres -d postgres -f supabase/tests/local-preflight/64a-whatsapp-ops-bootstrap.sql -f supabase/migrations/20261015171115_whatsapp_ops_alert_observation.sql -f supabase/migrations/20261015171115_whatsapp_ops_alert_observation.sql -f supabase/tests/local-preflight/64-whatsapp-ops-alerts.sql
```

O bootstrap contém somente tabelas/roles mínimas; não aplique em banco do projeto.
A repetição verifica idempotência da migration. O teste reverte fixtures e prova
cobertura de todas unidades, filtro de tenant, snapshot de contagem/max timestamp,
watermark estrito, relógio SQL e ACL service-only. Não prova RLS/PostgREST ou
entrega ao endpoint externo; esses transportes usam fakes nos testes runtime.
Encerre o cluster ao terminar. Em produção a migration segue somente `supabase db push`.

### Datafy — migração de loja em produção (65)

Migration `20261016182000_datafy_migration_grant.sql` (spec
`2026-10-16-datafy-migracao-loja-em-producao-design.md` §5.1–§5.3): liberação
de migração presa pelo servidor ao binding de outro provider, autoridade
`assert_datafy_first_configuration` que a aceita e finalizador que só pede
intenção e ativa na primeira configuração — com liberação de migração ou com
binding de outro provider (inclusive no vínculo administrativo sem liberação),
a ativação fica retida para o `begin_switch`. A emenda de corte offline também
trata o legado `is_active NULL` desconectado como candidato preso, exige grant
vigente sob lock antes de intenção/callback e retém o finalizador administrativo.
O 65 mede ausência, grant pendente/consumido/revogado, intenção antiga e dois
controles positivos novos; a corrida entre sessões deriva do `FOR SHARE` com
rechecagem do predicado, sem teste concorrente próprio neste pré-voo.
O segundo estado não conectado medido no 65 é `error`: o `00-bootstrap` mínimo
não inclui `provider_error` no CHECK, embora o schema de produção inclua. O
fallback da autoridade não filtra status em nenhum dos dois schemas.
**Mesmo banco do 62/63**, em cluster PostgreSQL
descartável próprio, somente loopback, sem `pg_cron`/`pg_net`. Medido no
PostgreSQL 18.6 do instalador oficial, `initdb -A trust`, porta `55465`.

O `65a` **roda ANTES da migration nova** e recusa rodar depois: ele grava em
`t_snap065` o `proacl` das duas funções que a migration substitui por
`create or replace`, e o M9 compara com o de depois. Gravado depois, o snapshot
compararia a ACL consigo mesma. A migration tem `BEGIN`/`COMMIT` próprios:
aplicar crua, com `-X -v ON_ERROR_STOP=1`, **sem `-1`**, inclusive na
reaplicação. **Nunca reaplique a `20261014170540` depois da nova**: ela repõe
por `create or replace` os corpos antigos da autoridade e do finalizador.

```bash
export PGCLIENTENCODING=UTF8          # obrigatório; ver a nota na seção "Rodar"
PG="/c/Program Files/PostgreSQL/18/bin"
PORT=55465
"$PG/initdb.exe" -A trust -U postgres -E UTF8 --no-locale -D /tmp/pg65
"$PG/pg_ctl.exe" -D /tmp/pg65 -l /tmp/pg65.log -o "-p $PORT -c listen_addresses=127.0.0.1" -w start
"$PG/createdb.exe" -h 127.0.0.1 -p "$PORT" -U postgres datafy65
P() { "$PG/psql.exe" -X -h 127.0.0.1 -p "$PORT" -U postgres -d datafy65 -v ON_ERROR_STOP=1 "$@"; }
H=supabase/tests/local-preflight; M=supabase/migrations

P -f $H/00-bootstrap.sql
P -f $H/00a-whatsapp-legacy-seed.sql
P -f $H/61a-datafy-partner-bootstrap.sql
P -f $M/20261014120000_datafy_partner_onboarding.sql
P -f $H/62a-datafy-subscription-bootstrap.sql
P -f $H/63a-datafy-final-bootstrap.sql
P -f $M/20261014170540_datafy_existing_subscription_claim.sql
P -f $H/65a-datafy-migration-bootstrap.sql

# ANTES da migration, o 65 tem de FALHAR pela guarda do topo (coluna e trigger
# ausentes). É o RED: rodado antes, as recusas de M4/M8 passariam POR ACIDENTE.
P -f $H/65-datafy-migration-grant.sql            # esperado: ERROR

P -f $M/20261016182000_datafy_migration_grant.sql
P -f $H/65-datafy-migration-grant.sql            # M10 PENDENTE + M1..M9, M11..M18 + CTRL-a..g OK
P -f $M/20261016182000_datafy_migration_grant.sql
P -f $M/20261016182000_datafy_migration_grant.sql
P -f $H/65-datafy-migration-grant.sql            # M10 OK + M1..M9, M11..M18 + CTRL-a..g OK

# Regressão: 62 e 63 continuam verdes com a migration nova (o 63 cobre a
# primeira configuração e a recusa de outro provider com liberação comum).
P -f $H/62-datafy-subscription-claim.sql
P -f $H/63-datafy-final-authority.sql

"$PG/pg_ctl.exe" -D /tmp/pg65 -m fast stop && rm -rf /tmp/pg65
```

A 1a passada sadia do `65` imprime `M10 PENDENTE` e 24 `NOTICE` com `OK`
(M1..M9, M11..M18, CTRL-a..g); a 2a, depois da reaplicação dupla, imprime
25 (com `M10 OK`). Tudo termina em rollback, sem linha residual. Erro em qualquer caso
aborta o arquivo sob `ON_ERROR_STOP`.

**O 61 também roda neste banco, mas o C14 dele compara catálogo.** O C14 grava a
assinatura na primeira passada e compara nas seguintes; a migration nova
acrescenta coluna e trigger à tabela de liberações, então o 61 rodado contra
uma assinatura gravada ANTES dela reporta `C14 FALHOU` com os outros 30 casos
verdes — a mudança intencional de schema, como já acontece com a
`20261014170540`. Para medir a idempotência da migration nova pelo 61, grave a
assinatura no schema final e reaplique a nova duas vezes:

```bash
P -c "delete from t_snap061 where k='assinatura';"
P -f $H/61-datafy-partner-onboarding.sql            # C14 PENDENTE, 30 OK
P -f $M/20261016182000_datafy_migration_grant.sql
P -f $M/20261016182000_datafy_migration_grant.sql
P -f $H/61-datafy-partner-onboarding.sql            # 31 OK
```

| caso | o que mede |
|---|---|
| `M1` | pin forjado (aleatório, NULL, id de canal de outra unidade e pelo papel real `service_role`) sobrescrito pelo id do binding; legado NULL+connected é binding (sem binding, ver M14) |
| `M2` | sem canal, binding datafy, só canal `is_active=false` e datafy ativo à frente de legado UazAPI → `replaces_channel_id` NULL (mesma ordem de binding da autoridade) |
| `M3` | UPDATE que troca ou apaga o pin → 23514; UPDATE que não muda e revogação passam e preservam o pin |
| `M4` | autoridade passa com liberação presa ao binding, ativa ou consumida pelo canal datafy; recusa sem liberação, revogada, com binding trocado e consumida por canal não-datafy |
| `M5` | `authorize_datafy_mutation` autoriza o subscribe; o finalizador devolve `finalized`, consome, conclui o onboarding e não grava intenção, evento nem ativação, mesmo com eco e `connected`; a UazAPI segue ativa |
| `M6` | corte por intenção + ativação: UazAPI `false`, datafy `true`, um único ativo, evento `activated` com o anterior |
| `M7` | reversão para a UazAPI com um único ativo; a liberação segue autorizando novo corte; com a autoridade Datafy sabotada para recusar tudo, a reversão passa igual |
| `M8` | liberação comum (criada sem binding, pin NULL) com binding UazAPI posterior: autoridade, autorização e finalizador recusam, sem consumir nem ativar |
| `M9` | coluna `uuid` nula sem FK, trigger ordenado depois do guard com `BEFORE INSERT OR UPDATE OF replaces_channel_id`, três funções `SECURITY DEFINER` com `search_path` vazio, trigger function sem EXECUTE para PUBLIC/anon/authenticated/service_role, autoridade fechada, finalizador só `service_role`, e ACL das duas substituídas idêntica à do snapshot do `65a` |
| `M10` | idempotência através de execuções: assinatura de catálogo (colunas, comentário, constraints, triggers, corpo e ACL das três funções) gravada na 1a passada e comparada depois da reaplicação dupla |
| `M11` | vínculo administrativo (`configure_webhook`, `p_grant_id` nulo) em canal datafy que já consumiu a liberação de migração, com UazAPI ativa: `finalized`, datafy inativa sem intenção nem evento, UazAPI segue ativa |
| `M12` | o mesmo vínculo administrativo sem liberação de migração: recusa com `datafy_migration_not_supported`, sem intenção, sem ativação, UazAPI intacta |
| `M13` | liberação de migração com o binding UazAPI removido entre a autorização e o finalizador: consome sem intenção nem ativação (a liberação de migração nunca ativa sozinha) |
| `M14` | legado UazAPI `is_active` NULL desconectado (QR vencido, sem binding no instante): a liberação o prende; o finalizador com ela devolve `finalized` sem intenção, datafy inativa mesmo com eco |
| `M15` | o mesmo legado reconecta: volta a ser o binding, a autoridade passa pelo pin e o `begin_switch` troca para a datafy |
| `M16` | unidade só com canal de outro provider `is_active=false` (desconectado ou conectado) → pin NULL; `false` nunca conta |
| `CTRL-a` | trigger sem o trecho `-- <pin>`: o pin forjado sobrevive (M1 vermelho); restore de corpo e ACL conferido |
| `CTRL-b` | trecho `-- <ativacao-retida>` trocado pelo bloco da `20261014170540` (ativação incondicional): com eco, a datafy ativa sozinha e a UazAPI cai pelo onboarding (M5 vermelho) e pelo vínculo administrativo (M11 vermelho); restore conferido |
| `CTRL-c` | autoridade ignorando `revoked_at`: a liberação revogada passa (M4 vermelho); restore conferido e M4 verde de novo |
| `CTRL-d` | só a checagem de binding, sem a condição da liberação de migração: o M5 segue retido, mas o M13 ativa — por isso as duas condições ficam; restore conferido |
| `CTRL-e` | trigger sem o trecho `-- <fallback-legado>`: com o legado fora do ar a liberação nasce comum (pin NULL) e o finalizador ativa a datafy no eco (M14 vermelho); restore conferido |

**O que ele NÃO prova:** RLS e exposição PostgREST (o `postgres` local é
superusuário; a metade com banco real é do `scripts/audit-function-acl.ts`),
o `rolbypassrls` do `postgres` de produção, corrida com duas sessões (os locks
unidade → canais são os mesmos das autoridades medidas no 63b), o caminho
TypeScript de `manage-channels`/`datafy-onboarding-actions.ts` e qualquer
chamada à Datafy, Meta ou UazAPI.

### Templates mesa pronta e cancelamento (66)

Migration `20261017120000_whatsapp_templates_table_ready_cancellation.sql`
(plano `2026-10-16-datafy-migracao-loja-em-producao.md`, Fase 2): catálogo
oficial de 9 modelos (`fila_mesa_pronta_v1`, `res_cancelada_v1`) e kinds
`cancellation`/`waitlist_table_ready` no ledger de automação — CHECKs, `CASE`
kind→template, elegibilidade da autoridade final, reparação do aceite, motivo
`reservation_not_cancelled` e listas de ids do provisionamento.

**Runtime:** o PostgreSQL standalone não serve (o `25` exige `supabase_vault`).
Use um contêiner **descartável e próprio**
`public.ecr.aws/supabase/postgres:17.11.0.004`, nome `margin-phase2-tpl-pg`,
somente `127.0.0.1:55467`, usuário `supabase_admin`. Nunca toque contêineres de
outros projetos e remova o próprio ao fim. O `psql` é o cliente 18 do
instalador oficial, sempre `-X -v ON_ERROR_STOP=1` e **nunca `-1`** (a migration
tem `BEGIN`/`COMMIT` próprios).

**Pontes 41/48/38 sem o caminho Docker dos setups.** Os testsetups `41`, `48` e
`38` exigem o stack CLI `moralles-templates-20261003` (pipe, label e porta
55452) antes de enviar SQL, e essas guardas **não** são contornadas nem
falsificadas aqui. Do script só se usa o SQL que ele monta: o helper
`66-extract-bridge.mjs`, versionado aqui, lê o arquivo do setup até um marcador de corte (o
ramo `--source-check`, que precede todo uso do Docker), remove a linha
`import { resolveLocalDocker } …` e a chamada `const docker = resolveLocalDocker();`,
troca `import.meta.url` pela URL absoluta do arquivo (as migrations históricas
continuam lidas pelos caminhos relativos do próprio setup), avalia o resto como
módulo e grava a variável pedida. No `38`, o trecho entre o `--source-check` e
`const literal` (as checagens de daemon/contêiner) é cortado antes, e o corte
fica antes do laço de aplicação. Nenhum `run(...)` é chamado. O SQL extraído é
aplicado DUAS vezes, em transação, como o setup faria:

| ponte | arquivo | corte | variável | transação |
|---|---|---|---|---|
| 41 | `41-automation-resource-confirm-testsetup.mjs` | `if (process.argv.length === 3 && process.argv[2] === '--source-check')` | `schema` | `begin; set local lock_timeout='5s'; set local statement_timeout='20s'; … commit;` |
| 48 | `48-waitlist-voucher-testsetup.mjs` | `if(process.argv.length===3&&process.argv[2]==='--source-check')` | `schema` | idem |
| 38 | `38-automation-acceptance-testsetup.mjs` | `for (let pass = 1; pass <= 2; pass++)`, pulando do `--source-check` até `const literal` | `transaction` | já traz `begin`/`commit` |

Medido nesta fase: a extração repetida produz arquivos byte a byte iguais
(`cmp`) aos usados na cadeia. O `56` é só asserção (pede `current_database()=
'postgres'`, server ≥ 17 e a quarentena dos dois crons).

O `66a` **roda ANTES da migration nova** e recusa rodar depois: ele grava em
`t_snap066` oid, `proacl`, `prosecdef`, `proconfig`, `provolatile` e dono das
DEZ funções que a migration substitui por `create or replace`, mais a contagem
de overloads de cada nome; o T8 compara com o de depois. Gravado depois, o
snapshot compararia a função consigo mesma.

```bash
export PGCLIENTENCODING=UTF8
D="$LOCALAPPDATA/Programs/DockerDesktop/resources/bin/docker.exe"
PSQL="/c/Program Files/PostgreSQL/18/bin/psql.exe"
P() { PGPASSWORD=postgres "$PSQL" -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 55467 -U supabase_admin -d postgres "$@"; }
H=supabase/tests/local-preflight; M=supabase/migrations
B=<diretório scratch fora do repo>   # recebe bridge41.sql, bridge48.sql, setup38.sql

# Pontes (helper `66-extract-bridge.mjs` descrito acima: <arquivo> <corte> <variável> <saída> [pular-de pular-até])
node $H/66-extract-bridge.mjs $H/41-automation-resource-confirm-testsetup.mjs \
  "if (process.argv.length === 3 && process.argv[2] === '--source-check')" schema $B/bridge41.sql
node $H/66-extract-bridge.mjs $H/48-waitlist-voucher-testsetup.mjs \
  "if(process.argv.length===3&&process.argv[2]==='--source-check')" schema $B/bridge48.sql
node $H/66-extract-bridge.mjs $H/38-automation-acceptance-testsetup.mjs \
  "for (let pass = 1; pass <= 2; pass++)" transaction $B/setup38.sql \
  "if (process.argv.length === 3 && process.argv[2] === '--source-check')" "const literal"

"$D" rm -f margin-phase2-tpl-pg     # só o próprio
"$D" run -d --name margin-phase2-tpl-pg -e POSTGRES_PASSWORD=postgres \
  -p 127.0.0.1:55467:5432 public.ecr.aws/supabase/postgres:17.11.0.004
# esperar State.Health.Status=healthy e `P -c 'select 1'`

P -f $H/25-template-bootstrap.sql
for m in 20261003225857 20261004002728 20261004014032 20261004025039 20261004165825 20261004184738 20261005145913; do P -f $M/${m}_*.sql; done
for i in 1 2; do { echo "begin; set local lock_timeout='5s'; set local statement_timeout='20s';"; cat $B/bridge41.sql; echo "commit;"; } | P; done
P -f $M/20261005170415_whatsapp_automation_resource_post_confirm.sql
P -f $H/44-outbox-automation-bootstrap.sql
P -f $M/20261006003631_whatsapp_outbox_automation_delegation.sql
for i in 1 2; do { echo "begin; set local lock_timeout='5s'; set local statement_timeout='20s';"; cat $B/bridge48.sql; echo "commit;"; } | P; done
P -f $M/20261009003452_whatsapp_scheduled_voucher_issuer.sql
P -f $M/20261009135808_whatsapp_automation_worker_cron.sql
for i in 1 2; do P -f $B/setup38.sql; done
P -c "select cron.unschedule(jobid) from cron.job where jobname in('whatsapp-automation-worker','whatsapp-template-workers')"
P -f $H/52-automation-receipts-bootstrap.sql          # GREEN52
P -f $H/56-template-management-bootstrap.sql          # GREEN56
P -f $M/20261009153435_whatsapp_template_management.sql
P -f $M/20261009180617_whatsapp_template_binding_business_refusal.sql
P -f $M/20261009220823_whatsapp_automation_pending_receipt_retention.sql

P -f $H/66a-templates-table-ready-bootstrap.sql       # 10 fn_antes + 10 overloads

# ANTES da migration, o 66 tem de FALHAR pela guarda do topo. É o RED: rodado
# antes, as recusas de T1/T3/T4 passariam POR ACIDENTE.
P -f $H/66-templates-table-ready-cancellation.sql     # esperado: ERROR "66 exige a migration 20261017120000 aplicada ..."

P -f $M/20261017120000_whatsapp_templates_table_ready_cancellation.sql
P -f $H/66a-templates-table-ready-bootstrap.sql       # esperado: ERROR "66a exige rodar ANTES ..."
P -f $H/66-templates-table-ready-cancellation.sql     # GREEN66, 171 checagens
P -f $M/20261017120000_whatsapp_templates_table_ready_cancellation.sql
P -f $M/20261017120000_whatsapp_templates_table_ready_cancellation.sql
P -f $H/66-templates-table-ready-cancellation.sql     # GREEN66 de novo (idempotência + T8)

"$D" rm -f margin-phase2-tpl-pg
```

Saída sadia: tabela por caso (`CTRL-a` 4, `CTRL-b` 4, `CTRL-c` 4, `T0` 6,
`T1` 20, `T1/T5` 1, `T2` 10, `T3` 13, `T4` 30, `T5` 18, `T6` 7, `T7` 8, `T8` 26,
`T9` 20), `checks66 = 171` e `GREEN66`. Tudo roda numa transação que termina em
`ROLLBACK` (inclusive as flags `whatsapp_automation_dispatch` e
`whatsapp_template_catalog`, ligadas só dentro dela); falha em qualquer caso
aborta sob `ON_ERROR_STOP` com `FAIL66 <rótulo>`. O arquivo recusa rodar entre
23:50 e 00:10 BRT (datas de amanhã/ontem).

| caso | o que mede |
|---|---|
| `T0` | quarentena de cron; bootstrap TEXT e grants datafy de catálogo/dispatch pelas RPCs reais; unidade sem canal com adoção sticky |
| `T1` | inserção direta (guarda real ligada) aceita os 8 kinds e o `initial_catalog_key` derivado passa no pin tuple, inclusive `res_cancelada_v1`/`fila_mesa_pronta_v1`; kind desconhecido → `23514:whatsapp_automation_jobs_kind_check`; `cancellation`+fila e mesa pronta+reserva → `…_kind_resource_check`; logical_id desconhecido → `…logical_id_check`; os 9 ids semeiam |
| `T2` | `enqueue_whatsapp_automation`: bound TEXT, preconfiguração sem canal (`channel_unconfigured`) e sem template (`template_unconfigured`) e datafy apontando o `whatsapp_remote_templates` do id novo; logical_id divergente ou recurso trocado → 22023; dedupe |
| `T3` | autoridade final de `cancellation`: cancelada futura passa mesmo com `pending_payment`; reserva `confirmed`, snapshot `confirmed` sobre cancelada → `snapshot_invalid`; cancelada passada → `resource_changed` |
| `T4` | mesa pronta: `waiting`, `notified` e cliente nulo passam; `seated`, `cancelled` e `seated_at` preenchido → `snapshot_invalid` |
| `T5` | conta datafy com os 9 templates; para cada id novo: prepare → `confirm_whatsapp_template_post` → recusa local real → prova zero-POST → `revalidate_whatsapp_template_job` (admin) → prepare corrigido |
| `T6` | reparação do aceite: mesa pronta sem cliente → `skipped_no_customer` + `notifications_sent` correlacionada; cancelamento com cliente → `recorded` + histórico com `kind` |
| `T7` | `block_whatsapp_automation_preflight` aceita `reservation_not_cancelled` (grafia errada segue 22023); o painel mostra o motivo, sem `unknown_reason`; a revalidação de pinos não o corrige, e corrige o comparador `reservation_past` |
| `T8` | as 10 funções com oid/ACL/`prosecdef`/`proconfig`/`provolatile`/dono iguais ao `66a`; contagem de overloads igual; trigger function fechada a PUBLIC/anon/authenticated/service_role; exatamente uma CHECK por localizador |
| `T9` | regressão: `confirmation` (passa, recusa cancelada, mantém checagem de pagamento), `waitlist_entered` (passa `waiting`, recusa `notified`) e o promocional `waitlist_feedback` (slot reservado, passa com consentimento, recusa sem revisão) |
| `CTRL-a` | baseline aceita semear `fila_mesa_pronta_v1`; CHECK de 7 ids (`NOT VALID`) recusa; restore da CHECK conferido |
| `CTRL-b` | `post_core` aceitando `confirmed` para `cancellation`: a recusa do T3 vira `{"allowed":true}`; restore de corpo, ACL e recusa |
| `CTRL-c` | mesa pronta aceitando `seated`: a recusa do T4 vira `{"allowed":true}`; restore de corpo, ACL e recusa |

**Regressão 53/57/60 neste contêiner:** não roda, e não por causa da migration.
O `auth.uid()`/`auth.role()` desta imagem lê só `request.jwt.claim.sub`/
`request.jwt.claim.role`; os três harnesses montam o ator apenas por
`request.jwt.claims` (formato do stack CLI em que foram medidos), então o 57
recusa `template_management_forbidden` no primeiro ator e o 53/60 recusam a
adoção (`automation_adoption_immutable`, guarda da `20261004014032`). O `66-templates-table-ready-cancellation.sql`
seta as três chaves. Os 53/57/60 continuam sendo gates do stack CLI.

**O que ele NÃO prova:** JWT genuíno/PostgREST e RLS de produção (atores são
claims numa sessão superusuária), corrida com duas sessões (a migration não
muda ordem de lock), os produtores TypeScript da Fase 3 e qualquer chamada à
Datafy ou à Meta.

### Exclusão de instância sem custo (66/67)

Continua o banco `fase6c` da sequência base, depois de reaplicar 104 e 105:

```bash
PG="$USERPROFILE/scoop/apps/postgresql/current/bin"
P() { "$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d fase6c -v ON_ERROR_STOP=1 "$@"; }
P -f supabase/migrations/20260801200200_089_whatsapp_instance_alerts.sql   # o DEL-1 cria um alerta de instância
P -f supabase/migrations/20261016180000_whatsapp_instance_delete_without_cost.sql
P -f supabase/migrations/20261016180000_whatsapp_instance_delete_without_cost.sql   # idempotência (DEL-7)
P -f supabase/tests/local-preflight/66-instance-delete.sql
"$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d fase6c -f supabase/tests/local-preflight/67-controles-instance-delete.sql
P -c "select ord, caso, veredito from t_res where ord between 301 and 318 order by ord;"
P -c "select count(*) from t_res where ord between 301 and 318;"   # esperado: 18
```

Linha ausente também é falha: um `DO` que aborta no meio não grava linha, e olhar só `veredito <> 'PASSOU'` não mostra ausência. A contagem tem de dar 18 (301–310, 313 e 316–318 do 66; 311, 312, 314 e 315 do 67 — os ordinais dos dois arquivos se intercalam).

O que NÃO prova: o caminho PostgREST/Edge Function (`delete_instance`) — esse é coberto pelo guardrail textual de `src/lib/whatsapp-instance-ef-write-guard.test.ts` e pelo teste da tela.

### audit_log: leitura de membro por lista (68)

Banco próprio, sequência do advisor até a 106 — é a única base com
`app_private.is_unit_member/is_org_member/is_platform_admin`, `unit_members`,
`platform_admins` e o `audit_log` de produção; o `fase6c` não tem `app_private`.
O `68` liga a RLS do `audit_log` e recria as duas policies no estado de produção
anterior à migration (a base não tem nenhuma), prova que a policy antiga VAZA
(guarda de RED: aborta se o membro não enxergar as 4 linhas de plataforma),
aplica a migration duas vezes por `\i` e mede os casos. Por isso roda **da raiz
do repo** e pode ser repetido no mesmo banco.

```bash
export PGCLIENTENCODING=UTF8
PG="$USERPROFILE/scoop/apps/postgresql/current/bin"
"$PG/dropdb.exe"   -h 127.0.0.1 -p 55432 -U postgres --if-exists aud67
"$PG/createdb.exe" -h 127.0.0.1 -p 55432 -U postgres aud67
P() { "$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d aud67 -v ON_ERROR_STOP=1 "$@"; }
P -f supabase/tests/local-preflight/00-bootstrap.sql
P -f supabase/tests/local-preflight/01-audit.sql
P -f supabase/tests/local-preflight/09a-advisor-bootstrap.sql
P -f supabase/migrations/20260910120000_106_advisor_private_rls_helpers.sql
P -f supabase/tests/local-preflight/68-audit-log-member-allowlist.sql
P -c "select ord, caso, veredito from t_res where ord between 321 and 331 order by ord;"
P -c "select count(*) from t_res where ord between 321 and 331;"   # esperado: 6
```

Linha ausente também é falha: confira a contagem (321–325 e 331 = 6), não só
`veredito <> 'PASSOU'`. Os ordinais 326–330 ficam livres.

O que NÃO prova: o caminho PostgREST (JWT real do GoTrue, `select` do
`useAuditLog` pela API) — o papel e o JWT são simulados no SQL. A sonda pós-deploy
(transação somente leitura, papel `authenticated`, JWT de um membro real) cobre
essa metade. O acoplamento lista da policy ⇄ `TABLE_LABEL` de
`src/pages/gestao/Auditoria.tsx` é de `scripts/audit-log-member-policy.test.ts`.

### Portabilidade do runtime histórico 25–60

Os executáveis 37–59 resolvem somente Docker Desktop instalado em
`LOCALAPPDATA/Programs/DockerDesktop/resources/bin/docker.exe`, depois
`USERPROFILE/AppData/Local/Programs/DockerDesktop/resources/bin/docker.exe`
(fallback para LOCALAPPDATA virtualizado pelo sandbox) e, por fim,
`ProgramFiles/Docker/Docker/resources/bin/docker.exe`, através de
`local-runtime-paths.mjs`. Não há busca em PATH nem override de executável.
Os wrappers Bash continuam citando o caminho completo, inclusive com espaços;
o 39 exige que TASK_DOCKER coincida com essa resolução. Node deve ser o runtime
Windows nativo, inclusive quando chamado pelo Git Bash.

O controller prepara previamente o runtime dedicado
`.superpowers/sdd/2026-10-13-datafy-parceiro-conexao-self-service/local-runtime`;
os logs de sessões também ficam ali. Nenhum harness cria stack ou copia chaves.
O projeto permanece exatamente `moralles-templates-20261003`, API loopback55451
e banco55452. Resolver instalação não substitui os guards de pipe/labels/config,
quarentena ou allowlist HTTP de cada gate. Somente ROOT lê
`secrets/local-status.json` gerado pelo próprio stack, em memória e após os guards.
Nunca reutilize chaves ou runtime de outro plano para preencher esse diretório.

### Remoção de canal em lotes (65)

A migration `20261016140000_whatsapp_channel_delete_detach.sql` cria a RPC `detach_whatsapp_channel_references`, que faz em lotes o `set null` que o `DELETE` do canal faria num comando só (e que estourava os 8 s do PostgREST). Em cluster PostgreSQL descartável vazio, sem pg_net/pg_cron, rode a migration duas vezes (idempotência) e os casos:

```powershell
& 'C:/Program Files/PostgreSQL/18/bin/psql.exe' -X -v ON_ERROR_STOP=1 -h 127.0.0.1 -p 55465 -U postgres -d postgres -f supabase/tests/local-preflight/65a-channel-delete-detach-bootstrap.sql -f supabase/migrations/20261016140000_whatsapp_channel_delete_detach.sql -f supabase/migrations/20261016140000_whatsapp_channel_delete_detach.sql -f supabase/tests/local-preflight/65-channel-delete-detach.sql
```

DETACH-1 (lotes até zerar, só `set null`, nada apagado), DETACH-2 (canal de outra unidade ou inexistente devolve 0 sem tocar nada), DETACH-3 (canal vizinho intacto), DETACH-4 (DELETE posterior preserva o histórico), DETACH-5 (nulos → `22023`), DETACH-6 (limite grampeado), DETACH-7 (notificação das últimas 24 h sem recibo continua vinculada até o DELETE, e só a FK a solta), ACL-65 (só `service_role`, `SECURITY DEFINER`, `search_path` vazio) e IDX-65. CONTROLE-65 tira a guarda `unit_id = p_unit_id` do corpo real e exige que o canal alheio passe a ser desvinculado, depois reverte por savepoint; CONTROLE-65b neutraliza o filtro de pendente recente e exige que DETACH-7 perceba. O agendamento da purga (`20261016140100`) depende de `pg_cron` e não roda aqui.

### 67 — Fato de cancelamento (Fase 3, Task 3.2)

Em PostgreSQL local **descartável** com `anon` e `authenticated` disponíveis, aplique
`67a-cancellation-fact-bootstrap.sql` antes da migration
`20261017130000_reservation_cancellation_fact.sql`. Execute depois
`67-cancellation-fact.sql`; reaplique a migration duas vezes e repita o 67.
`ON_ERROR_STOP=1` é obrigatório. O 67 termina em `ROLLBACK` e verifica o
timestamp do servidor, spoof ignorado, reativação/recancelamento, ausência de
backfill, ACL e controle positivo que desabilita o trigger dentro da transação.
A mesma asserção de recusa de timestamp forjado é forçada a falhar nesse
controle e sua falha esperada é verificada antes do `ROLLBACK`.
Este harness isolado não demonstra RLS ou autorização de API Supabase.

### 67b — Fato server-owned de mesa pronta (Fase 3, Task 3.3)

Depois da migration `20261017140000_waitlist_table_ready_server_fact.sql`, execute
`67b-waitlist-table-ready-fact.sql` no PostgreSQL local descartável com a cadeia
do 66, workers em quarentena e `ON_ERROR_STOP=1`. O 67b acrescenta
`notified_at` apenas na transação do teste, pois a fixture compacta do 41
omite essa coluna histórica do schema real. Reaplique a migration duas
vezes e repita o 67b para conferir idempotência e ACL. O script usa o mesmo
bootstrap de canal TEXT/adoption do 66 dentro de uma transação com `ROLLBACK`.
Ele mede spoof em INSERT/UPDATE, reversão antes e depois da captura, novo fato
na renotificação, recusa de linha antiga sem prova server-owned e controles
positivos para trigger e `post_core` (incluindo restauração do corpo/ACL).

O 66 é o baseline da **Fase 2 antes desta migration**: seu T4 aceitava
`waiting` por contrato da época. A restrição a `notified` na Fase 3 é
intencional; o 66 não é gate de regressão após a 67b.

### 67c — Conflito de notificação legada failed (Fase 3, Task 3.4)

Depois de `20261017150000_whatsapp_automation_failed_notification_adoption.sql`,
execute `67c-whatsapp-automation-failed-notification.sql` na mesma cadeia local
descartável do 66, com o snapshot 66a anterior à migration da Fase 2 e workers
em quarentena. A fixture compacta precisa de `waitlist.notified_at` antes da
migration da Task 3.3, pois omite essa coluna histórica do schema real. O 67c
usa a preparação/aceite SQL real, termina em `ROLLBACK` e confere 36 asserções:
linha `failed` de reserva e fila adotada na UUID congelada, idempotência,
recusa de linha com provider id prévio, voucher com chaves naturais nulas
preservando outra linha `failed` da unidade, ACL e controle positivo que
desliga a adoção para reproduzir `notification_conflict`. Reaplique a migration
duas vezes e repita o 67c. Ele não chama provider nem comprova JWT/PostgREST.

### 67d — Histórico de conversa e janela manual (Fase 3, Task 3.6)

Em PostgreSQL local **descartável**, aplique
`67d-conversation-message-acl-bootstrap.sql`, depois
`20261017160000_conversation_message_write_acl.sql`, e execute
`67d-conversation-message-write-acl.sql` com `ON_ERROR_STOP=1` como
`supabase_admin`. Reaplique a migration duas vezes, repetindo o 67d após
cada aplicação. O preflight termina em `ROLLBACK` e comprova ACL efetiva:
authenticated/anon sem INSERT, UPDATE de tabela, DELETE ou TRUNCATE;
authenticated sem UPDATE em `messages`, mas com UPDATE nas cinco colunas de
handoff. Tentativas autenticadas de forjar o JSONB/inserir/apagar falham;
handoff e escrita por service_role passam. Os controles positivos concedem
temporariamente UPDATE e INSERT por coluna e demonstram que as fraudes então funcionam.
O bootstrap reproduz o shape e os grants da tabela em um banco isolado; ele
não é prova de RLS/JWT/PostgREST do projeto vivo.

### 68 — Opt-in promocional público (Fase 4, Tasks 4.1–4.2)

Em PostgreSQL Supabase **descartável**, sem projeto vinculado e com
`ON_ERROR_STOP=1`, aplique `68a-public-promotional-opt-in-bootstrap.sql`,
depois `20261017170000_public_promotional_opt_in.sql`, e execute
`68-public-promotional-opt-in.sql`. Reaplique a migration duas vezes e repita
o 68 depois de cada aplicação. O teste termina em `ROLLBACK` e o contêiner
deve ser removido ao fim. Exemplo com a imagem local
`public.ecr.aws/supabase/postgres:17.11.0.004`:

```sh
docker run -d --name margin-phase4-consent-pg -e POSTGRES_PASSWORD=postgres \
  -p 127.0.0.1:55468:5432 public.ecr.aws/supabase/postgres:17.11.0.004
# Aguarde State.Health.Status=healthy. Os caminhos abaixo são do checkout.
docker exec -i margin-phase4-consent-pg psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
  < supabase/tests/local-preflight/68a-public-promotional-opt-in-bootstrap.sql
for i in 1 2 3; do
  docker exec -i margin-phase4-consent-pg psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
    < supabase/migrations/20261017170000_public_promotional_opt_in.sql
  docker exec -i margin-phase4-consent-pg psql -U postgres -d postgres -v ON_ERROR_STOP=1 \
    < supabase/tests/local-preflight/68-public-promotional-opt-in.sql
done
docker rm -f margin-phase4-consent-pg
```

O bootstrap é uma projeção mínima de tabelas/ACL/trigger de revisão existentes;
a **migration real** é aplicada integralmente. O 68 verifica reserva e fila,
campos e auditoria sem PII, revisão append-only, `opt_in → opt_out → replay`
sem reativação, referência nova com novo opt-in, recusa uniforme de recurso
ausente/alheio, unidade/organização privada, cliente apagado/alheio,
referências inválidas e ACL efetiva por `anon`, `authenticated` e
`service_role` (a RPC de fila continua sem grant para `service_role`). Três
controles positivos enfraquecem separadamente o vínculo cliente–reserva e a
visibilidade da unidade e da organização, comprovando que cada asserção
protegida falharia; os savepoints restauram função e ACL integral.
Não testa JWT/PostgREST nem RLS/trigger completos da instalação viva.

### 69 — Autoridade e limite serializado da fila pública (Fase 4, Task 4.4)

Em PostgreSQL Supabase **descartável**, rode o script após conferir que o
contêiner próprio usa a imagem e o bind `127.0.0.1:55469` abaixo. O runner
confere esses dados antes de executar SQL, aplica `69a` uma vez e a migration
`20261017173000_public_waitlist_serial_rate_limit.sql` três vezes, rodando o
pré-voo 69 após cada aplicação. Ele termina os casos SQL em `ROLLBACK`, cria
sete sessões independentes para a corrida e restaura o corpo da migration
depois do controle positivo vulnerável.

```sh
docker run -d --name margin-phase4-rate-pg -e POSTGRES_PASSWORD=postgres \
  -p 127.0.0.1:55469:5432 public.ecr.aws/supabase/postgres:17.11.0.004
# Aguarde State.Health.Status=healthy e confira imagem/bind do contêiner.
node supabase/tests/local-preflight/69-public-waitlist-rate-concurrency.mjs
docker rm -f margin-phase4-rate-pg
```

O 69 mede ACL efetiva por `anon`, `authenticated` e `service_role`: `anon`
não executa `enter_waitlist`, não insere na tabela nem chama o wrapper; o
painel autenticado conserva a RPC legada; só serviço usa
`enter_public_waitlist`. Verifica grants de `INSERT` de tabela e colunas,
unidade/organização privadas, limites de tamanho e controles positivos que
abrem somente a flag protegida. O limitador aceita cinco tentativas por
unidade/IP em 60 segundos e rejeita a sexta; a corrida real aceita cinco de
sete sessões e observa uma espera por lock. O controle positivo substitui
temporariamente a função por count-then-insert sem lock e deve aceitar mais
de cinco; o runner restaura a migration em `finally`. O bootstrap projeta o
schema/ACL herdado, inclusive `ENABLE RLS` sem `FORCE` em
`rate_limit_events`; não substitui auditoria de ACL/RLS, gateway e cabeçalho
`CF-Connecting-IP` no ambiente hospedado.

### 70 — FORCE RLS nas cinco tabelas operacionais (Fase 5, Task 5.1)

Em PostgreSQL Supabase **descartável e exclusivo**, aplique `69a` (base de
`waitlist`/`rate_limit_events`), `70a-force-rls-bootstrap.sql` (projeção das
outras três tabelas, policies de forma equivalente e dono sem `BYPASSRLS`), a
migration real `20261017173000_public_waitlist_serial_rate_limit.sql` e
`70b-force-rls-before.sql`, nesta ordem. Depois aplique a migration real
`20261017180000_force_rls_operational_baseline.sql` três vezes, executando
`70-force-rls.sql` após cada aplicação. Cada migration roda **crua, sem
`psql -1`**; `ON_ERROR_STOP=1` é obrigatório. O 70 termina em `ROLLBACK`.
Use somente contêiner cuja imagem seja
`public.ecr.aws/supabase/postgres:17.11.0.004`, com `--network none` e sem
portas publicadas; confirme imagem/isolamento antes do SQL. Não usar stack
vinculado nem banco de produção; remova o contêiner próprio ao fim.

O `70b` comprova `ENABLE` sem `FORCE`, papel dono com `rolbypassrls=false`,
`service_role` com `rolbypassrls=true` e owner vendo linhas nas cinco tabelas
antes da migration e atualizando `rate_limit_events` sem policy. O 70 confirma
`FORCE` nas cinco, owner vendo zero e atualizando zero linhas,
`service_role` lendo todas, ACL de tabela/coluna e policies idênticas ao
snapshot, entrada anônima de reserva ainda aceita, `INSERT`/`EXECUTE` anônimos
da fila fechados, membro/admin/outsider por unidade e handoff de conversa na
projeção. Executa as RPCs **reais da 173000** `enter_public_waitlist` e
`check_public_waitlist_rate_limit` (cinco aceites e sexta recusa). Um controle
positivo desliga `FORCE` nas cinco dentro da transação, observa o dono voltar
a ver linhas e atualizar uma, depois restaura `FORCE` antes do `ROLLBACK`.

Medição local descartável com `psql \timing` na primeira aplicação da 180000,
sem concorrência: `BEGIN` 0,229 ms; `SET LOCAL` 0,328 ms; `ALTER TABLE` em
`reservations` 3,862 ms, `waitlist` 1,615 ms, `conversations` 1,513 ms,
`notifications_sent` 0,670 ms, `rate_limit_events` 0,357 ms; `COMMIT`
2,539 ms (11,113 ms somados). O tempo de cada `ALTER` inclui a aquisição
local do lock, mas não estima espera sob tráfego real.

**Limites:** a projeção do 70 não reproduz as policies históricas completas,
JWT/PostgREST, todos os triggers, RPCs de reserva/consentimento/conversa,
`check_rate_limit` antigo, concorrência ou estado do alvo. O `enter_waitlist`
da base 69a é um stub, portanto o teste do wrapper não prova membership real
do painel. Reexecutar os pré-voos próprios 61–69 e auditar owner/ACL/policies/
`BYPASSRLS` efetivos antes de qualquer rollout; gate vermelho continua NO-GO.

### 71 — Reserva de alertas operacionais por e-mail

Em contêiner Supabase PostgreSQL **descartável e exclusivo**, com imagem exata
`public.ecr.aws/supabase/postgres:17.11.0.004`, `--network none` e nenhuma
porta publicada, confirme imagem, rede e ausência de port bindings antes de
executar SQL. Crie um banco novo. Aplique `00-bootstrap.sql`,
`71a-whatsapp-ops-email-bootstrap.sql` e a migration real
`20261017190000_whatsapp_ops_email_attempts.sql` nessa ordem, com
`ON_ERROR_STOP=1`. Rode `71-whatsapp-ops-email.sql`; reaplique a migration
crua mais duas vezes e repita o 71 após cada aplicação. O 71 encerra as
asserções em `ROLLBACK`. Em PowerShell, a alimentação do `psql` é
`Get-Content -Raw <arquivo> | docker exec -i <contêiner> psql -U postgres -d
<banco> -v ON_ERROR_STOP=1`. Não use o banco do projeto.

Depois rode `node supabase/tests/local-preflight/71b-whatsapp-ops-email-concurrency.mjs`
com o contêiner **`margin-ops-alert-pg`** ainda ativo. O runner usa apenas o
Docker Desktop local resolvido por `local-runtime-paths.mjs`, confirma imagem,
`--network none`, estado ativo e nenhuma porta publicada, cria e apaga um banco
próprio e mede duas sessões concorrentes no mesmo par e em pares distintos na
última vaga do teto global. Identifica o segundo backend por `application_name`
e observa `wait_event_type=Lock` e `wait_event=advisory` antes do primeiro
`COMMIT`. O controle positivo enfraquece temporariamente o teto, demonstra a
51ª reserva e restaura a função pela migration real em `finally`; falha de
teste, restauração ou limpeza mantém o erro visível. Remova o contêiner próprio
ao terminar.

O 71 prova replay de reserva aceita sem novo `INSERT`, digest diferente
bloqueado, separação entre unidades/canais, unidade inexistente, imutabilidade,
aceite com id remoto, tentativa incerta ainda bloqueada após 31 min,
reconciliação manual, teto de 50 em 24 h incluindo uma linha `uncertain`,
readiness, `FORCE RLS` e ACL efetiva
de `anon`, `authenticated` e `service_role`, inclusive `DELETE`, `TRUNCATE` e
`UPDATE` de colunas imutáveis. Os casos adicionais medem as bordas móveis de
30 min para alertas aceitos e 24 h para teste sintético aceito e teto global,
também com uma linha `uncertain`. O OPS-23 desfaz a conclusão num `SAVEPOINT`
para simular falha de persistência depois de uma chamada de provedor: a tentativa
continua `reserved` e a nova reserva é recusada como `unresolved`. Esse caso
não faz chamada ao provedor.

**Resultados observados em 2026-10-17:** migration crua aplicada três vezes;
OPS-1..17 passaram após cada aplicação. Após ampliar o pré-voo, a migration
foi reaplicada e OPS-1..22 passaram, inclusive fronteiras temporais, ACL
efetiva e dois controles negativos de readiness. O `71b` observou novamente
as duas corridas e o controle positivo da 51ª reserva, com restauração.
**Depois dessa medição**, OPS-15/20 ganharam a linha `uncertain` e OPS-23 foi
adicionado. O `71` foi executado novamente no banco descartável, com
OPS-1..23 e os dois controles de drift da readiness aprovados (`psql` exit 0).
É um schema projetado: não reproduz gateway, JWT, Resend, carga real ou locks
sob tráfego de produção. A prova de que replay HTTP não faz um segundo fetch ao
Resend está em `src/lib/whatsapp-ops-alert-email-handler.test.ts`, Task 4; o SQL
sozinho só demonstra a decisão `replay`. A corrida isolada não substitui o
teste sintético recebido no ambiente hospedado.

### 74 — Coortes v1/v2 e seleção manual de catálogo Datafy

Use um contêiner PostgreSQL **descartável e exclusivo**, imagem
`public.ecr.aws/supabase/postgres:17.11.0.004`, `--network none`, sem portas
publicadas. Confirme a identidade com `docker inspect` antes de aplicar SQL.
Rode `73-template-auto-bootstrap.ps1 -Container <nome>` para instalar a
projeção histórica até a migration 203000 e desarmar os cron jobs. Depois
aplique a migration real `20261019133502_whatsapp_template_copy_v2_cohorts.sql`
crua por `Get-Content -Raw <arquivo> | docker exec -i <nome> psql -U postgres
-d postgres -X -q -v ON_ERROR_STOP=1`. Reaplique a migration uma vez.

No mesmo banco descartável ainda sem fixtures persistidos, rode
`73-template-auto-policy.sql`, `74-template-v2-cohorts.sql` e
`74c-template-v2-manual.sql`. Os três fazem `ROLLBACK`. O 73 prova que o v1
preserva digest, política, grants e caminho de POST. O 74 confere nove linhas
por versão, falha fechada com catálogo incompleto, política v2 OFF, inscrição
exclusiva, tenant/WABA, retry sem binding, heartbeat, seleção, RPC real de
enqueue, revision 2, hash completo, one-use e ACL. O 74c prova seleção manual
de uma conta v1 com a política automática OFF, ator/pins/digest/auditoria,
histórico v1 preservado, recusa de `posting`/`uncertain`, POST v2 cercado e
stop sem regrant implícito. Nenhum teste chama Datafy ou Meta.

O 74c final também prova heartbeat manual com a política futura OFF para dois
bindings de unidades na mesma WABA liberados por administradores diferentes.
O ator do segundo grant não precisa ser o ator inicial da coorte; origem
automática continua exigindo ator da coorte e da política. Revogar o primeiro
binding não revoga o segundo, e claim/mark não criam grant, job ou sync.

Em **outro banco recém-preparado com a mesma migration**, rode uma vez
`74a-template-v2-concurrency-setup.sql` e depois
`TEMPLATE74_CONTAINER=<nome> node supabase/tests/local-preflight/74b-template-v2-concurrency.mjs`
(no PowerShell, use `$env:TEMPLATE74_CONTAINER='<nome>'` antes do `node`). O
runner inspeciona imagem/rede/portas, abre duas sessões `psql` por corrida e
observa `pg_stat_activity.wait_event_type='Lock'` antes de conferir: seed v1
contra grant v2 nas duas ordens, dois bindings da mesma WABA, Datafy
`channel→onboarding` nas duas ordens, `posting` v1 contra seleção manual,
stop manual contra replay, e stop automático contra regrant. Os fixtures do
74a são sintéticos e persistem **só** nesse banco descartável; não rode o
setup duas vezes. Remova o contêiner próprio ao fim.

**Resultados locais observados em 19/10/2026:** após a correção de locks v1
da migration 203000, a migration 74 aplicou, 73/74/74c passaram e as oito
corridas do 74b ficaram verdes em duas sessões reais. A reaplicação da
migration 74 preservou policy/coortes/grants e terminou sem erro. O teste
estático da allowlist ACL passou 79/79. A projeção não reproduz gateway,
provider, Meta, tráfego de produção nem o deploy de Edge Functions; a
publicação continua sujeita a gates e autorizações próprios.

### 75 — Escrita em settings por chave e papel

Banco próprio, base do 68 (00 → 01 → 09a → 106), mais o
`75a-settings-write-acl-bootstrap.sql`: `auth.role()` do Supabase, RLS ligada
com as duas policies de produção, a ACL de tabela de produção (mais um grant de
coluna sintético a `anon`; o `REVOKE` de tabela já o remove, medido no PG 18, e
o bloco `DO` da migration é reforço que o S16 não distingue), o trigger
`whatsapp_legacy_template_write` com o corpo extraído de produção e as
fixtures (U1 com owner/gerente/operador, U2 com gerente, um ator operador em U1
e gerente em U2, platform_admin sem membership). O 75a **não** instala o trigger novo. A migration roda **crua**,
sem `psql -1`. O 75 reaplica a migration por `\i`, recoloca as linhas iniciais
e mede, por isso roda **da raiz do repo** e pode ser repetido no mesmo banco.

```bash
export PGCLIENTENCODING=UTF8
PG="$USERPROFILE/scoop/apps/postgresql/current/bin"
"$PG/dropdb.exe"   -h 127.0.0.1 -p 55432 -U postgres --if-exists set75
"$PG/createdb.exe" -h 127.0.0.1 -p 55432 -U postgres set75
P() { "$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d set75 -X -q -v ON_ERROR_STOP=1 "$@"; }
P -f supabase/tests/local-preflight/00-bootstrap.sql
P -f supabase/tests/local-preflight/01-audit.sql
P -f supabase/tests/local-preflight/09a-advisor-bootstrap.sql
P -f supabase/migrations/20260910120000_106_advisor_private_rls_helpers.sql
P -f supabase/tests/local-preflight/75a-settings-write-acl-bootstrap.sql
P -f supabase/tests/local-preflight/75-settings-write-acl.sql   # RED: aborta na guarda (trigger ausente)
P -f supabase/migrations/20261019180000_settings_write_role_guard.sql
P -f supabase/tests/local-preflight/75-settings-write-acl.sql   # GREEN
P -f supabase/migrations/20261019180000_settings_write_role_guard.sql
P -f supabase/tests/local-preflight/75-settings-write-acl.sql   # GREEN de novo (idempotência)
```

O 75 imprime os ordinais 751–770 e a contagem: **esperado 20 e 20**. Linha
ausente também é falha. Não há ordinal livre na faixa. Cada caso confere o
SQLSTATE, a mensagem (`setting_write_forbidden` é do trigger; ACL e RLS devolvem
`42501` com outra mensagem) e o efeito na tabela. S1–S16 são os casos da spec
§6.1 (S8 em dois ordinais, owner e gerente, sobre as 22 chaves `manager`).
O S6 e o S7 também isolam o escopo OLD: renomear `ai_config` para uma chave
manager, e o ator operador em U1/gerente em U2 movendo uma linha de U1 para U2
(o NEW e a RLS passam). EXTRA-1 é `authenticated` sem `sub` e o papel de banco
`authenticated` sem claims nenhuma. EXTRA-2 mostra que o gerente de outra
unidade continua casando zero linhas sem erro em UPDATE/DELETE e que, no
upsert (onde o BEFORE roda antes do `WITH CHECK`), recebe a mesma recusa para
uma unidade alheia e para uma inexistente, ou seja, não há oráculo novo.
O CONTROLE-SET-1 tem três partes, cada uma num subbloco desfeito: sem o
trigger o operador grava `ai_config`; com o guard mutado para conferir OLD só
no DELETE, os dois casos de escopo OLD passam; com o guard mutado sem o ramo do
`role` GUC, o papel sem claims chega à RLS e a mensagem muda. As mutações saem
do corpo instalado (`pg_get_functiondef` + `replace`) e falham se o trecho
sumir. Com o guard real de volta, os três são recusados.

**Resultados observados em 19/10/2026** (PostgreSQL 18.6 local descartável,
loopback, banco recriado do zero): RED com `ERROR: 75: trigger
settings_write_role_guard ausente` (exit 3); migration crua aplicada duas vezes
e o 75 com 20/20 após cada uma (quatro aplicações contando os `\i`).

O `26-template-catalog.sql` não foi reexecutado: ele exige a stack CLI local
própria (GoTrue/PostgREST, `moralles-templates-20261003`) e a cadeia 27–60, e
num contêiner avulso `supabase/postgres:17.11.0.004` a linha de base falha
**antes** da migration nova (`template_admin_required`, porque o `auth.uid()`
da imagem só lê `request.jwt.claim.sub`). No lugar, nesse mesmo contêiner
(`--network none`, sem portas) com `25` e a migration de catálogo, a migration
nova foi aplicada duas vezes e uma transação desfeita confirmou: a RPC real
`maintain_whatsapp_legacy_template` grava `giftback_message_template` como
platform_admin, o operador recebe `setting_write_forbidden` em `ai_config`, o
papel `authenticated` sem claims (por `set_config('role', …)`, como o PostgREST)
é recusado, o `postgres` sem claims grava, e o `delete` de unidade por
`service_role` apaga os `settings` em cascata.

O que NÃO prova: o caminho PostgREST/JWT real (papel e claims simulados no
SQL; a prova HTTP é manual e opcional), nem o isolamento entre unidades, que
continua nas policies e não mudou. A paridade entre as chaves gravadas pela
Gestão e o classificador é do `scripts/settings-write-acl.test.ts`.

**Desde a migration `20261029120100` (pré-voo 80)** o S9 grava `agent_mode` com
um valor do enum (`reservations_faq`): o guard de valor recusa outro valor para
todo papel. Rodado depois do 80 no mesmo banco, o 75 continua 20/20, mas o
`\i` dele reaplica a classe antiga (3 chaves factuais de volta a `platform`);
rode o 80 de novo em seguida, porque ele reaplica a classe nova.

### 79 — Módulo Instagram

Banco próprio `ig79`, base do 68/75 (00 → 01 → 09a → 106), mais o
`79a-instagram-bootstrap.sql`, que emula os default privileges do Supabase
(tabela e função, como o 61a), dá grant de tabela no que já existe, USAGE do
schema `auth` aos papéis de API, liga a RLS de `unit_members` com as policies
de produção e cria as fixtures. O 79a **recusa rodar depois** das migrations do
Instagram. As migrations rodam **cruas**, sem `psql -1`. O 79 não reaplica
nada: cada caso desfaz o que gravou por rollback de subtransação, então ele
pode ser repetido no mesmo banco depois de cada reaplicação.

```bash
export PGCLIENTENCODING=UTF8
PG="/c/Program Files/PostgreSQL/18/bin"
"$PG/dropdb.exe"   -h 127.0.0.1 -p 55432 -U postgres --if-exists ig79
"$PG/createdb.exe" -h 127.0.0.1 -p 55432 -U postgres ig79
P() { "$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d ig79 -X -q -v ON_ERROR_STOP=1 "$@"; }
P -f supabase/tests/local-preflight/00-bootstrap.sql
P -f supabase/tests/local-preflight/01-audit.sql
P -f supabase/tests/local-preflight/09a-advisor-bootstrap.sql
P -f supabase/migrations/20260910120000_106_advisor_private_rls_helpers.sql
P -f supabase/tests/local-preflight/79a-instagram-bootstrap.sql
P -f supabase/migrations/20260905143453_whatsapp_conversation_provider_parity.sql  # Task 1.4: RPCs de conversa pré-Instagram
P -f supabase/migrations/20261017160000_conversation_message_write_acl.sql         # Task 1.4: ACL de escrita de produção
P -f supabase/tests/local-preflight/79-instagram-module.sql   # RED: aborta na guarda (objetos ausentes), exit 3
P -f supabase/migrations/20261103120000_instagram_module_grants.sql
P -f supabase/migrations/20261103120100_instagram_accounts_contacts.sql
P -f supabase/migrations/20261103120200_instagram_inbound_queue.sql
P -f supabase/migrations/20261103120300_conversations_instagram_channel.sql
P -f supabase/migrations/20261103120400_reservations_source_instagram.sql
P -f supabase/migrations/20261103120600_instagram_contact_reservation_atomic.sql
P -f supabase/migrations/20261103120700_whatsapp_automation_source_instagram.sql
P -f supabase/migrations/20261103120800_instagram_account_cas_connected_at.sql
P -f supabase/migrations/20261103120900_instagram_message_claim_release.sql
P -f supabase/migrations/20261104130000_instagram_page_login.sql            # plano B, Task 2: page_id, store de 8 argumentos, fim do cron do refresh
P -f supabase/tests/local-preflight/79-instagram-module.sql   # GREEN
P -f supabase/migrations/20261103120000_instagram_module_grants.sql
P -f supabase/migrations/20261103120100_instagram_accounts_contacts.sql
P -f supabase/migrations/20261103120200_instagram_inbound_queue.sql
P -f supabase/migrations/20261103120300_conversations_instagram_channel.sql
P -f supabase/migrations/20261103120400_reservations_source_instagram.sql
P -f supabase/migrations/20261103120600_instagram_contact_reservation_atomic.sql  # depois da 120100/120300: recria record/link
P -f supabase/migrations/20261103120700_whatsapp_automation_source_instagram.sql
P -f supabase/migrations/20261103120800_instagram_account_cas_connected_at.sql   # depois da 120100: dropa as versões de 3 argumentos que ela recria
P -f supabase/migrations/20261103120900_instagram_message_claim_release.sql
P -f supabase/migrations/20261104130000_instagram_page_login.sql            # depois da 120100: dropa a store de 7 argumentos que ela recria
P -f supabase/tests/local-preflight/79-instagram-module.sql   # GREEN de novo (idempotência)
# 20261103120500_instagram_cron.sql NÃO roda aqui (sem pg_cron): é lida como
# texto pelo gêmeo src/lib/instagram-queue-migration-twin.test.ts.
```

**Plano B, Task 2** (migration `20261104130000_instagram_page_login.sql`, faixa 79101–79199): IG-9.1 (79101) `p_page_id` nulo, vazio, só espaços, com letra, com sinal e com 65 dígitos dão `22023 invalid_instagram_account_argument` sem gravar, a Página entra aparada, e direto na coluna `12a` esbarra no `instagram_accounts_page_id_chk` (23514) e nulo passa; IG-9.2 (79102) conectar com `111` (argumentos nomeados como a EF, `p_account_type` e `p_expires_at` nulos) grava a Página, e reconectar a mesma conta na mesma unidade com `222` reaproveita a linha com o contato intacto e o token novo; IG-9.3 (79103) a assinatura de 7 argumentos não existe, a de 8 tem os nomes da EF, é DEFINER com `search_path` vazio e EXECUTE só para `service_role`, e a coluna é `text` anulável com o CHECK validado e o comentário. Controles C-IG-9.1..C-IG-9.3 (79111–79113): store sem validar/sem aparar e coluna sem o CHECK; UPDATE e INSERT sem gravar `page_id`; EXECUTE para `authenticated`, a de 7 argumentos de volta, `search_path = public` e CHECK só `NOT VALID`. Todos os casos antigos conectam pela assinatura de 8 argumentos (`pg_temp.ig79_store_raw`, Página fixa `7900000001`). O desagendamento de `instagram-token-refresh` não roda aqui (sem `pg_cron`; o 79 prova só que a migration aplica, duas vezes, sem o schema `cron`): o gêmeo `src/lib/instagram-queue-migration-twin.test.ts` confere que ela desagenda só esse job, por `jobid`, dentro da guarda do schema, e que nenhuma migration posterior à 120500 volta a agendá-lo.

**Conta imutável** (mudança instagram-account-unit-imutavel, sem migration: o guard já existia na 20261103120100): IG-9.4 (79104), gravando como `postgres`, mover a conta para outra unidade da mesma organização, para a unidade e a organização de B e só de organização dá `23514 instagram_accounts: organizacao e unidade sao imutaveis` sem gravar; UPDATE de outra coluna segue; excluir a unidade (cascata) apaga a conta dela. C-IG-9.4 (79114): sem o trigger `instagram_accounts_tenant_guard_trg` e com ele recriado sem `unit_id` na lista do UPDATE, o IG-9.4 reprova; restaurado (rollback), passa e a definição do trigger confere com o catálogo. A conta da UA2 nasce desconectada para o controle sem guard não esbarrar no índice de uma conta ativa por unidade.

O 79a não muda na Task 1.2: o stub do Vault do 00-bootstrap já tem
`vault.secrets`, `vault.decrypted_secrets`, `vault.create_secret` e
`vault.update_secret` na forma que as RPCs usam, e `customers`/`reservations`
e a `anonymize_customer` de produção (corpo da 106) vêm do 09a + 106. Clientes,
reservas e a segunda unidade da org A (UA2) nascem dentro de cada caso.

As tasks seguintes da Fase 1 acrescentam migrations a esta sequência (na ordem
dos timestamps) e o que mais precisarem ao 79a, nunca ao 09a.

**Ordinais.** Faixa 7901–7999 (a 78 é da Entrega B). Task 1.1: casos
7901–7906, controles 7908–7913; 7907 livre. Task 1.2: casos
7920–7929, controles 7930–7939. Task 1.3: casos 7940–7947, controles
7950–7957; 7948–7949 e 7958–7959 livres. Task 1.4: casos 7960–7966,
controles 7970–7976, e no fix round 1 o IG-4.8 (7967) e o C-IG-4.8 (7978);
7968–7969, 7977 e 7979 livres. Task 1.5: casos 7980–7982, controles
7990–7991; 7983–7989 livres. Task 1.6 (fix round 1 dos gates): casos
7914–7917, controles 7992–7995. Task 4.0b: casos 7983–7988, controles 7989,
7996–7999 e 7918. Task 4.0d: caso 7919, controles 7958–7959. Task 4.5: casos 7907, 7948 e
7949, controles 7968, 7969 e 7977; livre 7979. Task plano B (Task 2 do
login pela Página): a faixa 7901–7999 esgotou, então a Task abre a faixa
nova **79101–79199**, que todo filtro de `t_res` do arquivo conta junto com
a antiga; casos 79101–79103, controles 79111–79113. Mudança
instagram-account-unit-imutavel: caso 79104, controle 79114; 79105–79110 e
79115–79199 livres. O 79 imprime os
ordinais, a contagem e **aborta** se ela divergir do esperado (hoje **106 e
106**); quem acrescenta
casos atualiza o número na última instrução do arquivo.

**Task 1.1** (migration `20261103120000_instagram_module_grants.sql`):
IG-1.1 só platform_admin concede (owner, gerente e authenticated sem `sub`
recebem `42501` sem gravar; o admin sem membership concede, com a organização
tirada de `units` e a linha de `instagram_settings` nascendo com
`dm_enabled=false`); IG-1.2 idempotência nos dois sentidos, medida também no
`audit_log` (um INSERT, um UPDATE); IG-1.3 `get_unit_modules` recusa A→B,
unidade inexistente e sem `sub` com o MESMO `42501`; IG-1.4 operador e gerente
de outra unidade casam zero linhas no UPDATE de `dm_enabled`, gerente e admin
mudam com `updated_by` carimbado, e A não lê o de B; IG-1.5 ACL de função e de
tabela (inclusive coluna) e FORCE RLS; IG-1.6 coerência organização × unidade e
vínculos imutáveis, gravando como `postgres` para o guard ser a única barreira.
Cada C-IG-1.x roda o MESMO caso sob sabotagem num subbloco desfeito e exige
reprovação, depois exige aprovação com o objeto real conferido contra o
catálogo; as mutações de corpo partem de `pg_get_functiondef` + `replace` e
reprovam se o trecho sumir. O motivo de cada reprovação sai como NOTICE.
Os controles são indiferentes a fim de linha: com `core.autocrlf=true`
(checkout no Windows) as migrations chegam ao psql em CRLF e o corpo no
catálogo carrega os CRs, então o trecho é procurado (e o "uma vez só"/TRECHO
AUSENTE conferido) no corpo sem CR (`pg_temp.ig79_lf`), o texto sabotado sai
em LF, e a restauração é o rollback da subtransação, que devolve o corpo
original byte a byte para a comparação com o catálogo.

**Task 1.2** (migration `20261103120100_instagram_accounts_contacts.sql`):
IG-2.1 membro de A não lê contato de B, `get_instagram_account_status` recusa
A→B, unidade inexistente e sem `sub` com o MESMO `42501`, devolve zero linhas
sem conta ativa, e `authenticated` não lê `instagram_accounts` nem o ledger
(mais a postura de ACL de tabela e FORCE RLS das três); IG-2.2 `ig_user_id`
ativo em B recusado em A com `instagram_account_in_use`, a mesma conta
reaproveita a linha (inclusive a desconectada, com UM segredo no Vault), outra
conta da unidade é desconectada, e desconectar em B libera conectar em A;
IG-2.3 token só por `service_role` (`authenticated`/`anon` com `42501` no
EXECUTE), renovação no mesmo segredo, `disconnect` sobrescreve o Vault (lido
pelo nome) e zera o ponteiro, e a ACL das nove RPCs e das duas trigger
functions; IG-2.4 guarda do contato (cliente de outra organização,
unidade/organização fora da conta, mover de conta) e da conta, gravando como
`postgres`; IG-2.5 ledger recusa reserva de outra unidade da MESMA organização,
de outro cliente, contato sem cliente e reserva inexistente com o mesmo
`42501`; IG-2.6 `anonymize_customer` chamada como platform_admin (papel real +
claims) anonimiza o contato do cliente, e o de outro cliente sobrevive também a
um UPDATE de `deleted_at` de nulo para nulo. Endurecimento (7926–7929):
IG-2.7 conectar, reconectar e desconectar deixam linha no `audit_log`, e
`disconnected_by` guarda o ator (o `actor_id` do audit é nulo sob
`service_role`); IG-2.8 com `token_secret_id` apontado para um segredo alheio
(`internal_api_key`), getter, renovação, reconexão e desconexão recusam com
`42501 instagram_account_secret_mismatch` e o segredo alheio fica intacto;
IG-2.9 o owner, como `authenticated` real, faz o soft delete direto em
`customers` e o contato é anonimizado, o que só funciona porque o trigger é
SECURITY DEFINER (o controle o recria como INVOKER e o soft delete estoura
`42501` em `instagram_contacts`); IG-2.10 `ig_user_id`/token normalizados
(`' 79300001'` e `'79300001'` são a mesma conta), não numérico recusado pela
RPC e pelo CHECK, `connected` limpa `last_error_code` e contato em conta
desconectada dá `55000`. `service_role` só LÊ contas e ledger (IG-2.1/IG-2.5
medem o UPDATE/INSERT direto recusado). Os C-IG-2.x seguem o desenho da
Task 1.1 (o C-IG-2.6 recria o trigger sem o `when` e confere o
`pg_get_triggerdef` restaurado; o C-IG-2.8 tira a amarração por nome de cada
uma das quatro funções, uma por vez).

**Task 1.3** (migration `20261103120200_instagram_inbound_queue.sql`, gêmeo
`src/lib/instagram-queue-migration-twin.test.ts`): IG-3.1 cerca do evento (o
claim devolve conta, unidade e corpo cru byte a byte; com o lease vivo o
segundo claim devolve zero linhas; o takeover dá `claim_id` novo e gasta
tentativa; finalize com claim aleatório ou antigo devolve 0; retentativa
reagenda e a seleção só a vê quando devida); IG-3.2 ledger por `mid` (claim 2x
devolve `null`, lease vencido dá claim novo e o `complete` com o antigo devolve
`false`, eco/descarte nasce `done` e não sobrescreve); IG-3.3 a unidade do
evento e do ledger é a da conta (recusa `23514` como `service_role`, o escritor
real da fila, e como `postgres`), conta e unidade imutáveis, CHECK de
`body_sha256`/`signature_secret` e dedupe por conta; IG-3.4
`get_instagram_diagnostics` só para platform_admin (owner, gerente, operador e
sem `sub` com o MESMO `42501`), com contagens e desfechos de 24h esperados, as
chaves exatas, escopo por unidade e nenhum marcador de corpo, erro, `mid` ou
meta no texto; IG-3.5 purga (fila: `done` 7d e `dead` 30d, linha viva nunca;
ledger: 30d, exceto `processing` de lease vivo); IG-3.6 ACL de função e tabela
(`service_role` só SELECT e INSERT por coluna na fila, porque o webhook da
Task 2.3 insere direto, e só
SELECT no ledger); IG-3.7 wrappers de cron. Como o harness não tem `pg_net`, o
IG-3.7 instala na própria subtransação um `net.http_post` falso que recusa com
a URL e o header recebidos: sem `internal_api_key`, sem `project_url` ou com a
chave vazia os wrappers voltam sem POST; com os dois, o POST vai para
`process-instagram-inbound?sweep=1` e `process-instagram-token-refresh` com o
`x-internal-key` do Vault. O C-IG-3.1 é o do plano (finalize sem o filtro de
`claim_id` reprova o IG-3.1), mais o claim sem lease.

Endurecimento da Task 1.3 (fix round 1): o finalize só aceita status de saída
(`received`/`done`/`dead`; `processing` e desconhecido devolvem 0 e não tocam a
linha — mais estrito que a 113 de propósito), medido no IG-3.1; o CHECK
`instagram_inbound_events_body_sha256_raw_chk` amarra o hash ao próprio corpo
(IG-3.3, hash bem formado de outro corpo dá `23514`); o `service_role` insere na
fila só as cinco colunas que o webhook declara (IG-3.6 confere o conjunto exato
de colunas e o `42501` ao trazer `status`, `claim_id`, `attempts`, `outcome` ou
`received_at`); a purga do ledger poupa o `processing` de lease vivo (IG-3.5); e
o desfecho é código `^[a-z0-9_]{1,64}$` nas duas tabelas (IG-3.8: texto livre
recusado em finalize, complete, record e INSERT direto, e os códigos do harness,
do plano e do núcleo da fila casam o formato). Cada um tem a sua sabotagem nos
C-IG-3.1/3.3/3.5/3.6 e no C-IG-3.8.

**Task 1.4** (migration `20261103120300_conversations_instagram_channel.sql`).
Base acrescida no 79a (seção 3b) e na sequência acima: `conversations` na
forma que as migrations 001 + 013 + 015 + 027 + 049 + 056 + 070 deixam
(colunas, FKs, CHECK de status, índices, trigger de `updated_at`), RLS
habilitada e FORCE (20261017180000) com as duas policies da 013 já com os
helpers em `app_private`; `whatsapp_channels.is_active` e
`notifications_sent.whatsapp_provider/whatsapp_channel_id` na forma da
20260817170753; e um stub MÍNIMO de `whatsapp_automation_jobs` com só as
colunas (nome, tipo, nulidade, default) que o corpo real de
`app_private.reconcile_whatsapp_automation_acceptance_inner` lê no caminho
`recorded`. A 20260905143453 (`append_conversation_message`,
`get_or_create_whatsapp_conversation` pré-Instagram) e a 20261017160000 (ACL
de escrita) rodam VERBATIM depois do 79a, então a tabela tem os grants do
Supabase e a revogação de produção. Fora: publication do Realtime.
IG-4.1 CHECK de identidade (WhatsApp sem cliente, Instagram sem contato e
WhatsApp com contato dão 23514; canal fora da lista também) e catálogo
(constraints validadas, `customer_id` opcional, `channel` com default);
IG-4.2 `get_or_create_whatsapp_conversation` devolve a conversa WhatsApp X e
não a IG Y mais recente do cliente ligado, sem tocar Y, e sem X cria uma
conversa `whatsapp` nova; IG-4.3 o corpo REAL do reconcile de aceitação,
chamado como dono, registra o aceite em X mesmo com o `event_id` já na IG Y
do mesmo cliente, e sem X cria a conversa WhatsApp (Y2 intacta) — roda no 79,
não no 38, porque o 38 depende da pilha Docker de templates; IG-4.4 guarda
(contato de outra unidade como `service_role` e `postgres`, mover de
unidade, cliente de outra organização, canal imutável nos dois sentidos);
IG-4.5 `get_or_create_instagram_conversation` (mesmo id, unidade e cliente
do contato, `contact_name` renovado, anonimizado 42501, inexistente P0002);
IG-4.6 `link_instagram_contact_customer` (o mesmo 42501 para cliente de outra
organização/apagado/inexistente e contato inexistente/anonimizado; grava
contato e conversa; religar troca); IG-4.7 A×B com papel real e ACL das
colunas novas e das cinco funções. A conversa WhatsApp "antiga" nasce por
INSERT com `updated_at` no passado (o trigger só age em UPDATE e `now()` é
constante na transação), o que torna a IG "a mais recente". Os C-IG-4.2 e
C-IG-4.3 tiram o filtro de canal (das RPCs reais, via `pg_get_functiondef`)
e veem a conversa IG ser devolvida e o aceite sumir da conversa WhatsApp ou
cair na IG. Fora do 79, a mesma Task rodou o 08 (sequência `fase6c`) e o 67d
(sequência própria, PostgreSQL local como `postgres`) verdes, e o bloco de
varredura de colunas do 67d contra o `ig79` depois da 1.4.

Fix round 1 da Task 1.4: a guarda passa a recusar mudar `unit_id` em qualquer
canal e cliente da conversa IG diferente do cliente do contato (IG-4.4 e
C-IG-4.4 crescem: conversa WhatsApp movida para a UA2 da mesma organização,
UPDATE e INSERT de conversa IG com cliente quando o contato não tem); o link
trava o cliente antes do contato (ordem do soft delete) e confere tudo de novo
sob os dois locks (IG-4.6 inalterado); e o IG-4.8 prova, pelo
`anonymize_customer` do platform_admin e pelo soft delete direto do owner, que
anonimizar o contato zera o `contact_name` da conversa IG dele e não o de outro
contato (C-IG-4.8: sem o trigger o nome sobrevive; sem o filtro do contato
todos somem).

**Task 1.6** (fix round 1 dos gates; migrations 120000/120100/120200/120300
editadas no lugar, nunca aplicadas fora de banco descartável). A
`store_instagram_account_connection` autoriza no SQL: o ator tem de ser
owner/gerente da unidade (em `unit_members`) ou platform_admin, E a unidade
tem de ter grant ativo do módulo `instagram`; ator nulo, unidade inexistente,
papel insuficiente e módulo não liberado caem no MESMO `42501
instagram_account_forbidden` (antes, unidade inexistente era `22023`). A
`disconnect_instagram_account` prende o ator à unidade DA CONTA (lida da linha
travada) com a mesma regra de papel, sem exigir o grant (desconectar funciona
depois da revogação); conta inexistente cai no mesmo `42501` (fix round 2;
antes era `P0002`, oráculo de existência). `service_role` perde INSERT/UPDATE/DELETE em
`instagram_contacts` (só lê; escrevem só `upsert_instagram_contact`,
`link_instagram_contact_customer` e o trigger de anonimização, os três
SECURITY DEFINER), e a guarda do contato recusa devolver `anonymized_at` a
nulo (`23514`, mesmo com um IGSID novo que satisfaz o CHECK). O CHECK de
identidade de `conversations` ganha `wa_chat_lid is null` no ramo do
Instagram. IG-6.1 (7914): sem grant (owner e também platform_admin), operador, owner de A na unidade B,
unidade inexistente, ator nulo e grant revogado com o mesmo `42501` e nenhuma
conta criada; owner e gerente com grant reaproveitam a mesma linha; o
platform_admin sem membership conecta em B. IG-6.2 (7915): operador, owner de
A na conta de B, gerente de B na conta de A, ator nulo e conta inexistente recebem `42501` com a
conta intacta (token legível); owner com o grant revogado e platform_admin
desconectam, com `disconnected_by` = ator. IG-6.3 (7916): UPDATE (de
`customer_id`), INSERT e DELETE diretos como `service_role` dão `42501`, a
leitura e o link pela RPC funcionam, desanonimizar dá `23514` e os escritores
são DEFINER. IG-6.4 (7917): conversa IG com `wa_chat_lid` (INSERT e UPDATE)
dá `23514`, WhatsApp com `wa_chat_lid` segue aceito e o CHECK validado cita
a perna nova. O IG-2.1 passa a conferir `service_role` só com SELECT em
contatos. Controles: C-IG-6.1 (7992) tira a perna de papel (o operador conecta)
e a perna do grant (conecta sem módulo) do corpo real, e transforma a guarda em
`(papel e grant) ou platform_admin` (o admin conecta sem módulo); C-IG-6.2
(7993) tira a perna de papel (o operador desconecta) e a amarração à unidade da
conta (owner de A desconecta a conta de B) e devolve o ramo `P0002` de conta
inexistente; C-IG-6.3 (7994) devolve UPDATE a `service_role`
(o IG-6.3 e o catálogo do IG-2.1 reprovam) e tira a perna da anonimização
irreversível; C-IG-6.4 (7995) recria o CHECK (NOT VALID + VALIDATE) sem a
perna. Todos conferem o corpo/CHECK/ACL restaurado contra o catálogo. Efeitos
nos casos antigos: o `pg_temp.ig79_store` passa a garantir, como `postgres`
e dentro da subtransação do caso, um grant ativo na unidade antes de conectar
(os casos das Tasks 1.2–1.5 já conectavam com owner/gerente da unidade); o
IG-6.1 usa o `pg_temp.ig79_store_raw`, sem esse efeito. O C-IG-4.2 muda de
expectativa: com o CHECK novo, a RPC do WhatsApp sabotada (sem o filtro de
canal) estoura `23514` ao tentar gravar o `wa_chat_lid` na conversa IG, em
vez de gravá-lo, e sem lid devolve a própria conversa IG (Y2) — o IG-4.2
continua reprovando. Decididos sem mudança (ver Evidências do Bloco 1 no
plano): FKs `on delete no action` não entraram, porque o RESTRICT atual não
aborta a exclusão da unidade sem conversa, e com conversa quem aborta é o
`conversations_unit_id_fk` RESTRICT da 013; a auditoria de
`instagram_settings` foi descartada, porque o `audit_trigger_func` lê
`NEW.id`, coluna que a tabela não tem.

**`lock_timeout` da 1.4 (fora do 79, duas sessões).** A migration faz
`set local lock_timeout = '5s'` logo após o `begin`. O 79 roda numa sessão só e
não consegue segurar um lock concorrente, então a prova é manual, num banco
descartável preparado até a 1.3 (mesma sequência acima):

```bash
# sessão A: segura ACCESS SHARE em conversations por 15 s
P -c "begin; lock table public.conversations in access share mode; select pg_sleep(15); commit;" &
P -c "select pg_sleep(2)"
P -f supabase/migrations/20261103120300_conversations_instagram_channel.sql
#   -> ERROR: canceling statement due to lock timeout (exit 3, ~5 s), coluna channel ausente
wait; P -f supabase/migrations/20261103120300_conversations_instagram_channel.sql   # exit 0
```

Controle: a mesma sequência com uma cópia da migration sem a linha do
`lock_timeout` espera o lock inteiro (13 s) e aplica.

**Task 1.5** (migrations `20261103120400_reservations_source_instagram.sql` e
`20261103120500_instagram_cron.sql`). Base acrescida no 79a (seção 3c):
`reservations.source` VERBATIM da 022 (o CHECK inline ganha o nome
automático `reservations_source_check`), `notification_outbox` da 028 com as
colunas e a ACL da 20261006003631, o corpo REAL de
`enqueue_confirmation_notification` e o trigger `enqueue_confirmation_after_insert`
VERBATIM da 028 (a única que define o corpo; a 20260817212500 só revoga o
EXECUTE, reproduzido), e o guard `notification_outbox_insert_scope` da
20261006003631, que o INSERT do trigger atravessa em produção. IG-5.1 com o
escritor real (`service_role`): reserva `instagram` aceita e UMA
`confirmation` pendente na unidade (D6: a confirmação vai pelo WhatsApp),
`whatsapp` não enfileira, `web` enfileira, origem fora da lista dá `23514`.
IG-5.2 catálogo: um único CHECK de origem, com o nome de produção, a lista
nova e validado; coluna `not null default 'web'`; trigger e corpo da 028
intactos. C-IG-5.1: o filtro do trigger trocado para `not in
('whatsapp','instagram')` (prova de D6) e o CHECK antigo de volta reprovam o
IG-5.1; C-IG-5.2: CHECK deixado NOT VALID, CHECK novo somado ao antigo (ADD
sem o DROP por nome) e corpo do trigger citando `instagram` reprovam o
IG-5.2. O arquivo de cron não roda no 79 (sem `pg_cron`): o gêmeo confere os
três jobs (nome, expressão, comando), o desagendamento por `jobid` antes de
cada `cron.schedule` e a varredura presa a `INBOUND_SWEEP_INTERVAL_MS`, com
quatro controles positivos. O `lock_timeout` de 5 s da 1.5 foi provado como o
da 1.4 (sessão A segurando ACCESS SHARE em `reservations`: a migration cai em
~5 s com `canceling statement due to lock timeout` e o CHECK fica intacto).

Fix round 1 da Task 1.5: antes do COMMIT a migration exige exatamente UM
CHECK de `source` (`reservations_source_check`, validado) e senão aborta com
P0001 `reservations_source_check_drift`. O IG-5.3 (7982) REAPLICA o arquivo
da migration pelo `\ir` (com `ON_ERROR_STOP` desligado só em volta dele, e o
`ERROR: reservations_source_check_drift` impresso é o esperado) sobre um
banco com drift — CHECK antigo web/whatsapp mais `reservations_source_drift79`
— e exige o erro e o catálogo intacto (o CHECK antigo não é trocado); depois
tira o drift, reaplica (tem de passar) e confere o catálogo original e o
IG-5.2. O controle positivo é manual, como o do `lock_timeout`:

```bash
# banco ig79 já com a 120400 aplicada; drift com outro nome
P -c "begin; alter table public.reservations drop constraint reservations_source_check;
      alter table public.reservations add constraint reservations_source_check check (source in ('web','whatsapp'));
      alter table public.reservations add constraint reservations_source_drift79 check (source <> ''); commit;"
P -f supabase/migrations/20261103120400_reservations_source_instagram.sql   # exit 3, reservations_source_check_drift, nada muda
# cópia sem o bloco `do $$ … $$;` da guarda de drift (o único `do $$` do arquivo)
node -e "const f=require('fs');const s=f.readFileSync('supabase/migrations/20261103120400_reservations_source_instagram.sql','utf8');const a=s.indexOf('do \$\$');const b=s.indexOf('\$\$;',s.indexOf('\$\$',a+4)+2)+3;if(a<0||b<3)process.exit(1);f.writeFileSync('/tmp/120400-sem-guarda.sql',s.slice(0,a)+s.slice(b))"
P -f /tmp/120400-sem-guarda.sql                                             # cópia sem o bloco do drift: exit 0, DOIS CHECKs de source sobrevivem
P -c "alter table public.reservations drop constraint reservations_source_drift79"
P -f supabase/migrations/20261103120400_reservations_source_instagram.sql   # restaura; o 79 volta a 77/77
```

O estado que a cópia sem guarda deixa (o CHECK novo somado a outro de
`source`) é o que o C-IG-5.2 (b) prova que o IG-5.2 reprova.

**Resultados observados em 20/10/2026** (PostgreSQL 18.6 local descartável,
loopback, banco recriado do zero): RED com `ERROR: 79: objetos do modulo
Instagram ausentes` (exit 3) antes da 1.1, `objetos da conta/contato do
Instagram ausentes` (exit 3) com só a 1.1 e `objetos da fila de inbound do
Instagram ausentes` (exit 3) com 1.1 e 1.2, `objetos de conversa do
Instagram ausentes` (exit 3) com 1.1–1.3; as quatro migrations cruas
aplicadas duas vezes e o 79 com 64/64 após cada aplicação (62/62 antes do
fix round 1); com a 1.5, RED `reservations_source_check sem a origem
instagram` (exit 3) com 1.1–1.4, 64/68 (só os quatro da 1.5 reprovando) com a
guarda da 1.5 removida numa cópia, e 68/68 depois da 120400 e de novo após
reaplicar as cinco (69/69 com o IG-5.3 do fix round 1), sem linha residual nas
tabelas novas, no `audit_log` da conta, segredo no Vault nem schema `net`.
Em 21/10/2026 (Task 1.6, mesmo ambiente, banco `ig79_fix` recriado do zero):
RED na guarda (exit 3) antes da 1.1; o 79 novo sobre as migrations ANTERIORES
à 1.6 dá 66/77 (exit 3: IG-6.1..6.4, IG-2.1 e os controles C-IG-2.1, C-IG-4.2 e
C-IG-6.1..6.4 reprovando); com as migrations da 1.6 cruas, 77/77 após a
primeira aplicação, 77/77 após reaplicar as cinco e 77/77 repetindo o 79 no
mesmo banco, sem linha residual nas tabelas novas, no `audit_log` das
tabelas do módulo nem segredo `instagram-account-*` no Vault. Fix round 2 da
1.6 (banco `ig79_fix2`): o 79 sobre as migrations do commit anterior dá 75/77
(exit 3: IG-6.2 e C-IG-6.2 reprovando pelo `P0002` de conta inexistente);
com a migration corrigida, 77/77 após aplicar, após reaplicar as cinco e
repetindo o 79, sem resíduo. Fix round 3 (21/10/2026, depois do rebase que
renomeou as migrations para 20261021…): com as cinco em CRLF na cópia de
trabalho (`ig79_fix3a`), 77/77 após aplicar e após reaplicar (antes do ajuste
dos controles, 73/77: C-IG-4.2, 4.3, 4.6 e 4.8); com cópias sem CR das cinco
(`ig79_fix3b`), 77/77 após aplicar e após reaplicar; o próprio 79 em CRLF
sobre o `ig79_fix3a`, 77/77; RED na guarda (exit 3) nos dois bancos.

**Task 4.0b** (migration `20261103120600_instagram_contact_reservation_atomic.sql`,
Rulings R4-a/R4-b). Base acrescida no 79a (seção 3d): `reservations.table_id`
(sem a FK para `tables`), o índice único da mesa da 056 VERBATIM (é o que
devolve o 23505), `applied_discount_percent` da 051 e as três colunas de
pagamento da 20260527140000 — as colunas que o `reserveSlot` grava e que a RPC
nova insere. O 79a continua recusando rodar depois das migrations do Instagram:
quem já tinha um `ig79` recria o banco. A migration roda DEPOIS da 200100 e da
200300 também na reaplicação, porque recria `record_instagram_contact_reservation`
e `link_instagram_contact_customer`. IG-7.1 (7983)
`create_instagram_contact_reservation`: outra unidade da organização, outro
cliente (identidade declarada divergente, M-1), cliente de outra organização,
cliente apagado, contato anonimizado, sem cliente e inexistente, origem
`whatsapp` ou nula, `customer_id` que não é uuid e linha nula recebem o MESMO
`42501 instagram_contact_reservation_forbidden` sem gravar; a válida devolve
id/status/payment_status, grava a reserva `instagram` na unidade do contato,
UMA linha no ledger e a confirmação pendente (D6). IG-7.2 (7984) teto de 3
ativas (pending/confirmed de hoje em BRT em diante): passada e cancelada não
contam, a 4ª recebe `P0001 instagram_contact_reservation_limit` sem gravar,
cancelar libera, outro contato do mesmo cliente tem teto próprio. IG-7.3
(7985) um CHECK provisório no ledger faz a RPC falhar com 23514 e nenhuma
reserva (nem outbox) sobra; a 2ª reserva na mesma mesa/dia/hora recebe o 23505
do índice como está. IG-7.4 (7986) `record_…` recusa reserva já no ledger de
outro contato e é no-op para o mesmo. IG-7.5 (7987) `link_…`: o primeiro link
não conta, três trocas passam, a 4ª em 30 dias dá `P0001
instagram_contact_link_limit` sem gravar, cliente de outra organização segue
com o 42501 (identidade antes do teto), religar o mesmo cliente não conta e a
janela vencida abre outra. IG-7.6 (7988) ACL das três (DEFINER, `search_path`
vazio, EXECUTE só `service_role`) e das colunas novas do contato (leitura de
membro, sem escrita pela API). Controles: C-IG-7.1 tira do corpo real a
cláusula do cliente ligado, a da unidade, a do anonimizado e a da origem;
C-IG-7.2 teto 3→4 e sem os filtros de status e de data; C-IG-7.3 o INSERT do
ledger engolindo o erro (sobra reserva sem ledger); C-IG-7.4 `record_…` sem a
recusa do dono; C-IG-7.5 teto de trocas 3→4, religar contando e janela que
nunca vence; C-IG-7.6 EXECUTE para `authenticated` e a RPC como INVOKER. Todos
conferem o corpo/ACL restaurado contra o catálogo.

**Resultados da Task 4.0b** (30/10/2026, PostgreSQL 18 local descartável,
loopback, banco recriado do zero): RED na guarda nova (exit 3) com
200000–200400; 89/89 após aplicar a 200600, 89/89 após reaplicar as seis
(duas execuções do 79 no mesmo banco), 89/89 com a 200600 em CRLF e com cópias
LF das seis, sem linha residual em `reservations`, `instagram_contacts`, ledger,
`customers` de teste, outbox nem constraint provisória.

**Task 4.0d** (mesma migration `20261103120600`, ainda local). Base acrescida no 79a
(seção 3d): `public.tables(id, unit_id)`, só o que a RPC lê. `create_…` agora
trava o estado da linha: IG-7.7 (7919) recusa com o MESMO 42501, sem gravar,
status `cancelled`/`completed`/nulo, `payment_status` `paid`/`pending_payment`, valor e
vencimento de pagamento, mesa de OUTRA unidade, mesa inexistente e `table_id`
que não é uuid; passam `pending` com `not_required` e mesa da unidade, e
`confirmed` sem mesa e sem pagamento. `record_…` perde o EXECUTE de `service_role`
(fura o teto): os casos IG-2.5 e IG-7.4 a chamam como dono e o IG-7.6 confere
que ninguém da API a executa (a chamada como `service_role` dá 42501). Controles:
C-IG-7.7 (7958) tira do corpo real a trava de status, a de `payment_status`, a de
valor, a da unidade da mesa, a de status nulo e a de vencimento; C-IG-7.8 (7959) dá EXECUTE de `record_…` a
`service_role`. O IG-7.3 passa a criar a mesa em `tables`. Resultado (30/10/2026,
PG 18 local descartável na porta 55452): RED com a migration da 4.0b (7918,
7919, 7922, 7932, 7958, 7959 e 7988 reprovam; 85/92); GREEN 92/92 após aplicar,
após reaplicar as seis (a 200600 em CRLF e em LF) e com o 79 em CRLF e em LF
(a cópia LF do 79 precisa ficar em `supabase/tests/local-preflight/`: o `ir` do
IG-5.3 é relativo ao arquivo).

**Task 4.5** (migrations `20261103120700_whatsapp_automation_source_instagram.sql`,
`20261103120800_instagram_account_cas_connected_at.sql` e
`20261103120900_instagram_message_claim_release.sql`). Base acrescida no 79a
(seção 3e): os stubs que o corpo de `app_private.whatsapp_automation_post_inner`
exige (as tabelas do `%rowtype` e só as colunas que o caminho medido lê),
`units.slug/timezone`, `reservations.satisfaction_rating` (011),
`public.normalize_br_phone` (060) e colunas do stub de jobs. Quem já tinha um
`ig79` recria o banco. IG-8.1 (7907) chama o corpo REAL do POST final
(`p_confirm_only`, snapshot de reserva) com o MESMO job/cerca variando só
`resource.source`: `desconhecida`, vazia, `INSTAGRAM` e nula dão
`snapshot_invalid` (prova de que o caminho chega à validação do snapshot);
`web`, `whatsapp` e `instagram` passam dela (o job sem `claimed_until` cai
depois em `authority_changed`, sem POST); catálogo com a lista nova uma vez e a
antiga ausente, DEFINER e sem EXECUTE de API. IG-8.2 (7948) CAS por
`connected_at`: a geração lida aplica (`true`); depois de avançar o
`connected_at` (a reconexão; `now()` é constante na transação) a antiga devolve
`false` sem efeito (status, erro, token no Vault e carimbo intactos) e a nova
aplica; geração nula `22023`; só as versões de 4 argumentos existem, DEFINER,
EXECUTE só `service_role`. Os casos antigos que chamam essas duas RPCs passam
a geração atual (`pg_temp.ig79_cat`) e embrulham o booleano para manter o
`ok` de antes. IG-8.3 (7949) `release_instagram_message_claim`: claim errado,
outra conta e outro `mid` devolvem `false` sem tocar a linha; o certo libera
(`claim_id` nulo, lease vencido) e então o claim velho não libera de novo nem
completa, e um claim novo assume na hora; linha `done` não é liberada; DEFINER,
`search_path` vazio, EXECUTE só `service_role`. Controles: C-IG-8.1 (7968) lista
antiga, sem a perna da origem e EXECUTE para `service_role`; C-IG-8.2 (7969)
set_status sem o CAS, record_refresh sem o CAS e o overload de 3 argumentos de
volta; C-IG-8.3 (7977) release sem a perna do claim, sem a de `processing` e
EXECUTE para `authenticated`. Resultado (30/10/2026, PG 18 local descartável na
porta 55452, initdb novo): RED na guarda nova (exit 3) com 200000–200600; RED
por caso com o corpo ANTERIOR do `post_inner` (o da 20261019193132) no lugar da
200700: 96/98 (IG-8.1 e C-IG-8.1 reprovam); GREEN 98/98 após aplicar, após
reaplicar as nove em ordem e repetindo o 79; num banco novo, 98/98 com as três
migrations novas em CRLF e com o 79 em CRLF e em LF, sem resíduo (clientes,
reservas, jobs, contas, ledger, segredos `instagram-account-*`).

O que NÃO prova: o caminho PostgREST/JWT real (papel e claims simulados no SQL)
nem o ACL do banco de produção (isso é do `audit-function-acl.ts`). A
classificação das RPCs na allowlist é do
`scripts/function-acl-allowlist.test.ts`. Nem o BYPASSRLS do dono: as
funções SECURITY DEFINER sobre tabelas FORCE RLS sem policy (contas, ledger,
e o trigger de anonimização sobre contatos) dependem de o dono efetivo ter
BYPASSRLS, e no harness o dono é superusuário. Nem a cifra do Vault: o stub
guarda o valor em claro. Nem o `pg_net` real (assinatura, fila assíncrona e
`net._http_response`) e nem o agendamento no `pg_cron`. Nem concorrência de
verdade nas cercas da fila e do ledger: o 79 prova os claims e o finalize em
sequência, numa sessão; duas sessões simultâneas dependem do lock de linha do
Postgres no UPDATE/`on conflict` e do precedente da 113 (os scripts de duas
sessões no estilo do 24/61b não foram escritos para o 79).

### 80 — Camada global do prompt e guard de valor em settings

Até 2026-10-29 este pré-voo se chamava 78/78a e a migration `20261020150000`; foi renumerado porque a `main` passou a ter outro 78 (serviço v2) e migrations aplicadas com timestamp posterior. Os identificadores do fixture (`ai78_*`, UUIDs `a0d78000-…`) ficaram como estavam.

Banco próprio, base do 75 (00 → 01 → 09a → 106 → 75a → migration
`20261019180000`), mais o `80a-ai-prompt-bootstrap.sql`: default privileges que
emulam o Supabase (ALL nas tabelas novas de `public` e EXECUTE nas funções novas
de `public` para `anon`/`authenticated`/`service_role`, sem os quais o `revoke`
da migration não teria o que tirar), dois platform_admin sem membership, U1 com
owner/gerente/operador, U2 com gerente, um usuário sem papel e as linhas
iniciais de `settings`. O 80a **recusa rodar depois da migration**. A migration
roda **crua**, sem `psql -1`. O 80 zera a história em modo `replica` (só no
harness: desliga o append-only e as FKs), reaplica a migration por `\i` (o seed
recria a v1), recoloca as linhas de `settings`, mede, e no fim reaplica a
migration de novo para o P8. Roda **da raiz do repo** e pode ser repetido.

```bash
export PGCLIENTENCODING=UTF8
PG="/c/Program Files/PostgreSQL/18/bin"   # ou o do scoop
"$PG/dropdb.exe"   -h 127.0.0.1 -p 55432 -U postgres --if-exists ai80
"$PG/createdb.exe" -h 127.0.0.1 -p 55432 -U postgres ai80
P() { "$PG/psql.exe" -h 127.0.0.1 -p 55432 -U postgres -d ai80 -X -q -v ON_ERROR_STOP=1 "$@"; }
P -f supabase/tests/local-preflight/00-bootstrap.sql
P -f supabase/tests/local-preflight/01-audit.sql
P -f supabase/tests/local-preflight/09a-advisor-bootstrap.sql
P -f supabase/migrations/20260910120000_106_advisor_private_rls_helpers.sql
P -f supabase/tests/local-preflight/75a-settings-write-acl-bootstrap.sql
P -f supabase/migrations/20261019180000_settings_write_role_guard.sql
P -f supabase/tests/local-preflight/80a-ai-prompt-bootstrap.sql
P -f supabase/tests/local-preflight/80-ai-prompt-and-settings-value.sql   # RED: aborta na guarda (migration ausente)
P -f supabase/migrations/20261029120100_ai_global_prompt_and_settings_value_guard.sql
P -f supabase/tests/local-preflight/80-ai-prompt-and-settings-value.sql   # GREEN
P -f supabase/migrations/20261029120100_ai_global_prompt_and_settings_value_guard.sql
P -f supabase/tests/local-preflight/80-ai-prompt-and-settings-value.sql   # GREEN de novo (idempotência)
P -f supabase/tests/local-preflight/75-settings-write-acl.sql             # V5: regressão do 75, 20 e 20
P -f supabase/tests/local-preflight/80-ai-prompt-and-settings-value.sql   # de novo: o 75 reaplicou a classe antiga
```

O 80 imprime os ordinais 8001–8031 e a contagem: **esperado 31 e 31**. Cada caso
confere o SQLSTATE, a mensagem e o efeito (retrato do slot, das versões e do
ledger, ou o valor gravado). P1–P9 são a camada global: publicação, recusa a
quem não é platform_admin (inclusive `service_role` com grant temporário, que
cai no guard do corpo), conflito `40001`, corpo e nota inválidos (`22023`),
NUL recusado pelo Postgres antes da função (o caso registra os códigos
medidos), bordas aceitas, rollback e suas recusas, append-only para todo papel,
ACL/RLS/policies, quem lê, e a idempotência (P8, ao fim, com o slot antes movido para a v3: reaplicar não pode devolvê-lo à v1). O P6 também mede que o dono não apaga nem trunca o slot. V1–V7 são `settings`:
as 3 chaves factuais gravadas por gerente/owner, o role guard primeiro (operador
com valor inválido recebe `42501`, não `22023`), valor inválido para gerente e
`service_role`, cada limite da tabela (lista literal), o enum de `agent_mode`,
chave fora da tabela não validada e linha legada acima do limite. C1–C9 são os
controles positivos, cada um num subbloco desfeito: sem o trigger append-only,
sem o guard de valor, classe antiga, dono sem `BYPASSRLS`, RPC sem o guard de
admin, sem a checagem de `expected`, sem a validação de corpo/nota (o CHECK é a
rede) sem a checagem de versão (a FK composta é a rede) e, no C9, um seed de slot com `do update` (o P8 acusaria a volta à v1). As mutações de corpo
saem de `pg_get_functiondef` recortando entre os marcadores `-- <x>`/`-- </x>`
da migration e falham se o marcador sumir.

**C4 e o `BYPASSRLS`:** localmente o `postgres` é superusuário e não mede nada.
O C4 passa as três tabelas e a RPC a um dono **não superusuário**: sem
`BYPASSRLS`, sob `FORCE RLS` e sem policy de escrita, a RPC não enxerga o slot;
com `BYPASSRLS`, publica. Em produção o dono é o `postgres`, com
`rolbypassrls = true` medido em 2026-09-27 e 2026-10-17. Reconferir com leitura
autorizada antes do `db push`.

**Resultados observados em 20/10/2026** (PostgreSQL 18.6 local descartável,
loopback, banco recriado do zero): RED com `ERROR: 78: migration do prompt
global ausente` (exit 3); 31/31 depois da migration e 31/31 depois de
reaplicá-la; o 75 deu 19/20 no mesmo banco antes do ajuste do S9 (só
`agent_mode`, com `22023`), e 20/20 depois; o 78 de novo, 31/31. Antes dos triggers do slot, o P6 novo
apagou o slot como dono (o preparo do P8 abortou com `prompt_slot_invalid`). NUL medido:
literal `E'\000'` → `22021`, `chr(0)` → `54000`, JSON `"\u0000"` → `22P05`.

O que NÃO prova: PostgREST/JWT real, nem o atributo `BYPASSRLS` do dono em
produção. A paridade SQL↔TS (seed, placeholders, limites, enum) é do
`src/lib/global-prompt-sql-twin.test.ts`; a das chaves da Gestão, do
`scripts/settings-write-acl.test.ts`.

### 81 — Planta do salão

Pré-voo das migrations `20261030120000_planta_do_salao_layout.sql` (layout de
mesas e salões, trigger `guard_plan_write`, RPC `save_hall_plan`) e
`20261030120100_planta_do_salao_presenca.sql` (carimbos `arrived_at`/`released_at`,
mesa na fila, triggers `guard_presence_stamps`/`guard_same_unit_table`, policy de
super-admin em `walk_ins`, 4 RPCs de presença). Roda num contêiner descartável
da imagem do Supabase, **sem rede**, porque o `81a` substitui `auth.uid()`/`auth.role()`
e precisa de `supabase_admin`.

O `81a-planta-do-salao-bootstrap.sql` projeta a produção: orgs/units com
`is_public`, `unit_members`, `platform_admins`, `app_private` com a ACL de
produção (USAGE só para `postgres` e `service_role`), helpers na forma de
produção, `halls`/`tables`/`customers`/`reservations`/`waitlist`/`walk_ins` com
as constraints, os triggers (`enforce_operador_no_cancel`, `stamp_cancelled_at`,
`updated_at`), `FORCE RLS` em reservations e waitlist, policies e grants reais.
Fixture: unidades A e B; OWN/GER/OPE em A, GERB em B, outsider e platform_admin
sem membership; salões S1/S2 em A e SB em B; reservas R1–R7 e RB, fila W1–W4 e
WB, passantes P1/P2 e PB (UUIDs `a0d81000-…`). O 81a roda como `supabase_admin`
e termina com `set role postgres`; o resto roda como `postgres`. As migrations
rodam **cruas**, sem `psql -1`. Roda **da raiz do repo**.

```bash
docker run -d --name planta81-pg --network none -e POSTGRES_PASSWORD=x \
  public.ecr.aws/supabase/postgres:17.11.0.004
P()  { docker exec -i planta81-pg psql -U postgres       -d postgres -X -q -v ON_ERROR_STOP=1; }
PA() { docker exec -i planta81-pg psql -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1; }
PA < supabase/tests/local-preflight/81a-planta-do-salao-bootstrap.sql
P  < supabase/tests/local-preflight/81-planta-do-salao.sql            # RED
P  < supabase/migrations/20261030120000_planta_do_salao_layout.sql
P  < supabase/tests/local-preflight/81-planta-do-salao.sql            # L verde, P vermelho
P  < supabase/migrations/20261030120100_planta_do_salao_presenca.sql
P  < supabase/tests/local-preflight/81-planta-do-salao.sql            # GREEN
P  < supabase/migrations/20261030120000_planta_do_salao_layout.sql    # reaplicar as duas
P  < supabase/migrations/20261030120100_planta_do_salao_presenca.sql
P  < supabase/tests/local-preflight/81-planta-do-salao.sql            # GREEN de novo
docker rm -f planta81-pg
```

Cada caso roda num subbloco sempre desfeito (errcode sentinela `P8181`), troca
papel e claims por `set_config` e confere SQLSTATE, mensagem, DETAIL e o
efeito. O arquivo termina com a tabela de resultados, a contagem e um `DO` que
aborta se algum caso divergir; tudo em `rollback`, então pode ser repetido.

- **L-1…L-20 (8101–8130), layout:** owner, gerente, platform_admin e
  `service_role` gravam `plan_*`; operador recebe `42501 plan_write_forbidden`
  direto ou pela RPC, inclusive salvando a planta idêntica (L-10b), mas segue
  mudando `max_capacity` e criando mesa sem `plan_*`; salão de outra unidade e
  inexistente caem no mesmo `42501 hall_plan_forbidden`; payload com mesa de
  outro salão, de outra unidade, inexistente ou repetida → `42501`; revisão
  velha → `40001 hall_plan_stale`; mesa parcial, `round` com w≠h, parede
  inválida, chave faltando, medida não inteira ou em texto, mais de 500 mesas →
  `22023 hall_plan_invalid` ou CHECK; anon sem EXECUTE; `authenticated` sem
  claims recusado pelo trigger.
- **L-21…L-22 (8133–8137):** salão com só a largura, entrada sem a distância e
  `save_hall_plan` com profundidade nula → `23514` (`num_nulls` nos CHECKs de
  `halls`; o L-CP3 recria o CHECK na forma antiga e mostra que ele aceitava meia
  planta, porque `between 200 and null` dá NULL); platform_admin salvando S1 com
  uma mesa de B pendurada nele (`tables.hall_id` não tem FK composta) →
  `42501 hall_plan_forbidden`, pelo filtro `t.unit_id` da RPC.
- **L-CP / L-CP2 (8131–8132), controles:** sem o trigger o operador grava
  `plan_*`; com o trigger mas sem o modo estrito (GUC
  `planta.strict_plan_write`) o L-10b passa. Prova que o GUC é o que barra a
  planta idêntica do operador: a RPC é INVOKER e não alcança `app_private`
  (sem USAGE para `authenticated`), então a checagem de papel fica no trigger.
- **P-1…P-14 (8201–8244), presença:** chegada grava `now()` mesmo com valor
  forjado e repetir não muda o horário; só `pending`/`confirmed` de hoje ou
  ontem (BRT); liberar exige chegada; carimbo gravado é final; desfazer só antes
  de liberar; `status` intacto e operador continua sem cancelar; outra unidade e
  inexistente no mesmo `42501 presence_forbidden`; sentar da fila só de
  `waiting`/`notified` e numa mesa da mesma unidade (`table_unit_mismatch`);
  liberar passante mantém `seated` e "Foi embora" continua valendo; P-12 confere
  que contagens por status e número de linhas não mudam (invariante de
  métricas); ninguém nasce com carimbo; anon sem EXECUTE nas 4 RPCs.
- **P-CP / P-CP2 (8245–8246), controles:** sem o trigger o UPDATE forjado do
  P-1b grava `2000-01-01`; sem a policy `platform_admin_all_walk_ins` o P-11a
  recusa.

**Resultados observados em 31/10/2026** (imagem `supabase/postgres:17.11.0.004`,
sem rede, contêiner recriado do zero): 2/83 antes das migrations, 37/83 só com a
de layout, **83/83** com as duas e 83/83 de novo depois de reaplicá-las. Os
casos 8133–8135 e 8137 deram FAIL contra a versão anterior das migrations (sem
`num_nulls` e sem o filtro de unidade) e PASS depois da correção.

O que NÃO prova: PostgREST/JWT real nem o `BYPASSRLS` do `postgres` de
produção. As RPCs são INVOKER e não dependem dele; os triggers são DEFINER e só
leem `unit_members`, `platform_admins` e `tables`.

**Desde a 20261104120000 (§82), o 81 espera o estado final:** L-4 e L-5a
(operador mudando capacidade ou criando mesa sem `plan_*`) passam a
`42501 layout_write_forbidden`; os controles L-CP e L-CP2 desligam também os
triggers `*_write_role_guard`; o L-22 desliga `tables_write_unit_hall_guard` para
montar a mesa de B pendurada em S1 e seguir medindo o filtro `t.unit_id` da
`save_hall_plan`. Rodar o 81 com as três migrations. Reaplicar a 20261030120100
depois da 20261104120000 falha com `42P13` (ela recria a RPC com retorno
`void`); só a 20261104120000 é reaplicada.

### 82 — Endurecimento da planta

Pré-voo da migration `20261104120000_planta_endurecimento.sql`: escrita em
`tables`, `halls` e `hall_schedules` só para owner, gerente ou platform_admin
(trigger `guard_layout_write`, `42501 layout_write_forbidden`), mesa presa à
unidade do salão (trigger `guard_table_hall_unit`, `42501 hall_unit_mismatch`)
e `set_reservation_presence` devolvendo `boolean`. Mesmo contêiner, motor e
fixtures do 81; o `82a-planta-endurecimento-bootstrap.sql` acrescenta
`hall_schedules` no estado de produção (conferido por MCP só leitura em
2026-11-04) com os horários H1 (S1), H2 (S2) e HB (SB). Roda **da raiz do repo**.

```bash
docker run -d --name planta82-pg --network none -e POSTGRES_PASSWORD=x \
  public.ecr.aws/supabase/postgres:17.11.0.004
P()  { docker exec -i planta82-pg psql -U postgres       -d postgres -X -q -v ON_ERROR_STOP=1; }
PA() { docker exec -i planta82-pg psql -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1; }
PA < supabase/tests/local-preflight/81a-planta-do-salao-bootstrap.sql
P  < supabase/migrations/20261030120000_planta_do_salao_layout.sql
P  < supabase/migrations/20261030120100_planta_do_salao_presenca.sql
P  < supabase/tests/local-preflight/82a-planta-endurecimento-bootstrap.sql
P  < supabase/tests/local-preflight/82-planta-endurecimento.sql       # RED
P  < supabase/migrations/20261104120000_planta_endurecimento.sql
P  < supabase/tests/local-preflight/82-planta-endurecimento.sql       # GREEN
P  < supabase/tests/local-preflight/81-planta-do-salao.sql            # GREEN
P  < supabase/migrations/20261104120000_planta_endurecimento.sql      # reaplicar
P  < supabase/tests/local-preflight/82-planta-endurecimento.sql       # GREEN de novo
P  < supabase/tests/local-preflight/81-planta-do-salao.sql
docker rm -f planta82-pg
```

- **H-1…H-3 (8401–8411):** operador recebe `42501 layout_write_forbidden` ao
  criar, mudar capacidade, desativar, trocar de salão e apagar mesa; criar,
  renomear e apagar salão; criar, ligar caução e apagar horário.
- **H-4 (8412–8419):** owner, gerente, platform_admin sem membership e
  `service_role` fazem as mesmas escritas.
- **H-5, H-6, H-11, H-13 (8420–8424):** gerente só de B não enxerga mesa de A;
  gerente de A não move mesa para B nem horário de S1 para SB; operador segue
  lendo mesas, salões e horários (4/2/2); `authenticated` sem claims recusado.
- **H-7, H-8 (8425–8430):** mesa de A em salão de B, por platform_admin ou
  `service_role`, e salão inexistente → `42501 hall_unit_mismatch` (o BEFORE
  vem antes da FK); salão com mesas não muda de unidade; salão vazio muda.
- **H-9, H-10 (8431–8433):** gerente apaga S1 com horário e mesas (a cascata
  passa pelos triggers com o salão já apagado); `save_hall_plan` segue para
  gerente e recusa o operador.
- **H-12 (8434–8439):** `true` na primeira chegada; `false` na chegada
  repetida (horário mantido), no desfazer sem chegada e na liberação repetida;
  anon sem EXECUTE; gerente só de B → `42501 presence_forbidden`.
- **H-CP1…H-CP3 (8440–8442), controles:** sem `tables_write_role_guard` o
  operador muda a capacidade; sem `tables_write_unit_hall_guard` a mesa vai para salão
  de B; sem `hall_schedules_write_role_guard` o operador apaga horário.
- **H-8c, H-8d, H-7e, H-7f, H-13b (8443–8447):** salão vazio com bloqueio ou
  data especial não muda de unidade (o 82a projeta `table_blocks` e
  `special_dates` só com o vínculo); gerente só de B e operador pendurando mesa
  em salão de B recebem `layout_write_forbidden`, não `hall_unit_mismatch` (o
  guard de papel dispara antes do de unidade: sem oráculo da unidade do salão);
  DELETE sem claims não apaga nada (a RLS filtra antes do trigger).
- **H-CP4, H-CP5, H-5c, H-3d, H-8e (8448–8452):** sem `halls_write_role_guard` o
  operador renomeia salão; sem `halls_write_unit_change_guard` salão com mesas muda
  de unidade; operador de A que é gerente de B não move mesa de A para B
  (unidade antiga conferida); gerente de A não cria horário em salão de B nem muda
  a unidade de um salão para B.

**Resultados observados em 04/11/2026** (imagem `supabase/postgres:17.11.0.004`,
sem rede, contêiner novo): **18/52 antes da migration** (os 34 FAIL são a
falha: operador gravando tudo, mesa em salão alheio, RPC sem retorno, triggers
inexistentes nos controles), **52/52** depois e 52/52 com a migration
reaplicada; 81 em 83/83 nas duas rodadas.

O que NÃO prova: PostgREST/JWT real nem concorrência (o `FOR SHARE` do
`guard_table_hall_unit` contra a mudança de `halls.unit_id` não tem caso de
duas sessões). Os triggers são DEFINER e só leem `unit_members`,
`platform_admins`, `halls`, `tables`, `hall_schedules`, `table_blocks` e
`special_dates`.

### 83 — Escolha de mesa

Pré-voo das migrations da escolha de mesa (spec
`docs/superpowers/specs/2026-11-04-escolha-de-mesa-design.md`). Mesmo contêiner,
motor e fixtures do 81/82; o `83a-escolha-de-mesa-bootstrap.sql` só acrescenta
tabelas que o 81a/82a não projetam, e fixtures que mudariam contagens do 81/82
(como a mesa T14 em S1) nascem dentro da transação desfeita do 83. Roda **da
raiz do repo**.

```bash
docker run -d --name mesa83-pg --network none -e POSTGRES_PASSWORD=x \
  public.ecr.aws/supabase/postgres:17.11.0.004
P()  { docker exec -i mesa83-pg psql -U postgres       -d postgres -X -q -v ON_ERROR_STOP=1; }
PA() { docker exec -i mesa83-pg psql -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1; }
PA < supabase/tests/local-preflight/81a-planta-do-salao-bootstrap.sql
P  < supabase/migrations/20261030120000_planta_do_salao_layout.sql
P  < supabase/migrations/20261030120100_planta_do_salao_presenca.sql
P  < supabase/tests/local-preflight/82a-planta-endurecimento-bootstrap.sql
P  < supabase/migrations/20261104120000_planta_endurecimento.sql
P  < supabase/tests/local-preflight/83a-escolha-de-mesa-bootstrap.sql
P  < supabase/migrations/20261105130000_mesas_reservaveis_combinacoes.sql
P  < supabase/tests/local-preflight/83-escolha-de-mesa.sql            # RED da Task 2 (só C-* passam)
P  < supabase/migrations/20261105130100_ocupacao_multi_mesa.sql
P  < supabase/tests/local-preflight/83-escolha-de-mesa.sql            # RED da Task 3 (só K-* falham)
P  < supabase/migrations/20261105130200_links_escolha_mesa.sql
P  < supabase/tests/local-preflight/83-escolha-de-mesa.sql            # GREEN
P  < supabase/tests/local-preflight/81-planta-do-salao.sql            # segue verde
P  < supabase/tests/local-preflight/82-planta-endurecimento.sql       # segue verde
P  < supabase/migrations/20261105130000_mesas_reservaveis_combinacoes.sql   # reaplicar
P  < supabase/migrations/20261105130100_ocupacao_multi_mesa.sql             # reaplicar
P  < supabase/migrations/20261105130200_links_escolha_mesa.sql              # reaplicar
P  < supabase/tests/local-preflight/83-escolha-de-mesa.sql            # GREEN de novo
# E1 (anon) e E2 (Instagram com mesas juntas): sem a 130400 só os IG-M-* falham (42883).
P  < supabase/migrations/20261105130300_fechar_anon_insert_reservations.sql
P  < supabase/migrations/20261105130400_instagram_reserva_multi_mesa.sql
P  < supabase/tests/local-preflight/83-escolha-de-mesa.sql            # GREEN (inclui A-* e IG-M-*)
P  < supabase/migrations/20261105130400_instagram_reserva_multi_mesa.sql    # reaplicar
P  < supabase/tests/local-preflight/83-escolha-de-mesa.sql            # GREEN de novo
docker rm -f mesa83-pg
```

Para o RED da Task 1, rode o 83 antes da 20261105130000 (só os C-* contam).

**Backfill** (contêiner próprio: a semente fica gravada e mudaria as contagens
do 81/82/83). Mesma base até o 83a, então:

```bash
P  < supabase/migrations/20261105130000_mesas_reservaveis_combinacoes.sql
P  < supabase/tests/local-preflight/83b-backfill-semente.sql
P  < supabase/migrations/20261105130100_ocupacao_multi_mesa.sql   # NOTICE com as contagens
P  < supabase/tests/local-preflight/83c-backfill-confere.sql      # "83c: PASS"
```

- **C-1 (8501–8505):** gerente salva combinações pela `save_hall_plan`; salvar
  o mesmo conjunto (em qualquer ordem) mantém o id e só atualiza a faixa; lista
  vazia desativa sem apagar; combinações podem dividir mesas; a que sai vira
  inativa e a nova nasce com id novo.
- **C-2, C-3 (8506–8510):** operador → `42501 hall_plan_forbidden`; mesa de
  outro salão, de outra unidade ou inexistente → o mesmo `42501`, sem gravar
  nada do payload (C-3d).
- **C-4 (8511–8513):** mesa não reservável (já desligada ou desligada no mesmo
  payload) ou inativa → `42501 combination_invalid`.
- **C-5 (8514–8521):** uma mesa só, conjunto repetido, mesa repetida, faixa em
  texto ou não inteira, chave faltando, objeto em vez de array, id que não é
  uuid, `bookable` que não é boolean → `22023 hall_plan_invalid`; faixa
  invertida → `23514` do CHECK.
- **C-6 (8522–8525):** desligar, desativar, mudar de salão ou apagar a mesa
  desativa as combinações dela; `bookable` ausente no payload não muda a mesa.
- **C-7 (8526):** a chamada nomeada de 4 argumentos (front publicado) resolve
  para a função nova e não mexe nas combinações.
- **C-8, C-9 (8527–8530, 8541–8542):** anon sem privilégio nas duas tabelas;
  outsider e gerente de B não veem; operador de A vê; platform_admin sem
  membership salva.
- **C-10 (8531–8538):** escrita direta pela API: operador e gerente de B →
  `layout_write_forbidden` (o guard de papel vem antes da RLS); salão de B,
  mesa de outro salão, reativar ou mover combinação → `combination_invalid`;
  `DELETE` sem privilégio; salão com combinação não muda de unidade.
- **C-CP1, C-CP2 (8539–8540), controles:** sem o guard de membro a mesa não
  reservável entra; sem o trigger de desativação a combinação segue ativa.

**Resultados observados em 05/11/2026** (imagem `supabase/postgres:17.11.0.004`,
sem rede, contêiner novo): **0/42 antes da migration**, **42/42** depois e
42/42 com a migration reaplicada; 81 em 83/83 e 82 em 52/52 com ela aplicada.

Task 2 (migration `20261105130100_ocupacao_multi_mesa.sql`). O 83a projeta
`settings` (duração 90 em A, B sem a chave) e as colunas de bloqueio por mesa
de `table_blocks` (nullable só aqui, para o 82 seguir inserindo só o vínculo).
Horários relativos ao `now()` da transação em BRT (tokens D1, DN0/TN0,
DN30/TN30), então o resultado não depende do relógio do contêiner.

- **S-1…S-7, S-CP (8550–8559), sincronia:** INSERT com mesa cria a linha que
  bloqueia com janela [data+hora BRT, +90 min); trocar `table_id` troca a linha;
  nulo apaga; `seat_waitlist_entry` e passante sentado criam linha sem janela;
  backfill das reservas, passantes e fila do 81a; cancelar zera `blocks_slot`;
  mesa de outra unidade na reserva → `42501 table_unit_mismatch`; mudar a hora
  recalcula a janela. Controle: sem o trigger de sincronia, nenhuma linha nasce.
- **X-1…X-4 (8560–8564), exclusão:** 19:00 e 19:30 na mesma mesa → `23P01
  occupant_tables_no_overlap`; 19:00 e 20:30 passam; combinação T13+T14 e T14
  sozinha sobrepostas via `insert_reservation_with_tables` → `23P01` sem deixar
  linha da segunda (X-3b). Controle: sem a exclusão, o X-1 grava.
- **R-1…R-15 (8570–8599, 8611–8620), RPCs da recepção:** operador junta
  mesas (`table_choice='staff'`, evento com números antes/depois, `status`
  igual); repetir é `noop` sem evento; mesa ou reserva de B e id inexistente no
  mesmo `42501 seat_forbidden`; reserva de outro na janela → `conflict` sem
  gravar, e com `p_allow_overlap` grava com `overlap_ok` só na mesa em
  conflito; mudar a hora da sobreposta desfaz o `overlap_ok` e a exclusão volta
  (R-5d); bloqueio da mesa → `seat_blocked`; ajuste de pessoas guarda o
  original na primeira mudança e devolve `false` quando igual; mesa com
  passante sentado ou reserva que já chegou → `seat_taken`, passante liberado
  não segura; reserva cancelada → `seat_action_invalid`; anon sem EXECUTE,
  outsider `seat_forbidden`; `insert_reservation_with_tables` só service_role,
  recusa mesa não reservável e coluna fora da lista; platform_admin sem
  membership age; R-12 contagens por status idênticas depois de trocar, juntar
  e ajustar reserva, passante e fila; a recepção usa mesa não reservável e de
  outro salão; `occupant_tables`/`occupancy_events` sem escrita direta, sem
  leitura para anon e outsider, e só da própria unidade.
- **Backfill (83b/83c):** sobreposição por duração já existente vira
  `overlap_ok` na reserva pedida depois; cancelada entra sem bloquear; mesa de
  outra unidade, reserva de antes de ontem e passante esquecido sentado há
  dias ficam de fora.

**Resultados observados em 05/11/2026** (mesma imagem, contêiner novo): **42/97
com só a 20261105130000** (os 55 FAIL são os casos da Task 2), **97/97** com a
20261105130100 e 97/97 com as duas reaplicadas; 81 em 83/83 e 82 em 52/52 nas
duas rodadas; backfill `7 reservas, 1 com overlap_ok, 1 com mesa de outra
unidade ignoradas` e 83c PASS.

O que NÃO prova: PostgREST/JWT real e concorrência de duas sessões (a exclusão
`gist` e o `FOR NO KEY UPDATE` das mesas na `set_occupant_tables` não têm caso
de duas conexões). O caminho legado sentar passante pela tela não confere
`seat_taken`: só a RPC da recepção confere.

Task 3 (migration `20261105130200_links_escolha_mesa.sql`). O 83a projeta
`whatsapp_channels` mínimo (id, unit_id, display_phone), alvo da FK do link;
os canais de A e B nascem dentro da transação desfeita do 83.

- **K-1, K-2 (8601–8610, 8621–8622), `seat_choice_links`:** anon e gerente de
  A não leem nem gravam (sem privilégio); service_role grava e lê pelo hash;
  salão de B, canal de B e salão inexistente num link de A → o mesmo `42501
  seat_link_invalid`; service_role não altera link (sem UPDATE); token cru no
  lugar do hash, validade acima de 24 h e 51 pessoas caem nos CHECKs.
- **K-3 (8623–8629), `check_public_seat_map_rate_limit`:** anon e
  authenticated sem EXECUTE; 30 chamadas em 60 s passam e a 31ª não; outro IP,
  outra unidade e o modo token (`p_unit_id` nulo) têm balde próprio; chamada
  de mais de 60 s não conta e a de mais de 1 h é apagada; chave com o prefixo
  da fila de espera → `22023`; service_role sem acesso direto à contagem.
- **K-CP (8630), controle:** sem o trigger `seat_choice_links_guard`, o salão
  de B entra num link de A.

**Resultados observados em 05/11/2026** (mesma imagem, contêiner novo):
**97/117 com as duas primeiras** (os 20 FAIL são os K-*), **117/117** com a
20261105130200 e 117/117 com as três reaplicadas; 81 em 83/83 e 82 em 52/52.

O que NÃO prova: o advisory lock do limite contra duas sessões simultâneas
(mesmo desenho da `check_public_waitlist_rate_limit`) e a leitura do link pela
EF (Task 6).

Correções dos gates `saas-shield-br` da E1 (nas três migrations, ainda não
aplicadas em lugar nenhum):

- **X-5 (8631–8632):** UPDATE legado que troca hora e mesa juntas, com a mesa
  antiga ocupada na hora nova, passa (o trigger da janela agora se chama
  `reservations_occupant_sync_slot` e roda depois da sincronia). Controle: com
  a janela antes da sincronia, o mesmo UPDATE dá `23P01`.
- **A-1…A-3 (8633–8635):** anon não grava em `reservations` com ou sem mesa
  (`42501 permission denied`, migration `20261105130300`; antes dela, o guard
  da 130100 barrava só `table_id`/`table_choice`).
- **R-16, R-17 (8636–8637):** o conflito da `set_occupant_tables` não mostra
  nome de cliente de outra organização; `insert_reservation_with_tables` com
  cliente de outra organização → `22023 reservation_row_invalid`.
- **K-4 (8638–8639):** salão com link de escolha não muda de unidade;
  controle: o mesmo salão sem link muda.

**Resultados observados em 05/11/2026** (contêiner novo): **126/126** com as
três migrations e 126/126 com as três reaplicadas; 81 em 83/83 e 82 em 52/52;
backfill `7 reservas, 1 com overlap_ok, 1 com mesa de outra unidade ignoradas`
e 83c PASS.

Migration `20261105130300_fechar_anon_insert_reservations.sql` (drop da policy
`anon_insert_reservations` da 023b + `revoke insert` de anon em
`reservations`). Aplicar depois das três acima e rodar o 83, 81 e 82 de novo.
O P-13a do 81 (8238) passou a usar `service_role`: o trigger
`born_with_presence` é o que ele prova, e anon já não chega lá.

- **A-1…A-3 (8633–8635):** ver acima.
- **A-4…A-6 (8640–8642), controles:** devolvendo INSERT e policy dentro do
  subbloco, anon sem mesa volta a gravar; só o INSERT de volta, a RLS recusa
  (cada tranca segura sozinha); com as duas de volta, anon com mesa ainda cai
  no `reservation_table_forbidden` da 130100.
- **A-7 (8643):** catálogo sem a policy e `anon` sem `INSERT`.

**Resultados observados em 04/11/2026** (contêiner novo): **125/130 com as três
primeiras** (os 5 FAIL são A-1, A-2, A-3, A-5, A-7; 81 em 83/83), **130/130**
com a 130300 e 130/130 com as quatro reaplicadas; 81 em 83/83 e 82 em 52/52
nas duas rodadas.

E6b — link de escolha pelo Direct do Instagram (migration
`20261107130000_seat_link_instagram.sql`). O 83a projeta `instagram_accounts`
(id, unidade, username, status); as contas de A e B nascem na transação do 83.
Depois da 130400 e do 83 GREEN:

```bash
P  < supabase/tests/local-preflight/83-escolha-de-mesa.sql            # RED: só os K-IG-* falham (42703)
P  < supabase/migrations/20261107130000_seat_link_instagram.sql
P  < supabase/tests/local-preflight/83-escolha-de-mesa.sql            # GREEN
P  < supabase/tests/local-preflight/81-planta-do-salao.sql            # segue verde
P  < supabase/tests/local-preflight/82-planta-endurecimento.sql       # segue verde
P  < supabase/migrations/20261107130000_seat_link_instagram.sql       # reaplicar
P  < supabase/tests/local-preflight/83-escolha-de-mesa.sql            # GREEN de novo
```

- **K-IG-1, K-IG-6 (8670, 8675):** `service_role` grava link com a conta do
  Instagram de A (canal nulo) e o link do WhatsApp segue gravando com a conta nula.
- **K-IG-2, K-IG-3 (8671–8672):** conta de B num link de A e conta inexistente
  → o mesmo `42501 seat_link_invalid` (o BEFORE vem antes da FK).
- **K-IG-4 (8673):** canal do WhatsApp e conta do Instagram no mesmo link →
  `23514 seat_choice_links_one_channel_check`.
- **K-IG-5 (8674):** apagar a conta deixa o link com `instagram_account_id` nulo.
- **K-IG-7 (8676):** `anon` e `authenticated` sem `SELECT` na coluna nova.
- **K-IG-CP (8677), controle:** com o corpo anterior do guard (sem a perna do
  Instagram), a conta de B entra num link de A.
- **K-IG-8, K-IG-9 (8678–8679):** salão e conta (ou canal do WhatsApp)
  apagados no mesmo comando, como na cascata da unidade: o `set null` não
  esbarra no salão já apagado e o link some. O K-IG-9 é o defeito da
  20261105130200 (sem a migration dá `42501 seat_link_invalid`): o guard
  reconferia o salão em todo UPDATE.
- **K-IG-10, K-IG-11 (8680–8681):** UPDATE que troca o salão ou a conta por um
  de B segue recusado com `42501 seat_link_invalid`.
- **K-IG-CP2 (8682), controle:** com o guard conferindo o salão em todo UPDATE,
  a cascata do K-IG-9 cai em `42501`.

**Resultados observados em 06/11/2026** (imagem `supabase/postgres:17.11.0.004`,
sem rede, contêiner novo): **151/163 sem a migration** (os 12 FAIL são os
K-IG-*, o K-IG-9 com `42501`), **163/163** com ela e 163/163 reaplicada; 81 em
83/83 e 82 em 52/52.

O que NÃO prova: a leitura do @ pela EF `public-seat-map` (Fase 2, Vitest) nem
o grant real em produção (a coluna herda o grant de tabela do `service_role`).

### 83 — Aviso de mídia na rajada

Pré-voo da migration `20261105120000_conversation_media_notice.sql`: as RPCs
`record_conversation_media` (decide `deferred | notice_now | suppressed | duplicate`
sob `for update` da conversa) e `claim_conversation_media_notices` (`deferred` →
`claimed`, só desde `p_since`). O `83a-conversation-media-notice-bootstrap.sql`
cria só o mínimo de `public.conversations` (`messages`, `ai_lock_until`,
`last_message_at`, `updated_at`) e os default privileges do Supabase. Contêiner
novo, `--network none`; roda **da raiz do repo**. O `postgres` da imagem não é
superusuário: `lc_messages = 'C'` vai por `alter database` como `supabase_admin`.

```bash
docker run -d --name media83-pg --network none -e POSTGRES_PASSWORD=x \
  public.ecr.aws/supabase/postgres:17.11.0.004
docker exec media83-pg psql -U supabase_admin -d postgres -Atc "alter database postgres set lc_messages='C'"
P() { docker exec -i media83-pg psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1; }
P < supabase/tests/local-preflight/83a-conversation-media-notice-bootstrap.sql
P < supabase/tests/local-preflight/83-conversation-media-notice.sql      # RED (função inexistente)
P < supabase/migrations/20261105120000_conversation_media_notice.sql
P < supabase/tests/local-preflight/83-conversation-media-notice.sql      # GREEN83
P < supabase/migrations/20261105120000_conversation_media_notice.sql     # reaplicar
P < supabase/tests/local-preflight/83-conversation-media-notice.sql      # GREEN83 de novo
docker rm -f media83-pg
```

Repita a migration com fins de linha CRLF (`sed 's/$/\r/'`) e LF: o resultado é o mesmo.

- **8301–8305:** sem texto → `notice_now`; texto sem resposta de 3 s → `deferred`;
  texto de 40 s com lock futuro → `deferred`; com lock livre → `notice_now` +
  `variant`; texto já respondido → `notice_now` + `variant`.
- **8306–8309:** `p_notice_allowed` falso → `suppressed`/`none`; `event_id`
  repetido → `duplicate` sem segundo elemento; texto literal `[imagem]` sem
  `media_kind` conta como texto; mensagem legada sem `received_at` usa `timestamp`.
- **8310–8311:** o claim devolve `{image,audio}` na ordem e `{}` na segunda
  chamada; com `p_since = now() - 120 s` ignora adiada de 10 min.
- **8313:** chegada legada ilegível (`received_at:""`, `timestamp:"abc"`, época, `2026-13-45`) gravada direto no jsonb: `record_conversation_media` decide e o claim roda sem erro (cast tolerante `app_private.safe_timestamptz`, ilegível = nulo = "não recente").
- **8312:** `anon`/`authenticated` sem EXECUTE, `service_role` com; `SECURITY
  DEFINER`; `search_path=""`. O helper `app_private.safe_timestamptz` não tem EXECUTE para anon/authenticated/service_role (8312i–j).

**Resultados observados em 05/11/2026** (imagem `supabase/postgres:17.11.0.004`):
RED por "function … does not exist" antes da migration (e, com a versão sem o helper, o 8313 cai em erro de cast); `GREEN83` com a
migration em LF e em CRLF, cada uma aplicada e reaplicada.

O que NÃO prova: concorrência real entre duas sessões (a ordem vem do
`for update`, sem caso de duas conexões) nem PostgREST/JWT. O `scripts/function-acl-allowlist.json`
não precisa de entrada: as funções nascem só para `service_role`.

### 84 — Lease do worker de giftback

Pré-voo da migration `20261106120000_giftback_worker_lease.sql`: trava do
`process-voucher-triggers` como lease em `app_private.giftback_worker_lease`
(FORCE RLS sem policy) com `acquire_giftback_lease(uuid, integer)` e
`release_giftback_lease(uuid)` só para `service_role`. Contêiner próprio, sem
rede; roda **da raiz do repo**.

```bash
docker run -d --name lease84-pg --network none -e POSTGRES_PASSWORD=x \
  public.ecr.aws/supabase/postgres:17.11.0.004
P() { docker exec -i lease84-pg psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 "$@"; }
P < supabase/tests/local-preflight/84a-giftback-worker-lease-bootstrap.sql
P < supabase/tests/local-preflight/84-giftback-worker-lease.sql          # RED (recusa: sem migration)
P < supabase/migrations/20261106120000_giftback_worker_lease.sql
P < supabase/tests/local-preflight/84-giftback-worker-lease.sql          # GREEN
P < supabase/migrations/20261106120000_giftback_worker_lease.sql         # reaplicar
P < supabase/tests/local-preflight/84-giftback-worker-lease.sql          # GREEN de novo
# Duas sessões: A adquire e segura 3 s; B tenta no meio, espera e perde.
P -c "delete from app_private.giftback_worker_lease"
(echo "begin; select public.acquire_giftback_lease('00000000-0000-4000-8000-0000000000aa',900); select pg_sleep(3); commit;" | P -At) &
sleep 1; echo "select public.acquire_giftback_lease('00000000-0000-4000-8000-0000000000bb',900);" | P -At; wait
docker rm -f lease84-pg
```

- **LEASE-1…LEASE-6:** primeira aquisição vence; segundo dono com lease vivo
  perde; dono renova; soltura por outro dono não vale; dono solta e outro
  adquire; lease vencido (EF morta no meio) é retomado sem soltura.
- **LEASE-7…LEASE-9:** TTL fora de 60–3600 s ou holder nulo → `22023`;
  `anon`/`authenticated` sem EXECUTE, `service_role` com; nenhum papel de API
  com privilégio na tabela; FORCE RLS ligada.
- **LEASE-10:** caminho real da EF como `service_role` (adquire, concorrente
  perde, solta).
- **LEASE-CP1, controle:** sem o `where` do upsert o segundo dono rouba a trava
  viva; o corpo real é restaurado por rollback de subtransação (CP1b).
- **LEASE-CP2:** o dono da tabela tem BYPASSRLS — é o que deixa as funções
  DEFINER passarem pela FORCE RLS sem policy.

**Resultados observados em 05/11/2026** (imagem `supabase/postgres:17.11.0.004`,
sem rede): recusa antes da migration, **23/23** depois e 23/23 reaplicada.
Duas sessões: com a tabela vazia, A = `t` e B = `f` depois de esperar 3 s; com
lease vencido, duas retomadas simultâneas → só a primeira vence.

O que NÃO prova: o cron de repescagem (`20261106120100`, sem pg_cron no
harness) nem o PostgREST.

### 85 — Chave seat_choice_enabled (escolha de mesa pelo cliente)

Base do 80 (00 → 01 → 09a → 106 → 75a → `20261019180000` → 80a → `20261029120100`). RED: o 85 aborta com "seat_choice_enabled fora da classe manager" sem a `20261106140000`. GREEN: aplique a migration e rode o 85 (ordinais 8501–8510, **esperado 10 e 10**); rode o 80 em seguida (31/31: o guard recriado não muda o resto). O 85 reaplica a própria migration no início, então pode rodar depois do 75/80. Casos: gerente e owner gravam booleano; operador e gerente de outra unidade recebem `42501`; valor não booleano (`"true"`, 1, 0, null, objeto, array) recebe `22023` para gerente, `service_role` e `postgres`; anon recusado; classes de `booking_window_days` e `ai_system_prompt` intactas; ACL das duas funções; C1 (sem a migration o gerente recebe `42501` e o postgres grava `"sim"`); idempotência (S9).

Medido em 2026-11-05 (container `postgres:18` descartável, `--network none`): RED como acima; 10/10; 80 em seguida 31/31.

### 86 — Canal do WhatsApp não muda de unidade

Pré-voo da migration `20261107140000_whatsapp_channel_unit_immutable.sql`: o trigger
`whatsapp_channels_unit_immutable` (`before update of unit_id`) chama
`app_private.guard_whatsapp_channel_unit()` e recusa qualquer mudança de `unit_id`
com `42501 whatsapp_channel_unit_immutable`. O `86a` cria só `organizations`,
`units` e `whatsapp_channels` (FK `on delete cascade`, FORCE RLS sem policy,
grant de tabela ao `service_role`) e recusa rodar depois da migration.
Contêiner novo, `--network none`; roda **da raiz do repo**.

```bash
docker run -d --name chunit86-pg --network none -e POSTGRES_PASSWORD=x \
  public.ecr.aws/supabase/postgres:17.11.0.004
docker exec chunit86-pg psql -U supabase_admin -d postgres -Atc "alter database postgres set lc_messages='C'"
P() { docker exec -i chunit86-pg psql -U postgres -d postgres -X -q -v ON_ERROR_STOP=1; }
P < supabase/tests/local-preflight/86a-whatsapp-channel-unit-bootstrap.sql
P < supabase/tests/local-preflight/86-whatsapp-channel-unit-immutable.sql        # RED (recusa: sem migration)
P < supabase/migrations/20261107140000_whatsapp_channel_unit_immutable.sql
P < supabase/tests/local-preflight/86-whatsapp-channel-unit-immutable.sql        # GREEN86 14/14
P < supabase/migrations/20261107140000_whatsapp_channel_unit_immutable.sql       # reaplicar (também em CRLF)
P < supabase/tests/local-preflight/86-whatsapp-channel-unit-immutable.sql        # GREEN86 14/14
docker rm -f chunit86-pg
```

- **8601–8606:** `service_role` move canal `zapi`/`uazapi`/`official`/`datafy`,
  `postgres` move canal e `unit_id → null`: todos `42501 whatsapp_channel_unit_immutable`.
- **8607–8608:** `set unit_id` com o mesmo valor passa (PATCH que reenvia a coluna);
  os canais seguem na unidade original.
- **8609–8610:** UPDATE de outras colunas segue; excluir a unidade apaga o canal pela FK.
- **8611–8612:** `SECURITY DEFINER`, `search_path=""`, sem EXECUTE para PUBLIC/anon/
  authenticated/service_role; trigger único, por linha, `BEFORE UPDATE OF unit_id`, habilitado.
- **C-86-1 (8699/8698):** sem o trigger o mesmo move do 8601 passa; o trigger volta
  habilitado depois do rollback.

Também rodadas com a migration aplicada (mesma imagem, sem rede): a 65
(`65a` sem as linhas `create role`, mais `create schema app_private`) e a sequência
base até 07/08 (migration aplicada logo após `20260901225539`), todas verdes.

**Resultados observados em 06/11/2026** (imagem `supabase/postgres:17.11.0.004`):
RED pela recusa; **14/14** com a migration em LF, reaplicada e em CRLF; 65, 07 e 08 verdes.

O que NÃO prova: PostgREST/JWT. O `scripts/function-acl-allowlist.json` não precisa
de entrada: a função não tem EXECUTE para nenhum papel de API.

## 87 — "Não compareceu" só depois do horário + tolerância

Migration `20261207120000_no_show_only_after_start.sql`. Arquivo **autocontido**:
cria num banco vazio o mínimo que a migration referencia (papéis de API,
`auth.uid()`/`auth.role()` lendo `request.jwt.claims`, `app_private`, `settings`,
`reservations`), aplica a migration por `\i` e mede. Roda da raiz do repo.

```bash
export PGCLIENTENCODING=UTF8
createdb -h 127.0.0.1 -p 55487 -U postgres nshow87
psql -h 127.0.0.1 -p 55487 -U postgres -d nshow87 -q -v ON_ERROR_STOP=1 \
  -f supabase/tests/local-preflight/87-no-show-after-start.sql   # 17/17
```

- **8701–8703:** painel recusa reserva de amanhã e a que começou há 2 min com
  tolerância 5 (`23514 no_show_too_early`); aceita a que começou há 10 min.
- **8704–8705:** `service_role` e sessão sem claims (migration/cron) passam.
- **8706:** cancelar/confirmar não passa pela regra.
- **8707–8709:** tolerância como string `"10"`, ausente (0) e inválida (0).
- **8710:** papel `authenticated` sem claims é recusado.
- **8712–8713:** tolerância `1e12` limitada a 240 sem estourar `int`.
- **8711:** mover a data e marcar `no_show` no mesmo UPDATE conta pela data nova.
- **8720–8721:** sem EXECUTE para papéis de API; reaplicar mantém um trigger.
- **C-87-1 (8730/8731):** corpo sem a comparação deixa o N1 passar; reaplicar a
  migration restaura a recusa.

**Resultados observados em 07/12/2026** (PostgreSQL 17, macOS): 17/17.
O que NÃO prova: PostgREST/JWT. A função não precisa de entrada no
`scripts/function-acl-allowlist.json`: não tem EXECUTE para nenhum papel de API.

### 88 — Cardápio em PDF

Pré-voo da migration `20261214120000_menu_pdf.sql`: coluna `menus.pdf_path` com o
CHECK `menus_pdf_path_shape_check` (caminho `<unit_id>/menu_pdf-<digitos>.pdf` da
própria linha), `get_menu_public` devolvendo `menu.pdf_path` e
`list_orphan_unit_assets` contando o PDF como referenciado. Roda num cluster
Postgres 17 puro do scoop (sem Docker, sem rede), **da raiz do repo**:

```bash
PGB="$USERPROFILE/scoop/apps/postgresql17/current/bin"; D="$TEMP/pg88"; rm -rf "$D"
"$PGB/initdb" -D "$D" -U postgres -A trust -E UTF8
"$PGB/pg_ctl" -D "$D" -o "-p 54388 -c listen_addresses=localhost -c lc_messages=C" -l "$D.log" -w start
P() { PGCLIENTENCODING=UTF8 "$PGB/psql" -h localhost -p 54388 -U postgres -d postgres -X -q -v ON_ERROR_STOP=1 -f "$1"; }
P supabase/tests/local-preflight/88a-menu-pdf-bootstrap.sql
P supabase/tests/local-preflight/88-menu-pdf.sql            # RED (recusa: sem migration)
P supabase/migrations/20261214120000_menu_pdf.sql
P supabase/tests/local-preflight/88-menu-pdf.sql            # GREEN88 13/13
P supabase/migrations/20261214120000_menu_pdf.sql           # reaplicar (também em CRLF)
P supabase/tests/local-preflight/88-menu-pdf.sql            # GREEN88 13/13
"$PGB/pg_ctl" -D "$D" stop
```

- **8801/8806:** caminho da própria unidade e `null` (remover) aceitos.
- **8802–8805:** caminho de outra unidade, URL completa, extensão não-pdf e
  traversal (`<ua1>/../<ua2>/...`) recusados com `23514`.
- **8807/8808:** `get_menu_public` como `anon` devolve o caminho do menu ativo;
  o inativo segue `null`.
- **8809:** com um PDF salvo e outro solto no bucket, a limpeza lista só o solto.
- **8810:** ACL — `get_menu_public` para `anon`/`authenticated`, sem PUBLIC;
  `list_orphan_unit_assets` só `service_role`.
- **8811:** uma coluna e uma constraint depois de reaplicar.
- **C-88-1 (8899):** sem o CHECK, o caminho de outra unidade do 8802 passa.
- **C-88-2 (8898):** o corpo da limpeza sem o trecho `-- <pdf>`…`-- </pdf>` lista o
  PDF salvo como órfão — é o que o worker de domingo apagaria.

**Resultados observados em 14/12/2026** (PostgreSQL 17, scoop): RED pela recusa;
**13/13** com a migration em LF, reaplicada e em CRLF.

O que NÃO prova: PostgREST, policy de Storage (`unit-assets`) e o worker
`cleanup-orphan-assets` de ponta a ponta. `get_menu_public` já está na allowlist
de ACL; `list_orphan_unit_assets` não tem EXECUTE para papel de API.

### 89 — Cardápios: slug e papel de escrita

Pré-voo da migration `20261214130000_menus_slug_e_papel.sql`: CHECK
`menus_slug_shape_check` (`^[a-z0-9-]{1,64}$`) e o trigger
`app_private.guard_menu_write()` em `menus`, `menu_pages` e `menu_banners`
(`42501 menu_write_forbidden` para quem não é owner/gerente/platform_admin), mais o
`revoke truncate` nas três tabelas. Mesmo
cluster descartável da seção 88 (porta 54389), **da raiz do repo**:

```bash
P supabase/tests/local-preflight/88a-menu-pdf-bootstrap.sql
P supabase/migrations/20261214120000_menu_pdf.sql
P supabase/tests/local-preflight/89a-menus-papel-bootstrap.sql
P supabase/tests/local-preflight/89-menus-slug-e-papel.sql         # RED (recusa: sem migration)
P supabase/migrations/20261214130000_menus_slug_e_papel.sql
P supabase/tests/local-preflight/89-menus-slug-e-papel.sql         # GREEN89 28/28
P supabase/migrations/20261214130000_menus_slug_e_papel.sql        # reaplicar (também em CRLF)
P supabase/tests/local-preflight/89-menus-slug-e-papel.sql         # GREEN89 28/28
P supabase/tests/local-preflight/88-menu-pdf.sql                   # GREEN88 13/13 com o guard
```

- **8901/8902/8913:** gerente atualiza e insere página, owner cria cardápio.
- **8903–8905:** operador recusado em `menus` (UPDATE), `menu_pages` (INSERT) e
  `menu_banners` (DELETE).
- **8906/8907:** gerente de outra unidade recusado; gerente não move o cardápio
  para unidade onde não é gerente.
- **8908–8910:** platform admin sem membership, `service_role` e sessão sem claims
  (migration/cron) passam. **8911:** `authenticated` sem claims recusado.
- **8912:** gerente apaga o cardápio e a cascata leva as páginas (pai já apagado
  não barra o DELETE da página).
- **8914:** `abc-123` aceito; `ABC`, `a b`, slug com `\n`, vazio e 65 caracteres
  recusados com `23514`.
- **8915/8916:** guard `SECURITY DEFINER`, `search_path=""`, sem EXECUTE para papel
  de API; um trigger BEFORE INSERT/UPDATE/DELETE por linha em cada tabela.
- **8917/8918:** platform admin escreve em `menu_pages` e `menu_banners`; gerente
  atualiza banner.
- **8919:** operador não altera nem apaga página, nem cria cardápio.
- **8920–8922:** com o mesmo usuário gerente em UA1 e operador em UA2: página não
  muda para cardápio de UA2, banner não muda para UA2, cardápio de UA2 recusado.
- **8923:** `authenticated` com claims `{}` recusado. **8924:** `menu_id` inexistente
  recebe a mesma recusa de unidade alheia (antes da FK: sem oráculo).
- **8925:** `TRUNCATE` revogado de `anon` e `authenticated` nas três tabelas (o
  bootstrap concede ALL, então o caso mede a migration).
- **C-89-1 (8999):** sem o trigger o update do operador passa (e o trigger volta
  habilitado). **C-89-2 (8998):** sem o CHECK o slug com quebra de linha passa.
  **C-89-3 (8997):** sem o trigger de `menu_pages` a página muda de unidade.

**Resultados observados em 14/12/2026** (PostgreSQL 17, scoop): RED pela recusa;
**28/28** com a migration em LF (banco limpo), reaplicada e em CRLF; 88 em seguida
13/13. Antes do `revoke truncate`, 27/28 (só o 8925).

O que NÃO prova: RLS das policies de membro (o bootstrap não liga RLS no
módulo), PostgREST e Storage.
