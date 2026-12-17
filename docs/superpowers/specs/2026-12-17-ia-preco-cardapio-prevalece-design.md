# IA: preço do Cardápio prevalece sobre Regras e Condições

Status: aprovada pelo dono em 2026-12-17 ("Aprovar e publicar"). Origem: atendimento real de 2026-12-17.

## Por quê
O prompt do agente recebe preço de dois campos de `settings`: `restaurant_menu` (Cardápio,
tela da IA) e `rules_and_conditions` (Regras e Condições, em Reservas → Ajustes). No Ren
Sushi só o primeiro foi atualizado, e a IA citou ora um, ora outro, às vezes os dois na
mesma mensagem. Nada no prompt diz qual vale, e a tela de Ajustes só diz que o texto vai
para o widget e os e-mails, não que a IA o lê.

O dado do Ren Sushi já foi corrigido pelo dono. Esta mudança evita a repetição.

## Design
- **A. Precedência no prompt.** Quando os blocos "Cardápio" e "Preços e condições" existem
  os dois, o cabeçalho do Cardápio ganha a frase: se o mesmo item, dia e período tiver
  valores diferentes nos dois, vale o do Cardápio, inclusive contra preço promocional;
  nunca misturar valores dos dois nem citar os dois. O que só existe em "Preços e
  condições" (regra de criança, item ausente do Cardápio) continua valendo.
  - Só entra com os dois blocos preenchidos. Com um só, ou no modo "Apenas reservas" (que
    não recebe o Cardápio), o prompt não muda nenhum byte.
  - Vale para WhatsApp e Instagram: fica no núcleo (`system-prompt.ts`).
- **B. Aviso na tela de Ajustes.** O texto de "Informações personalizadas" passa a dizer que
  a IA também usa os dois campos para responder clientes. Sob "Regras e Condições": se
  houver preços aqui, mantenha iguais aos do Cardápio da IA; se forem diferentes, a IA usa
  os do Cardápio, e a página pública continua mostrando os daqui.

## Consequência aceita
Promoção escrita só em Regras e Condições, para item que o Cardápio lista com preço cheio,
deixa de ser citada. O texto antigo do Ren Sushi trazia "PREÇO PROMOCIONAL" no título:
abrir exceção para promoção manteria o erro original.

## Limite
É instrução para o modelo, não trava: reduz o erro, mas a garantia é ter os campos iguais.

## Fora do escopo
- Unificar os dois campos ou comparar preços automaticamente ao salvar.
- Preço antigo já citado no histórico recente da conversa.

## Testes
- Prompt: frase presente com os dois blocos; ausente com só um, com bloco vazio depois de
  neutralizado e no modo "Apenas reservas".
- Snapshot de paridade regravado só pela frase nova (mudança de comportamento decidida).
- Tela: os dois avisos aparecem e o do campo está ligado a ele por `aria-describedby`.

## Deploy
Sem migration. Merge em `main` publica a tela; redeploy de `webhook-whatsapp` e
`process-instagram-inbound` publica o prompt.
