# Robô de menu WhatsApp — pedido João 2026-12-18 19:56

Menu automático guiado por números no WhatsApp da SB Idiomas, dentro do Worker sb-suporte-whatsapp (webhook), usando /send interno quando token configurado. Sem token: registrar estado e não quebrar fila; mensagens do robô só enviam com token.

Fluxo inicial proposto (ajustável por João):
- Primeira mensagem / "oi" / "menu": responder saudação + tópicos numerados:
  1️⃣ Quero me matricular
  2️⃣ Dúvida sobre aulas e horários
  3️⃣ Preço e pagamento
  4️⃣ Já sou aluno e preciso de ajuda
  5️⃣ Falar com atendente humano
- Pessoa digita número → robô guia: pergunta seguinte específica do tópico (ex.: matrícula → idioma; aulas → inglês/espanhol e horário; preço → resposta padrão sem publicar preço se não aprovado — coletar e transferir; aluno → nome/turma e problema).
- Respostas simples que o robô sabe: responder direto (horário experimental gratuito, como funciona matrícula pelo site, link sb-idiomas.pages.dev).
- Se não entender / pedir humano / assunto fora do roteiro: transferir para atendente humano — conversa entra na fila Conversas como novo/aguardando com resumo do caminho escolhido, robô para de responder naquela conversa até finalizar/auditar.
- Estado por telefone no banco (etapa do menu), expiração simples; "menu" reinicia; atendente assumindo pausa o robô.
- Registrar mensagens do robô no histórico como saída (direction=out, assignee=Robô SB).
- Não inventar preço: preço vigente R$70/R$100 não publicado — robô não cota sem aprovação; transfere/coletar contato.
