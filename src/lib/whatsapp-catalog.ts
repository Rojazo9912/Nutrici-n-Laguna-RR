import type { Product, ProductVariant } from '@/types/database.types';
import { availableStock, unitPrice } from '@/lib/commerce';
import { csvCell } from '@/lib/csv';

/**
 * Meta Commerce & COFEPRIS exclusion regex:
 * Ensures steroids, injectables, mesotherapy vials, peptides, botulinum toxin, and prescription meds
 * are NEVER exported to the WhatsApp Business Catalog (protecting the Meta Business account).
 */
export const EXCLUDED_SUPPLEMENT_PATTERN =
  /esteroide|sarm|hormona|prohormon|anabol|mesoterapia|mesoestetic|mesofrance|mesofrace|mesofance|armesso|simildiet|it-pharma|inbiozyme|dermastabilon|fosfatidilcolina|fostatidilcolina|phosphatidylcholine|primobolan|parabolan|winstrol|sustanon|nandrol|hgh|anavar|clembu|clenbutrex|oxa[- ]?clem|methyldrene|efedra|efedrina|trenbol|trembolona|trenabull|trenboplex|bolden|equipoise|equi-gan|testex|testosterona|\btest 250\b|\bsten\b|masteron|masterolona|proviron|deca[- ]?durabolin|sostenon|gonadotrop|gonadotrof|gonaforte|choriomon|\bhcg\b|\bigf\b|dynalan|tamox|taxus|anastrozol|arimidext|clomifen|oxandrol|oximetolona|oxymetolona|oxymetalona|oxynadrol|oxyplex|oxy strong|prasteron|botox|botul[ií]nica|otesaly|tadalafil|tadalaplex|cialis|sildenafil|viagra|viagrex|dapoxetina|novatafil|nova tafil|samyr|legalon|procaina|triac|\bsbs\b|sib svelt|coffe svelt|inyectable|ampolleta|\bamp\.\b|\bviales?\b|liposucción sin|liposuccion sin/i;

export type WhatsAppCatalogItem = {
  id: string;
  item_group_id: string;
  title: string;
  description: string;
  availability: 'in stock' | 'out of stock';
  condition: 'new';
  price: string;
  sale_price: string;
  link: string;
  image_link: string;
  brand: string;
  google_product_category: string;
  inventory: number;
};

export type WhatsAppCatalogBuildResult = {
  items: WhatsAppCatalogItem[];
  stats: {
    totalProductsEvaluated: number;
    readyVariants: number;
    inStockVariants: number;
    excludedRegulatory: number;
    excludedMissingImage: number;
  };
};

export function isPermittedSupplementForWhatsApp(product: Pick<Product, 'name' | 'description_short' | 'description_long' | 'commercial_status' | 'regulatory_status'> & { category?: { name?: string } | null }): boolean {
  if (product.commercial_status !== 'activo' || product.regulatory_status !== 'aprobado') return false;
  const haystack = `${product.name} ${product.description_short ?? ''} ${product.category?.name ?? ''}`;
  return !EXCLUDED_SUPPLEMENT_PATTERN.test(haystack);
}

function sanitizeRetailerId(sku: string | undefined, fallbackId: string): string {
  const cleaned = String(sku || fallbackId).trim().replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 100);
  return cleaned || fallbackId;
}

function cleanText(raw: string | null | undefined, fallback: string, maxLen: number): string {
  const text = String(raw || fallback)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (text || fallback).slice(0, maxLen);
}

export function buildWhatsAppSupplementCatalog(products: Product[], baseUrl: string): WhatsAppCatalogBuildResult {
  const normalizedBase = baseUrl.replace(/\/+$/, '');
  const items: WhatsAppCatalogItem[] = [];
  let excludedRegulatory = 0;
  let excludedMissingImage = 0;
  let inStockVariants = 0;

  const seenIds = new Set<string>();

  for (const product of products) {
    if (!isPermittedSupplementForWhatsApp(product)) {
      excludedRegulatory++;
      continue;
    }

    const primaryImg = product.images?.find(img => img.is_primary) ?? product.images?.[0];
    const imageUrl = primaryImg?.image_url?.trim() ?? '';
    if (!imageUrl.startsWith('https://') || imageUrl.toLowerCase().includes('nutricionextrema')) {
      excludedMissingImage++;
      continue;
    }

    const variants: (ProductVariant | undefined)[] = product.variants && product.variants.length > 0 ? product.variants : [undefined];
    const brandName = cleanText(product.brand?.name, 'Nutrición Laguna RR', 100);
    const productLink = `${normalizedBase}/productos/${encodeURIComponent(product.slug)}`;

    for (const variant of variants) {
      let retailerId = sanitizeRetailerId(variant?.sku, variant?.id ?? product.id);
      if (seenIds.has(retailerId)) {
        retailerId = `${retailerId}-${(variant?.id ?? product.id).slice(0, 8)}`;
      }
      seenIds.add(retailerId);

      const variantSuffix = [variant?.flavor, variant?.size].filter(Boolean).join(' - ');
      const fullTitle = cleanText(
        variantSuffix && variants.length > 1 ? `${product.name} (${variantSuffix})` : product.name,
        product.name,
        150
      );
      const description = cleanText(
        product.description_short || product.description_long,
        `Suplemento alimenticio ${product.name} disponible en Nutrición Laguna RR.`,
        4900
      );

      const stock = variant ? availableStock(variant) : 0;
      if (stock > 0) inStockVariants++;

      const effectivePrice = unitPrice(product, variant);
      const regularPrice = Math.max(product.price_regular, effectivePrice);
      const hasSale = effectivePrice < regularPrice;

      items.push({
        id: retailerId,
        item_group_id: product.id,
        title: fullTitle,
        description,
        availability: stock > 0 ? 'in stock' : 'out of stock',
        condition: 'new',
        price: `${regularPrice.toFixed(2)} MXN`,
        sale_price: hasSale ? `${effectivePrice.toFixed(2)} MXN` : '',
        link: productLink,
        image_link: imageUrl,
        brand: brandName,
        google_product_category: 'Health & Beauty > Health Care > Fitness & Nutrition > Vitamins & Supplements',
        inventory: stock,
      });
    }
  }

  return {
    items,
    stats: {
      totalProductsEvaluated: products.length,
      readyVariants: items.length,
      inStockVariants,
      excludedRegulatory,
      excludedMissingImage,
    },
  };
}

/** Meta Commerce / WhatsApp Business Data Feed CSV specification. */
export function renderWhatsAppCatalogCsv(items: WhatsAppCatalogItem[]): string {
  const headers = [
    'id',
    'item_group_id',
    'title',
    'description',
    'availability',
    'condition',
    'price',
    'sale_price',
    'link',
    'image_link',
    'brand',
    'google_product_category',
    ' quantity_to_sell_on_facebook',
  ].map(h => h.trim());

  const rows = items.map(item =>
    [
      item.id,
      item.item_group_id,
      item.title,
      item.description,
      item.availability,
      item.condition,
      item.price,
      item.sale_price,
      item.link,
      item.image_link,
      item.brand,
      item.google_product_category,
      item.inventory,
    ]
      .map(csvCell)
      .join(',')
  );

  return [headers.join(','), ...rows].join('\r\n') + '\r\n';
}

/** Pushes items directly to Meta Commerce Catalog via Graph API v21.0 items_batch endpoint. */
export async function syncSupplementCatalogToMeta(params: {
  catalogId: string;
  accessToken: string;
  items: WhatsAppCatalogItem[];
}): Promise<{ synced: number; batches: number; handles: string[] }> {
  const { catalogId, accessToken, items } = params;
  if (!/^[0-9]{5,30}$/.test(catalogId)) {
    throw new Error('El ID del Catálogo de Meta no es válido (debe ser numérico).');
  }
  if (!accessToken.trim()) {
    throw new Error('Falta WHATSAPP_ACCESS_TOKEN en las variables de entorno del servidor.');
  }

  const BATCH_SIZE = 400;
  const handles: string[] = [];
  let synced = 0;

  for (let offset = 0; offset < items.length; offset += BATCH_SIZE) {
    const chunk = items.slice(offset, offset + BATCH_SIZE);
    const requests = chunk.map(item => {
      const regularCents = Math.round(parseFloat(item.price) * 100);
      const data: Record<string, unknown> = {
        id: item.id,
        item_group_id: item.item_group_id,
        title: item.title,
        description: item.description,
        availability: item.availability,
        condition: item.condition,
        price: `${(regularCents / 100).toFixed(2)} MXN`,
        url: item.link,
        image_link: item.image_link,
        brand: item.brand,
        inventory: item.inventory,
      };
      if (item.sale_price) data.sale_price = item.sale_price;
      return {
        method: 'UPDATE',
        retailer_id: item.id,
        data,
      };
    });

    const response = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(catalogId)}/items_batch`, {
      method: 'POST',
      signal: AbortSignal.timeout(25000),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        item_type: 'PRODUCT_ITEM',
        allow_upsert: true,
        requests,
      }),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      handles?: string[];
      error?: { message?: string };
    };

    if (!response.ok) {
      throw new Error(payload.error?.message || `Meta Graph API respondió HTTP ${response.status}.`);
    }

    if (Array.isArray(payload.handles)) handles.push(...payload.handles);
    synced += chunk.length;
  }

  return {
    synced,
    batches: Math.ceil(items.length / BATCH_SIZE),
    handles,
  };
}
