'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Copy, Check, Download, RefreshCw, MessageCircle, ExternalLink } from 'lucide-react';
import { PageHeader, Notice, StatCard, StatusBadge, useToast } from '@/components/AdminUi';
import type { WhatsAppPublicConfig } from '@/lib/whatsapp';
import type { WhatsAppCatalogItem, WhatsAppCatalogBuildResult } from '@/lib/whatsapp-catalog';

export default function AdminWhatsapp({
  config,
  stats,
  previewItems,
  feedUrl,
  canEdit,
}: {
  config: WhatsAppPublicConfig;
  stats: WhatsAppCatalogBuildResult['stats'];
  previewItems: WhatsAppCatalogItem[];
  feedUrl: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [phone, setPhone] = useState(config.phone);
  const [catalogId, setCatalogId] = useState(config.catalogId);
  const [welcomeMessage, setWelcomeMessage] = useState(config.welcomeMessage);
  const [enabled, setEnabled] = useState(config.enabled);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [copied, setCopied] = useState(false);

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

  async function copyFeed() {
    try {
      await navigator.clipboard.writeText(feedUrl);
      setCopied(true);
      toast('ok', 'URL del feed copiada al portapapeles.');
      setTimeout(() => setCopied(false), 2500);
    } catch {
      toast('error', 'No se pudo copiar automáticamente; selecciona y copia la URL.');
    }
  }

  return (
    <>
      <PageHeader
        title="WhatsApp Business y Catálogo Meta"
        description="Publica tus suplementos aprobados en el catálogo de WhatsApp Business y recibe pedidos con reserva de lote FEFO."
        actions={
          <div className="flex flex-wrap gap-2">
            <a href="/api/catalog/whatsapp-feed?download=1&in_stock=1" className="adm-btn-primary inline-flex items-center gap-2">
              <Download className="h-4 w-4" aria-hidden /> Descargar CSV para WhatsApp
            </a>
            <a href="/api/catalog/whatsapp-feed" target="_blank" rel="noopener noreferrer" className="adm-btn-secondary inline-flex items-center gap-2">
              <ExternalLink className="h-4 w-4" aria-hidden /> Ver Feed en Vivo
            </a>
          </div>
        }
      />

      {!config.phone && (
        <Notice kind="warning">
          Aún no has registrado tu número de WhatsApp Business. Ingrésalo abajo para activar el botón de cierre de pedido por WhatsApp en el checkout, el botón flotante y las consultas por suplemento.
        </Notice>
      )}

      {/* Métricas del Catálogo de Suplementos */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label="Suplementos listos"
          value={String(stats.readyVariants)}
          hint={`${stats.inStockVariants} con stock disponible hoy`}
        />
        <StatCard
          label="Filtro regulatorio Meta"
          value={`${stats.excludedRegulatory} excluidos`}
          hint="Sustancias restringidas filtradas automáticamente"
        />
        <StatCard
          label="Sin imagen limpia"
          value={String(stats.excludedMissingImage)}
          hint="Omitidos hasta tener foto sin marca de agua"
        />
        <StatCard
          label="Canal de pedidos"
          value={config.enabled && config.phone ? 'Activo' : 'Por configurar'}
          hint={config.phone ? `+${config.phone}` : 'Ingresa tu teléfono comercial'}
          tone={config.phone ? 'default' : 'alert'}
        />
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Configuración Comercial */}
        <section className="adm-card p-5 space-y-4">
          <div className="flex items-center gap-2">
            <MessageCircle className="h-5 w-5 text-emerald-400" aria-hidden />
            <h2 className="text-lg font-bold">1. Número y Pedidos por WhatsApp</h2>
          </div>
          <p className="text-xs text-zinc-400">
            Permite que los clientes confirmen su carrito, reserven inventario/lote FEFO por 24 horas y te envíen su folio de compra directo por WhatsApp aun sin pasarela bancaria activa.
          </p>

          <form onSubmit={saveConfig} className="space-y-4">
            <label className="block">
              <span className="adm-label">Número de WhatsApp Business (con lada país, sin +)</span>
              <input
                type="tel"
                value={phone}
                onChange={event => setPhone(event.target.value)}
                disabled={!canEdit || saving}
                placeholder="Ej. 528711234567 (o 10 dígitos de México)"
                maxLength={18}
                className="adm-input mt-1"
              />
              <span className="mt-1 block text-xs text-zinc-500">Si escribes 10 dígitos nacionales (ej. 8711234567), se antepone automáticamente 52.</span>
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
              <span className="adm-label">ID del Catálogo en Meta Commerce (opcional para API directa)</span>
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

        {/* Subida del Catálogo de Suplementos a WhatsApp Business */}
        <section className="adm-card p-5 space-y-4">
          <h2 className="text-lg font-bold">2. Subir Suplementos al Catálogo de WhatsApp Business</h2>
          <p className="text-xs text-zinc-400">
            WhatsApp Business obtiene tus productos desde <strong>Meta Commerce Manager</strong>. El feed ya incluye únicamente suplementos permitidos con foto limpia, SKU, precios en MXN y existencias reales.
          </p>

          <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-400">
              Método A (Recomendado · Sin llaves API): Lista programada o archivo CSV
            </p>
            <ol className="list-decimal pl-4 space-y-1.5 text-xs text-zinc-300">
              <li>Abre <strong>Meta Business Suite → Administrador de ventas (Commerce Manager)</strong> y crea un catálogo de <em>Comercio electrónico</em>.</li>
              <li>En <strong>Orígenes de datos → Lista de datos (Data feed)</strong>, sube el CSV descargado aquí o pega la URL de feed automático (cuando tu sitio esté en dominio público HTTPS).</li>
              <li>En <strong>Administrador de WhatsApp → Herramientas de la cuenta → Catálogo</strong>, conecta ese catálogo a tu número de WhatsApp Business.</li>
            </ol>

            <div className="flex gap-2 pt-1">
              <input
                type="text"
                readOnly
                value={`${feedUrl}?in_stock=1`}
                aria-label="URL del feed automático de WhatsApp Business"
                className="adm-input font-mono text-xs flex-1"
              />
              <button type="button" onClick={() => void copyFeed()} className="adm-btn-secondary inline-flex items-center gap-1.5 shrink-0">
                {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                {copied ? 'Copiado' : 'Copiar URL'}
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-zinc-300">
                Método B: Sincronización directa por Meta Graph API
              </p>
              <StatusBadge
                status={config.hasAccessToken && catalogId ? 'activo' : 'pendiente'}
                label={config.hasAccessToken && catalogId ? 'API lista' : 'Requiere token'}
              />
            </div>
            <p className="text-xs text-zinc-400">
              Envía los {stats.readyVariants} suplementos directamente al endpoint <code>items_batch</code> de Meta. Requiere definir <code>WHATSAPP_ACCESS_TOKEN</code> en <code>.env.local</code> y el ID del catálogo.
            </p>
            {canEdit && (
              <button
                type="button"
                disabled={syncing || !config.hasAccessToken || !catalogId}
                onClick={() => void syncMetaCatalog()}
                className="adm-btn-secondary inline-flex items-center gap-2 disabled:opacity-40"
              >
                <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} aria-hidden />
                {syncing ? 'Sincronizando con Meta…' : `Sincronizar ${stats.readyVariants} suplementos por API`}
              </button>
            )}
          </div>
        </section>
      </div>

      {/* Vista previa de suplementos en el feed */}
      <section className="adm-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold">Vista previa del Catálogo de Suplementos ({previewItems.length} de {stats.readyVariants})</h2>
            <p className="text-xs text-zinc-400">Todos los ítems mostrados aquí cumplen formato oficial de Meta Commerce y cuentan con imagen verificada sin marcas de agua.</p>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-zinc-800 text-zinc-400 uppercase">
              <tr>
                <th className="py-2 pr-3">Foto</th>
                <th className="py-2 pr-3">SKU / ID</th>
                <th className="py-2 pr-3">Suplemento</th>
                <th className="py-2 pr-3">Marca</th>
                <th className="py-2 pr-3">Precio</th>
                <th className="py-2 pr-3">Oferta</th>
                <th className="py-2">Stock</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/70">
              {previewItems.map(item => (
                <tr key={item.id}>
                  <td className="py-2 pr-3">
                    <img src={item.image_link} alt={item.title} className="h-10 w-10 rounded bg-zinc-900 object-contain p-0.5" />
                  </td>
                  <td className="py-2 pr-3 font-mono text-zinc-400">{item.id}</td>
                  <td className="py-2 pr-3 font-medium text-zinc-100 max-w-xs truncate" title={item.title}>{item.title}</td>
                  <td className="py-2 pr-3 text-zinc-300">{item.brand}</td>
                  <td className="py-2 pr-3 text-zinc-200">{item.price}</td>
                  <td className="py-2 pr-3 text-emerald-400">{item.sale_price || '—'}</td>
                  <td className="py-2">
                    <StatusBadge status={item.availability === 'in stock' ? 'activo' : 'agotado'} label={`${item.inventory} uds`} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
