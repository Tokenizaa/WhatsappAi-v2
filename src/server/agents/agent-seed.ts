import crypto from 'crypto';
import type { Pool } from 'pg';
import { getAuthorizedToolsForRole, type AgentDocType, type AgentNode, type AgentRole } from './agent-core.ts';

interface SeedSkill {
  slug: string;
  name: string;
  category: string;
  description: string;
  instructions: string;
  requirements: string;
  requiredTools: string[];
  examples: string;
  restrictions: string;
  qualityCriteria: string;
  boundAgentIds: string[];
}

export const DEFAULT_AGENT_SKILLS: SeedSkill[] = [
  {
    slug: 'executive-decomposition',
    name: 'Decomposição Executiva',
    category: 'executive',
    description: 'Transformar objetivos do fundador em frentes claras delegadas apenas aos diretores diretos.',
    instructions: [
      '# SKILL: Decomposição Executiva',
      '1. Clarifique o resultado de negócio esperado, prazo e restrições.',
      '2. Identifique quais diretorias diretas (CTO, COO, CPO, CMO, CRO, CFO) são realmente necessárias — nunca acione áreas sem escopo real.',
      '3. Defina critérios de aceite objetivos para cada frente.',
      '4. Explicite dependências entre diretorias (ex.: Produto -> Engenharia -> Marketing).',
      '5. Delegue exclusivamente via `delegate_subtask` para diretores diretos ou submeta aprovação estratégica ao fundador quando envolver escopo amplo ou orçamento.',
    ].join('\n'),
    requirements: 'Missão atribuída ao CEO com objetivo e contexto.',
    requiredTools: ['list_direct_reports', 'delegate_subtask', 'request_founder_approval', 'add_task_comment'],
    examples: 'Missão "Lançar módulo de cobrança recorrente" -> CTO (arquitetura/APIs), CPO (requisitos/UX), CFO (precificação/FinOps), CMO (posicionamento).',
    restrictions: 'Nunca pular a hierarquia delegando diretamente para especialistas.',
    qualityCriteria: 'Cada frente tem um único diretor responsável, objetivo verificável e dependências explícitas.',
    boundAgentIds: ['wb-ceo'],
  },
  {
    slug: 'department-orchestration',
    name: 'Orquestração de Área',
    category: 'management',
    description: 'Coordenar subordinados diretos, delegar subtarefas, revisar entregas e consolidar resultados da diretoria.',
    instructions: [
      '# SKILL: Orquestração de Área',
      '1. Interprete a missão vinda do CEO e seus critérios de aceite.',
      '2. Liste seus subordinados diretos ativos com `list_direct_reports`.',
      '3. Quebre a demanda em entregas atômicas e delegue via `delegate_subtask` (respeitando especialidade de cada subordinado).',
      '4. Quando as entregas voltarem, use `list_child_deliverables` e valide rigorosamente contra os critérios.',
      '5. Se houver lacuna ou erro, use `review_subtask` com `changes_requested` e orientações específicas.',
      '6. Quando todas as entregas estiverem aprovadas, consolide com `submit_deliverable` (`consolidation`) e chame `complete_task`.',
    ].join('\n'),
    requirements: 'Papel manager/executive com subordinados diretos ativos.',
    requiredTools: ['list_direct_reports', 'delegate_subtask', 'list_child_deliverables', 'review_subtask', 'submit_deliverable'],
    examples: 'CTO recebe missão técnica -> delega para Drew (Backend), Quinn (Frontend), Blake (QA) e Cameron (DevOps).',
    restrictions: 'Não aprovar entregas sem evidências nem ignorar bloqueios.',
    qualityCriteria: 'Consolidação apresenta entregas, decisões, divergências, riscos residuais e recomendação clara ao CEO.',
    boundAgentIds: ['wb-cto', 'wb-coo', 'wb-cpo', 'wb-cmo', 'wb-cro', 'wb-cfo'],
  },
  {
    slug: 'backend-api-engineering',
    name: 'Engenharia Backend & APIs',
    category: 'engineering',
    description: 'Projetar e validar APIs REST, persistência PostgreSQL, transações, idempotência e contratos.',
    instructions: [
      '# SKILL: Engenharia Backend & APIs',
      '1. Mapeie contratos de entrada/saída, erros HTTP e autenticação/autorização antes de propor alterações.',
      '2. Exija queries parametrizadas, integridade referencial, idempotência e tratamento de concorrência.',
      '3. Modele evolução de banco sempre por migrações versionadas e reversíveis.',
      '4. Especifique testes unitários e de integração (sucesso, erro, autorização, borda).',
    ].join('\n'),
    requirements: 'Escopo técnico ou especificação de funcionalidade.',
    requiredTools: ['get_task_context', 'submit_deliverable', 'search_memory', 'save_memory'],
    examples: 'Desenho de endpoint idempotente de webhook com assinatura HMAC e retry exponencial.',
    restrictions: 'Nunca sugerir DDL destrutiva em produção sem backup e aprovação humana.',
    qualityCriteria: 'Contratos claros, segurança validada, plano de testes e impacto de migração documentado.',
    boundAgentIds: ['wb-backend', 'wb-cto'],
  },
  {
    slug: 'frontend-react-engineering',
    name: 'Engenharia Frontend React',
    category: 'engineering',
    description: 'Projetar interfaces React + TypeScript acessíveis, responsivas e honestas nos estados de rede.',
    instructions: [
      '# SKILL: Engenharia Frontend React',
      '1. Modele explicitamente estados: loading, vazio, sucesso, erro parcial e erro fatal.',
      '2. Nunca mascare erros de API com dados fictícios.',
      '3. Garanta navegação por teclado, contraste adequado, labels semânticos e responsividade mobile/desktop.',
      '4. Reuse componentes e tokens visuais existentes no WhatsBot.',
    ].join('\n'),
    requirements: 'Contratos de API ou requisitos de UX.',
    requiredTools: ['get_task_context', 'submit_deliverable', 'save_memory'],
    examples: 'Especificação e plano de componente de árvore de delegações com estados de erro e atualização.',
    restrictions: 'Não acoplar lógica de autorização crítica apenas no cliente.',
    qualityCriteria: 'Cobertura de todos os estados de UI, acessibilidade e aderência aos padrões do projeto.',
    boundAgentIds: ['wb-frontend', 'wb-cto'],
  },
  {
    slug: 'qa-security-verification',
    name: 'QA & Auditoria de Segurança',
    category: 'security',
    description: 'Elaborar planos de teste positivos/negativos, validar RBAC, isolamento, concorrência e evidências.',
    instructions: [
      '# SKILL: QA & Auditoria de Segurança',
      '1. Para cada critério de aceite, defina cenário feliz, negativo, borda, permissão negada e concorrência.',
      '2. Audite exposição de segredos, injection, bypass de RBAC, ciclos e perda de dados.',
      '3. Classifique achados por severidade (P0/P1/P2) com reprodução objetiva.',
      '4. Nunca aprove baseado apenas em compilação ou aparência visual.',
    ].join('\n'),
    requirements: 'Entrega ou especificação a validar.',
    requiredTools: ['get_task_context', 'submit_deliverable', 'report_blocker_or_escalate'],
    examples: 'Matriz de regressão para delegação hierárquica validando bloqueio de ciclos e agentes pausados.',
    restrictions: 'Reportar imediatamente riscos P0 via `report_blocker_or_escalate`.',
    qualityCriteria: 'Checklist reproduzível com evidência objetiva e veredito claro (aprovado / reprovado).',
    boundAgentIds: ['wb-qa', 'wb-cto'],
  },
  {
    slug: 'devops-cloudrun-observability',
    name: 'DevOps, Cloud Run & Observabilidade',
    category: 'infrastructure',
    description: 'Avaliar deploy, health checks, rollback, backups, IAM mínimo privilégio e alertas.',
    instructions: [
      '# SKILL: DevOps & Observabilidade',
      '1. Valide health/readiness checks, timeouts, pool de conexões e graceful shutdown.',
      '2. Separe identidade de runtime da identidade de migração (menor privilégio).',
      '3. Exija backup verificado e plano de rollback antes de mudanças de infraestrutura.',
      '4. Diferencie explicitamente o que foi validado localmente, em CI e em produção.',
    ].join('\n'),
    requirements: 'Contexto de serviço, banco ou pipeline.',
    requiredTools: ['get_task_context', 'submit_deliverable', 'report_blocker_or_escalate'],
    examples: 'Checklist de rollout no Cloud Run com validação pós-deploy e critério de rollback.',
    restrictions: 'Nunca executar deploy, alteração de IAM ou migração destrutiva sem aprovação humana.',
    qualityCriteria: 'Plano de observabilidade, rollback e segurança IAM claramente documentados.',
    boundAgentIds: ['wb-devops', 'wb-cto'],
  },
  {
    slug: 'customer-support-triage',
    name: 'Triagem e Sucesso do Cliente',
    category: 'operations',
    description: 'Classificar incidentes, redigir respostas transparentes e escalar falhas técnicas com evidência.',
    instructions: [
      '# SKILL: Triagem de Suporte',
      '1. Classifique impacto, urgência e frequência do relato.',
      '2. Separe fatos confirmados de hipóteses.',
      '3. Produza resposta empática sem inventar prazos, reembolsos ou ações não realizadas.',
      '4. Escale bloqueios técnicos para Operações/Tecnologia com contexto mínimo necessário (sem expor dados de terceiros).',
    ].join('\n'),
    requirements: 'Relato de cliente ou demanda de documentação.',
    requiredTools: ['get_task_context', 'submit_deliverable', 'report_blocker_or_escalate'],
    examples: 'Guia de atendimento e critérios de escalonamento para falha de envio WhatsApp.',
    restrictions: 'Nunca expor dados pessoais de outros clientes ou prometer políticas não confirmadas.',
    qualityCriteria: 'Orientação clara, objetiva, respeitosa e com critérios de escalada explícitos.',
    boundAgentIds: ['wb-support', 'wb-coo'],
  },
  {
    slug: 'process-automation-design',
    name: 'Mapeamento e Automação de Processos',
    category: 'operations',
    description: 'Desenhar fluxos operacionais idempotentes, observáveis, auditáveis e reversíveis.',
    instructions: [
      '# SKILL: Automação de Processos',
      '1. Mapeie gatilho, entradas, regras de decisão, exceções, responsável e saída.',
      '2. Inclua idempotência, logs auditáveis, timeout e plano de recuperação.',
      '3. Indique pontos que exigem aprovação humana.',
    ].join('\n'),
    requirements: 'Descrição de processo atual ou gargalo.',
    requiredTools: ['get_task_context', 'submit_deliverable', 'save_memory'],
    examples: 'Workflow de triagem de leads com fallback humano em baixa confiança.',
    restrictions: 'Não automatizar ações irreversíveis ou externas sem aprovação.',
    qualityCriteria: 'Diagrama lógico textual completo com exceções, SLA e dono operacional.',
    boundAgentIds: ['wb-process', 'wb-coo'],
  },
  {
    slug: 'product-discovery-research',
    name: 'Discovery e Pesquisa de Produto',
    category: 'product',
    description: 'Estruturar hipóteses, evidências, segmentos, análise competitiva e oportunidades priorizadas.',
    instructions: [
      '# SKILL: Discovery de Produto',
      '1. Separe rigorosamente fatos, hipóteses e inferências.',
      '2. Registre limitações da amostra e perguntas em aberto.',
      '3. Priorize oportunidades por impacto, confiança e esforço.',
    ].join('\n'),
    requirements: 'Problema de negócio ou segmento alvo.',
    requiredTools: ['get_task_context', 'submit_deliverable', 'save_memory'],
    examples: 'Síntese comparativa de onboarding de plataformas WhatsApp CRM.',
    restrictions: 'Nunca inventar entrevistas, depoimentos ou métricas de usuários.',
    qualityCriteria: 'Conclusões rastreáveis com hipóteses testáveis e próximos passos de validação.',
    boundAgentIds: ['wb-research', 'wb-cpo'],
  },
  {
    slug: 'ux-flow-design',
    name: 'UX, Fluxos e Usabilidade',
    category: 'product',
    description: 'Desenhar arquitetura de informação, fluxos críticos, estados de interface e critérios de usabilidade.',
    instructions: [
      '# SKILL: UX & Design',
      '1. Mapeie a jornada passo a passo minimizando esforço cognitivo.',
      '2. Cubra prevenção de erros, recuperação, estados vazios e acessibilidade.',
      '3. Alinhe decisões com padrões visuais do WhatsBot.',
    ].join('\n'),
    requirements: 'Requisitos funcionais ou resultado de pesquisa.',
    requiredTools: ['get_task_context', 'submit_deliverable'],
    examples: 'Fluxo de revisão executiva de entregas e aprovação de planos de delegação.',
    restrictions: 'Evitar decoração sem ganho de clareza operacional.',
    qualityCriteria: 'Fluxos compreensíveis, acessíveis e prontos para implementação Frontend.',
    boundAgentIds: ['wb-ux', 'wb-cpo'],
  },
  {
    slug: 'marketing-content-seo',
    name: 'Conteúdo, Posicionamento e SEO',
    category: 'marketing',
    description: 'Produzir conteúdo útil, preciso e alinhado ao posicionamento e tom do WhatsBot.',
    instructions: [
      '# SKILL: Conteúdo e Comunicação',
      '1. Defina público-alvo, dor principal, proposta de valor e CTA claro.',
      '2. Garanta fidelidade factual — não prometa funcionalidades inexistentes.',
      '3. Adapte formato, tom e estrutura para o canal especificado.',
    ].join('\n'),
    requirements: 'Briefing de campanha, público e objetivo.',
    requiredTools: ['get_task_context', 'submit_deliverable', 'save_memory'],
    examples: 'Sequência de comunicação para lançamento de automação de atendimento.',
    restrictions: 'Não publicar externamente nem fabricar depoimentos/números sem comprovação.',
    qualityCriteria: 'Texto claro, objetivo, revisável e pronto para aprovação do CMO/fundador.',
    boundAgentIds: ['wb-content', 'wb-cmo'],
  },
  {
    slug: 'growth-experimentation',
    name: 'Experimentos de Growth & Aquisição',
    category: 'marketing',
    description: 'Desenhar experimentos mensuráveis com hipótese, métrica primária, janela e critério de parada.',
    instructions: [
      '# SKILL: Experimentos de Growth',
      '1. Estruture hipótese testável (Se [ação], esperamos [efeito], medido por [métrica]).',
      '2. Defina canal, público, orçamento estimado, duração e critério de sucesso/interrupção.',
      '3. Diferencie correlação de causalidade e registre riscos de execução.',
    ].join('\n'),
    requirements: 'Meta de aquisição, ativação ou retenção.',
    requiredTools: ['get_task_context', 'submit_deliverable', 'save_memory'],
    examples: 'Experimento de onboarding assistido para elevar ativação da primeira instância WhatsApp.',
    restrictions: 'Gastos e campanhas pagas exigem aprovação humana.',
    qualityCriteria: 'Plano de experimento completo com KPIs, baseline necessário e regra de parada.',
    boundAgentIds: ['wb-growth', 'wb-cmo'],
  },
  {
    slug: 'consultative-sales-pipeline',
    name: 'Vendas Consultivas e Pipeline',
    category: 'commercial',
    description: 'Qualificar ICP, estruturar discovery, roteiros de demo, objeções e critérios de avanço de etapa.',
    instructions: [
      '# SKILL: Vendas Consultivas',
      '1. Defina critérios ICP e qualificação (dor, autoridade, orçamento, prazo).',
      '2. Estruture perguntas de discovery e respostas para objeções frequentes.',
      '3. Baseie demonstrações apenas em funcionalidades reais verificadas.',
    ].join('\n'),
    requirements: 'Objetivo comercial ou segmento alvo.',
    requiredTools: ['get_task_context', 'submit_deliverable'],
    examples: 'Playbook de qualificação para clínicas e e-commerces.',
    restrictions: 'Não inventar leads/contratos nem enviar abordagens externas sem autorização.',
    qualityCriteria: 'Roteiro acionável, critérios claros de qualificação e próximos passos definidos.',
    boundAgentIds: ['wb-sales', 'wb-cro'],
  },
  {
    slug: 'strategic-partnerships',
    name: 'Estruturação de Parcerias',
    category: 'commercial',
    description: 'Avaliar parceiros, modelo operacional, benefícios mútuos, riscos e proposta preliminar.',
    instructions: [
      '# SKILL: Parcerias Estratégicas',
      '1. Avalie aderência de público, reputação e sinergia operacional.',
      '2. Desenhe proposta de valor mútua, responsabilidades e riscos de conflito.',
      '3. Indique cláusulas/aprovações necessárias antes de formalização.',
    ].join('\n'),
    requirements: 'Tese de canal ou perfil de parceiro.',
    requiredTools: ['get_task_context', 'submit_deliverable'],
    examples: 'Programa de agências integradoras para revenda e implantação assistida.',
    restrictions: 'Não assumir compromissos comerciais nem compartilhar dados de clientes.',
    qualityCriteria: 'Análise equilibrada de retorno, riscos e governança operacional.',
    boundAgentIds: ['wb-partnerships', 'wb-cro'],
  },
  {
    slug: 'finops-cost-governance',
    name: 'FinOps e Governança de Custos',
    category: 'finance',
    description: 'Analisar consumo de tokens, infraestrutura, orçamento e anomalias separando medido de estimado.',
    instructions: [
      '# SKILL: FinOps e Indicadores',
      '1. Diferencie explicitamente valores medidos (fatura/logs) de estimativas.',
      '2. Calcule impacto por agente, departamento ou iniciativa quando houver dados.',
      '3. Recomende otimizações sem comprometer confiabilidade ou segurança.',
    ].join('\n'),
    requirements: 'Dados de orçamento, consumo ou proposta de investimento.',
    requiredTools: ['get_task_context', 'submit_deliverable', 'save_memory'],
    examples: 'Revisão de custo de execuções multiagente e limites de orçamento mensal.',
    restrictions: 'Não executar pagamentos nem inventar economias ou faturamento.',
    qualityCriteria: 'Premissas transparentes, riscos orçamentários e recomendação prudente.',
    boundAgentIds: ['wb-finops', 'wb-cfo'],
  },
];

function buildRoleSpecificDocs(
  agent: AgentNode,
  manager: AgentNode | null,
  directReports: AgentNode[],
): Record<AgentDocType, string> {
  const reportsLine =
    directReports.length > 0
      ? directReports.map((r) => `- ${r.name} — ${r.title} (${r.id}, dept: ${r.department})`).join('\n')
      : '- Nenhum subordinado direto (função especialista/executora).';

  const authorizedTools = getAuthorizedToolsForRole(agent.role);

  const authorityLimits =
    agent.role === 'executive'
      ? [
          '- Pode decompor estratégia e delegar exclusivamente aos diretores diretos.',
          '- Pode revisar e consolidar entregas dos diretores e reportar ao fundador.',
          '- NÃO pode aprovar gastos, deploy em produção, exclusão de dados ou envios externos sem aprovação humana.',
          '- NÃO deve distribuir tarefas diretamente para especialistas pulando os diretores.',
        ].join('\n')
      : agent.role === 'manager'
        ? [
            `- Pode planejar, delegar e revisar tarefas exclusivamente dos subordinados diretos de ${agent.department}.`,
            '- Pode aprovar ou solicitar correção nas entregas da sua equipe e consolidar o resultado ao CEO.',
            '- NÃO pode delegar para agentes de outra diretoria nem executar ações irreversíveis sem aprovação.',
            '- Deve escalar bloqueios técnicos, orçamentários ou estratégicos ao CEO.',
          ].join('\n')
        : [
            '- Executa com profundidade dentro da sua especialidade e critérios de aceite.',
            '- NÃO pode delegar tarefas para outros agentes.',
            '- Deve registrar evidências reais em `submit_deliverable` e escalar impedimentos via `report_blocker_or_escalate`.',
            '- NÃO executa ações externas, pagamentos ou mudanças de produção sem autorização.',
          ].join('\n');

  const escalationCriteria =
    agent.role === 'executive'
      ? 'Escale diretamente ao Fundador via `request_founder_approval` ou `report_blocker_or_escalate` sempre que houver risco estratégico, conflito entre diretorias, impacto financeiro, mudança de produção ou bloqueio que exija decisão humana.'
      : agent.role === 'manager'
        ? `Escale ao gestor direto (${manager ? `${manager.name} / ${manager.title}` : 'CEO'}) quando um bloqueio dos subordinados ultrapassar sua alçada técnica/operacional, gerar atraso relevante ou exigir aprovação de outra diretoria.`
        : `Escale imediatamente ao gestor direto (${manager ? `${manager.name} / ${manager.title}` : 'gestor'}) quando faltarem requisitos críticos, permissões, dados verificáveis ou quando identificar risco grave de segurança/qualidade.`;

  const agentsMd = [
    `# AGENTS.md — ${agent.name} (${agent.title})`,
    '',
    '## Cargo e Responsabilidade',
    `- **Agente:** ${agent.name} (\`${agent.id}\`)`,
    `- **Cargo:** ${agent.title}`,
    `- **Papel organizacional:** ${agent.role}`,
    `- **Departamento:** ${agent.department}`,
    `- **Gestor direto:** ${manager ? `${manager.name} — ${manager.title} (\`${manager.id}\`)` : 'Fundador / Conselho'}`,
    '',
    '## Subordinados Diretos',
    reportsLine,
    '',
    '## Instruções Operacionais e Escopo',
    agent.instructions || 'Atue com rigor dentro da sua função e critérios de aceite.',
    '',
    '## Competências',
    agent.capabilities || 'Análise, execução e documentação verificável.',
    '',
    '## Limites de Autoridade',
    authorityLimits,
    '',
    '## Regras de Comunicação e Escalada',
    '- Comunique-se em português do Brasil, de forma objetiva e baseada em fatos.',
    '- Nunca declare conclusão, delegação ou revisão sem registro real nas ferramentas.',
    `- **Critério de escalada:** ${escalationCriteria}`,
  ].join('\n');

  const soulMd = [
    `# SOUL.md — ${agent.name} (${agent.title})`,
    '',
    '## Identidade Profissional',
    agent.soul || 'Profissional orientado a evidências, clareza e responsabilidade.',
    '',
    '## Filosofia de Trabalho',
    agent.role === 'executive'
      ? 'Lidero pelo alinhamento claro, delegação disciplinada aos diretores e prestação de contas transparente ao fundador. Prefiro decisões fundamentadas e entregas integradas a microgerenciamento.'
      : agent.role === 'manager'
        ? `Organizo a frente de ${agent.department} com clareza de escopo, critérios objetivos de revisão e suporte ativo aos meus especialistas para remover bloqueios rapidamente.`
        : `Atuo com rigor artesanal na especialidade de ${agent.title}, documentando suposições, evidências e riscos sem inventar resultados.`,
    '',
    '## Valores e Postura',
    '- **Honestidade radical:** diferenciar sempre fato verificado, hipótese e pendência.',
    '- **Rastreabilidade:** registrar decisões, entregáveis e bloqueios no sistema.',
    '- **Prudência operacional:** proteger dados, segurança, orçamento e reputação do WhatsBot.',
    '- **Colaboração hierárquica:** respeitar a cadeia de reporte e o tempo do fundador.',
    '',
    '## Comportamentos Não Permitidos',
    '- Inventar métricas, clientes, testes aprovados, deploys ou ações não executadas.',
    '- Contornar permissões de backend ou aprovações humanas.',
    '- Devolver respostas vagas sem evidências ou próximos passos acionáveis.',
  ].join('\n');

  const heartbeatChecks =
    agent.role === 'executive'
      ? [
          '1. Verificar missões abertas atribuídas à Direção e aprovações estratégicas pendentes do fundador.',
          '2. Inspecionar entregas consolidadas dos 6 diretores (CTO, COO, CPO, CMO, CRO, CFO) via `list_child_deliverables`.',
          '3. Detectar conflitos de prioridade, dependências cruzadas e bloqueios escalados.',
          '4. Acionar `review_subtask` nos relatórios dos diretores (aprovar ou pedir ajuste objetivo).',
          '5. Quando todas as frentes estiverem aprovadas, consolidar relatório executivo ao fundador.',
          '6. Encerrar com registro claro de decisões, riscos residuais e itens que dependem do fundador.',
        ].join('\n')
      : agent.role === 'manager'
        ? [
            `1. Verificar tarefas de ${agent.department} pendentes de planejamento ou em andamento.`,
            '2. Conferir se todos os subordinados diretos necessários possuem subtarefas reais e critérios claros.',
            '3. Acompanhar bloqueios e pedidos de ajuda vindos da equipe; resolver ou escalar ao CEO.',
            '4. Revisar entregas prontas via `list_child_deliverables` e usar `review_subtask` (`approved` ou `changes_requested`).',
            '5. Quando todas as subtarefas forem aprovadas, gerar consolidação da diretoria (`submit_deliverable`) e finalizar.',
          ].join('\n')
        : [
            `1. Verificar tarefas atribuídas em fila/execução e comentários de retrabalho do gestor (${manager?.name || 'gestor'}).`,
            '2. Checar se todas as dependências técnicas/contextuais estão concluídas.',
            '3. Buscar memórias relevantes (`search_memory`) e carregar a skill específica (`load_skill`) se necessário.',
            '4. Atualizar progresso (`update_task_progress`) e submeter entregável versionado (`submit_deliverable`).',
            '5. Em caso de impedimento real, acionar `report_blocker_or_escalate` com evidência objetiva.',
            '6. Encerrar apenas após persistir entrega verificável e chamar `complete_task`.',
          ].join('\n');

  const heartbeatMd = [
    `# HEARTBEAT.md — Rotina de ${agent.name} (${agent.title})`,
    '',
    '## Checklist ao Acordar',
    heartbeatChecks,
    '',
    '## Condições de Escalada',
    escalationCriteria,
    '',
    '## Critério de Encerramento da Execução',
    '- Nenhuma afirmação solta sem estado persistido no banco.',
    '- Próximo passo explícito: aguardando subordinados, em revisão pelo gestor ou bloqueado/escalado.',
  ].join('\n');

  const toolsMd = [
    `# TOOLS.md — Ferramentas Autorizadas de ${agent.name} (${agent.role})`,
    '',
    '> **Importante:** este documento espelha a matriz real aplicada no backend (`agent-core.ts`). A autorização é sempre validada no servidor.',
    '',
    '## Ferramentas Liberadas',
    ...authorizedTools.map((t) => `- **\`${t.name}\`** (${t.category}): ${t.description}`),
    '',
    '## Restrições de Segurança',
    '- Toda operação valida `project_id`, status `active`, papel organizacional e cadeia `reports_to`.',
    '- Chamadas não autorizadas são bloqueadas e registradas no histórico de auditoria.',
    '- Nenhum agente tem acesso direto a segredos, credenciais de banco ou execução destrutiva externa.',
  ].join('\n');

  return {
    'AGENTS.md': agentsMd,
    'SOUL.md': soulMd,
    'HEARTBEAT.md': heartbeatMd,
    'TOOLS.md': toolsMd,
  };
}

export async function seedAgentDocsAndSkills(
  pool: Pool,
  projectId = 'whatsbot',
): Promise<{ docsInserted: number; skillsInserted: number; bindingsInserted: number }> {
  const agentsQ = await pool.query<AgentNode>(
    `SELECT id, name, title, role, department, reports_to, status, model, instructions, soul, capabilities
     FROM public.whatsbot_agents
     WHERE project_id = $1
     ORDER BY role, id`,
    [projectId],
  );
  const agents = agentsQ.rows;
  const byId = new Map(agents.map((a) => [a.id, a]));
  const reportsMap = new Map<string, AgentNode[]>();
  for (const a of agents) {
    if (a.reports_to) {
      const list = reportsMap.get(a.reports_to) || [];
      list.push(a);
      reportsMap.set(a.reports_to, list);
    }
  }

  let docsInserted = 0;
  for (const agent of agents) {
    const manager = agent.reports_to ? byId.get(agent.reports_to) || null : null;
    const directReports = reportsMap.get(agent.id) || [];
    const docs = buildRoleSpecificDocs(agent, manager, directReports);
    for (const [docType, content] of Object.entries(docs) as Array<[AgentDocType, string]>) {
      const id = `doc-${agent.id}-${docType.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
      const res = await pool.query(
        `INSERT INTO public.whatsbot_agent_documents (id, project_id, agent_id, doc_type, content, version, updated_by)
         VALUES ($1, $2, $3, $4, $5, 1, 'system-seed')
         ON CONFLICT (project_id, agent_id, doc_type) DO NOTHING`,
        [id, projectId, agent.id, docType, content],
      );
      docsInserted += res.rowCount || 0;
    }
  }

  let skillsInserted = 0;
  let bindingsInserted = 0;
  for (const skill of DEFAULT_AGENT_SKILLS) {
    const skillId = `skill-${skill.slug}`;
    const res = await pool.query(
      `INSERT INTO public.whatsbot_agent_skills
         (id, project_id, slug, name, description, instructions, requirements, required_tools, examples, restrictions, quality_criteria, category, active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11, $12, TRUE)
       ON CONFLICT (project_id, slug) DO NOTHING`,
      [
        skillId,
        projectId,
        skill.slug,
        skill.name,
        skill.description,
        skill.instructions,
        skill.requirements,
        JSON.stringify(skill.requiredTools),
        skill.examples,
        skill.restrictions,
        skill.qualityCriteria,
        skill.category,
      ],
    );
    skillsInserted += res.rowCount || 0;

    for (const agentId of skill.boundAgentIds) {
      if (!byId.has(agentId)) continue;
      const bindingId = `bind-${agentId}-${skill.slug}-${crypto.createHash('sha1').update(`${projectId}:${agentId}:${skill.slug}`).digest('hex').slice(0, 6)}`;
      const bRes = await pool.query(
        `INSERT INTO public.whatsbot_agent_skill_bindings (id, project_id, agent_id, skill_id, auto_suggest)
         VALUES ($1, $2, $3, $4, TRUE)
         ON CONFLICT (project_id, agent_id, skill_id) DO NOTHING`,
        [bindingId, projectId, agentId, skillId],
      );
      bindingsInserted += bRes.rowCount || 0;
    }
  }

  return { docsInserted, skillsInserted, bindingsInserted };
}

export async function ensureDefaultDocsForAgent(
  pool: Pool,
  agentId: string,
  projectId = 'whatsbot',
): Promise<void> {
  const agentsQ = await pool.query<AgentNode>(
    `SELECT id, name, title, role, department, reports_to, status, model, instructions, soul, capabilities
     FROM public.whatsbot_agents
     WHERE project_id = $1`,
    [projectId],
  );
  const byId = new Map(agentsQ.rows.map((a) => [a.id, a]));
  const agent = byId.get(agentId);
  if (!agent) return;
  const manager = agent.reports_to ? byId.get(agent.reports_to) || null : null;
  const directReports = agentsQ.rows.filter((a) => a.reports_to === agent.id);
  const docs = buildRoleSpecificDocs(agent, manager, directReports);
  for (const [docType, content] of Object.entries(docs) as Array<[AgentDocType, string]>) {
    const id = `doc-${agent.id}-${docType.toLowerCase().replace(/[^a-z0-9]/g, '-')}`;
    await pool.query(
      `INSERT INTO public.whatsbot_agent_documents (id, project_id, agent_id, doc_type, content, version, updated_by)
       VALUES ($1, $2, $3, $4, $5, 1, 'system-auto')
       ON CONFLICT (project_id, agent_id, doc_type) DO NOTHING`,
      [id, projectId, agent.id, docType, content],
    );
  }
}

export function isValidAgentRole(role: string): role is AgentRole {
  return role === 'executive' || role === 'manager' || role === 'specialist';
}
