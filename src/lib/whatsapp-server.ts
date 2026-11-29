import 'server-only';
import { serviceDatabase } from '@/lib/supabase/server';
import { DEFAULT_WELCOME_MESSAGE, normalizeWhatsAppPhone, type WhatsAppPublicConfig } from '@/lib/whatsapp';

export async function getWhatsAppConfig(): Promise<WhatsAppPublicConfig> {
  const envPhone = normalizeWhatsAppPhone(process.env.NEXT_PUBLIC_WHATSAPP);
  const envCatalogId = (process.env.WHATSAPP_CATALOG_ID ?? '').trim();
  const hasAccessToken = Boolean((process.env.WHATSAPP_ACCESS_TOKEN ?? '').trim());

  try {
    const { data } = await serviceDatabase()
      .from('site_content')
      .select('content')
      .eq('key', 'whatsapp')
      .maybeSingle();

    const stored = (data?.content ?? {}) as {
      phone?: string;
      catalog_id?: string;
      welcome_message?: string;
      enabled?: boolean;
    };

    const phone = normalizeWhatsAppPhone(stored.phone) || envPhone;
    const catalogId = (stored.catalog_id ?? '').trim() || envCatalogId;
    const welcomeMessage = stored.welcome_message?.trim() || DEFAULT_WELCOME_MESSAGE;
    const enabled = stored.enabled !== undefined ? Boolean(stored.enabled) : Boolean(phone);

    return {
      enabled,
      phone,
      welcomeMessage,
      catalogId,
      hasAccessToken,
    };
  } catch {
    return {
      enabled: Boolean(envPhone),
      phone: envPhone,
      welcomeMessage: DEFAULT_WELCOME_MESSAGE,
      catalogId: envCatalogId,
      hasAccessToken,
    };
  }
}

export function resolveBaseUrl(requestUrl?: string): string {
  const configured = (process.env.APP_URL || process.env.NEXT_PUBLIC_SITE_URL || '').trim();
  if (configured.startsWith('http://') || configured.startsWith('https://')) {
    return configured.replace(/\/+$/, '');
  }
  if (requestUrl) {
    try {
      return new URL(requestUrl).origin;
    } catch {
      /* fallback below */
    }
  }
  return 'https://nutricionlagunarr.com';
}
