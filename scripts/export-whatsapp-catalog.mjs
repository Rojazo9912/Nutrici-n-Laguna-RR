import nextEnv from '@next/env';
import { createClient } from '@supabase/supabase-js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { availableStock, unitPrice } from '../src/lib/commerce.ts';
import { buildWhatsappCatalog } from '../src/lib/whatsapp-catalog.ts';

nextEnv.loadEnvConfig(process.cwd());

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('Falta NEXT_PUBLIC_SUPABASE_URL o clave de Supabase en .env.local');
  process.exit(1);
}

const db = createClient(supabaseUrl, supabaseKey, { auth: { persistSession: false } });
const PRODUCT_FIELDS =
  'id,name,slug,description_short,description_long,brand_id,category_id,is_consumable,price_regular,price_promo,stock_minimum,weight_grams,dimensions_cm,commercial_status,regulatory_status,created_at,updated_at,brand:brands(*),category:categories(*),variants:product_variants(*),images:product_images(*)';

const allProducts = [];
let from = 0;
while (true) {
  const { data, error } = await db
    .from('products')
    .select(PRODUCT_FIELDS)
    .eq('commercial_status', 'activo')
    .eq('regulatory_status', 'aprobado')
    .order('name')
    .range(from, from + 999);
  if (error) {
    console.error('Error leyendo productos:', error.message);
    process.exit(1);
  }
  const batch = data ?? [];
  allProducts.push(...batch);
  if (batch.length < 1000) break;
  from += 1000;
}

function fixAllCaps(text) {
  const letters = text.replace(/[^a-zA-ZáéíóúÁÉÍÓÚñÑ]/g, '');
  const upper = text.replace(/[^A-ZÁÉÍÓÚÑ]/g, '');
  if (letters.length > 8 && upper.length / letters.length > 0.7) {
    return text
      .toLowerCase()
      .replace(/(?:^|\s|-|\()([a-záéíóúñ])/g, m => m.toUpperCase());
  }
  return text;
}

function metaCsvField(value) {
  const str = String(value ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (str.includes(',') || str.includes('"') || str.includes(';')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

// Exact 31 columns from Meta Commerce Manager official CSV template
const META_TEMPLATE_HEADERS = [
  'id',
  'title',
  'description',
  'availability',
  'condition',
  'price',
  'link',
  'image_link',
  'brand',
  'google_product_category',
  'fb_product_category',
  'quantity_to_sell_on_facebook',
  'sale_price',
  'sale_price_effective_date',
  'item_group_id',
  'gender',
  'color',
  'size',
  'age_group',
  'material',
  'pattern',
  'shipping',
  'shipping_weight',
  'offer_disclaimer',
  'offer_disclaimer_url',
  'video[0].url',
  'video[0].tag[0]',
  'gtin',
  'product_tags[0]',
  'product_tags[1]',
  'style[0]',
];

const baseUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://nutricionlagunarr.com').replace(/\/+$/, '');
const storageHost = new URL(supabaseUrl).hostname;

// Reuse strict regulatory + Meta risk filtering
const { rows: vettedRows, excluded } = buildWhatsappCatalog(allProducts, { baseUrl, storageHost });
const productBySlug = new Map(allProducts.map(p => [p.slug, p]));

const seenIds = new Set();
const templateRows = [];
let skippedWebp = 0;

for (const row of vettedRows) {
  // Enforce Meta image format rule: JPG/GIF/PNG only (no .webp)
  if (!/\.(jpe?g|png|gif)(\?|$)/i.test(row.image_link)) {
    skippedWebp++;
    continue;
  }

  let id = row.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 95);
  if (!id) continue;
  if (seenIds.has(id)) {
    let n = 2;
    while (seenIds.has(`${id}-${n}`)) n++;
    id = `${id}-${n}`;
  }
  seenIds.add(id);

  const product = productBySlug.get(row.item_group_id);
  const variant = product?.variants?.find(v => v.sku === row.id) ?? product?.variants?.[0];
  const qty = Math.max(1, variant ? availableStock(variant) : 1);
  const saleVal = product ? unitPrice(product, variant) : parseFloat(row.price);

  const title = fixAllCaps(row.title.replace(/^#+/, '').trim()).slice(0, 195);
  const rawDesc = (product?.description_short || product?.description_long || row.description || '').replace(/<[^>]+>/g, ' ').trim();
  const description = fixAllCaps(
    rawDesc.length >= 35 && rawDesc.toLowerCase() !== title.toLowerCase()
      ? `${rawDesc} Marca ${row.brand}.`
      : `Suplemento alimenticio ${title} de la marca ${row.brand}. Presentación original disponible en Nutrición Laguna RR.`
  ).slice(0, 5000);

  const weightGrams = product?.weight_grams && product.weight_grams > 0 ? product.weight_grams : 500;
  const gtinCandidate = String(variant?.barcode || '').replace(/\D/g, '');
  const validGtin = [8, 12, 13, 14].includes(gtinCandidate.length) ? gtinCandidate : '';
  const sizeLabel = [variant?.size, variant?.presentation].filter(Boolean).join(' ').slice(0, 190);
  const categoryTag = (product?.category?.name || 'Suplementos').split(/[¡!]/)[0].trim().slice(0, 80) || 'Suplementos';
  const shippingPrice = saleVal >= 1500 ? '0.00 MXN' : '150.00 MXN';

  templateRows.push({
    id,
    title,
    description,
    availability: qty > 0 ? 'in stock' : 'out of stock',
    condition: 'new',
    price: row.price,
    link: row.link,
    image_link: row.image_link,
    brand: row.brand.slice(0, 100),
    google_product_category: 'Health & Beauty > Health Care > Fitness & Nutrition > Vitamins & Supplements',
    fb_product_category: '',
    quantity_to_sell_on_facebook: String(qty),
    sale_price: row.sale_price,
    sale_price_effective_date: '',
    item_group_id: product && (product.variants?.length ?? 0) > 1 ? product.id : '',
    gender: 'unisex',
    color: '',
    size: sizeLabel,
    age_group: 'adult',
    material: '',
    pattern: '',
    shipping: `MX::Estándar:${shippingPrice}`,
    shipping_weight: `${weightGrams} g`,
    offer_disclaimer: 'Este producto es un suplemento alimenticio, no es un medicamento.',
    offer_disclaimer_url: `${baseUrl}/regulacion-cofepris`,
    'video[0].url': '',
    'video[0].tag[0]': '',
    gtin: validGtin,
    'product_tags[0]': categoryTag,
    'product_tags[1]': 'Suplemento Alimenticio',
    'style[0]': '',
  });
}

const outDir = path.resolve(process.cwd(), 'outputs');
await mkdir(outDir, { recursive: true });

const csvContent =
  [
    META_TEMPLATE_HEADERS.join(','),
    ...templateRows.map(r => META_TEMPLATE_HEADERS.map(col => metaCsvField(r[col])).join(',')),
  ].join('\r\n') + '\r\n';

const catalogPath = path.join(outDir, 'catalogo-suplementos-whatsapp-business.csv');
await writeFile(catalogPath, csvContent, 'utf8');

if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
  await db.storage.createBucket('catalog-feeds', { public: true }).catch(() => {});
  await db.storage
    .from('catalog-feeds')
    .upload('catalogo-suplementos-whatsapp-business.csv', Buffer.from(csvContent, 'utf8'), {
      contentType: 'text/csv; charset=utf-8',
      upsert: true,
    });
}

console.log('=====================================================');
console.log('PLANTILLA OFICIAL META (31 COLUMNAS + SOLO JPG/PNG >=500PX)');
console.log('=====================================================');
console.log(`- Suplementos exportados:     ${templateRows.length}`);
console.log(`- Omitidos por formato webp:  ${skippedWebp}`);
console.log(`- Excluidos políticas Meta:   ${excluded.length}`);
console.log(`- Archivo listo:              ${catalogPath}`);
