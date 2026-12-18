import type { ProductItem } from '../types/index.ts';

const STOP_WORDS = new Set([
  'a', 'as', 'o', 'os', 'um', 'uma', 'de', 'do', 'da', 'dos', 'das',
  'por', 'para', 'com', 'e', 'é', 'em', 'no', 'na', 'nos', 'nas',
  'quanto', 'custa', 'preco', 'valor', 'produto', 'produtos', 'catalogo',
  'tem', 'ter', 'quero', 'saber', 'qual', 'quais', 'me', 'informe', 'plano', 'kit', 'pacote', 'assinatura'
]);

function normalize(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function tokens(value: string): string[] {
  return normalize(value).split(/[^a-z0-9]+/).filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

function money(product: ProductItem): string {
  const candidate = (product.currency || 'BRL').toUpperCase();
  const currency = /^[A-Z]{3}$/.test(candidate) ? candidate : 'BRL';
  try {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(product.price);
  } catch {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(product.price);
  }
}

/**
 * Answers catalog and commercial questions only from persisted product records.
 * Returns null for unrelated questions so the regular AI assistant can handle them.
 */
export function buildCatalogAssistantReply(message: string, products: ProductItem[]): string | null {
  const normalized = normalize(message);
  const asksCatalog = /\b(catalogo|lista de produtos|quais produtos|ver produtos|mostrar produtos)\b/.test(normalized);
  const asksPrice = /\b(preco|valor|quanto custa|quanto e|custa quanto|qual o preco)\b/.test(normalized);
  const asksAvailability = /\b(tem|disponivel|disponibilidade|estoque)\b/.test(normalized);

  if (asksCatalog) {
    const available = products.filter((product) => product.inStock);
    if (available.length === 0) return 'No momento, não há produtos disponíveis cadastrados no catálogo. Posso pedir à equipe para confirmar as opções.';
    const lines = available.slice(0, 8).map((product) => `• ${product.title} — ${money(product)}`);
    const suffix = available.length > lines.length ? `\nE mais ${available.length - lines.length} produto(s). Se quiser, diga o nome de um item para ver detalhes.` : '\nSe quiser, diga o nome de um item para ver detalhes.';
    return `Estes são os produtos disponíveis no catálogo:\n${lines.join('\n')}${suffix}`;
  }

  if (!asksPrice && !asksAvailability) return null;

  const queryTokens = new Set(tokens(message));
  if (queryTokens.size === 0) {
    return 'Claro! Qual é o nome do produto sobre o qual você quer saber o preço ou a disponibilidade?';
  }

  const ranked = products.map((product) => {
    const productTokens = new Set(tokens(`${product.title} ${product.sku} ${product.category}`));
    const overlap = [...queryTokens].filter((token) => productTokens.has(token)).length;
    return { product, score: overlap };
  }).filter((item) => item.score > 0).sort((a, b) => b.score - a.score);

  if (ranked.length === 0) {
    return 'Não encontrei esse item no catálogo cadastrado. Pode informar o nome exato do produto? Assim evito passar um preço ou uma disponibilidade incorretos.';
  }

  const bestScore = ranked[0].score;
  const matches = ranked.filter((item) => item.score === bestScore).slice(0, 4);
  if (matches.length > 1) {
    return `Encontrei mais de um produto que pode corresponder à sua pergunta:\n${matches.map(({ product }) => `• ${product.title}`).join('\n')}\nQual deles você deseja consultar?`;
  }

  const { product } = matches[0];
  const availability = product.inStock ? 'Disponível em estoque' : 'Indisponível no momento';
  const details = product.description?.trim() ? `\n${product.description.trim()}` : '';
  return `* ${product.title}\nPreço cadastrado: ${money(product)}\nDisponibilidade: ${availability}${details}`;
}
