'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { MessageCircle, Copy, Check } from 'lucide-react';
import { money } from '@/lib/commerce';
import { buildCustomerOrderWhatsAppMessage, buildWhatsAppUrl } from '@/lib/whatsapp';

type OrderView = {
  id: string;
  number: number;
  status: string;
  paymentMethod?: string;
  total: number;
  subtotal: number;
  discount: number;
  shipping: number;
  review: boolean;
  expiresAt: string;
  carrier: string | null;
  tracking: string | null;
  items?: { product_name: string; variant_name?: string | null; quantity: number; price_at_purchase?: number }[];
  customerName?: string;
  whatsappPhone?: string;
};

export default function OrderPage() {
  const params = useParams<{ id: string }>();
  const [order, setOrder] = useState<OrderView | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    let polls = 0;
    const load = async () => {
      try {
        const response = await fetch(`/api/orders/${params.id}`, { cache: 'no-store' });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error);
        if (!active) return;
        setOrder(data);
        setError('');
        if (data.status === 'pendiente' && !data.review && ++polls < 60) timer = setTimeout(load, 10000);
      } catch (error) {
        if (active) setError((error as Error).message);
      }
    };
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [params.id]);

  async function pay() {
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`/api/orders/${params.id}/payment`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      window.location.assign(data.url);
    } catch (error) {
      setError((error as Error).message);
      setBusy(false);
    }
  }

  const isWhatsAppOrder = order?.paymentMethod === 'whatsapp';
  const whatsappText = order ? buildCustomerOrderWhatsAppMessage(order) : '';
  const whatsappHref = order?.whatsappPhone ? buildWhatsAppUrl(order.whatsappPhone, whatsappText) : '';

  async function copySummary() {
    if (!whatsappText) return;
    try {
      await navigator.clipboard.writeText(whatsappText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      /* clipboard unavailable */
    }
  }

  return (
    <div className="max-w-2xl mx-auto px-4 py-12 space-y-6">
      <h1 className="text-3xl font-bold">Estado de tu pedido</h1>
      {error && (
        <p role="alert" className="text-red-300">
          {error}
        </p>
      )}
      {!order && !error && <p role="status">Consultando pedido…</p>}
      {order && (
        <div className="glass-panel p-6 rounded-2xl space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-bold">Pedido #{order.number}</h2>
            <span className="rounded-full border border-slate-700 bg-slate-900 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-slate-300">
              {isWhatsAppOrder ? 'WhatsApp Business' : 'Mercado Pago'}
            </span>
          </div>

          <p role="status" className="text-sm text-slate-200">
            {order.review ? 'Tu pago requiere revisión. No vuelvas a pagar este pedido.' : `Estado actual: ${order.status}`}
          </p>

          {order.tracking && (
            <p className="rounded-lg border border-emerald-800/60 bg-emerald-950/40 p-3 text-sm text-emerald-200">
              Guía de envío: <strong>{order.carrier}</strong> · <span className="font-mono select-all">{order.tracking}</span>
            </p>
          )}

          {order.items && order.items.length > 0 && (
            <ul className="divide-y divide-slate-800 border-y border-slate-800 py-2 text-sm text-slate-300">
              {order.items.map((item, idx) => (
                <li key={idx} className="py-1.5 flex justify-between gap-3">
                  <span>
                    {item.quantity} × {item.product_name}
                    {item.variant_name ? <span className="text-slate-500"> ({item.variant_name})</span> : ''}
                  </span>
                  {item.price_at_purchase !== undefined && <span>{money(item.price_at_purchase * item.quantity)}</span>}
                </li>
              ))}
            </ul>
          )}

          <div className="space-y-1 text-sm">
            <p>Subtotal: {money(order.subtotal)}</p>
            <p>Descuento: −{money(order.discount)}</p>
            <p>Envío: {money(order.shipping)}</p>
            <p className="text-xl font-bold pt-1">Total confirmado: {money(order.total)} MXN</p>
          </div>

          {order.status === 'pendiente' && !order.review && isWhatsAppOrder && (
            <div className="space-y-3 rounded-xl border border-emerald-700/50 bg-emerald-950/30 p-4">
              <p className="text-sm text-emerald-100">
                Tus suplementos y lote vigente quedaron apartados por <strong>24 horas</strong> (hasta {new Date(order.expiresAt).toLocaleString('es-MX')}). Envíanos tu folio por WhatsApp para recibir los datos de pago y programar tu envío.
              </p>
              <div className="flex flex-wrap gap-3">
                {whatsappHref ? (
                  <a
                    href={whatsappHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 font-bold text-zinc-950 hover:bg-emerald-400"
                  >
                    <MessageCircle className="h-5 w-5" aria-hidden />
                    Enviar Pedido #{order.number} por WhatsApp
                  </a>
                ) : (
                  <p className="text-xs text-amber-200 w-full">
                    Copia el resumen de tu pedido abajo y compártelo a nuestro WhatsApp de atención.
                  </p>
                )}
                <button
                  type="button"
                  onClick={() => void copySummary()}
                  className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-600 px-4 py-3 text-sm font-semibold text-slate-200 hover:bg-slate-800"
                >
                  {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                  {copied ? 'Resumen copiado' : 'Copiar resumen'}
                </button>
              </div>
            </div>
          )}

          {order.status === 'pendiente' && !order.review && !isWhatsAppOrder && (
            <>
              <p className="text-sm text-slate-400">
                El pago se confirma cuando recibimos la notificación de Mercado Pago. Si ya pagaste, espera la confirmación antes de volver a intentarlo.
              </p>
              {Date.parse(order.expiresAt) > Date.now() ? (
                <button onClick={() => void pay()} disabled={busy} className="bg-red-600 rounded-xl p-3 font-bold disabled:opacity-40">
                  {busy ? 'Abriendo Mercado Pago…' : 'Pagar en Mercado Pago'}
                </button>
              ) : (
                <p>El plazo de pago terminó. El pedido pendiente se cancelará al liberar su reserva.</p>
              )}
            </>
          )}

          <button className="block underline text-slate-300 text-sm" onClick={() => window.location.reload()}>
            Actualizar estado
          </button>
        </div>
      )}
      <Link href="/productos" className="text-red-400 underline">
        Volver al catálogo
      </Link>
    </div>
  );
}
