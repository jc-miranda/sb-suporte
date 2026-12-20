# SB Suporte

Central de atendimento da SB Idiomas (separada da escola): https://sb-suporte.pages.dev

- `index.html` — central inteira (login só para contas `nome.suporte@sbidiomas.edu.br`, Dashboard, Cadastros, Conversas, Meus atendimentos, Agente).
- `deploy_sb_suporte.py` — publica no Cloudflare Pages.
- `supabase-schema.sql` — retrato do recorte do banco em 20/12/2026 (tabelas `support_*`/`whatsapp_*` + `profiles`, policies, funções, triggers e grants). O suporte divide o mesmo banco da escola (não há projeto Supabase separado); o schema `private` (usado pelas funções do WhatsApp) está versionado no repositório da escola, em `supabase-schema-private-2026-12-20.sql`.
- Deploy: usa a pasta do repositório e o CLI Cloudflare de `CLOUDFLARE_BIN` (ou `cloudflare` no PATH).
- O webhook exige o secret `META_APP_SECRET`; sem ele, POSTs recebem 503 (falha fechada).
- `whatsapp-webhook/worker.js` — Cloudflare Worker `sb-suporte-whatsapp`: recebe mensagens da API oficial do WhatsApp (Meta), grava na fila, envia respostas/apresentação/avaliação e roda o Robô SB (desligado por padrão).
- `whatsapp-webhook/README.md` — como a ponte funciona e o que falta (secret `WHATSAPP_TOKEN`).
- `ADD-*.md` — especificações das funcionalidades (assumir com apresentação, finalizar com avaliação/auditado, robô de menu, lista estilo ORCPRO, perfil, seção Agente).

Funcionalidades atuais: conversa por telefone com histórico, Aceitar conversa com apresentação, responder citando, buscar na conversa, finalizar com/sem avaliação (1 Péssimo – 5 Ótimo, número ou palavra), Auditado, reabertura quando o cliente volta a escrever, pílulas de eventos, selo do atendente ao lado do tempo.

Segredos NÃO ficam neste repositório: `verify-token.txt`, `WHATSAPP_TOKEN` e demais credenciais ficam fora (arquivo local/cofre/secret do Worker).
