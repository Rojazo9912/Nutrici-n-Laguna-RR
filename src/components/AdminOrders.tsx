'use client';
import { useMemo, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { money } from '@/lib/commerce';
import { buildAdminOrderWhatsAppMessage, buildWhatsAppUrl } from '@/lib/whatsapp';
import { PageHeader, Notice, EmptyState, StatusBadge, SearchBox, Tabs, useAdminRequest } from '@/components/AdminUi';

type Shipment = { carrier: string | null; tracking_number: string | null };
export type AdminOrder = {
  id: string;
  order_number: number;
  status: string;
  payment_method?: string;
  total: number;
  customer_email: string;
  customer_phone: string;
  created_at: string;
  payment_review_required: boolean;
  shipping_address: { fullName?: string; full_name?: string; street?: string; address_line1?: string; city?: string; state?: string; postalCode?: string; postal_code?: string };
  order_items: { product_name: string; variant_name: string | null; quantity: number }[];
  shipments: Shipment | Shipment[] | null;
};

const NEXT: Record<string, { status: string; label: string; confirm?: string } | undefined> = {
  pagado: { status: 'preparando', label: 'Empezar a preparar' },
  preparando: { status: 'enviado', label: 'Marcar como enviado' },
  enviado: { status: 'entregado', label: 'Marcar como entregado', confirm: 'Esto notificará al cliente que su pedido fue entregado. ¿Continuar?' },
};

type Tab = 'whatsapp_pendiente' | 'pagado' | 'preparando' | 'enviado' | 'entregado' | 'revision' | 'todos';
const TAB_LABELS: Record<Exclude<Tab, 'todos' | 'revision'>, string> = {
  whatsapp_pendiente: 'Por cobrar (WhatsApp)',
  pagado: 'Por preparar',
  preparando: 'En preparación',
  enviado: 'Enviados',
  entregado: 'Entregados',
};

export default function AdminOrders({ orders, ready, canEdit }: { orders: AdminOrder[]; ready: boolean; canEdit: boolean }) {
  const [carrier, setCarrier] = useState<Record<string, string>>({});
  const [tracking, setTracking] = useState<Record<string, string>>({});
  const [paymentRef, setPaymentRef] = useState<Record<string, string>>({});
  const [cancelReason, setCancelReason] = useState<Record<string, string>>({});
  const hasPendingWa = orders.some(o => o.status === 'pendiente' && o.payment_method === 'whatsapp');
  const [tab, setTab] = useState<Tab>(hasPendingWa ? 'whatsapp_pendiente' : 'pagado');
  const [query, setQuery] = useState('');
  const { busy, run } = useAdminRequest();

  const counts = useMemo(() => {
    const result: Record<string, number> = { whatsapp_pendiente: 0, pagado: 0, preparando: 0, enviado: 0, entregado: 0, revision: 0 };
    for (const order of orders) {
      if (order.payment_review_required) result.revision++;
      else if (order.status === 'pendiente' && order.payment_method === 'whatsapp') result.whatsapp_pendiente++;
      else if (order.status in result) result[order.status]++;
    }
    return result;
  }, [orders]);

  const visible = orders.filter(order => {
    if (tab === 'revision') {
      if (!order.payment_review_required) return false;
    } else if (tab === 'whatsapp_pendiente') {
      if (order.status !== 'pendiente' || order.payment_method !== 'whatsapp' || order.payment_review_required) return false;
    } else if (tab !== 'todos') {
      if (order.status !== tab || order.payment_review_required) return false;
    }
    const needle = query.trim().toLowerCase();
    return (
      !needle ||
      String(order.order_number) === needle.replace('#', '') ||
      order.customer_email.toLowerCase().includes(needle) ||
      order.customer_phone.toLowerCase().includes(needle) ||
      (order.shipping_address.fullName || order.shipping_address.full_name || '').toLowerCase().includes(needle)
    );
  });

  const advance = (order: AdminOrder, status: string, confirmText?: string) => {
    if (confirmText && !window.confirm(confirmText)) return;
    void run(
      order.id,
      () =>
        fetch(`/api/admin/orders/${order.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status, carrier: carrier[order.id], tracking: tracking[order.id] }),
        }),
      `Pedido #${order.order_number} actualizado.`
    );
  };

  const confirmWhatsApp = (order: AdminOrder) => {
    const reference = (paymentRef[order.id] || '').trim();
    if (reference.length < 2) return;
    if (!window.confirm(`¿Confirmar pago recibido de ${money(order.total)} MXN para el Pedido #${order.order_number}? Esto descontará definitivamente el stock y lote apartado.`)) return;
    void run(
      order.id,
      () =>
        fetch(`/api/admin/orders/${order.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'confirm_whatsapp_payment', reference }),
        }),
      `Pago acreditado en Pedido #${order.order_number}.`
    );
  };

  const cancelWhatsApp = (order: AdminOrder) => {
    const reason = (cancelReason[order.id] || 'Cancelado en seguimiento por WhatsApp').trim();
    if (!window.confirm(`¿Cancelar el Pedido #${order.order_number} y liberar su stock/lote apartado?`)) return;
    void run(
      order.id,
      () =>
        fetch(`/api/admin/orders/${order.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'cancel_whatsapp_order', reason }),
        }),
      `Pedido #${order.order_number} cancelado y reserva liberada.`
    );
  };

  return (
    <>
      <PageHeader
        title="Pedidos"
        description="Gestiona cobros por WhatsApp Business y despacha pedidos pagados con seguimiento por correo y WhatsApp."
        actions={<a href="/api/admin/export/orders" className="adm-btn-secondary">Exportar CSV</a>}
      />
      {!ready && <Notice>Falta aplicar la migración de seguridad; los pedidos no se pueden cargar.</Notice>}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs<Tab>
          value={tab}
          onChange={setTab}
          tabs={[
            ...(Object.keys(TAB_LABELS) as (keyof typeof TAB_LABELS)[]).map(id => ({ id, label: TAB_LABELS[id], count: counts[id] })),
            ...(counts.revision ? [{ id: 'revision' as const, label: 'Pago por conciliar', count: counts.revision }] : []),
            { id: 'todos' as const, label: 'Todos' },
          ]}
        />
        <SearchBox value={query} onChange={setQuery} placeholder="Buscar por # de pedido, teléfono, correo o nombre" />
      </div>

      {visible.length === 0 && <EmptyState>{orders.length === 0 ? 'Todavía no hay pedidos registrados.' : 'No hay pedidos en esta vista.'}</EmptyState>}

      <div className="space-y-3">
        {visible.map(order => {
          const next = NEXT[order.status];
          const shipment = Array.isArray(order.shipments) ? order.shipments[0] : order.shipments;
          const address = order.shipping_address;
          const customerName = address.fullName || address.full_name || '';
          const missingTracking = next?.status === 'enviado' && ((carrier[order.id] || '').trim().length < 2 || (tracking[order.id] || '').trim().length < 3);
          const isPendingWhatsApp = order.status === 'pendiente' && order.payment_method === 'whatsapp' && !order.payment_review_required;
          const customerWaUrl = buildWhatsAppUrl(
            order.customer_phone,
            buildAdminOrderWhatsAppMessage({
              order_number: order.order_number,
              status: order.status,
              total: order.total,
              customerName,
              carrier: shipment?.carrier,
              tracking: shipment?.tracking_number,
            })
          );

          return (
            <article key={order.id} className="adm-card p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <h2 className="text-lg font-bold">Pedido #{order.order_number}</h2>
                  {order.payment_method === 'whatsapp' && <StatusBadge status="en_proceso" label="WhatsApp" />}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {customerWaUrl && (
                    <a
                      href={customerWaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700/60 bg-emerald-950/40 px-2.5 py-1 text-xs font-semibold text-emerald-300 hover:bg-emerald-900/50"
                    >
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden /> WhatsApp al cliente
                    </a>
                  )}
                  <StatusBadge status={order.status} />
                  {order.payment_review_required && <StatusBadge status="rechazado" label="pago por conciliar" />}
                  <span className="font-semibold">{money(order.total)}</span>
                </div>
              </div>

              <p className="mt-1 text-xs text-zinc-400">{new Date(order.created_at).toLocaleString('es-MX')}</p>

              {order.payment_review_required && (
                <div className="mt-3">
                  <Notice>Este pago requiere conciliación. No envíes productos ni reembolses hasta revisarlo.</Notice>
                </div>
              )}

              <div className="mt-3 grid gap-4 text-sm md:grid-cols-2">
                <div>
                  <p className="font-medium text-zinc-300">Cliente y envío</p>
                  <p>{customerName}</p>
                  <p className="text-zinc-400">
                    {address.street || address.address_line1}, {address.city}, {address.state} {address.postalCode || address.postal_code}
                  </p>
                  <p className="text-zinc-400">
                    {order.customer_email} · {order.customer_phone}
                  </p>
                </div>
                <div>
                  <p className="font-medium text-zinc-300">Productos</p>
                  <ul className="text-zinc-300">
                    {order.order_items.map((item, index) => (
                      <li key={index}>
                        {item.quantity} × {item.product_name}
                        {item.variant_name ? <span className="text-zinc-500"> ({item.variant_name})</span> : ''}
                      </li>
                    ))}
                  </ul>
                  {shipment?.tracking_number && (
                    <p className="mt-2 text-zinc-400">
                      Guía: {shipment.carrier} · <span className="select-all text-zinc-200">{shipment.tracking_number}</span>
                    </p>
                  )}
                </div>
              </div>

              {canEdit && isPendingWhatsApp && (
                <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-zinc-800 pt-4">
                  <label className="adm-label w-64">
                    Referencia / folio de transferencia
                    <input
                      value={paymentRef[order.id] || ''}
                      onChange={event => setPaymentRef({ ...paymentRef, [order.id]: event.target.value })}
                      maxLength={120}
                      placeholder="Ej. SPEI 849201 o Efectivo sucursal"
                      className="adm-input mt-1"
                    />
                  </label>
                  <button
                    disabled={!ready || !!busy || (paymentRef[order.id] || '').trim().length < 2}
                    onClick={() => confirmWhatsApp(order)}
                    className="adm-btn-primary"
                  >
                    {busy === order.id ? 'Procesando…' : 'Confirmar pago recibido'}
                  </button>
                  <label className="adm-label w-52">
                    Motivo si cancela (opcional)
                    <input
                      value={cancelReason[order.id] || ''}
                      onChange={event => setCancelReason({ ...cancelReason, [order.id]: event.target.value })}
                      maxLength={150}
                      placeholder="Cliente desistió"
                      className="adm-input mt-1"
                    />
                  </label>
                  <button
                    type="button"
                    disabled={!ready || !!busy}
                    onClick={() => cancelWhatsApp(order)}
                    className="adm-btn-secondary text-red-300 hover:text-red-200"
                  >
                    Cancelar y liberar stock
                  </button>
                </div>
              )}

              {canEdit && next && !order.payment_review_required && (
                <div className="mt-4 flex flex-wrap items-end gap-3 border-t border-zinc-800 pt-4">
                  {next.status === 'enviado' && (
                    <>
                      <label className="adm-label w-44">
                        Paquetería
                        <input
                          value={carrier[order.id] || ''}
                          onChange={event => setCarrier({ ...carrier, [order.id]: event.target.value })}
                          maxLength={80}
                          placeholder="DHL, Estafeta…"
                          className="adm-input mt-1"
                        />
                      </label>
                      <label className="adm-label w-52">
                        Número de guía
                        <input
                          value={tracking[order.id] || ''}
                          onChange={event => setTracking({ ...tracking, [order.id]: event.target.value })}
                          maxLength={80}
                          className="adm-input mt-1"
                        />
                      </label>
                    </>
                  )}
                  <button disabled={!ready || !!busy || missingTracking} onClick={() => advance(order, next.status, next.confirm)} className="adm-btn-primary">
                    {busy === order.id ? 'Guardando…' : next.label}
                  </button>
                  {missingTracking && <span className="text-xs text-zinc-500">Indica paquetería y guía para continuar.</span>}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </>
  );
}
