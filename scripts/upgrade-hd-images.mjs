import nextEnv from '@next/env';
import { createClient } from '@supabase/supabase-js';
import { readFile, writeFile } from 'node:fs/promises';

nextEnv.loadEnvConfig(process.cwd());

const args = process.argv.slice(2);
const doUpload = args.includes('--upload');
const limitArg = args.find(a => a.startsWith('--limit='));
const limit = limitArg ? Number(limitArg.split('=')[1]) : 9999;
const concurrencyArg = args.find(a => a.startsWith('--concurrency='));
const concurrency = concurrencyArg ? Number(concurrencyArg.split('=')[1]) : 10;

const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.SUPABASE_SERVICE_ROLE_KEY,
  { auth: { persistSession: false } }
);

function getImageDimensions(buf) {
  if (!buf || buf.length < 24) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), format: 'png' };
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunk = buf.toString('ascii', 12, 16);
    if (chunk === 'VP8 ' && buf.length >= 30) {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, format: 'webp' };
    }
    if (chunk === 'VP8L' && buf.length >= 25) {
      const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24];
      return {
        width: 1 + (((b1 & 0x3f) << 8) | b0),
        height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)),
        format: 'webp',
      };
    }
    if (chunk === 'VP8X' && buf.length >= 30) {
      return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3), format: 'webp' };
    }
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 8 < buf.length) {
      if (buf[offset] !== 0xff) { offset++; continue; }
      const marker = buf[offset + 1];
      if (marker === 0xff) { offset++; continue; }
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        offset += 2; continue;
      }
      const len = buf.readUInt16BE(offset + 2);
      if (len < 2) break;
      if ([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7), format: 'jpeg' };
      }
      offset += 2 + len;
    }
  }
  return null;
}

const BRAND_OFFICIAL_SHOPIFY = {
  'ON / Optimum Nutrition': 'www.optimumnutrition.com',
  'Muscletech': 'shop.muscletech.com',
  'Cellucor': 'cellucor.com',
  'Gaspari Nutrition': 'gasparinutrition.com',
  'BPI Sports': 'bpisports.com',
  'Nutrex': 'nutrex.com',
  'Insane Labz': 'insanelabz.com',
  'Ronnie Coleman': 'ronniecoleman.net',
  'Mutant': 'www.iammutant.com',
  'GAT': 'gatsport.com',
  'Hi-Tech': 'hitechpharma.com',
  'Universal Nutrition': 'www.animalpak.com',
  'MDN Sports': 'mdnsports.com',
};

const MULTI_BRAND_SHOPIFY = [
  'shop.bodybuilding.com',
  'www.tigerfitness.com',
  'www.bestpricenutrition.com',
  'supplementwarehouse.com',
  'www.vitacost.com',
  'www.supplementhunt.com',
];

const WP_MEXICO_STORES = [
  'suplementosags.com',
  'nutritiondepot.com.mx',
];

const BLOCKED_HOSTS = [
  'nutricionextrema', 'facebook.com', 'lookaside.fbsbx.com', 'tiktok.com',
  'instagram.com', 'pinterest.com', 'pinimg.com', 'youtube.com', 'ytimg.com',
  'fondosmil.', 'wallpaper', 'freepik.com', 'vecteezy.com', 'dreamstime.com',
  'depositphotos.com', 'shutterstock.com', 'alamy.com', 'flaticon.com',
  '123rf.com', 'istockphoto.com', 'gettyimages.', 'scribdassets.com',
  'studylib.', 'udocz-assets.com', 'docsity.com', 'pixabay.com', 'mercadolibre', 'mlstatic.com',
  'ebayimg.com', 'craigslist.'
];

const BAD_IMAGE_KEYWORDS = [
  'supplement-facts', 'supplement_facts', 'supplementfacts',
  'nutrition-facts', 'nutrition_facts', 'nutritionfacts',
  'tabla-nutrimental', 'ingredients-panel', 'back-label', 'facts-panel',
  't-shirt', 'tshirt', 'hoodie', 'tank-top', 'snapback', 'beanie', 'wrist-wrap'
];

const BRAND_ALIASES = {
  'ON / Optimum Nutrition': ['optimum', 'gold standard'],
  'Muscletech': ['muscletech', 'muscle tech', 'nitro-tech', 'nitrotech', 'cell-tech', 'celltech', 'hydroxycut', 'masstech', 'mass-tech'],
  'Muscle Pharm / Arnold Series': ['musclepharm', 'muscle pharm', 'combat', 'assault', 'arnold'],
  'Dymatize': ['dymatize', 'iso100', 'iso-100', 'super mass', 'elite'],
  'BSN': ['bsn', 'syntha', 'no-xplode', 'noxplode', 'true-mass', 'aminox'],
  'Universal Nutrition': ['universal', 'animal'],
  'BPI Sports': ['bpi'],
  'Gaspari Nutrition': ['gaspari', 'myofusion', 'superpump', 'aminomax', 'anavite', 'sizeon'],
  'Nutrex': ['nutrex', 'lipo-6', 'lipo 6', 'outlift'],
  'GAT': ['gat', 'nitraflex', 'jetfuel', 'jetfuse'],
  'Insane Labz': ['insane', 'psychotic'],
  'Ronnie Coleman': ['ronnie', 'coleman', 'king mass', 'yeah buddy'],
  'Mutant': ['mutant'],
  'Labrada': ['labrada', 'lean body', 'leanbody'],
  'SAN Nutrition': ['san'],
  'MET-RX': ['met-rx', 'metrx'],
  'VPX': ['vpx', 'bang', 'shotgun', 'meltdown', 'redline'],
  'MHP': ['mhp', 'up your mass', 'x-pel', 'xpel', 'dark matter', 'secretagogue'],
  'MuscleMeds': ['musclemeds', 'carnivor'],
  'Nature\'s Best': ['isopure', 'natures best', 'nature'],
  'USP Labs': ['usplabs', 'usp', 'jack3d', 'oxyelite', 'modern bcaa'],
  'Beast Sports': ['beast'],
  'Betancourt Nutrition': ['betancourt'],
  'Hi-Tech': ['hi-tech', 'hitech', 'lipodrene', 'hydroxyelite'],
  'Cellucor': ['cellucor', 'c4'],
  'BHP / BHP Ultra': ['bhp'],
  'Advance Nutrition': ['advance'],
  'Puro Campeon': ['puro campeon', 'purocampeon'],
  'MDN Sports': ['mdn', 'wheyner'],
  'MAD Labz': ['mad labz', 'madlabz'],
  'Alpha Nutrition': ['alpha'],
  'MuscleFit': ['musclefit'],
  'Jay Cutler': ['cutler'],
  'ALL 4 Nutrition': ['all 4', 'all4'],
  'Faktrition': ['faktrition'],
  'Freak Labz': ['freak labz', 'freaklabz'],
};

function normalizeStr(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function upgradeShopifyUrl(rawUrl) {
  let u = rawUrl.startsWith('//') ? `https:${rawUrl}` : rawUrl;
  if (!u.includes('cdn.shopify.com') && !u.includes('/cdn/shop/')) return u;
  u = u.replace(/_(pico|icon|thumb|small|compact|medium|large|grande|\d+x\d*|\d*x\d+)(?=\.(jpg|jpeg|png|webp))/i, '');
  try {
    const parsed = new URL(u);
    parsed.searchParams.delete('width');
    parsed.searchParams.delete('height');
    parsed.searchParams.delete('crop');
    if (u.includes('/cdn/shop/')) {
      parsed.searchParams.set('width', '1200');
    }
    return parsed.toString();
  } catch {
    return u;
  }
}

function buildProductSpec(product) {
  const rawName = String(product.name || '');
  let brand = product.brand && product.brand !== 'Desconocida' ? product.brand : '';

  if (!brand) {
    const dotParts = rawName.split(/\.\s+/);
    if (dotParts.length > 1) {
      const tail = dotParts[dotParts.length - 1].replace(/\.$/, '').trim();
      if (tail.length >= 2 && tail.length <= 28) brand = tail;
    }
  }

  // Strip Spanish marketing sentence after " - " while keeping hyphenated names like "Nitro-Tech", "Lipo-6", "100% Amino 2300"
  let beforePromo = rawName.split(/\s+-\s+/)[0].trim();
  // Remove trailing ". BrandName" if present
  const dotSegments = beforePromo.split(/\.\s+/);
  if (dotSegments.length > 1) {
    const lastSeg = normalizeStr(dotSegments[dotSegments.length - 1]).replace(/\.$/, '').trim();
    const normBrand = normalizeStr(brand);
    if (normBrand && (lastSeg.includes(normBrand.split(/[\s/]+/)[0]) || normBrand.includes(lastSeg))) {
      dotSegments.pop();
    }
    beforePromo = dotSegments.join(' ');
  }

  // Extract size hint before stripping quantities
  const sizeMatch = normalizeStr(rawName).match(/\b(\d+(?:\.\d+)?)\s*(lbs?|kg|g|gr|grs|caps|tabs|srv|srvs|serv|sobres|packs?)\b/);
  const sizeNumber = sizeMatch ? sizeMatch[1] : null;

  // Remove sizes/counts with units (e.g. "4LBS", "5 lbs", "90 srv", "6.x lbs", "120 caps", "2:1:1")
  let cleanedCore = beforePromo
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b\d+\s*:\s*\d+\s*:\s*\d+\b/g, ' ')
    .replace(/\b\d+(?:\.[x\d]+)?\s*(?:lbs?|kg|grs?|g|mg|mcg|ml|oz|iu|ui|caps?|capsulas?|tabs?|tabletas?|tablets?|softgels?|srvs?|serv|servicios|sobres|packs?|piezas|ct)\b/gi, ' ')
    .replace(/100%/g, ' ')
    .replace(/[®™!#.]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const aliases = BRAND_ALIASES[brand] || (brand ? [normalizeStr(brand).split(/[\s/]+/)[0]].filter(x => x.length >= 2) : []);

  const genericStop = new Set([
    'para', 'con', 'del', 'las', 'los', 'una', 'uno', 'por', 'sin', 'mas', 'de', 'el', 'la', 'en', 'y',
    'bote', 'costal', 'polvo', 'powder', 'liquida', 'liquid', 'bebible', 'tableta', 'capsula',
    'suplemento', 'essential', 'essentials', 'series', 'original', 'formula', 'oferta', 'nuevo',
    'nutrition', 'nutricion', 'sports', 'sport', 'labs', 'labz', 'pharma', 'pharmaceuticals',
  ]);

  const brandWords = new Set(
    aliases.flatMap(a => a.split(/[^a-z0-9]+/)).concat(normalizeStr(brand).split(/[^a-z0-9]+/)).filter(Boolean)
  );

  const translationMap = {
    proteina: 'protein',
    proteinas: 'protein',
    creatina: 'creatine',
    glutamina: 'glutamine',
    carnitina: 'carnitine',
    cartinina: 'carnitine',
    arginina: 'arginine',
    cafeina: 'caffeine',
    colageno: 'collagen',
    aminoacidos: 'amino',
    clara: 'egg',
    huevo: 'egg',
  };

  const rawCoreTokens = normalizeStr(cleanedCore)
    .replace(/[^a-z0-9]+/g, ' ')
    .split(/\s+/)
    .filter(t => t.length >= 2 && !genericStop.has(t) && !brandWords.has(t));

  const modelTokens = [...new Set(rawCoreTokens.map(t => translationMap[t] || t))];
  const cleanBrandLabel = brand.replace(/\s*\/.*$/, '').trim();
  const englishCore = modelTokens.join(' ');
  const searchQueryEn = `${cleanBrandLabel} ${englishCore || cleanedCore}`.replace(/\s+/g, ' ').trim();
  const searchQueryOrig = `${cleanedCore} ${cleanBrandLabel}`.replace(/\s+/g, ' ').trim();

  return {
    brand,
    cleanBrandLabel,
    aliases,
    core: englishCore || cleanedCore,
    modelTokens: modelTokens.slice(0, 4),
    sizeNumber,
    searchQueryEn,
    searchQueryOrig,
    isShakerOrAcc: /shaker|mezclador|guante|faja|cinturon|pastillero/i.test(rawName),
  };
}

function tokenMatchesHaystack(tok, hay) {
  if (/^\d+$/.test(tok)) {
    return new RegExp(`(?:^|[^0-9])${tok}(?:$|[^0-9])`).test(hay);
  }
  if (tok.length <= 4) {
    return new RegExp(`(?:^|[^a-z0-9])${tok}(?:$|[^a-z0-9])`, 'i').test(hay);
  }
  return new RegExp(`(?:^|[^a-z0-9])${tok.slice(0, Math.max(4, tok.length - 1))}`, 'i').test(hay);
}

function scoreCandidate(cand, spec, fromOfficialBrandDomain = false) {
  const cleanImg = String(cand.image || '').split('?')[0];
  const cleanPage = String(cand.pageUrl || '').split('?')[0];
  const hay = normalizeStr(`${cand.title || ''} ${cand.vendor || ''} ${cleanPage} ${cleanImg}`);

  if (!spec.isShakerOrAcc && BAD_IMAGE_KEYWORDS.some(bad => hay.includes(bad))) {
    return -1;
  }

  if (!fromOfficialBrandDomain && spec.aliases.length > 0) {
    const brandMatched = spec.aliases.some(alias => {
      if (alias.length <= 3) {
        return new RegExp(`(?:^|[^a-z0-9])${alias}(?:$|[^a-z0-9])`, 'i').test(hay);
      }
      return hay.includes(alias);
    });
    if (!brandMatched) return -1;
  }

  if (spec.modelTokens.length === 0) return -1;

  // Any numeric model token (e.g., 2300 in Amino 2300, 8000 in Aminomax 8000, 100 in ISO 100) MUST match!
  const numericTokens = spec.modelTokens.filter(t => /^\d+$/.test(t));
  for (const numTok of numericTokens) {
    if (!tokenMatchesHaystack(numTok, hay)) return -1;
  }

  let matchedModel = 0;
  for (const tok of spec.modelTokens) {
    if (tokenMatchesHaystack(tok, hay)) matchedModel++;
  }

  if (!tokenMatchesHaystack(spec.modelTokens[0], hay)) return -1;

  const minRequired = spec.modelTokens.length <= 2 ? spec.modelTokens.length : Math.ceil(spec.modelTokens.length * 0.66);
  if (matchedModel < minRequired) return -1;

  let score = matchedModel * 10 + (fromOfficialBrandDomain ? 15 : 0);
  if (spec.sizeNumber && new RegExp(`(?:^|[^0-9])${spec.sizeNumber}(?:$|[^0-9])`).test(hay)) {
    score += 6;
  }
  return score;
}

async function searchShopifyDomain(domain, query) {
  try {
    const res = await fetch(
      `https://${domain}/search/suggest.json?q=${encodeURIComponent(query)}&resources[type]=product&resources[limit]=8`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(5500),
      }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data?.resources?.results?.products || [])
      .map(p => {
        const rawImg = p.image || p.featured_image?.url;
        if (!rawImg) return null;
        return {
          title: p.title || '',
          vendor: p.vendor || '',
          pageUrl: p.url ? p.url.split('?')[0] : '',
          image: upgradeShopifyUrl(rawImg),
          source: `Shopify (${domain})`,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function searchWpStore(domain, query) {
  try {
    const res = await fetch(
      `https://${domain}/wp-json/wp/v2/product?search=${encodeURIComponent(query)}&per_page=5&_embed`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(5500),
      }
    );
    if (!res.ok) return [];
    const items = await res.json();
    if (!Array.isArray(items)) return [];
    return items
      .map(item => {
        const media = item?._embedded?.['wp:featuredmedia']?.[0];
        const img = media?.source_url || media?.media_details?.sizes?.full?.source_url;
        if (!img) return null;
        return {
          title: (item?.title?.rendered || '').replace(/&#\d+;/g, ' '),
          vendor: '',
          pageUrl: item?.link || '',
          image: img,
          source: `Tienda MX (${domain})`,
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

async function searchBingHD(query) {
  try {
    const url = `https://www.bing.com/images/search?q=${encodeURIComponent(query)}&qft=+filterui:imagesize-large&first=1`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept-Language': 'en-US,en;q=0.9,es-MX;q=0.8',
      },
      signal: AbortSignal.timeout(6500),
    });
    if (!res.ok) return [];
    const html = await res.text();
    const out = [];
    for (const b of html.matchAll(/m="(\{[^"]+\})"/g)) {
      try {
        const parsed = JSON.parse(b[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'"));
        if (!parsed.murl?.startsWith('http')) continue;
        const lowerImg = parsed.murl.toLowerCase();
        const lowerPage = (parsed.purl || '').toLowerCase();
        if (BLOCKED_HOSTS.some(h => lowerImg.includes(h) || lowerPage.includes(h))) continue;
        out.push({
          title: `${parsed.t || ''} ${parsed.desc || ''}`.trim(),
          vendor: '',
          pageUrl: parsed.purl || '',
          image: upgradeShopifyUrl(parsed.murl),
          source: 'Web HD (Bing Large)',
        });
      } catch {}
    }
    return out;
  } catch {
    return [];
  }
}

async function searchDDGLarge(query) {
  try {
    const tokenRes = await fetch(`https://duckduckgo.com/?q=${encodeURIComponent(query)}&iax=images&ia=images`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/122.0.0.0 Safari/537.36' },
      signal: AbortSignal.timeout(5500),
    });
    const html = await tokenRes.text();
    const vqd = (html.match(/vqd=([0-9-_]+)/) || html.match(/vqd=["']([0-9-_]+)["']/))?.[1];
    if (!vqd) return [];
    const imgRes = await fetch(
      `https://duckduckgo.com/i.js?l=us-en&o=json&q=${encodeURIComponent(query)}&vqd=${vqd}&f=size:Large,,,&p=1`,
      {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', Referer: 'https://duckduckgo.com/' },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!imgRes.ok) return [];
    const data = await imgRes.json();
    return (data.results || [])
      .filter(r => r.image && !BLOCKED_HOSTS.some(h => r.image.toLowerCase().includes(h) || (r.url || '').toLowerCase().includes(h)))
      .map(r => ({
        title: r.title || '',
        vendor: '',
        pageUrl: r.url || '',
        image: upgradeShopifyUrl(r.image),
        source: 'Web HD (DDG Large)',
      }));
  } catch {
    return [];
  }
}

async function verifyAndDownloadHD(url) {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
        'Accept': 'image/webp,image/png,image/jpeg,*/*;q=0.8',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(ct)) return null;

    const buffer = Buffer.from(await res.arrayBuffer());
    // Must be >= 14KB (crisp photo) and <= 3.05MB (fits 3MB Supabase Storage bucket limit)
    if (buffer.length < 14000 || buffer.length > 3050000) return null;

    const dims = getImageDimensions(buffer);
    if (!dims) return null;

    const minSide = Math.min(dims.width, dims.height);
    const maxSide = Math.max(dims.width, dims.height);
    const ratio = dims.width / dims.height;

    if (minSide < 400 || maxSide < 480) return null;
    if (ratio < 0.55 || ratio > 1.7) return null;

    const ext = ct === 'image/png' ? '.png' : ct === 'image/webp' ? '.webp' : '.jpg';
    const contentType = ct === 'image/jpg' ? 'image/jpeg' : ct;
    return { buffer, ext, contentType, width: dims.width, height: dims.height };
  } catch {
    return null;
  }
}

async function findBestHDImage(prod) {
  const spec = buildProductSpec(prod);
  if (!spec.modelTokens.length) return null;

  const officialDomain = BRAND_OFFICIAL_SHOPIFY[spec.brand];
  if (officialDomain) {
    const cands = await searchShopifyDomain(officialDomain, spec.core);
    const scored = cands
      .map(c => ({ ...c, score: scoreCandidate(c, spec, true) }))
      .filter(c => c.score > 0)
      .sort((a, b) => b.score - a.score);
    for (const cand of scored.slice(0, 3)) {
      const hd = await verifyAndDownloadHD(cand.image);
      if (hd) return { ...cand, ...hd };
    }
  }

  for (let i = 0; i < MULTI_BRAND_SHOPIFY.length; i += 3) {
    const batchDomains = MULTI_BRAND_SHOPIFY.slice(i, i + 3);
    const batchLists = await Promise.all(batchDomains.map(d => searchShopifyDomain(d, spec.searchQueryEn)));
    const scored = batchLists
      .flat()
      .map(c => ({ ...c, score: scoreCandidate(c, spec, false) }))
      .filter(c => c.score > 0)
      .sort((a, b) => b.score - a.score);

    for (const cand of scored.slice(0, 3)) {
      const hd = await verifyAndDownloadHD(cand.image);
      if (hd) return { ...cand, ...hd };
    }
  }

  const wpLists = await Promise.all(WP_MEXICO_STORES.map(d => searchWpStore(d, spec.searchQueryOrig)));
  const wpScored = wpLists
    .flat()
    .map(c => ({ ...c, score: scoreCandidate(c, spec, false) }))
    .filter(c => c.score > 0)
    .sort((a, b) => b.score - a.score);
  for (const cand of wpScored.slice(0, 3)) {
    const hd = await verifyAndDownloadHD(cand.image);
    if (hd) return { ...cand, ...hd };
  }

  // Bing Large Images (great for discontinued/classic products like Beast Whey, SAN Platinum Whey, Met-Rx, Jay Cutler, BHP, Advance, Puro Campeon)
  for (const q of [`${spec.searchQueryEn} supplement`, spec.searchQueryOrig]) {
    const bingCands = await searchBingHD(q);
    const bingScored = bingCands
      .map(c => ({ ...c, score: scoreCandidate(c, spec, false) }))
      .filter(c => c.score > 0)
      .sort((a, b) => b.score - a.score);
    for (const cand of bingScored.slice(0, 5)) {
      const hd = await verifyAndDownloadHD(cand.image);
      if (hd) return { ...cand, ...hd };
    }
  }

  // DuckDuckGo Large Images fallback
  const ddgCands = await searchDDGLarge(`${spec.searchQueryEn} supplement`);
  const ddgScored = ddgCands
    .map(c => ({ ...c, score: scoreCandidate(c, spec, false) }))
    .filter(c => c.score > 0)
    .sort((a, b) => b.score - a.score);
  for (const cand of ddgScored.slice(0, 4)) {
    const hd = await verifyAndDownloadHD(cand.image);
    if (hd) return { ...cand, ...hd };
  }

  return null;
}

const audit = JSON.parse(
  await readFile('C:/Users/Migue/.gemini/antigravity/brain/d1824bec-9ac9-47d4-9285-068402b5ec1f/scratch/image-quality-audit.json', 'utf8')
);

const targets = audit
  .filter(item => {
    if (item.isRestricted) return false;
    if (item.status !== 'HIGH_RES') return true;
    if (/^[23]\.(jpg|png|gif|webp)$/i.test(item.file || '')) return true;
    return false;
  })
  .slice(0, limit);

console.log(`Modo: ${doUpload ? 'SUBIDA REAL A SUPABASE HD' : 'PRUEBA DRY-RUN'}`);
console.log(`Suplementos objetivo para actualización HD: ${targets.length} (concurrencia=${concurrency})\n`);

let cursor = 0;
let upgraded = 0;
let notFound = 0;
const summaryLog = [];

async function worker() {
  while (cursor < targets.length) {
    const idx = cursor++;
    const prod = targets[idx];
    const match = await findBestHDImage(prod);

    if (!match) {
      notFound++;
      if (!doUpload || idx % 20 === 0) {
        console.log(`[${idx + 1}/${targets.length}] ❌ Sin match HD: ${prod.name.slice(0, 52)} (${prod.brand})`);
      }
      continue;
    }

    if (doUpload) {
      const storagePath = `${prod.id}/hd-1${match.ext}`;
      const up = await db.storage.from('products').upload(storagePath, match.buffer, {
        contentType: match.contentType,
        upsert: true,
      });
      if (up.error) {
        console.error(`[${idx + 1}/${targets.length}] ⚠️ Error Storage ${prod.id}: ${up.error.message}`);
        continue;
      }
      const { data: pub } = db.storage.from('products').getPublicUrl(storagePath);
      await db.from('product_images').delete().eq('product_id', prod.id);
      const { error: insErr } = await db.from('product_images').insert({
        product_id: prod.id,
        image_url: pub.publicUrl,
        alt_text: prod.name,
        display_order: 1,
        is_primary: true,
      });
      if (insErr) {
        console.error(`[${idx + 1}/${targets.length}] ⚠️ Error DB ${prod.id}: ${insErr.message}`);
        continue;
      }
    }

    upgraded++;
    summaryLog.push({
      id: prod.id,
      name: prod.name,
      brand: prod.brand,
      oldStatus: prod.status,
      oldDims: `${prod.width}x${prod.height}`,
      newDims: `${match.width}x${match.height}`,
      source: match.source,
      matchedTitle: match.title,
      url: match.image,
    });
    console.log(
      `[${idx + 1}/${targets.length}] ✔ HD ${match.width}x${match.height} (${match.source}): "${prod.name.slice(0, 38)}" -> "${match.title.slice(0, 38)}"`
    );
  }
}

await Promise.all(Array.from({ length: concurrency }, () => worker()));

await writeFile('outputs/hd-image-upgrades.json', JSON.stringify(summaryLog, null, 2), 'utf8');

console.log('\n=====================================================');
console.log('RESUMEN DE ACTUALIZACIÓN A ALTA RESOLUCIÓN (HD)');
console.log('=====================================================');
console.log(`- Total evaluados:              ${targets.length}`);
console.log(`- Actualizados en HD (>=480px): ${upgraded} (${Math.round((upgraded / Math.max(1, targets.length)) * 100)}%)`);
console.log(`- Sin coincidencia exacta HD:   ${notFound}`);
