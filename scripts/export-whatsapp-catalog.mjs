import nextEnv from '@next/env';
import { createClient } from '@supabase/supabase-js';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { buildWhatsAppSupplementCatalog, renderWhatsAppCatalogCsv } from '../src/lib/whatsapp-catalog.ts';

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

const baseUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://nutricionlagunarr.com').replace(/\/+$/, '');
const { items, stats } = buildWhatsAppSupplementCatalog(allProducts, baseUrl);
const csv = '\uFEFF' + renderWhatsAppCatalogCsv(items);
const outPath = path.resolve(process.cwd(), 'outputs', 'catalogo-suplementos-whatsapp-business.csv');
await writeFile(outPath, csv, 'utf8');

console.log('=====================================================');
console.log('CATÁLOGO DE SUPLEMENTOS PARA WHATSAPP BUSINESS GENERADO');
console.log('=====================================================');
console.log(`- Total evaluados en tienda:           ${stats.totalProductsEvaluated}`);
console.log(`- Suplementos exportados al catálogo:  ${stats.readyVariants}`);
console.log(`- Variantes con stock disponible hoy:  ${stats.inStockVariants}`);
console.log(`- Excluidos por filtro sanitario/Meta: ${stats.excludedRegulatory}`);
console.log(`- Omitidos por no tener foto limpia:   ${stats.excludedMissingImage}`);
console.log(`- Archivo listo para subir en Meta:    ${outPath}`);
