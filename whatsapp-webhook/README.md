# Ponte WhatsApp Cloud API → SB Suporte

- Webhook público: https://sb-suporte-whatsapp.sbidiomas.workers.dev/
- Worker Cloudflare: `sb-suporte-whatsapp` (subdomínio workers.dev `sbidiomas`, criado 2026-12-18)
- Código: `worker.js` nesta pasta. Verify token: `verify-token.txt` nesta pasta (não compartilhar no chat).
- GET responde `hub.challenge` quando `hub.verify_token` confere.
- POST grava cada mensagem recebida em `support_tickets` via RPC `insert_whatsapp_ticket`
  (name = nome do perfil, contact = telefone com DDI, role = WhatsApp, category = whatsapp,
  status = novo). Duplicata pelo `whatsapp_message_id` é ignorada. Status sent/delivered/read/failed são registrados por wamid (ver seção abaixo).
- Banco: coluna `support_tickets.whatsapp_message_id` (unique) + função
  `public.insert_whatsapp_ticket(text,text,text,text)` security definer, execute para anon/authenticated.

## Configurar no app Meta (passo manual no navegador logado)
App "SB Suporte" novo (ID 1562906592554696, conta sbidiomas.contato@gmail.com, publicado 2026-12-19) → WhatsApp → Configuração da API / Webhooks:
1. Callback URL: https://sb-suporte-whatsapp.sbidiomas.workers.dev/
2. Verify token: conteúdo de `verify-token.txt`
3. Verificar e salvar.
4. Assinar o campo `messages`.
5. WABA 30155348810729383 assinada no app SB Suporte (1562906592554696) via
   Graph `POST /{waba}/subscribed_apps` em 2026-12-19 (conferido com GET:
   SB Suporte presente; antes só havia o app interno WA DevX). Sem isso a
   Meta não entrega webhook de mensagem recebida para a ponte.
Se o número de teste exigir destinatário autorizado, adicionar o celular do João na lista
"To"/destinatários da tela de teste e confirmar o código que chega no WhatsApp dele.

## Testar
João manda "oi" do WhatsApp dele para o número de teste +1 (555) 653-7155 (Phone Number ID 1457559500783093, Messaging account ID 30155348810729383).
A conversa deve aparecer na fila Conversas do SB Suporte (https://sb-suporte.pages.dev)
como chamado novo, categoria whatsapp. Responder é dentro do SB Suporte via API (precisa token permanente para envio real).

## Responder dentro do SB Suporte (2026-12-18)
- `POST https://sb-suporte-whatsapp.sbidiomas.workers.dev/send`
  - Exige `Authorization: Bearer <sessão Supabase>` de conta de suporte
    (`nome.suporte@sbidiomas.edu.br` ou joao.prof/deborah.prof/dominic.suporte).
  - Corpo: `{ "to": "5561...", "text": "...", "name": "Nome do contato" }`.
  - Chama Graph API v27.0 `POST /1457559500783093/messages` (type text) usando o
    secret `WHATSAPP_TOKEN` do Worker. **Sem esse secret, responde 503
    "Token do WhatsApp ainda não configurado..."**. Secret configurado em
    2026-12-19 (token permanente de system user "Escola SB"; nunca colar token no chat).
    O secret `META_APP_SECRET` (assinatura do webhook) é obrigatório: sem ele o POST do webhook responde 503 (falha fechada).
  - Sucesso grava a saída em `support_tickets` via RPC `insert_whatsapp_outgoing`
    (`direction='out'`, `status='em_atendimento'`, assignee = atendente).
- Banco: coluna `support_tickets.direction` (`in`/`out`, padrão `in`);
  `insert_whatsapp_ticket` grava `in`; `insert_whatsapp_outgoing` só executa para
  `authenticated` e confere o e-mail de suporte dentro da função.
- Tela Conversas: uma conversa por telefone, clique abre painel com histórico
  (bolhas entrada/saída) + campo Enviar; sem botão "Chamar no WhatsApp" em
  nenhum lugar da central, inclusive cadastros de matrícula (decisão do João:
  atender dentro do SB Suporte).

## Assumir, finalizar com avaliação e auditado (2026-12-18)
- **Assumir** conversa WhatsApp: marca em_atendimento com o atendente e envia via `/send`
  "Olá! 👋 Agora você está sendo atendido por {primeiro nome}. Pode continuar! 😊".
  Sem `WHATSAPP_TOKEN`, assume normalmente e avisa na tela que a apresentação não foi
  enviada. Se já assumida pela mesma pessoa, não reenvia.
- **Finalizar sem mensagem** / **Finalizar com avaliação**: a segunda envia via `/send`
  (com `status:"resolvido"`, gravado sem reabrir) "Atendimento concluído. Obrigado pelo
  seu contato! 😊 Como você avalia nosso atendimento? Responda com o número ou a palavra:
  1 - Péssimo / 2 - Ruim / 3 - Regular / 4 - Bom / 5 - Ótimo ⭐"
  e marca `awaiting_rating`. Resposta número, palavra ou os dois (sem acento também)
  com pesquisa pendente grava `rating`, entra como resolvida/auditada (não volta para
  Não lidas) e mostra "Pesquisa de satisfação respondida" com nota/rótulo no card,
  na conversa e no histórico + média no Dashboard. Sem pesquisa pendente, é mensagem comum.
- **Auditado**: em conversa que já foi finalizada e voltou com mensagem nova, marca as
  mensagens novas como resolvidas + `audited=true`, sem enviar nada; sai de Não lidas e
  fica em Finalizadas com selo "Auditada".
- Banco: colunas `rating` (1–5), `audited`, `awaiting_rating` em `support_tickets`;
  `insert_whatsapp_ticket` trata a nota; `insert_whatsapp_outgoing` ganhou `p_status`.
  RLS inalterada (leitura/update só suporte).

## Robô de menu + atender em tela inteira (2026-12-18)
- **Atender aqui** expande em toda a área de conteúdo (desktop: menos menu lateral
  esquerdo 308px e cabeçalho 68px; celular: tela toda), com botão Voltar. Sem modal.
- **Robô SB** no webhook: primeira mensagem/"oi"/"menu" → menu numerado
  (1 matrícula/cadastro, 2 aulas/horários, 3 preço/pagamento sem cotar valor,
  4 já sou aluno/dúvida no sistema, 5 humano). Guia por número com pergunta
  seguinte; dicas simples de login/reunião/atividade podem resolver e encerrar;
  fora do roteiro ou pedido de humano transfere: conversa volta para
  Aguardando/Não lidas com linha "🤖 Resumo do Robô SB para o atendente: ..."
  e o robô pausa. Assumir pausa o robô; finalizar/auditar encerra o estado
  (próxima mensagem reabre o menu). Nota da pesquisa (número/palavra) não passa pelo robô.
- Estado por telefone em `whatsapp_bot_state` (RLS: leitura/update só suporte;
  Worker usa RPCs `whatsapp_bot_context`/`whatsapp_bot_save` security definer).
  Conversa guiada pelo robô fica Em atendimento com selo "🤖 Robô SB" e não
  conta como Não lida (coluna `support_tickets.bot_handled`); mensagens do robô
  gravadas `direction='out'`, assignee `Robô SB`. Estado expira em 12h;
  duplicata de webhook não reprocessa (`last_message_id`).
- Sem `WHATSAPP_TOKEN`: fluxo e estado funcionam e ficam registrados na central,
  mas a mensagem do robô não chega no WhatsApp da pessoa (histórico marca
  "[Robô SB: mensagem não enviada — token do WhatsApp pendente]").
  Com o secret configurado, o robô responde de verdade pela Cloud API.

## Reabertura após finalizar (2026-12-18)
- Mensagem nova que não é nota 1–5 de avaliação pendente entra `status='novo'`,
  `audited=false`, `bot_handled=false`: conversa volta para **Não lidas/Aguardando**,
  mesmo se estava finalizada. Dúvida nova cancela `awaiting_rating` antigo.
- Nota número/palavra com pesquisa pendente continua resolvida/auditada, sem reabrir.
- "Obrigado" pós-final também reabre; **Auditado** manual tira das não lidas sem enviar.
- Robô ligado não intercepta reabertura de conversa finalizada por humano
  (`whatsapp_bot_context.latest_resolved_assignee`); só reabre menu se quem
  finalizou foi o próprio Robô SB.
- Card Conversas: selo verdinho do atendente fica ao lado do tempo
  (ex. "há 1 min" + bonequinho + nome), não embaixo do nome do usuário;
  conversa reaberta não mostra atendente antigo como responsável.

## Agente liga/desliga (2026-12-18)
- Seção **Agente** no menu esquerdo do SB Suporte: interruptor do Robô SB + roteiro do menu.
- Estado em `support_settings` chave `whatsapp_bot_enabled` (RLS só suporte); **padrão desligado** = atendimento humano, conversa cai direto na fila.
- Worker só roda o robô se `whatsapp_bot_context.bot_enabled=true`; nota da pesquisa continua tratada fora do robô.
- Card de conversa com robô mostra selo 🤖 Agente; card em atendimento sem selo "Em atendimento" (só tempo + nome do suporte).

## Cabeçalho da conversa (2026-12-18)
- Ao abrir conversa: avatar, nome, selo WhatsApp, número da pessoa, botões
  **Histórico** (resumo: mensagens, primeira/última, atendimento, satisfação;
  rola para o começo) e **Buscar na conversa** (filtra e destaca com `<mark>`,
  mostra contagem, limpar restaura).

## Conversa estilo ORCPRO: citação, pílulas e aguardando (2026-12-19)
- **Responder citando**: botão "↩ Responder citando" em cada mensagem do cliente;
  barra de citação acima do compositor (cancelável); bolha enviada mostra bloco
  "↩ EM RESPOSTA AO CLIENTE" com o trecho. Com `WHATSAPP_TOKEN`, Worker usa reply
  nativo (`context.message_id`) quando há id da mensagem citada; sem id, manda
  citação simples (`> trecho`) no texto. Sem token, resposta citada fica registrada
  na conversa marcada "[Não enviada — token do WhatsApp pendente]".
  Citação do cliente (context.id do webhook) também é guardada e exibida.
  Colunas: `quoted_text`, `quoted_whatsapp_message_id`.
- **Pílulas de sistema** centralizadas com hora (`direction='system'`, `event_type`):
  assumir, finalizar sem mensagem ("— nada foi enviado ao cliente"), finalizar com
  avaliação, auditado, conversa reaberta pelo cliente (sem duplicar), reaberta manual,
  pesquisa de satisfação respondida, transferência/finalização do Robô SB.
  Eventos não contam em Não lidas/fila/prévia; RPC `log_support_event` só suporte.
- **Aguardando atendimento**: conversa não assumida mostra faixa amarela inferior
  "Aguardando atendimento — Aceite para assumir a conversa e começar a responder"
  + botão verde "✓ Aceitar conversa" (assume + apresentação) no lugar do compositor;
  Auditado continua na faixa quando a conversa já foi finalizada antes.
- Nome do atendente acima das bolhas enviadas; hora + ✓✓ na bolha.

## Alertas de segurança (2026-12-19)
- Eventos suspeitos (assinatura do webhook inválida, secret de assinatura
  ausente, origem não permitida, conta sem permissão, sessão inválida,
  rate-limit, payload inválido/grande) geram log estruturado JSON com
  `sb_security:true` no log do Worker (Cloudflare → Workers → Logs,
  filtrar `sb_security`). Nunca loga token nem conteúdo de mensagem.
- `GET /security-status` (Bearer de conta de suporte) devolve contadores
  por evento; a central SB Suporte mostra faixa de alerta quando houve
  evento suspeito na última hora (consulta a cada 5 min, dispensável na
  sessão). Sem serviço externo.
- Contadores vivem na memória do isolate (zeram ao reciclar). Para
  persistir, criar um KV e ligar ao Worker com o nome `SECURITY_KV`
  (sem mudar código; retenção de 7 dias).
- Atenção (falha fechada): sem o secret `META_APP_SECRET`, o POST do
  webhook responde **503** e não processa a mensagem; com secret e
  assinatura inválida, responde **403**. Nos dois casos gera alerta
  (`webhook_secret_missing` / `webhook_bad_signature`). Portanto,
  cadastre `META_APP_SECRET` no Worker **antes** de publicar esta
  versão do código, senão a entrada do WhatsApp para até o cadastro.
  Conferido em 2026-12-20: o Worker publicado ainda estava na versão
  anterior e o secret ainda não existia; a publicação da falha fechada
  aguarda o cadastro do secret pelo João no Cloudflare.

## Mídia + transcrição (2026-12-19)
- Cliente manda imagem/áudio/vídeo/documento/figurinha: webhook grava marcador
  e metadados em `support_media` (RLS só suporte; base64 privado, nunca público).
  Com `WHATSAPP_TOKEN`, Worker baixa da Meta (GET /{media-id} → url → download
  Bearer, até 16 MB) e guarda o arquivo; central exibe imagem/vídeo, toca áudio
  (player clicável) e baixa documento.
- Áudio do cliente: transcrição automática com Workers AI Whisper
  (`@cf/openai/whisper-large-v3-turbo`, binding `AI`, pt) ao baixar; texto fiel
  aparece abaixo do player. Sem token/sem IA/falha: "Transcrição pendente/
  indisponível" — nunca inventa texto.
- Sem `WHATSAPP_TOKEN`: marcador claro na conversa ("Mídia pendente — token
  ainda não configurado; arquivo ainda não baixado").
- Atendente envia imagem/vídeo/documento pelo 📎 (legenda = texto do campo);
  **áudio de saída não é enviado** (central recusa). `POST /send-media`
  {to,name,caption,media_id}: com token sobe mídia na Meta e envia; sem token
  registra na conversa marcada "[Não enviada — token do WhatsApp pendente]".
- Menu ⋮ da conversa com ícones estilo ORC: Painel (círculo roxo i branco),
  Transferir (setas opostas azul-marinho), Reativar agente (robô roxo),
  Gerar protocolo (prancheta azul), Auditado (check duplo roxo),
  Finalizar com pesquisa (estrela laranja), Finalizar (check+texto vermelhos).

## Erro 131030 resolvido (2026-12-19)
- Causa: a Meta entrega o wa_id BR sem o 9 (556192167110), mas a lista de
  destinatários do número de teste tinha o número com o 9 (5561992167110) e
  confere formato exato → saída recusada (#131030), mesmo removendo/recolocando.
- Conferido via Graph com o token do Worker: número CONNECTED, WABA assinada
  no app SB Suporte, token system user válido/sem expiração com os dois escopos.
  Envio de teste para 5561992167110 retornou 200 (wa_id normalizado sem o 9).
- Correção permanente no Worker: `normalizeWhatsAppTo` insere o 9 em número BR
  de 12 dígitos (55+DDD+celular) em todo envio (texto, mídia e robô), mantendo
  a chave da conversa como veio do webhook. Não há API pública para gerenciar a
  lista de destinatários de teste — isso continua só no painel da Meta (máx. 5).

## Status de entrega (2026-12-19)
- Webhook `value.statuses`: Worker registra log `sb_whatsapp_delivery` e grava via RPC
  `update_whatsapp_delivery_status_v2` (segredo do Worker) em
  `whatsapp_delivery_events` + colunas `delivery_status`, `delivery_status_at`,
  `delivery_error_code`, `delivery_error_title` de `support_tickets`, ligado pelo
  `whatsapp_message_id` (wamid). Status que chegar antes da gravação da saída fica
  no evento e trigger aplica ao inserir. Não rebaixa read/delivered.
- Central mostra na bolha de saída: ✓ Enviada, ✓✓ Entregue, ✓✓ azul Lida,
  ⚠ Falhou #código (título do erro no tooltip). Realtime atualiza.
