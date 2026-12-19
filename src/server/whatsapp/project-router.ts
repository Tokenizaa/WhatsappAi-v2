import type { Project } from '../../types/index.ts';

export interface ProjectRoutingResult {
  project: Project | null;
  reason: 'explicit_project' | 'existing_context' | 'single_project' | 'ambiguous' | 'unresolved';
  candidates: Array<Project & { routingAliases?: string[]; routingKeywords?: string[]; routingPriority?: number }>;
}

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function containsPhrase(message: string, phrase: string): boolean {
  const normalizedPhrase = normalize(phrase).trim();
  if (!normalizedPhrase || normalizedPhrase.length < 3) return false;
  return (' ' + message.replace(/[^a-z0-9]+/g, ' ') + ' ').includes(' ' + normalizedPhrase.replace(/[^a-z0-9]+/g, ' ') + ' ');
}

/** Resolve business context before CRM lookup. Shared phone/channel are never routing keys. */
export function resolveInboundProject(params: { message: string; projects: Project[]; activeProjectId?: string | null }): ProjectRoutingResult {
  const projects = params.projects.filter((project) => project.status === 'active');
  const message = normalize(params.message);
  const matches = projects.filter((project) => {
    const nameTokens = project.name.split(/\\s+/).filter((token) => token.length >= 4);
    const aliases = 'routingAliases' in project && Array.isArray(project.routingAliases) ? project.routingAliases : [];
    const keywords = 'routingKeywords' in project && Array.isArray(project.routingKeywords) ? project.routingKeywords : [];
    return [project.name, project.id, ...nameTokens, ...aliases, ...keywords].some((candidate) => containsPhrase(message, candidate));
  });
  if (matches.length === 1) return { project: matches[0], reason: 'explicit_project', candidates: matches };
  if (matches.length > 1) return { project: null, reason: 'ambiguous', candidates: matches };
  const active = projects.find((project) => project.id === params.activeProjectId);
  if (active) return { project: active, reason: 'existing_context', candidates: [active] };
  if (projects.length === 1) return { project: projects[0], reason: 'single_project', candidates: projects };
  return { project: null, reason: 'unresolved', candidates: projects };
}

export function buildProjectSelectionMessage(projects: Project[]): string {
  const activeProjects = projects.filter((project) => project.status === 'active');
  const choices = activeProjects.map((project) => '• ' + project.name).join('\n');
  return [
    activeProjects.length
      ? 'Olá! Para direcionar seu atendimento à equipe correta, me diga sobre qual projeto deseja falar:'
      : 'Esta conexão ainda não possui projetos habilitados para atendimento. A equipe precisa configurar o canal antes de continuar.',
    choices,
    '',
    'Cada projeto possui equipe, informações e histórico próprios. Por segurança, não vou misturar os atendimentos.',
    ...(activeProjects.length ? ['Escreva o nome do projeto para continuar.'] : [])
  ].join('\n');
}