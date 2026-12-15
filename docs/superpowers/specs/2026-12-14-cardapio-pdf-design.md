# Cardápio em PDF enviado pela IA

Aprovado pelo dono em 2026-12-14.

## Por quê
Quando o cliente pergunta no WhatsApp (ou Instagram) o que vem nos pratos, a IA deve conseguir mandar o cardápio em PDF da loja. Hoje ela só manda o link do cardápio digital (galeria de fotos em `/m/<slug>`).

## Abordagens consideradas
1. **Link para o PDF** (escolhida): funciona em todos os provedores e no Instagram sem mexer no envio de mensagens.
2. **Arquivo anexado na conversa:** descartada por ora. Nenhum provider envia mídia hoje (`mediaMessages: false` nos cinco, só `sendText` no contrato). Seria construir e medir envio de mídia por provider.

Link escolhido: **`/m/<slug>/pdf`, fixo**, que sempre abre o PDF atual. O link direto do Storage quebraria no histórico da conversa quando o gerente trocasse o arquivo (o blob antigo é apagado).

## Design
1. **Banco (migration).** `menus.pdf_path text null`: o CAMINHO no bucket `unit-assets`, não a URL, com CHECK `^<unit_id da linha>/menu_pdf-[0-9]+\.pdf$`. Motivo: a IA manda esse link ao cliente final, então ninguém pode apontar para um site qualquer nem para o arquivo de outra loja; guardando só o caminho, o host vem do client Supabase no front e não há domínio a forjar (ajuste feito no plano, mesmo comportamento para o usuário). `get_menu_public` passa a devolver `menu.pdf_path`; o grant da RPC é reafirmado (`revoke … from public` + `grant … to anon, authenticated`).
2. **Limpeza de órfãos.** `list_orphan_unit_assets` passa a contar `menus.pdf_path` entre os caminhos referenciados, com os grants reafirmados. **Sem isso o worker semanal apaga todo PDF.**
3. **Painel (`MenuDetail` → aba Compartilhamento).** Campo "Cardápio em PDF": enviar, trocar, abrir e remover. Upload em `unit-assets` como novo `AssetKind` `menu_pdf` (só `application/pdf`, até 15 MB; o hook hoje só aceita imagens). Escrita por owner/gerente, como as imagens (policy de Storage existente). Cleanup duplo da regra de Storage: `useUpdateMenu` apaga o PDF anterior ao trocar ou remover, e `uploadedRef` apaga os intermediários da sessão. `useDeleteMenu` apaga também o PDF.
4. **Portal público.** `/m/<slug>` mostra o botão "Ver cardápio em PDF" quando há arquivo. Nova rota `/m/<slug>/pdf`: lê `get_menu_public` e redireciona (`location.replace`) para a URL pública do caminho; sem PDF, ou com cardápio inativo ou não público, vai para `/m/<slug>` (que já trata o "não encontrado"). URL validada com `isSafeHttpUrl` antes do redirect e do `href`.
5. **IA.** Em `system-prompt.ts`, a leitura do cardápio ativo passa a trazer `pdf_path`. Se houver PDF, entra a linha "Cardápio em PDF (envie quando o cliente pedir o cardápio ou perguntar o que vem nos pratos): `<base>/m/<slug>/pdf`". O link do cardápio digital continua, e sem PDF o prompt fica igual ao de hoje. O link é montado pelo slug, nunca interpolando o caminho salvo.

## Fora do escopo
- A IA ler o conteúdo do PDF. Responder sobre os itens continua dependendo do texto da chave `restaurant_menu`.
- Anexar o arquivo na conversa (abordagem 2).
- Escolher entre vários cardápios ativos: a IA segue usando o ativo mais recente, como hoje.

## Deploy
Migration por `supabase db push`, frontend pela `main`, e redeploy das EFs que importam `_shared/agent/system-prompt.ts` (lista por `node scripts/ef-import-graph.mjs`).
