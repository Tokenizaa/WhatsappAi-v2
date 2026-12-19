# WhatsApp Business e Baileys — matriz de capacidades

## Princípio de integração

O provider atual é Baileys (`@whiskeysockets/baileys`), uma biblioteca que automatiza uma sessão WhatsApp Web. Não é a WhatsApp Business Platform / Cloud API oficial. O projeto está em Baileys 7.x; a documentação oficial descreve o suporte à coexistência Meta como experimental, portanto a conexão Business deve ser monitorada e validada com a conta real. Veja [a documentação de migração v7](https://github.com/WhiskeySockets/docs/blob/main/migration/v7.mdx).

## Capacidades confirmadas no código atual

| Recurso | Estado | Observação |
|---|---|---|
| Texto e mídia | Implementado | Imagem, vídeo, áudio e documento passam pelo serviço de mídia. |
| Botões interativos | Parcialmente implementado | Até 3 botões; respostas rápidas e ações de URL/telefone. |
| Listas interativas nativas | Não implementado | `interactiveData.sections` existe no tipo, mas o serviço atual não converte seções/linhas em mensagem de lista. A API atual do Baileys 7.x não expõe lista no `AnyMessageContent` documentado. |
| Produto | Parcial | O código monta uma imagem com legenda ou texto; não envia um objeto nativo de catálogo/produto do WhatsApp Business. |
| Catálogo Business sincronizado | Não implementado | O catálogo interno do CRM não sincroniza o catálogo nativo da conta Business. |
| Status/ACK de entrega | Implementado | Rastreamento Baileys e persistência local. |
| Pareamento QR/código e reconexão | Implementado | Gerenciamento de sessão persistida. |
| Horário e ausência | Implementado no chatbot | Configuração interna; não sincroniza o perfil comercial do aplicativo. |

## Recursos Baileys a avaliar e habilitar com testes reais

- Contatos vCard e envio de localização.
- Enquetes/polls e leitura de votos.
- Reações e fixação de mensagens.
- Pré-visualização de links (dependência opcional).
- Eventos de grupos, contatos, etiquetas e blocklist quando disponíveis na versão instalada.
- Envio para broadcast/status: a documentação da biblioteca registra envio de status e IDs `@broadcast`, mas o WhatsApp Web não oferece criação de listas de transmissão por essa via. Não tratar isso como API oficial de campanhas.

## Funcionalidades do WhatsBot que devem favorecer o atendimento Business

1. Perfil comercial interno por projeto: nome, descrição, endereço, links, expediente e políticas.
2. Etiquetas CRM por projeto: novo contato, lead qualificado, cliente, suporte, aguardando pagamento, prioridade e pós-venda. Não confundir com etiquetas nativas do aplicativo.
3. Respostas rápidas internas, com atalhos, categorias e conteúdo aprovado por projeto.
4. Catálogo próprio por projeto, com produtos/serviços, preços, disponibilidade e mídia.
5. Listas de contatos segmentadas por projeto, consentimento, tags e etapa do funil. Os envios devem ser individuais, com opt-out, deduplicação, limites e auditoria; não depender da criação de listas nativas pelo Baileys.
6. Menus de triagem: botões nativos quando compatíveis; alternativa textual numerada quando a lista nativa não for suportada.
7. Saudação, ausência, expediente e fuso horário independentes por projeto.
8. Campanhas e templates com rastreabilidade. Templates aprovados e mensagens proativas oficiais dependem da Cloud API.
9. Pedidos e carrinho internos, com itens, quantidades, status e vínculo ao CRM.
10. Atribuição, transferência, motivo e histórico de agente por projeto.
11. Métricas por projeto: primeira resposta, resolução, conversão, abandono, opt-out, entrega e falhas.

## Recursos que exigem integração oficial ou validação adicional

- Perfil Business sincronizado, catálogo/coleções nativos, carrinho e pedidos nativos.
- Templates aprovados, mensagens proativas escaláveis e envio fora da janela.
- WhatsApp Flows, webhooks oficiais, métricas de qualidade/limites e gestão oficial de números.
- Coexistência, que a documentação Baileys 7.x descreve como experimental.

Para recursos oficiais da Meta, manter um provider separado para Cloud API. Não simular suporte no Baileys nem fazer fallback silencioso para texto.

## Arquitetura de capacidades

Cada provider deve declarar capabilities (`text`, `media`, `interactive_buttons`, `interactive_lists`, `product_catalog`, `templates`, `flows`, `business_profile`, `broadcast_segments`) com status `supported`, `limited` ou `unsupported`. A interface só habilita operações que o provider atual realmente executa.