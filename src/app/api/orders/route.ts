import { randomBytes } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { currentUser, serviceDatabase } from '@/lib/supabase/server';
import { validateCheckout, UUID } from '@/lib/commerce';
import { checkOrigin, readBody, HttpError, databaseError, digest, errorResponse } from '@/lib/http';
import { GUEST_COOKIE } from '@/lib/order-access';
import { paymentConfig } from '@/lib/payments';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getWhatsAppConfig } from '@/lib/whatsapp-server';

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    await enforceRateLimit(request, 'checkout', 20, 3600);

    const key = request.headers.get('idempotency-key');
    if (!key || !UUID.test(key)) throw new HttpError(400, 'Falta el identificador del intento de compra.');

    const body = (await readBody(request)) as Record<string, unknown>;
    const paymentMethod = body.paymentMethod === 'whatsapp' ? 'whatsapp' : 'mercado_pago';

    if (paymentMethod === 'mercado_pago') {
      paymentConfig();
    } else {
      const waConfig = await getWhatsAppConfig();
      if (waConfig.enabled === false) {
        throw new HttpError(503, 'Los pedidos por WhatsApp no están habilitados en este momento.');
      }
    }

    let input;
    try {
      input = validateCheckout(body);
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    if (typeof body.privacyVersion !== 'string' || body.privacyVersion.length > 80) {
      throw new HttpError(400, 'Actualiza el aviso de privacidad.');
    }

    const jar = await cookies();
    let token = jar.get(GUEST_COOKIE)?.value;
    if (!token || !/^[a-f0-9]{64}$/.test(token)) {
      token = randomBytes(32).toString('hex');
      jar.set(GUEST_COOKIE, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: new URL(request.url).protocol === 'https:',
        path: '/',
        maxAge: 60 * 60 * 24 * 30,
      });
    }

    const user = await currentUser();
    const db = serviceDatabase();
    const requestHash = digest(JSON.stringify({ ...input, privacyVersion: body.privacyVersion, paymentMethod }));
    const rpcParams = {
      p_key: key,
      p_hash: requestHash,
      p_guest: digest(token),
      p_user: user?.id ?? null,
      p_items: input.items,
      p_customer: input.customer,
      p_coupon: input.coupon,
      p_privacy: body.privacyVersion,
    };

    if (paymentMethod === 'whatsapp') {
      const waResult = await db.rpc('create_whatsapp_order', rpcParams);
      if (!waResult.error && waResult.data) {
        return NextResponse.json(
          { id: waResult.data.id, number: waResult.data.order_number, total: waResult.data.total, status: waResult.data.status, paymentMethod: 'whatsapp' },
          { status: 201, headers: { 'Cache-Control': 'no-store' } }
        );
      }

      // If migration 08 is not yet applied on remote DB, use create_checkout_order and set whatsapp + 24h window.
      const isMissingFn = waResult.error && (waResult.error.code === 'PGRST202' || waResult.error.message.includes('create_whatsapp_order'));
      if (!isMissingFn && waResult.error) throw databaseError(waResult.error);

      const fallback = await db.rpc('create_checkout_order', rpcParams);
      if (fallback.error) throw databaseError(fallback.error);

      const expires24h = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      await db
        .from('orders')
        .update({ payment_method: 'whatsapp', payment_expires_at: expires24h, reserved_until: expires24h })
        .eq('id', fallback.data.id)
        .eq('status', 'pendiente');

      return NextResponse.json(
        { id: fallback.data.id, number: fallback.data.order_number, total: fallback.data.total, status: fallback.data.status, paymentMethod: 'whatsapp' },
        { status: 201, headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const { data, error } = await db.rpc('create_checkout_order', rpcParams);
    if (error) throw databaseError(error);
    return NextResponse.json(
      { id: data.id, number: data.order_number, total: data.total, status: data.status, paymentMethod: 'mercado_pago' },
      { status: 201, headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    return errorResponse(error);
  }
}
