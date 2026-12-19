# Adição pedida por João em 2026-12-18 19:51

Igual ao ORCPRO: ao clicar em **Assumir** numa conversa WhatsApp no SB Suporte, enviar automaticamente mensagem de apresentação com o nome do suporte, ex.: "Olá! Aqui é {nome}, do suporte da SB Idiomas. Como posso ajudar?", usando o endpoint /send do Worker.

- Se o token Meta ainda não estiver configurado, assumir normalmente e avisar na tela que a apresentação não foi enviada por falta do token, sem travar.
- Não duplicar a apresentação se a conversa já estiver assumida pela mesma pessoa.
- Atender dentro da central, sem abrir WhatsApp Web.
