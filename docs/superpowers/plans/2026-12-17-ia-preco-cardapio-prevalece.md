# Plano: preço do Cardápio prevalece

Spec: `docs/superpowers/specs/2026-12-17-ia-preco-cardapio-prevalece-design.md`.

1. **Prompt.** Teste em `src/lib/agent-store-data-core.test.ts` (falha primeiro); constante
   `MENU_PRICE_PRECEDENCE` em `system-prompt.ts`, anexada ao cabeçalho do Cardápio quando os
   dois blocos existem. Regravar o snapshot de paridade e conferir que o diff é só a frase.
2. **Tela.** Teste em `src/pages/gestao/reservas/Ajustes.test.tsx`; textos em `Ajustes.tsx`.
3. **Regra de contexto.** Uma linha em `.claude/rules/agente-ia.md`.
4. **Gates.** `test`, `typecheck`, `lint`, `build`, `check-padrao`, `check-portabilidade`,
   `deno check` das duas funções, revisão da branch.
5. **Publicar.** PR, merge em `main`, deploy de `webhook-whatsapp` e
   `process-instagram-inbound`, conferência das versões.
