import { NextResponse } from 'next/server';
import { staffUser, serviceDatabase } from '@/lib/supabase/server';
import { checkOrigin, readBody, errorResponse, HttpError } from '@/lib/http';
import { UUID } from '@/lib/commerce';
import { sendOrderEmail } from '@/lib/email';

const messages: Record<string, [number, string]> = {
  INVALID_TRANSITION: [409, 'El pedido no puede pasar a ese estado desde el actual.'],
  PAYMENT_REVIEW: [409, 'El pago requiere conciliación antes de enviar.'],
  TRACKING_REQUIRED: [400, 'Indica paquetería y número de guía.'],
  REFERENCE_REQUIRED: [400, 'Indica el folio o referencia del pago recibido (mínimo 2 caracteres).'],
  NOTES_REQUIRED: [400, 'Indica el motivo de cancelación (mínimo 3 caracteres).'],
  PRODUCT_UNAVAILABLE: [409, 'Uno de los productos del pedido ya no está disponible para venta.'],
  INSUFFICIENT_LOTS: [409, 'El lote reservado venció o fue desactivado.'],
  ORDER_NOT_FOUND: [404, 'Pedido no encontrado.'],
  FORBIDDEN: [403, 'No autorizado.'],
};

function mapRpcError(message: string): HttpError {
  const known = Object.entries(messages).find(([key]) => message.includes(key));
  return known ? new HttpError(known[1][0], known[1][1]) : new HttpError(503, 'No fue posible actualizar el pedido.');
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    checkOrigin(request);
    const staff = await staffUser();
    const { id } = await params;
    if (!staff || staff.role !== 'admin') throw new HttpError(403, 'No autorizado.');
    if (!UUID.test(id)) throw new HttpError(400, 'Identificador de pedido inválido.');

    const body = (await readBody(request)) as {
      action?: string;
      status?: string;
      carrier?: string;
      tracking?: string;
      reference?: string;
      reason?: string;
    };

    const db = serviceDatabase();

    // 1. Confirm manual payment on a WhatsApp order
    if (body.action === 'confirm_whatsapp_payment') {
      const reference = typeof body.reference === 'string' ? body.reference.trim().slice(0, 120) : '';
      if (reference.length < 2) throw new HttpError(400, 'Indica la referencia o método del pago recibido.');

      const rpc = await db.rpc('confirm_whatsapp_payment', {
        p_order: id,
        p_actor: staff.id,
        p_reference: reference,
      });

      if (rpc.error) {
        const isMissingFn = rpc.error.code === 'PGRST202' || rpc.error.message.includes('confirm_whatsapp_payment');
        if (!isMissingFn) throw mapRpcError(rpc.error.message);

        // Fallback using existing apply_verified_payment RPC when migration 08 is not yet applied remotely
        const { data: order } = await db.from('orders').select('id,order_number,total,status,payment_method').eq('id', id).maybeSingle();
        if (!order) throw new HttpError(404, 'Pedido no encontrado.');
        if (order.payment_method !== 'whatsapp' || order.status !== 'pendiente') {
          throw new HttpError(409, 'Solo se puede confirmar el pago de pedidos pendientes por WhatsApp.');
        }

        const commit = await db.rpc('apply_verified_payment', {
          p_order: id,
          p_transaction: `WA-${id}`,
          p_status: 'approved',
          p_amount: order.total,
          p_currency: 'MXN',
          p_updated: new Date().toISOString(),
        });
        if (commit.error) throw mapRpcError(commit.error.message);
        if (commit.data !== 'paid') throw new HttpError(409, 'El pedido requiere revisión antes de acreditarse.');

        await db.from('admin_audit_logs').insert({
          admin_user_id: staff.id,
          action: 'confirm_whatsapp_payment',
          entity_type: 'orders',
          entity_id: id,
          payload: { order_number: order.order_number, reference, total: order.total },
        });
      }

      await sendOrderEmail(id, 'paid');
      return NextResponse.json({ success: true });
    }

    // 2. Cancel a pending WhatsApp order and release reserved stock/lots
    if (body.action === 'cancel_whatsapp_order') {
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 250) : '';
      if (reason.length < 3) throw new HttpError(400, 'Indica el motivo de cancelación.');

      const rpc = await db.rpc('cancel_whatsapp_order', {
        p_order: id,
        p_actor: staff.id,
        p_reason: reason,
      });

      if (rpc.error) {
        const isMissingFn = rpc.error.code === 'PGRST202' || rpc.error.message.includes('cancel_whatsapp_order');
        if (!isMissingFn) throw mapRpcError(rpc.error.message);

        // Fallback: force immediate expiration via payment_expires_at/reserved_until in past + expire_orders()
        const { data: order } = await db.from('orders').select('id,order_number,status,inventory_committed').eq('id', id).maybeSingle();
        if (!order) throw new HttpError(404, 'Pedido no encontrado.');
        if (order.status !== 'pendiente' || order.inventory_committed) {
          throw new HttpError(409, 'El pedido ya no está pendiente de pago.');
        }
        const past = new Date(Date.now() - 60_000).toISOString();
        await db.from('orders').update({ payment_expires_at: past, reserved_until: past }).eq('id', id).eq('status', 'pendiente');
        const exp = await db.rpc('expire_orders');
        if (exp.error) throw new HttpError(503, 'No fue posible liberar la reserva del pedido.');

        await db.from('admin_audit_logs').insert({
          admin_user_id: staff.id,
          action: 'cancel_whatsapp_order',
          entity_type: 'orders',
          entity_id: id,
          payload: { order_number: order.order_number, reason },
        });
      }

      return NextResponse.json({ success: true });
    }

    // 3. Standard fulfillment progression: pagado -> preparando -> enviado -> entregado
    if (!body || !['preparando', 'enviado', 'entregado'].includes(body.status || '')) {
      throw new HttpError(400, 'Estado inválido.');
    }
    const carrier = typeof body.carrier === 'string' ? body.carrier.trim().slice(0, 80) : null;
    const tracking = typeof body.tracking === 'string' ? body.tracking.trim().slice(0, 80) : null;
    const { error } = await db.rpc('advance_order', {
      p_order: id,
      p_actor: staff.id,
      p_status: body.status,
      p_carrier: carrier,
      p_tracking: tracking,
    });
    if (error) throw mapRpcError(error.message);

    if (body.status === 'enviado' || body.status === 'entregado') {
      await sendOrderEmail(id, body.status === 'enviado' ? 'shipped' : 'delivered');
    }
    return NextResponse.json({ success: true });
  } catch (error) {
    return errorResponse(error);
  }
}
