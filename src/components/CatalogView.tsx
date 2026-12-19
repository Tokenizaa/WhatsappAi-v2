import React, { useState } from 'react';
import { 
  ShoppingBag, 
  Plus, 
  Search, 
  Tag, 
  Trash2, 
  Edit3, 
  ExternalLink, 
  Check, 
  DollarSign, 
  MessageSquare, 
  Package, 
  X,
  Share2
} from 'lucide-react';
import { ProductItem } from '../types';
import { api } from '../services/api';
import { LOCAL_ASSETS, resolveProductImageSrc } from './SafeMedia';
import { ConfirmModal } from './ConfirmModal';

interface CatalogViewProps {
  products: ProductItem[];
  projectId?: string;
  onOpenChatWithProduct?: (prod: ProductItem) => void;
  onRefresh: () => void;
}

export const CatalogView: React.FC<CatalogViewProps> = ({
  products,
  projectId = 'whatsbot',
  onOpenChatWithProduct,
  onRefresh
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [editProduct, setEditProduct] = useState<ProductItem | null>(null);

  // Form state
  const [title, setTitle] = useState('');
  const [price, setPrice] = useState<number>(199);
  const [description, setDescription] = useState('');
  const [sku, setSku] = useState('');
  const [category, setCategory] = useState('Geral');
  const [imageUrl, setImageUrl] = useState(LOCAL_ASSETS.catalogSuite);
  const [inStock, setInStock] = useState(true);

  const categories = Array.from(new Set(products.map(p => p.category)));

  const handleCreateOrUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title || price === undefined) return;

    if (editProduct) {
      await api.updateProduct(editProduct.id, {
        title,
        price: Number(price),
        description,
        sku,
        category,
        imageUrl,
        inStock
      });
    } else {
      await api.createProduct({
        projectId,
        title,
        price: Number(price),
        currency: 'BRL',
        description,
        sku: sku || `SKU-${Date.now().toString(36).toUpperCase()}`,
        category,
        imageUrl,
        inStock
      });
    }

    setNewModalOpen(false);
    setEditProduct(null);
    setTitle('');
    setPrice(199);
    setDescription('');
    setSku('');
    onRefresh();
  };

  const openEdit = (p: ProductItem) => {
    setEditProduct(p);
    setTitle(p.title);
    setPrice(p.price);
    setDescription(p.description);
    setSku(p.sku);
    setCategory(p.category);
    setImageUrl(p.imageUrl);
    setInStock(p.inStock);
    setNewModalOpen(true);
  };

  const handleDelete = async (id: string) => {
    await api.deleteProduct(id);
    setConfirmDeleteId(null);
    onRefresh();
  };

  const filteredProducts = products.filter(p => {
    if (selectedCategory !== 'all' && p.category !== selectedCategory) return false;
    if (searchTerm) {
      const match = p.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
                    p.description.toLowerCase().includes(searchTerm.toLowerCase()) ||
                    p.sku.toLowerCase().includes(searchTerm.toLowerCase());
      if (!match) return false;
    }
    return true;
  });

  return (
    <div className="h-full flex flex-col bg-[#0B1120] overflow-y-auto p-6 space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-[#1E293B]">
        <div>
          <div className="flex items-center space-x-2 text-emerald-400 text-xs font-semibold uppercase tracking-wider mb-1">
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>Meta Commerce & Catálogo WhatsApp</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-tight">Catálogo de Produtos & Serviços</h1>
          <p className="text-xs text-gray-400 mt-0.5">
            Cadastre produtos para compartilhar diretamente nas conversas com clientes, criar mensagens de produto individuais ou listas de produtos sincronizadas com a Meta.
          </p>
        </div>

        <button
          onClick={() => {
            setEditProduct(null);
            setTitle('');
            setPrice(299);
            setDescription('');
            setSku(`WAC-${Date.now().toString(36).toUpperCase().slice(-5)}`);
            setNewModalOpen(true);
          }}
          className="flex items-center space-x-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow transition"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Novo Produto</span>
        </button>
      </div>

      {/* Filter and Search */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="Buscar por nome, SKU ou descrição..."
            className="w-full bg-[#111827] border border-[#1E293B] rounded-xl pl-9 pr-4 py-2 text-xs text-white placeholder-gray-400 focus:outline-none focus:ring-1 focus:ring-indigo-500"
          />
        </div>

        <div className="flex items-center space-x-1.5 overflow-x-auto text-xs scrollbar-none">
          <button
            onClick={() => setSelectedCategory('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition ${
              selectedCategory === 'all'
                ? 'bg-indigo-600 text-white'
                : 'bg-[#111827] text-gray-400 hover:text-white border border-[#1E293B]'
            }`}
          >
            Todas as Categorias
          </button>
          {categories.map(cat => (
            <button
              key={cat}
              onClick={() => setSelectedCategory(cat)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition whitespace-nowrap ${
                selectedCategory === cat
                  ? 'bg-indigo-600 text-white'
                  : 'bg-[#111827] text-gray-400 hover:text-white border border-[#1E293B]'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Products Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {filteredProducts.map(prod => (
          <div
            key={prod.id}
            className="bg-[#111827] border border-[#1E293B] hover:border-[#334155] rounded-2xl overflow-hidden flex flex-col justify-between shadow-sm transition group"
          >
            <div>
              {/* Product Image */}
              <div className="relative h-44 bg-gray-900 overflow-hidden">
                <img
                  src={resolveProductImageSrc(prod.id, prod.imageUrl)}
                  alt={prod.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                />
                <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-full text-[10px] font-bold bg-black/60 backdrop-blur text-white border border-white/20">
                  {prod.sku}
                </span>
                <span className={`absolute bottom-2.5 left-2.5 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                  prod.inStock ? 'bg-emerald-500/80 text-white' : 'bg-rose-500/80 text-white'
                }`}>
                  {prod.inStock ? 'Em Estoque' : 'Indisponível'}
                </span>
              </div>

              {/* Product Info */}
              <div className="p-4 space-y-2">
                <span className="text-[10px] uppercase font-bold text-indigo-400 tracking-wider">
                  {prod.category}
                </span>
                <h3 className="text-sm font-bold text-white line-clamp-1">{prod.title}</h3>
                <p className="text-xs text-gray-400 line-clamp-2 leading-relaxed">{prod.description}</p>
              </div>
            </div>

            {/* Price & Actions */}
            <div className="p-4 pt-0 border-t border-[#1E293B] mt-2 flex items-center justify-between">
              <div>
                <span className="text-[10px] text-gray-400 block">Preço</span>
                <span className="text-base font-bold text-emerald-400">
                  R$ {prod.price.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                </span>
              </div>

              <div className="flex items-center space-x-1.5">
                <button
                  onClick={() => openEdit(prod)}
                  className="p-1.5 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] text-gray-300 hover:text-white transition"
                  title="Editar Produto"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>

                <button
                  onClick={() => setConfirmDeleteId(prod.id)}
                  className="p-1.5 rounded-lg bg-[#0F172A] hover:bg-rose-950/40 text-gray-400 hover:text-rose-400 transition"
                  title="Excluir Produto"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* New / Edit Modal */}
      {newModalOpen && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form onSubmit={handleCreateOrUpdate} className="bg-[#111827] border border-[#1E293B] rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between pb-3 border-b border-[#1E293B]">
              <div className="flex items-center space-x-2 text-emerald-400">
                <Package className="w-5 h-5" />
                <h3 className="text-sm font-bold text-white">{editProduct ? 'Editar Produto' : 'Cadastrar Produto no Catálogo'}</h3>
              </div>
              <button type="button" onClick={() => setNewModalOpen(false)} className="text-gray-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-gray-400 mb-1">Título do Produto / Serviço *</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  placeholder="Ex: Assinatura Enterprise Anual"
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-400 mb-1">Preço em Reais (R$) *</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={price}
                    onChange={e => setPrice(Number(e.target.value))}
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-gray-400 mb-1">Código SKU</label>
                  <input
                    type="text"
                    value={sku}
                    onChange={e => setSku(e.target.value)}
                    placeholder="WAC-001"
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-400 mb-1">Categoria</label>
                  <input
                    type="text"
                    value={category}
                    onChange={e => setCategory(e.target.value)}
                    placeholder="Software, Serviços..."
                    className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white"
                  />
                </div>
                <div className="flex flex-col justify-end">
                  <label className="flex items-center space-x-2 text-gray-300 cursor-pointer pb-2">
                    <input
                      type="checkbox"
                      checked={inStock}
                      onChange={e => setInStock(e.target.checked)}
                      className="rounded border-gray-700 text-emerald-500"
                    />
                    <span>Disponível em Estoque</span>
                  </label>
                </div>
              </div>

              <div>
                <label className="block text-gray-400 mb-1">URL da Imagem do Produto</label>
                <input
                  type="url"
                  value={imageUrl}
                  onChange={e => setImageUrl(e.target.value)}
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white font-mono text-[11px]"
                />
              </div>

              <div>
                <label className="block text-gray-400 mb-1">Descrição Comercial</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  placeholder="Detalhes técnicos, benefícios e condições de entrega..."
                  className="w-full bg-[#1E293B] border border-[#334155] rounded-lg px-3 py-2 text-white resize-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-end space-x-2 pt-2 border-t border-[#1E293B]">
              <button
                type="button"
                onClick={() => setNewModalOpen(false)}
                className="px-3 py-1.5 rounded-lg bg-[#1E293B] text-gray-300 hover:text-white"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold shadow"
              >
                Salvar Produto
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(confirmDeleteId)}
        title="Remover Produto"
        message="Tem certeza que deseja remover este produto do catálogo?"
        confirmLabel="Remover"
        onConfirm={() => {
          if (confirmDeleteId) void handleDelete(confirmDeleteId);
        }}
        onCancel={() => setConfirmDeleteId(null)}
      />
    </div>
  );
};
