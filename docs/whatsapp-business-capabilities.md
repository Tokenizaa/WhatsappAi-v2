# WhatsApp Business e Baileys — matriz de capacidades

## Princípio de integração

O provider atual é Baileys (`@whiskeysockets/baileys`), que automatiza uma sessão do WhatsApp Web. Ele não é a WhatsApp Business Platform / Cloud API oficial da Meta. Recursos exibidos pelo aplicativo WhatsApp Business não devem ser considerados automaticamente disponíveis pelo Baileys.

## Capacidades identificadas no código atual

| Recurso | Estado no código | Limite |
|---|---|---|
| Texto e mídia | Implementado | Imagem, vídeo, áudio e documento passam pelo serviço de mídia. |
| Mensagens interativas | Implementação existente | Payload interno e endpoint existem; validar listas/botões na versão do protocolo e nos clientes reais. |
| Mensagem de produto | Implementação existente | Não equivale a sincronizar catálogo, coleções ou estoque nativos do WhatsApp Business. |
| Status/ACK de entrega | Implementado | Rastreamento Baileys e persistência local. |
| Pareamento QR/código | Implementado | Gerenciamento de sessão e reconexão. |
| Horário e ausência | Implementado no chatbot | Configuração local por projeto; não comprova sincronização com perfil comercial. |

## Funcionalidades que o produto deve oferecer por projeto

1. Perfil comercial interno: nome, descrição, endereço, links, horários e políticas de atendimento.
2. Etiquetas CRM: novo contato, lead qualificado, cliente, suporte, aguardando pagamento, prioridade e pós-venda. São etiquetas internas, não as etiquetas nativas do app Business.
3. Respostas rápidas internas com atalhos e conteúdo aprovado por projeto.
4. Catálogo próprio do projeto com produtos/serviços, preços, disponibilidade e mídia; todas as consultas devem filtrar `project_id`.
5. Coleções/listas comerciais internas e envio de produtos individuais.
6. Menus interativos para triagem, departamentos, serviços e status de pedido; só habilitar quando o provider confirmar o tipo de mensagem.
7. Saudação, ausência, expediente e fuso horário independentes por projeto.
8. Consentimento, opt-out, origem e finalidade para listas de transmissão; segmentação por projeto e supressão de contatos que não aceitam mensagens.
9. Campanhas com limites, auditoria, deduplicação e templates. Templates aprovados e envio oficial fora da janela dependem da Cloud API.
10. Pedidos/carrinho internos com itens, quantidades, status e vínculo ao CRM; não presumir checkout nativo.
11. Atribuição, transferência, fila, motivo e histórico de agente por projeto.
12. Métricas por projeto: primeira resposta, resolução, conversão, abandono, opt-out, entrega e falhas.

## Recursos que exigem validação ou provider oficial

- Perfil Business sincronizado, catálogo/coleções nativos, carrinho e pedidos nativos.
- Templates aprovados, mensagens proativas escaláveis e envio fora da janela.
- WhatsApp Flows, webhooks oficiais, métricas de qualidade/limites e gestão oficial de números.
- Coexistência e recursos específicos da WhatsApp Business Platform.

Para esses recursos, criar um provider separado para Cloud API. Não simular suporte no Baileys nem fazer fallback silencioso para texto.

## Arquitetura de capacidades

Manter capabilities declaradas por provider (`text`, `media`, `interactive`, `product`, `catalog_sync`, `templates`, `flows`, `business_profile`, `labels`). Cada capacidade deve ser `supported`, `limited` ou `unsupported`; a interface só habilita operações realmente suportadas.