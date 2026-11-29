import nextEnv from '@next/env';
import { createClient } from '@supabase/supabase-js';
import { access, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  buildWhatsappCatalog,
  curateTopWhatsAppSupplements,
  formatShortWhatsAppTitle,
} from '../src/lib/whatsapp-catalog.ts';

nextEnv.loadEnvConfig(process.cwd());

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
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
  if (error) throw error;
  const batch = data ?? [];
  allProducts.push(...batch);
  if (batch.length < 1000) break;
  from += 1000;
}

const baseUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_SITE_URL || 'https://nutricionlagunarr.com').replace(/\/+$/, '');
const storageHost = new URL(supabaseUrl).hostname;
const { rows } = buildWhatsappCatalog(allProducts, { baseUrl, storageHost });

// Curate the Top 250 commercial supplements (1 per base product, Tier-1/Tier-2 safe brands)
const top250 = curateTopWhatsAppSupplements(rows, 250);

const outDir = path.resolve(process.cwd(), 'outputs', 'whatsapp-manual');
const photosDir = path.join(outDir, 'fotos-top-250');
await mkdir(photosDir, { recursive: true });

function safeFileSlug(text) {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

const items = top250.map((r, idx) => {
  const rank = idx + 1;
  const rankStr = String(rank).padStart(3, '0');
  const shortTitle = formatShortWhatsAppTitle(r.title, r.brand);
  const extMatch = r.image_link.match(/\.(png|jpe?g)$/i);
  const ext = extMatch && extMatch[1].toLowerCase() === 'png' ? 'png' : 'jpg';
  const fileName = `${rankStr}-${safeFileSlug(shortTitle)}.${ext}`;
  return {
    rank,
    rankStr,
    id: r.id,
    title: shortTitle,
    brand: r.brand,
    regularPrice: r.price.replace(' MXN', ''),
    salePrice: r.sale_price ? r.sale_price.replace(' MXN', '') : '',
    finalPrice: (r.sale_price || r.price).replace(' MXN', ''),
    description:
      r.description.length >= 35
        ? `${r.description} Marca ${r.brand}.`
        : `Suplemento alimenticio ${shortTitle} marca ${r.brand}. Disponible en Nutrición Laguna RR.`,
    link: r.link,
    image: r.image_link,
    localPhoto: `./fotos-top-250/${fileName}`,
    fileName,
  };
});

// Pre-download all 250 clean HD photos to outputs/whatsapp-manual/fotos-top-250/ with concurrency 16
let downloaded = 0;
let cursor = 0;
async function worker() {
  while (cursor < items.length) {
    const current = items[cursor++];
    const dest = path.join(photosDir, current.fileName);
    try {
      await access(dest);
      downloaded++;
      continue;
    } catch {
      /* not downloaded yet */
    }
    try {
      const res = await fetch(current.image, { signal: AbortSignal.timeout(20000) });
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer());
        await writeFile(dest, buf);
        downloaded++;
      }
    } catch (err) {
      console.warn(`Aviso: no se pudo pre-descargar ${current.fileName}:`, err.message);
    }
  }
}
await Promise.all(Array.from({ length: 16 }, () => worker()));

const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Top 250 Suplementos — Carga Manual WhatsApp Business</title>
  <style>
    * { box-sizing: border-box; font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }
    body { margin: 0; background: #09090b; color: #f4f4f5; padding: 20px 24px; }
    .container { max-width: 1080px; margin: 0 auto; }
    header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 16px; }
    h1 { margin: 0; font-size: 21px; }
    .accent { color: #10b981; }
    .guide { background: #064e3b45; border: 1px solid #065f46; border-radius: 12px; padding: 14px 18px; margin-bottom: 16px; font-size: 13px; line-height: 1.55; }
    .guide code { background: #09090b; padding: 2px 6px; border-radius: 5px; color: #6ee7b7; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 16px; position: sticky; top: 0; background: #09090bee; padding: 10px 0; backdrop-filter: blur(8px); z-index: 10; border-bottom: 1px solid #27272a; }
    input[type="search"], select { background: #18181b; border: 1px solid #3f3f46; color: #fff; padding: 9px 12px; border-radius: 8px; font-size: 13px; }
    input[type="search"] { flex: 1; min-width: 200px; }
    #capLimit { border-color: #059669; color: #6ee7b7; font-weight: 700; }
    .stat { font-size: 13px; font-weight: 700; color: #34d399; padding: 7px 12px; background: #18181b; border-radius: 8px; border: 1px solid #27272a; }
    .card { display: flex; gap: 16px; background: #18181b; border: 1px solid #27272a; border-radius: 14px; padding: 14px; margin-bottom: 12px; align-items: flex-start; }
    .card.done { opacity: 0.52; border-color: #059669; background: #064e3b20; }
    .thumb-col { display: flex; flex-direction: column; gap: 6px; width: 108px; flex-shrink: 0; }
    .thumb { width: 108px; height: 108px; object-fit: contain; background: #fff; border-radius: 10px; padding: 4px; border: 1px solid #3f3f46; }
    .info { flex: 1; min-width: 0; }
    .brand { font-size: 11px; font-weight: 800; text-transform: uppercase; color: #f87171; letter-spacing: 0.05em; }
    .title { font-size: 15px; font-weight: 700; margin: 2px 0 4px; }
    .desc { font-size: 12px; color: #a1a1aa; margin: 0 0 8px; }
    .prices { font-size: 12px; margin-bottom: 10px; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .price-badge { background: #09090b; border: 1px solid #27272a; padding: 4px 8px; border-radius: 6px; color: #34d399; font-weight: 700; }
    .photo-badge { background: #09090b; border: 1px solid #27272a; padding: 4px 8px; border-radius: 6px; color: #a1a1aa; font-family: monospace; font-size: 11px; }
    .strike { color: #71717a; text-decoration: line-through; margin-left: 6px; font-weight: 400; }
    .btns { display: flex; flex-wrap: wrap; gap: 6px; }
    button, .btn-link { cursor: pointer; background: #27272a; border: 1px solid #3f3f46; color: #f4f4f5; padding: 6px 10px; border-radius: 8px; font-size: 12px; font-weight: 600; text-decoration: none; display: inline-flex; align-items: center; gap: 4px; }
    button:hover, .btn-link:hover { background: #3f3f46; border-color: #71717a; }
    button.copied { background: #059669; border-color: #10b981; color: #09090b; }
    .btn-wa { background: #10b981; color: #09090b; border-color: #10b981; font-weight: 800; padding: 9px 14px; }
    .btn-done { margin-left: auto; }
    .btn-done.active { background: #10b981; color: #09090b; border-color: #10b981; }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <div>
        <h1>Top <span class="accent">250 Suplementos</span> para WhatsApp Business</h1>
        <div style="font-size:12px;color:#a1a1aa;margin-top:3px;">Selección curada de marcas líderes (sin sabores repetidos) • Todos los precios ya incluyen el +30%</div>
      </div>
      <a class="btn-link btn-wa" href="https://web.whatsapp.com" target="_blank" rel="noopener">Abrir WhatsApp Web ↗</a>
    </header>

    <div class="guide">
      <strong>¡Ya tienes las 250 fotos HD numeradas en tu PC para no descargarlas una por una!</strong><br/>
      1. Abre la carpeta <code>outputs\\whatsapp-manual\\fotos-top-250</code>: ahí están ya guardadas del <code>001-...jpg</code> al <code>250-...jpg</code> en el mismo orden de esta lista.<br/>
      2. En <strong>WhatsApp Web</strong> ve a <strong>⋮ → Herramientas para la empresa → Catálogo → Añadir un artículo nuevo</strong> y arrastra la foto correspondiente (<code>001</code>, <code>002</code>…).<br/>
      3. Haz clic en los botones de abajo para copiar <strong>Nombre</strong>, <strong>Precio (+30%)</strong>, <strong>Descripción</strong>, <strong>Enlace</strong> y <strong>SKU</strong>. Puedes bajar el selector de arriba a <strong>Top 150</strong> o <strong>Top 200</strong> si quieres subir menos.
    </div>

    <div class="toolbar">
      <select id="capLimit">
        <option value="100">Subir Top 100 más vendidos</option>
        <option value="150">Subir Top 150 más vendidos</option>
        <option value="200">Subir Top 200 más vendidos</option>
        <option value="250" selected>Subir Top 250 (Recomendado)</option>
      </select>
      <input type="search" id="search" placeholder="Buscar suplemento, marca o #número..." />
      <select id="brandFilter"><option value="all">Todas las marcas</option></select>
      <label style="font-size:13px;cursor:pointer;display:flex;align-items:center;gap:6px;">
        <input type="checkbox" id="hideDone" /> Ocultar subidos
      </label>
      <div class="stat" id="counter">0 / 250 subidos</div>
    </div>

    <div id="list"></div>
  </div>

  <script>
    const ITEMS = ${JSON.stringify(items)};
    const KEY = 'laguna-wa-manual-html-v1';
    let done = {};
    try { done = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch {}

    const brands = [...new Set(ITEMS.map(i => i.brand))].sort();
    const brandSel = document.getElementById('brandFilter');
    brands.forEach(b => {
      const o = document.createElement('option');
      o.value = b; o.textContent = b;
      brandSel.appendChild(o);
    });

    async function dlImg(url, fileName) {
      try {
        const r = await fetch(url);
        const b = await r.blob();
        const u = URL.createObjectURL(b);
        const a = document.createElement('a');
        a.href = u; a.download = fileName;
        document.body.appendChild(a); a.click(); a.remove();
        URL.revokeObjectURL(u);
      } catch { window.open(url, '_blank'); }
    }

    function copyVal(btn, text) {
      navigator.clipboard.writeText(text);
      const orig = btn.textContent;
      btn.classList.add('copied');
      btn.textContent = '✓ Copiado';
      setTimeout(() => { btn.classList.remove('copied'); btn.textContent = orig; }, 1200);
    }

    function toggleDone(id) {
      if (done[id]) delete done[id]; else done[id] = true;
      localStorage.setItem(KEY, JSON.stringify(done));
      render();
    }

    function render() {
      const limit = Number(document.getElementById('capLimit').value || 250);
      const pool = ITEMS.slice(0, limit);
      const q = document.getElementById('search').value.trim().toLowerCase();
      const b = brandSel.value;
      const hide = document.getElementById('hideDone').checked;
      const doneCount = pool.filter(i => done[i.id]).length;
      document.getElementById('counter').textContent = doneCount + ' / ' + pool.length + ' subidos';

      const filtered = pool.filter(i => {
        if (hide && done[i.id]) return false;
        if (b !== 'all' && i.brand !== b) return false;
        if (!q) return true;
        return (
          i.title.toLowerCase().includes(q) ||
          i.brand.toLowerCase().includes(q) ||
          i.id.toLowerCase().includes(q) ||
          i.rankStr.includes(q)
        );
      });

      const list = document.getElementById('list');
      list.innerHTML = '';
      filtered.forEach(item => {
        const isDone = !!done[item.id];
        const card = document.createElement('div');
        card.className = 'card' + (isDone ? ' done' : '');

        const thumbCol = document.createElement('div');
        thumbCol.className = 'thumb-col';
        const img = document.createElement('img');
        img.className = 'thumb';
        img.src = item.localPhoto;
        img.onerror = () => { img.onerror = null; img.src = item.image; };
        img.loading = 'lazy';
        const dlBtn = document.createElement('button');
        dlBtn.textContent = '⬇ #' + item.rankStr;
        dlBtn.title = 'Descargar ' + item.fileName;
        dlBtn.onclick = () => dlImg(item.image, item.fileName);
        thumbCol.append(img, dlBtn);

        const info = document.createElement('div');
        info.className = 'info';

        const top = document.createElement('div');
        top.style.display = 'flex'; top.style.justifyContent = 'space-between'; top.style.gap = '8px';
        const left = document.createElement('div');
        const br = document.createElement('div');
        br.className = 'brand';
        br.textContent = '#' + item.rankStr + ' • ' + item.brand + ' • SKU: ' + item.id;
        const ti = document.createElement('div'); ti.className = 'title'; ti.textContent = item.title;
        left.append(br, ti);

        const doneBtn = document.createElement('button');
        doneBtn.className = 'btn-done' + (isDone ? ' active' : '');
        doneBtn.textContent = isDone ? '✓ Subido' : 'Marcar subido';
        doneBtn.onclick = () => toggleDone(item.id);
        top.append(left, doneBtn);

        const de = document.createElement('p'); de.className = 'desc'; de.textContent = item.description;
        const pr = document.createElement('div'); pr.className = 'prices';
        pr.innerHTML =
          '<span class="price-badge">Precio (+30%): $' + item.finalPrice + ' MXN' +
          (item.salePrice ? '<span class="strike">$' + item.regularPrice + '</span>' : '') + '</span>' +
          '<span class="photo-badge">Archivo foto: ' + item.fileName + '</span>';

        const btns = document.createElement('div'); btns.className = 'btns';
        [
          ['Copiar Nombre', item.title],
          ['Copiar Precio ($' + item.finalPrice + ')', item.finalPrice],
          ...(item.salePrice ? [['Copiar Regular ($' + item.regularPrice + ')', item.regularPrice]] : []),
          ['Copiar Descripción', item.description],
          ['Copiar Enlace', item.link],
          ['Copiar SKU', item.id],
        ].forEach(([label, val]) => {
          const bEl = document.createElement('button');
          bEl.textContent = label;
          bEl.onclick = () => copyVal(bEl, val);
          btns.appendChild(bEl);
        });

        info.append(top, de, pr, btns);
        card.append(thumbCol, info);
        list.appendChild(card);
      });
    }

    document.getElementById('capLimit').onchange = render;
    document.getElementById('search').oninput = render;
    brandSel.onchange = render;
    document.getElementById('hideDone').onchange = render;
    render();
  </script>
</body>
</html>`;

const outPath = path.join(outDir, 'asistente-carga-manual.html');
await writeFile(outPath, html, 'utf8');
console.log(
  `Kit Top ${items.length} generado (${downloaded} fotos HD guardadas en ${photosDir}): ${outPath}`
);
