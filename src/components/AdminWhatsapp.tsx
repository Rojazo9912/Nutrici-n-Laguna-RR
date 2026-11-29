'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, Check, Download, RefreshCw, MessageCircle, ExternalLink, CheckSquare, Square } from 'lucide-react';
import { PageHeader, Notice, StatCard, StatusBadge, SearchBox, Tabs, useToast } from '@/components/AdminUi';
import type { WhatsAppPublicConfig } from '@/lib/whatsapp';
import {
  curateTopWhatsAppSupplements,
  formatShortWhatsAppTitle,
  type WhatsAppCatalogItem,
  type WhatsAppCatalogBuildResult,
} from '@/lib/whatsapp-catalog';

const UPLOADED_STORAGE_KEY = 'laguna-wa-manual-uploaded-v1';
const PAGE_SIZE = 25;

type ModeTab = 'manual' | 'config';

export default function AdminWhatsapp({
  config,
  stats,
  allItems,
  feedUrl,
  canEdit,
}: {
  config: WhatsAppPublicConfig;
  stats: WhatsAppCatalogBuildResult['stats'];
  allItems: WhatsAppCatalogItem[];
  feedUrl: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [mode, setMode] = useState<ModeTab>('manual');
  const [phone, setPhone] = useState(config.phone);
  const [catalogId, setCatalogId] = useState(config.catalogId);
  const [welcomeMessage, setWelcomeMessage] = useState(config.welcomeMessage);
  const [enabled, setEnabled] = useState(config.enabled);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [copiedKey, setCopiedKey] = useState('');

  // Manual upload assistant state
  const [query, setQuery] = useState('');
  const [capLimit, setCapLimit] = useState<'100' | '150' | '200' | '250' | 'all'>('250');
  const [selectedBrand, setSelectedBrand] = useState('all');
  const [hideUploaded, setHideUploaded] = useState(false);
  const [uploadedIds, setUploadedIds] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState(1);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(UPLOADED_STORAGE_KEY);
      if (raw) setUploadedIds(JSON.parse(raw));
    } catch {
      /* ignore */
    }
  }, []);

  function toggleUploaded(id: string) {
    setUploadedIds(prev => {
      const next = { ...prev, [id]: !prev[id] };
      if (!next[id]) delete next[id];
      try {
        localStorage.setItem(UPLOADED_STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  async function copyText(key: string, value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      toast('ok', `${label} copiado.`);
      setTimeout(() => setCopiedKey(current => (current === key ? '' : current)), 1800);
    } catch {
      toast('error', 'No se pudo copiar automáticamente.');
    }
  }

  async function downloadImage(url: string, sku: string) {
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      const ext = blob.type === 'image/png' ? 'png' : 'jpg';
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = `${sku}.${ext}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objUrl);
    } catch {
      window.open(url, '_blank', 'noopener,noreferrer');
    }
  }

  const basePool = useMemo(() => {
    if (capLimit === 'all') return allItems;
    return curateTopWhatsAppSupplements(allItems, Number(capLimit));
  }, [allItems, capLimit]);

  const rankMap = useMemo(() => {
    const map = new Map<string, number>();
    basePool.forEach((item, idx) => map.set(item.id, idx + 1));
    return map;
  }, [basePool]);

  const brands = useMemo(() => {
    return [...new Set(basePool.map(i => i.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  }, [basePool]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return basePool.filter(item => {
      if (hideUploaded && uploadedIds[item.id]) return false;
      if (selectedBrand !== 'all' && item.brand !== selectedBrand) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.brand.toLowerCase().includes(q) ||
        item.id.toLowerCase().includes(q)
      );
    });
  }, [basePool, query, selectedBrand, hideUploaded, uploadedIds]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);
  const uploadedCount = Object.keys(uploadedIds).length;

  async function saveConfig(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const response = await fetch('/api/admin/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_config',
          phone,
          catalogId,
          welcomeMessage,
          enabled,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'No se pudo guardar.');
      setPhone(data.phone);
      toast('ok', 'Configuración de WhatsApp Business actualizada.');
      router.refresh();
    } catch (error) {
      toast('error', (error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function syncMetaCatalog() {
    setSyncing(true);
    try {
      const response = await fetch('/api/admin/whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_catalog', catalogId }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Error al sincronizar catálogo.');
      toast('ok', `Se enviaron ${data.synced} suplementos a Meta Commerce (${data.batches} lotes).`);
      router.refresh();
    } catch (error) {
      toast('error', (error as Error).message);
    } finally {
      setSyncing(false);
    }
  }

  return (
    <>
      <PageHeader
        title="WhatsApp Business y Catálogo"
        description="Sube tus suplementos manualmente sin tarjeta en WhatsApp Web (con +30% ya incluido en precios) o configura tu número de atención."
        actions={
          <div className="flex flex-wrap gap-2">
            <a
              href="https://web.whatsapp.com"
              target="_blank"
              rel="noopener noreferrer"
              className="adm-btn-primary inline-flex items-center gap-2"
            >
              <ExternalLink className="h-4 w-4" aria-hidden /> Abrir WhatsApp Web
            </a>
            <a href="/api/catalog/whatsapp-feed?download=1&in_stock=1" className="adm-btn-secondary inline-flex items-center gap-2">
              <Download className="h-4 w-4" aria-hidden /> Descargar CSV
            </a>
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Suplementos con foto HD"
          value={String(stats.readyVariants)}
          hint="Precios ya incluyen el +30%"
        />
        <StatCard
          label="Progreso carga manual"
          value={`${uploadedCount} / ${basePool.length}`}
          hint="Selección curada de marcas top"
        />
        <StatCard
          label="Filtro sanitario"
          value={`${stats.excludedRegulatory} excluidos`}
          hint="Solo suplementos permitidos"
        />
        <StatCard
          label="Número en tienda"
          value={config.enabled && config.phone ? `+${config.phone}` : 'Por configurar'}
          hint={config.phone ? 'Pedidos WhatsApp activos' : 'Configúralo en la pestaña 2'}
          tone={config.phone ? 'default' : 'alert'}
        />
      </div>

      <Tabs<ModeTab>
        value={mode}
        onChange={setMode}
        tabs={[
          { id: 'manual', label: '1. Carga Manual Rápida (Top Marcas)', count: basePool.length },
          { id: 'config', label: '2. Configurar Número y Feed Meta' },
        ]}
      />

      {mode === 'manual' && (
        <section className="space-y-4">
          <div className="adm-card p-4 sm:p-5 space-y-2 border-emerald-800/50 bg-emerald-950/15">
            <h2 className="font-bold text-emerald-300 text-sm sm:text-base">
              Cómo subir tus suplementos gratis y sin método de pago desde tu PC:
            </h2>
            <ol className="list-decimal pl-5 text-xs sm:text-sm text-zinc-300 space-y-1">
              <li>
                Abre <strong>WhatsApp Web</strong> (<code>web.whatsapp.com</code>) o la app de escritorio de WhatsApp Business en la mitad de tu pantalla.
              </li>
              <li>
                Haz clic en los tres puntos <strong>⋮ → Herramientas para la empresa → Catálogo → Añadir un artículo nuevo</strong> (no pide tarjeta ni cuenta publicitaria de Meta).
              </li>
              <li>
                En cada suplemento de abajo: pulsa <strong>Foto HD</strong> (para guardarla y arrastrarla a WhatsApp) y usa los botones de <strong>1 clic</strong> para pegar <em>Nombre, Precio (+30% incluido), Descripción, Enlace y Código SKU</em>. Marca la casilla al terminar cada uno.
              </li>
            </ol>
          </div>

          {/* Filtros */}
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={capLimit}
              onChange={e => {
                setCapLimit(e.target.value as '100' | '150' | '200' | '250' | 'all');
                setSelectedBrand('all');
                setPage(1);
              }}
              aria-label="Cantidad de productos top"
              className="adm-input max-w-xs font-semibold text-emerald-300"
            >
              <option value="100">Top 100 más vendidos</option>
              <option value="150">Top 150 más vendidos</option>
              <option value="200">Top 200 más vendidos</option>
              <option value="250">Top 250 recomendados (Marcas Top)</option>
              <option value="all">Todos ({allItems.length})</option>
            </select>
            <SearchBox
              value={query}
              onChange={val => {
                setQuery(val);
                setPage(1);
              }}
              placeholder="Buscar suplemento, marca o SKU…"
            />
            <select
              value={selectedBrand}
              onChange={e => {
                setSelectedBrand(e.target.value);
                setPage(1);
              }}
              aria-label="Filtrar por marca"
              className="adm-input max-w-xs"
            >
              <option value="all">Todas las marcas ({brands.length})</option>
              {brands.map(b => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
            <label className="inline-flex items-center gap-2 text-xs sm:text-sm text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideUploaded}
                onChange={e => {
                  setHideUploaded(e.target.checked);
                  setPage(1);
                }}
              />
              <span>Ocultar los que ya subí ({uploadedCount})</span>
            </label>
          </div>

          {/* Tarjetas de carga rápida 1-clic */}
          <div className="space-y-3">
            {pageItems.map(item => {
              const isDone = Boolean(uploadedIds[item.id]);
              const rank = rankMap.get(item.id) ?? 0;
              const rankStr = String(rank).padStart(3, '0');
              const shortTitle = formatShortWhatsAppTitle(item.title, item.brand);
              const cleanRegular = item.price.replace(' MXN', '');
              const cleanSale = item.sale_price ? item.sale_price.replace(' MXN', '') : '';
              const displayFinalPrice = cleanSale || cleanRegular;

              return (
                <article
                  key={item.id}
                  className={`adm-card p-4 transition-opacity ${isDone ? 'border-emerald-800/50 bg-emerald-950/10 opacity-65' : ''}`}
                >
                  <div className="flex flex-col sm:flex-row gap-4 items-start">
                    <div className="flex flex-col items-center gap-2 shrink-0">
                      <img
                        src={item.image_link}
                        alt={shortTitle}
                        className="h-24 w-24 rounded-xl bg-white object-contain p-1 border border-zinc-700"
                      />
                      <button
                        type="button"
                        onClick={() => void downloadImage(item.image_link, `${rankStr}-${item.id}`)}
                        className="adm-btn-secondary w-full text-xs py-1 px-2 inline-flex items-center justify-center gap-1"
                      >
                        <Download className="h-3.5 w-3.5" /> Foto #{rankStr}
                      </button>
                    </div>

                    <div className="flex-1 min-w-0 space-y-2 w-full">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <span className="text-[11px] font-bold uppercase tracking-wider text-red-400">
                            #{rankStr} • {item.brand}
                          </span>
                          <h3 className="font-bold text-sm sm:text-base text-zinc-100">{shortTitle}</h3>
                          <p className="text-xs text-zinc-400 line-clamp-2 mt-0.5">{item.description}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => toggleUploaded(item.id)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition-colors ${
                            isDone
                              ? 'border-emerald-600 bg-emerald-600 text-zinc-950'
                              : 'border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-emerald-500'
                          }`}
                        >
                          {isDone ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
                          {isDone ? 'Subido a WhatsApp' : 'Marcar subido'}
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <span className="rounded bg-zinc-900 border border-zinc-800 px-2.5 py-1 text-xs font-semibold text-emerald-400">
                          Venta (+30%): ${displayFinalPrice} MXN
                          {cleanSale && <span className="ml-1.5 text-zinc-500 line-through">${cleanRegular}</span>}
                        </span>
                        <span className="font-mono text-xs text-zinc-400">SKU: {item.id}</span>
                      </div>

                      {/* Botonera 1-clic para pegar en WhatsApp Business */}
                      <div className="flex flex-wrap gap-2 pt-1">
                        {[
                          { key: `${item.id}-title`, label: 'Copiar Nombre', val: shortTitle },
                          { key: `${item.id}-price`, label: `Copiar Precio (${displayFinalPrice})`, val: displayFinalPrice },
                          ...(cleanSale
                            ? [{ key: `${item.id}-reg`, label: `Copiar Regular (${cleanRegular})`, val: cleanRegular }]
                            : []),
                          { key: `${item.id}-desc`, label: 'Copiar Descripción', val: item.description },
                          { key: `${item.id}-link`, label: 'Copiar Enlace', val: item.link },
                          { key: `${item.id}-sku`, label: 'Copiar SKU', val: item.id },
                        ].map(btn => (
                          <button
                            key={btn.key}
                            type="button"
                            onClick={() => void copyText(btn.key, btn.val, btn.label)}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-500 hover:bg-zinc-800"
                          >
                            {copiedKey === btn.key ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5 text-zinc-400" />
                            )}
                            {btn.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between pt-2 text-xs text-zinc-400">
              <span>
                Página {safePage} de {totalPages} ({filtered.length} suplementos)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage(safePage - 1)}
                  className="adm-btn-secondary disabled:opacity-40"
                >
                  Anterior
                </button>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage(safePage + 1)}
                  className="adm-btn-secondary disabled:opacity-40"
                >
                  Siguiente
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {mode === 'config' && (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="adm-card p-5 space-y-4">
            <div className="flex items-center gap-2">
              <MessageCircle className="h-5 w-5 text-emerald-400" aria-hidden />
              <h2 className="text-lg font-bold">Número de WhatsApp Business en la Tienda</h2>
            </div>
            {!config.phone && (
              <Notice kind="warning">
                Ingresa tu número comercial aquí para activar los botones de WhatsApp en el checkout, productos y botón flotante.
              </Notice>
            )}
            <form onSubmit={saveConfig} className="space-y-4">
              <label className="block">
                <span className="adm-label">Número de WhatsApp Business (con lada país, sin +)</span>
                <input
                  type="tel"
                  value={phone}
                  onChange={event => setPhone(event.target.value)}
                  disabled={!canEdit || saving}
                  placeholder="Ej. 528711234567"
                  maxLength={18}
                  className="adm-input mt-1"
                />
              </label>

              <label className="block">
                <span className="adm-label">Mensaje de bienvenida general</span>
                <textarea
                  rows={2}
                  value={welcomeMessage}
                  onChange={event => setWelcomeMessage(event.target.value)}
                  disabled={!canEdit || saving}
                  maxLength={300}
                  className="adm-input mt-1"
                />
              </label>

              <label className="block">
                <span className="adm-label">ID del Catálogo en Meta Commerce (opcional)</span>
                <input
                  type="text"
                  value={catalogId}
                  onChange={event => setCatalogId(event.target.value)}
                  disabled={!canEdit || saving}
                  placeholder="Ej. 109283746519283"
                  maxLength={30}
                  className="adm-input mt-1 font-mono"
                />
              </label>

              <label className="flex items-center gap-2 text-sm text-zinc-200">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={event => setEnabled(event.target.checked)}
                  disabled={!canEdit || saving}
                />
                <span>Habilitar botones de WhatsApp en tienda y cierre de pedidos por WhatsApp</span>
              </label>

              {canEdit && (
                <button type="submit" disabled={saving} className="adm-btn-primary">
                  {saving ? 'Guardando…' : 'Guardar configuración'}
                </button>
              )}
            </form>
          </section>

          <section className="adm-card p-5 space-y-4">
            <h2 className="text-lg font-bold">Sincronización Meta Commerce (Opcional)</h2>
            <p className="text-xs text-zinc-400">
              Nota: Si Meta te pide método de pago es porque abriste la sección de <em>Anuncios</em>; para vincular un catálogo orgánico sin costo entra directo a <code>business.facebook.com/wa/manage/catalog</code> o usa el <strong>Asistente de Carga Manual</strong> de la pestaña 1 directo en WhatsApp Web.
            </p>
            <div className="flex gap-2">
              <input type="text" readOnly value={`${feedUrl}?in_stock=1`} aria-label="URL del feed" className="adm-input font-mono text-xs flex-1" />
              <button
                type="button"
                onClick={() => void copyText('feed-url', `${feedUrl}?in_stock=1`, 'URL del feed')}
                className="adm-btn-secondary shrink-0"
              >
                Copiar URL
              </button>
            </div>
            {canEdit && (
              <button
                type="button"
                disabled={syncing || !config.hasAccessToken || !catalogId}
                onClick={() => void syncMetaCatalog()}
                className="adm-btn-secondary inline-flex items-center gap-2 disabled:opacity-40"
              >
                <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} aria-hidden />
                {syncing ? 'Sincronizando…' : 'Sincronizar por Graph API'}
              </button>
            )}
          </section>
        </div>
      )}
    </>
  );
}
