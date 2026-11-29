import { NextResponse } from 'next/server';
import { paymentConfig } from '@/lib/payments';
import { serviceDatabase } from '@/lib/supabase/server';
import { getWhatsAppConfig } from '@/lib/whatsapp-server';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = serviceDatabase();
    const [ready, policy, whatsapp] = await Promise.all([
      db.rpc('commerce_ready'),
      db.from('site_content').select('content').eq('key', 'privacidad').maybeSingle(),
      getWhatsAppConfig(),
    ]);

    if (ready.error || !ready.data || policy.error || !policy.data?.content?.body?.trim() || !policy.data.content.version) {
      throw new Error('COMMERCE_NOT_READY');
    }

    let mercadoPagoAvailable = false;
    try {
      paymentConfig();
      mercadoPagoAvailable = true;
    } catch {
      mercadoPagoAvailable = false;
    }

    const whatsappAvailable = whatsapp.enabled !== false;
    const available = mercadoPagoAvailable || whatsappAvailable;

    return NextResponse.json(
      {
        available,
        mercadoPagoAvailable,
        whatsappAvailable,
        whatsappPhone: whatsapp.phone,
        privacyVersion: policy.data.content.version,
        message: !available
          ? 'Los métodos de compra están temporalmente deshabilitados.'
          : !mercadoPagoAvailable
            ? 'Pagos con tarjeta en línea pendientes de activar. Puedes confirmar tu pedido y apartar tus suplementos por WhatsApp Business.'
            : undefined,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json(
      {
        available: false,
        mercadoPagoAvailable: false,
        whatsappAvailable: false,
        message: 'El checkout aún no está disponible. Puedes seguir preparando tu carrito.',
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
