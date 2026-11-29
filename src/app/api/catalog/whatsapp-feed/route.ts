import { NextResponse } from 'next/server';
import { getCatalog } from '@/lib/catalog';
import { buildWhatsAppSupplementCatalog, renderWhatsAppCatalogCsv } from '@/lib/whatsapp-catalog';
import { resolveBaseUrl } from '@/lib/whatsapp-server';
import { errorResponse } from '@/lib/http';

export const dynamic = 'force-dynamic';

/**
 * Public Meta Commerce / WhatsApp Business Data Feed endpoint.
 * Compatible with scheduled feed URLs in Meta Commerce Manager and direct CSV download.
 */
export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const download = url.searchParams.get('download') === '1';
    const onlyInStock = url.searchParams.get('in_stock') === '1';

    const { products } = await getCatalog();
    const baseUrl = resolveBaseUrl(request.url);
    const { items } = buildWhatsAppSupplementCatalog(products, baseUrl);
    const filtered = onlyInStock ? items.filter(item => item.inventory > 0) : items;
    const csv = renderWhatsAppCatalogCsv(filtered);

    const headers: Record<string, string> = {
      'Content-Type': 'text/csv; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=300',
    };
    if (download) {
      headers['Content-Disposition'] = 'attachment; filename="catalogo-suplementos-whatsapp-business.csv"';
      headers['Cache-Control'] = 'no-store';
    }

    return new NextResponse('\uFEFF' + csv, { status: 200, headers });
  } catch (error) {
    return errorResponse(error);
  }
}
