# Adições pedidas por João em 2026-12-18 19:53 — SB Suporte Conversas

1. **Finalização com rating**: ao finalizar atendimento WhatsApp, opções:
   - Finalizar sem mensagem;
   - Finalizar com mensagem pronta, ex.: "Atendimento concluído. Obrigado pelo seu contato! 😊 Como você avalia nosso atendimento? Responda com um número de 1 a 5 ⭐" (rating 1–5 estrelas).
   - Quando a pessoa responder 1–5 após finalização, registrar a avaliação (rating) na conversa/atendimento e mostrar na central (média/contagem se fácil), sem reabrir como não lida comum se for só a nota.
2. **Auditado / visualizado**: depois de encerrar, se a pessoa mandar mensagem de agradecimento e a conversa voltar pedindo assumir de novo, ter opção **"Auditado"** (marcar como visualizado): ao clicar, a mensagem sai da aba Não lidas / não exige assumir, fica registrada como vista/auditada, sem enviar mensagem à pessoa.
   - Implementar como status/flag (ex.: auditado=true ou status='auditado') respeitando RLS; conversa continua no histórico/finalizadas.
3. Tudo dentro da central, sem WhatsApp Web. Se token Meta ausente, finalizar/auditar normalmente e avisar que mensagem pronta não foi enviada.
