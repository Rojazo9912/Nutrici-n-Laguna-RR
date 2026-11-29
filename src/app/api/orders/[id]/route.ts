import { NextResponse } from 'next/server';
import { ownedOrder } from '@/lib/order-access';
import { errorResponse } from '@/lib/http';
import { serviceDatabase } from '@/lib/supabase/server';
import { getWhatsAppConfig } from '@/lib/whatsapp-server';

export const dynamic = 'force-dynamic';

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const order = await ownedOrder((await params).id);
    const db = serviceDatabase();
    const [{ data: shipment }, { data: items }, whatsapp] = await Promise.all([
      db.from('shipments').select('carrier,tracking_number').eq('order_id', order.id).maybeSingle(),
      db.from('order_items').select('product_name,variant_name,quantity,price_at_purchase').eq('order_id', order.id),
      getWhatsAppConfig(),
    ]);
    const addr = (order.shipping_address ?? {}) as { fullName?: string; full_name?: string };

    return NextResponse.json(
      {
        id: order.id,
        number: order.order_number,
        status: order.status,
        paymentMethod: order.payment_method,
        total: order.total,
        subtotal: order.subtotal,
        discount: order.discount,
        shipping: order.shipping_cost,
        review: order.payment_review_required,
        expiresAt: order.payment_expires_at,
        carrier: shipment?.carrier ?? null,
        tracking: shipment?.tracking_number ?? null,
        items: items ?? [],
        customerName: addr.fullName || addr.full_name || '',
        whatsappPhone: whatsapp.phone,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return errorResponse(error);
  }
}
