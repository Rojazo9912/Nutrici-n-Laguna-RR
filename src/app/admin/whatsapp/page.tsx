import { redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { staffUser } from '@/lib/supabase/server';
import { getCatalog } from '@/lib/catalog';
import { buildWhatsAppSupplementCatalog } from '@/lib/whatsapp-catalog';
import { getWhatsAppConfig, resolveBaseUrl } from '@/lib/whatsapp-server';
import AdminWhatsapp from '@/components/AdminWhatsapp';

export const dynamic = 'force-dynamic';

export default async function AdminWhatsappPage() {
  const staff = await staffUser();
  if (!staff) redirect('/cuenta');

  const hdrs = await headers();
  const host = hdrs.get('x-forwarded-host') || hdrs.get('host') || 'localhost:3000';
  const proto = hdrs.get('x-forwarded-proto') || (host.startsWith('localhost') ? 'http' : 'https');
  const baseUrl = resolveBaseUrl(`${proto}://${host}`);

  const [config, { products }] = await Promise.all([getWhatsAppConfig(), getCatalog()]);
  const { items, stats } = buildWhatsAppSupplementCatalog(products, baseUrl);

  return (
    <AdminWhatsapp
      config={config}
      stats={stats}
      previewItems={items.slice(0, 15)}
      feedUrl={`${baseUrl}/api/catalog/whatsapp-feed`}
      canEdit={staff.role === 'admin'}
    />
  );
}
