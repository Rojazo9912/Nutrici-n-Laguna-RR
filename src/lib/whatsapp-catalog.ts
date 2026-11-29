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

/**
 * Reglas adicionales conservadoras de Meta Commerce Manager para catálogos de WhatsApp.
 */
export const META_RISK_RULES: { reason: string; pattern: RegExp }[] = [
  { reason: 'Suplemento que Meta considera inseguro (DHEA, quitosano, consuelda, yohimbina)', pattern: /\bdhea\b|quitosano|chitosan|consuelda|comfrey|yohimb/ },
  { reason: 'Desempeño sexual', pattern: /disfuncion sexual|potencia sexual|mejora sexual|viagr|cialis|libido/ },
  { reason: 'Control de peso o reductivo (Meta rechaza mensajes que generan autopercepción negativa)', pattern: /quemador|quema grasa|fat burner|termogenic|thermo|lipo[- ]?6|hydroxycut|xenadrine|adelgaz|bajar de peso|perdida de peso|reductiv|liposuccion|sin cirugia|anticelulit|celulitis|antiobesidad|obesidad/ },
];

export const FEED_COLUMNS = ['id', 'item_group_id', 'title', 'description', 'availability', 'condition', 'price', 'sale_price', 'link', 'image_link', 'brand'] as const;
export type CatalogRow = Record<(typeof FEED_COLUMNS)[number], string>;
export type ExcludedRow = { producto: string; slug: string; motivo: string };

const normalize = (text: string) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const formatMxn = (value: number) => `${value.toFixed(2)} MXN`;
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

export function metaRiskReason(product: Pick<Product, 'name' | 'description_short' | 'category'>) {
  const text = normalize(`${product.name} ${product.description_short ?? ''} ${product.category?.name ?? ''}`);
  return META_RISK_RULES.find(rule => rule.pattern.test(text))?.reason ?? null;
}

/** Solo imágenes en el almacenamiento propio de la tienda: nunca enlaces a sitios de terceros. */
export function ownImage(product: Product, storageHost: string) {
  const images = [...(product.images ?? [])].sort((a, b) => Number(b.is_primary ?? false) - Number(a.is_primary ?? false));
  for (const image of images) {
    try {
      const url = new URL(image.image_url);
      if (url.protocol === 'https:' && url.hostname === storageHost && url.pathname.includes('/storage/v1/object/public/')) return url.toString();
    } catch {
      /* URL inválida: se ignora. */
    }
  }
  return null;
}

function variantLabel(variant: ProductVariant) {
  return [variant.flavor, variant.size, variant.presentation].filter(Boolean).join(' · ');
}

export function buildWhatsappCatalog(products: Product[], options: { baseUrl: string; storageHost: string }) {
  const rows: CatalogRow[] = [];
  const excluded: ExcludedRow[] = [];
  const base = options.baseUrl.replace(/\/$/, '');

  for (const product of products) {
    const skip = (motivo: string) => excluded.push({ producto: product.name, slug: product.slug, motivo });
    if (product.commercial_status !== 'activo' || product.regulatory_status !== 'aprobado') {
      skip('No está aprobado y activo');
      continue;
    }
    const risk = metaRiskReason(product);
    if (risk) {
      skip(risk);
      continue;
    }
    if (EXCLUDED_SUPPLEMENT_PATTERN.test(`${product.name} ${product.description_short ?? ''} ${product.category?.name ?? ''}`)) {
      skip('Sustancia restringida o controlada');
      continue;
    }
    const brand = product.brand?.name?.trim();
    if (!brand || normalize(brand) === 'desconocida') {
      skip('Sin marca (Meta la exige)');
      continue;
    }
    const image = ownImage(product, options.storageHost);
    if (!image) {
      skip('Sin imagen propia en el almacenamiento de la tienda');
      continue;
    }
    const variants = product.variants ?? [];
    if (!variants.length) {
      skip('Sin variantes con SKU');
      continue;
    }

    for (const variant of variants) {
      const sale = unitPrice(product, variant);
      const regular = variant.price_override ?? product.price_regular;
      if (!(sale > 0)) {
        skip(`Variante ${variant.sku} sin precio`);
        continue;
      }
      const label = variantLabel(variant);
      rows.push({
        id: variant.sku,
        item_group_id: product.slug,
        title: clip(label ? `${product.name} - ${label}` : product.name, 150),
        description: clip((product.description_short || product.name).replace(/\s+/g, ' ').trim(), 5000),
        availability: availableStock(variant) > 0 ? 'in stock' : 'out of stock',
        condition: 'new',
        price: formatMxn(Math.max(regular, sale)),
        sale_price: sale < regular ? formatMxn(sale) : '',
        link: `${base}/productos/${encodeURIComponent(product.slug)}`,
        image_link: image,
        brand: clip(brand, 100),
      });
    }
  }
  return { rows, excluded };
}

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

const TIER_1_BRANDS = new Set([
  'on / optimum nutrition',
  'optimum nutrition',
  'dymatize',
  'bsn',
  'mutant',
  'insane labz',
  'gat',
  'cellucor',
  "nature's best",
  'muscletech',
  'bpi sports',
  'universal nutrition',
  'musclemeds',
  'ronnie coleman',
  'nutrex',
  'mdn sports',
]);

const TIER_2_BRANDS = new Set([
  'labrada',
  'gaspari nutrition',
  'muscle pharm / arnold series',
  'cytosport',
  'met-rx',
  'usp labs',
  'mhp',
  'vpx',
  'iss / oh yeah!',
  'san nutrition',
  'betancourt nutrition',
  'beast sports',
  'grenade',
  'inner armour',
  'jay cutler',
  'fit miss',
]);

const BLOCKED_MANUAL_BRANDS =
  /omega\s*1|xt\s*labs|nova\s*meds|olimpo|dragon\s*power|nextreme|bravaria|mesoestetic|armesso|it-pharma|laguna\s*labs|protan|\bbhp\b/i;

const EXTRA_MANUAL_RISK =
  /\b(hydroxycut|lipo\s*6|lipo-6|thermo|burn|burner|shred|ripped|fat|test|testo|tribulus|dhea|zma|horny|yohimb|diuret|water\s*out|aromat|estrogen)\b/i;

/** Formats a clean, mobile-friendly title for WhatsApp Business Catalog cards. */
export function formatShortWhatsAppTitle(rawTitle: string, brand: string): string {
  const cleaned = rawTitle.replace(/^#+/, '').replace(/\s+/g, ' ').trim();
  const dashIdx = cleaned.indexOf(' - ');
  let core = cleaned;
  if (dashIdx > 4) {
    const left = cleaned.slice(0, dashIdx).trim();
    const right = cleaned.slice(dashIdx + 3).trim();
    if (right.length > 22) {
      core = left;
    }
  }
  const shortBrand = brand === 'ON / Optimum Nutrition' ? 'Optimum Nutrition' : brand.split('/')[0].trim();
  if (shortBrand && !normalize(core).includes(normalize(shortBrand)) && core.length + shortBrand.length + 3 <= 85) {
    return `${core} · ${shortBrand}`;
  }
  return clip(core, 90);
}

/**
 * Selects and ranks the best commercial supplements (up to `limit`, default 250),
 * deduplicated to 1 per base product, prioritizing Tier-1 brands and high-demand categories
 * (Proteínas, Creatinas, Pre-entrenos, Ganadores, BCAAs) while avoiding risky brands/claims.
 */
export function curateTopWhatsAppSupplements<
  T extends {
    id: string;
    item_group_id: string;
    title: string;
    description: string;
    brand: string;
    availability: string;
    image_link: string;
  },
>(items: T[], limit = 250): T[] {
  const seenGroups = new Set<string>();
  const scored: { item: T; score: number }[] = [];

  for (const item of items) {
    const groupKey = item.item_group_id || item.id;
    if (seenGroups.has(groupKey)) continue;
    if (BLOCKED_MANUAL_BRANDS.test(item.brand)) continue;
    if (EXTRA_MANUAL_RISK.test(`${item.title} ${item.description}`)) continue;

    const brandNorm = item.brand.trim().toLowerCase();
    let score = 0;
    if (TIER_1_BRANDS.has(brandNorm)) score += 100;
    else if (TIER_2_BRANDS.has(brandNorm)) score += 60;
    else score += 15;

    const text = normalize(`${item.title} ${item.description}`);
    if (/whey|isolate|iso[- ]?100|isopure|gold standard|syntha|nitro[- ]?tech|carnivor|casein|protein|proteina/.test(text)) {
      score += 50;
    } else if (/creatin|cell[- ]?tech/.test(text)) {
      score += 45;
    } else if (/psychotic|nitraflex|\bc4\b|xplode|vortex|1\.?m\.?r|madness|fury|anarchy|yea buddy|blitz|pre[- ]?workout|pre[- ]?entren/.test(text)) {
      score += 40;
    } else if (/mass|gainer|jumbo/.test(text)) {
      score += 35;
    } else if (/bcaa|amino|glutamin|\beaa\b/.test(text)) {
      score += 30;
    } else if (/animal pak|animal flex|opti[- ]?men|opti[- ]?women|omega|vitamin|colageno|collagen/.test(text)) {
      score += 25;
    }

    if (item.availability === 'in stock') score += 15;
    if (/meta-hd|hd-1/i.test(item.image_link)) score += 10;

    seenGroups.add(groupKey);
    scored.push({ item, score });
  }

  scored.sort((a, b) => b.score - a.score || a.item.brand.localeCompare(b.item.brand) || a.item.title.localeCompare(b.item.title));
  return scored.slice(0, limit).map(entry => entry.item);
}

export function isPermittedSupplementForWhatsApp(
  product: Pick<Product, 'name' | 'description_short' | 'description_long' | 'commercial_status' | 'regulatory_status'> & { category?: { name?: string } | null }
): boolean {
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
    'quantity_to_sell_on_facebook',
  ];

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
