import { NextResponse } from 'next/server';
import { staffUser, serviceDatabase } from '@/lib/supabase/server';
import { checkOrigin, readBody, errorResponse, HttpError } from '@/lib/http';
import { DEFAULT_WELCOME_MESSAGE, normalizeWhatsAppPhone } from '@/lib/whatsapp';
import { getWhatsAppConfig, resolveBaseUrl } from '@/lib/whatsapp-server';
import { getCatalog } from '@/lib/catalog';
import { buildWhatsAppSupplementCatalog, syncSupplementCatalogToMeta } from '@/lib/whatsapp-catalog';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  try {
    checkOrigin(request);
    const staff = await staffUser();
    if (!staff || staff.role !== 'admin') throw new HttpError(403, 'No autorizado.');

    const body = (await readBody(request)) as {
      action?: string;
      phone?: string;
      catalogId?: string;
      welcomeMessage?: string;
      enabled?: boolean;
    };

    const db = serviceDatabase();

    if (body.action === 'save_config') {
      const rawPhone = String(body.phone ?? '').trim();
      const phone = rawPhone ? normalizeWhatsAppPhone(rawPhone) : '';
      if (rawPhone && !phone) {
        throw new HttpError(400, 'Ingresa un número de WhatsApp válido (10 a 15 dígitos, ej. 528711234567).');
      }

      const catalogId = String(body.catalogId ?? '').trim();
      if (catalogId && !/^[0-9]{5,30}$/.test(catalogId)) {
        throw new HttpError(400, 'El ID del Catálogo de Meta debe contener solo dígitos.');
      }

      const welcomeMessage = String(body.welcomeMessage ?? '').trim().slice(0, 300) || DEFAULT_WELCOME_MESSAGE;
      const enabled = Boolean(body.enabled);

      // Prefer migration 08 RPC when applied; fallback to direct service_role upsert + audit log.
      const rpc = await db.rpc('save_whatsapp_config', {
        p_actor: staff.id,
        p_phone: phone,
        p_catalog_id: catalogId,
        p_welcome: welcomeMessage,
        p_enabled: enabled,
      });

      if (rpc.error) {
        const { error: upsertErr } = await db.from('site_content').upsert(
          {
            key: 'whatsapp',
            page: 'whatsapp',
            content: {
              phone,
              catalog_id: catalogId,
              welcome_message: welcomeMessage,
              enabled,
            },
            updated_at: new Date().toISOString(),
          },
          { onConflict: 'key' }
        );
        if (upsertErr) throw new HttpError(503, 'No fue posible guardar la configuración de WhatsApp.');

        await db.from('admin_audit_logs').insert({
          admin_user_id: staff.id,
          action: 'save_whatsapp_config',
          entity_type: 'site_content',
          payload: { phone, catalog_id: catalogId, enabled },
        });
      }

      return NextResponse.json({ success: true, phone, catalogId, welcomeMessage, enabled });
    }

    if (body.action === 'sync_catalog') {
      const config = await getWhatsAppConfig();
      const catalogId = (String(body.catalogId ?? '').trim() || config.catalogId).trim();
      const accessToken = (process.env.WHATSAPP_ACCESS_TOKEN ?? '').trim();

      if (!catalogId) {
        throw new HttpError(400, 'Configura primero el ID de tu Catálogo de Meta (WHATSAPP_CATALOG_ID o en este panel).');
      }
      if (!accessToken) {
        throw new HttpError(400, 'Configura WHATSAPP_ACCESS_TOKEN en .env.local para sincronizar por API directa, o usa la descarga CSV / URL de Feed Automático.');
      }

      const { products } = await getCatalog();
      const baseUrl = resolveBaseUrl(request.url);
      const { items } = buildWhatsAppSupplementCatalog(products, baseUrl);
      if (!items.length) {
        throw new HttpError(400, 'No hay suplementos elegibles con imagen limpia para sincronizar.');
      }

      const result = await syncSupplementCatalogToMeta({
        catalogId,
        accessToken,
        items,
      });

      await db.from('admin_audit_logs').insert({
        admin_user_id: staff.id,
        action: 'sync_whatsapp_catalog',
        entity_type: 'products',
        payload: { catalog_id: catalogId, synced: result.synced, batches: result.batches },
      });

      return NextResponse.json({ success: true, ...result });
    }

    throw new HttpError(400, 'Acción inválida.');
  } catch (error) {
    return errorResponse(error);
  }
}
