import nextEnv from '@next/env';
import { createClient } from '@supabase/supabase-js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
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
  if (letters.length > 8 && upper.length / letters.length > 0.75) {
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
  if (str.includes(',') || str.includes('"')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

const baseUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://nutricionlagunarr.com').replace(/\/+$/, '');
const storageHost = new URL(supabaseUrl).hostname;
const { rows, excluded } = buildWhatsappCatalog(allProducts, { baseUrl, storageHost });

// Ensure strict Meta Commerce CSV compliance:
// 1. Plain UTF-8 WITHOUT BOM (BOM before quotes breaks Meta's header parser on column 'id')
// 2. Plain unquoted header names: id,title,description,availability,condition,price,sale_price,link,image_link,brand
// 3. Unique id <= 100 chars, title <= 150 chars (not ALL CAPS), rich description <= 5000 chars
const HEADERS = ['id', 'title', 'description', 'availability', 'condition', 'price', 'sale_price', 'link', 'image_link', 'brand'];
const seenIds = new Set();
const cleanRows = [];

for (const row of rows) {
  let id = row.id.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 90);
  if (!id) continue;
  if (seenIds.has(id)) {
    let suffix = 2;
    while (seenIds.has(`${id}-${suffix}`)) suffix++;
    id = `${id}-${suffix}`;
  }
  seenIds.add(id);

  const title = fixAllCaps(row.title.replace(/^#+/, '').trim()).slice(0, 150);
  const rawDesc = row.description.replace(/^Suplemento\s+/i, '').trim();
  const description = fixAllCaps(
    rawDesc.length >= 35 ? rawDesc : `Suplemento alimenticio ${title} marca ${row.brand}. Producto original disponible en Nutrición Laguna RR.`
  ).slice(0, 4900);

  cleanRows.push({
    id,
    title,
    description,
    availability: row.availability,
    condition: 'new',
    price: row.price,
    sale_price: row.sale_price,
    link: row.link,
    image_link: row.image_link,
    brand: row.brand.slice(0, 100),
  });
}

const outDir = path.resolve(process.cwd(), 'outputs');
await mkdir(outDir, { recursive: true });

// Pure UTF-8 (NO BOM), standard LF/CRLF, unquoted ASCII headers
const catalogCsv = [
  HEADERS.join(','),
  ...cleanRows.map(r => HEADERS.map(k => metaCsvField(r[k])).join(',')),
].join('\n') + '\n';

const catalogPath = path.join(outDir, 'catalogo-suplementos-whatsapp-business.csv');
await writeFile(catalogPath, catalogCsv, 'utf8');

console.log('=====================================================');
console.log('CSV ESTRICTO META COMMERCE REGENERADO (SIN BOM)');
console.log('=====================================================');
console.log(`- Filas válidas únicas:  ${cleanRows.length}`);
console.log(`- Primera línea exacta:  ${catalogCsv.split('\n')[0]}`);
console.log(`- Archivo actualizado:   ${catalogPath}`);
