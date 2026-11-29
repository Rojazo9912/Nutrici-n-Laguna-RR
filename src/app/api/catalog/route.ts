import { NextResponse } from 'next/server';
import { getCatalog } from '@/lib/catalog';
import { getWhatsAppConfig } from '@/lib/whatsapp-server';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const [catalog, whatsapp] = await Promise.all([getCatalog(), getWhatsAppConfig()]);
    return NextResponse.json(
      {
        ...catalog,
        whatsapp: {
          enabled: whatsapp.enabled,
          phone: whatsapp.phone,
          welcomeMessage: whatsapp.welcomeMessage,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch {
    return NextResponse.json({ error: 'El catálogo no está disponible. Intenta nuevamente.' }, { status: 503 });
  }
}
