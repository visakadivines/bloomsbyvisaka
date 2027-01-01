// Product pages, category pages, catalog, product photos and sitemap,
// built from MongoDB on request. Local audit-fix batch v29 (2027-01-01):
// image-CDN bypass + visible fallback, 15-day website preorder lead in
// schema/copy, differentiated category pages, styled 404, Our Mission
// excluded from listings, duplicate slugs logged instead of silent.
// v33-fix (2027-01-01): product photos come from Admin/Mongo only —
// no static catalog image folder/map. Cards/product pages request a
// Netlify Image CDN WebP transform of the Admin photo and fall back
// to the raw Admin photo, then a visible placeholder, on error.
const { MongoClient, ObjectId } = require('mongodb');

const SITE = 'https://bloomsbyvisaka.com';
const SHOP = 'https://shop.bloomsbyvisaka.com';
const PHONE = '919-602-8947';
let client = null;

// Fail fast on a stale/dead Mongo connection instead of hanging the
// page or photo request until the platform timeout (30s 504s seen in
// census 2027-01-01): ping with a 2s cap, short server-selection and
// socket timeouts, then reconnect once.
const MONGO_OPTS = { serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000,
  socketTimeoutMS: 8000, maxPoolSize: 10 };
async function getDb() {
  if (client) {
    try {
      await Promise.race([
        client.db('admin').command({ ping: 1 }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('ping timeout')), 2000))
      ]);
    } catch (e) {
      try { await client.close(); } catch (_) { /* already gone */ }
      client = null;
    }
  }
  if (!client) {
    const c = new MongoClient(process.env.MONGODB_URI, MONGO_OPTS);
    await c.connect();
    client = c;
  }
  return client.db(process.env.MONGODB_DB || 'bloomsbyvisaka');
}

// Must match slugOf() in index.html
const slugify = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const slugOf = p => slugify(p.slug || p.name || p.title) || String(p._id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Rendering-level wording fixes only. Price numbers are never changed here;
// data-driven typos (titles, flower mismatches) stay for admin to fix.
function cleanText(s) {
  return String(s ?? '')
    .replace(/\bgarlnd\b/gi, m => (m[0] === 'G' ? 'Garland' : 'garland'))
    .replace(/\bVelvette\b/g, 'Velvet')
    .replace(/\bbloomsbyVisaka\b/g, 'BloomsbyVisaka')
    .replace(/\$\s+(?=\d)/g, '$')
    .replace(/^starting (?:at|from)\b/i, 'Starting from')
    .replace(/\bstarting at (?=\$)/gi, 'starting from ')
    .replace(/\bOrder today!/g, 'Enquire today!');
}
// Drop exact duplicate sentences (audit: repeated "Handmade to order…"
// lines). First occurrence and all other wording are kept as written.
function cleanDesc(s) {
  const seen = new Set();
  return cleanText(s).split(/(?<=[.!?])\s+/).filter(part => {
    const key = part.trim().toLowerCase().replace(/\s+/g, ' ');
    if (key.length < 25) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).join(' ');
}

const WEARABLE_OLD = { 'Gajra/Gajre/Bracelet':'Floral Bracelets', 'Corsages':'Corsage', 'Boutonnieres':'Boutonniere', 'Bridal Bouquets':'Bouquets', 'Floral Jewellery':'' };
const normCat = p => (p.category in WEARABLE_OLD || p.category === 'Wearable Florals') ? 'Wearable Florals' : (p.category || 'Other');
const rawName = p => p.name || p.title || 'Garland';
const displayName = p => cleanText(rawName(p));
const isOurMission = p => slugOf(p) === 'our-mission' || rawName(p).trim().toLowerCase() === 'our mission';
const isTanjore = p => normCat(p) === 'Tanjore Art' || /tanjore|thanjavur/i.test(rawName(p) + ' ' + (p.category || ''));
const isSoap = p => normCat(p) === 'Fragrant Soaps' || /\bsoap\b/i.test(rawName(p));
const isWearableItem = p => normCat(p) === 'Wearable Florals' || !!p.wearableType ||
  /\bgajr[ae]\b|corsage|boutonniere|\bveni\b|jada/i.test(rawName(p));
const isTemple = p => normCat(p) === 'Pooja & Festival' || /temple|pooja|ganesh|deity/i.test(rawName(p) + ' ' + normCat(p));
const isFresh = p => !isTanjore(p) && !isSoap(p);
const isGarland = p => isFresh(p) && !isWearableItem(p) && !isTemple(p);

// Soaps are $10, 3 for $24 (Suseela's pricing). Append the bundle wording
// at render time when the stored price shows $10 without it; never invent
// a price where none is stored.
function displayPrice(p) {
  const price = cleanText(p.price || '');
  if (isSoap(p) && /\$10\b/.test(price) && !/3\s*(?:for|\/)\s*\$24/.test(price)) {
    return price + ' · 3 for $24';
  }
  return price;
}

// Shipping rate for schema, only where the stored price wording makes the
// unit unambiguous: Single garland $110, Pair $150, Gajre $80. Temple
// (per-foot), other wearable florals, soaps and Tanjore return null —
// their shipping is confirmed on enquiry, not guessed here.
function shippingRateFor(p) {
  if (!isFresh(p) || isTemple(p)) return null;
  if (/\bgajr[ae]\b/i.test(rawName(p)) || p.wearableType === 'Floral Bracelets') return 80;
  if (isWearableItem(p)) return null;
  if (/per pair/i.test(p.price || '')) return 150;
  if (/\beach\b/i.test(p.price || '')) return 110;
  return null;
}

// Local image override: ONE corrected photo that replaces a DB image
// carrying the old Visaka Divines label (audit 2027-01-01). The file is
// already committed under images/uploads/. Every other product photo
// comes from Admin/Mongo — do not add a static catalog image map here;
// new/changed Admin photos must show without a code deploy.
const IMG_OVERRIDES = {
  'red-rose-white-mum-baby-breath-gajra-pair': '/images/uploads/red-rose-white-mum-babys-breath-gajra-pair-bloomsbyvisaka-720.webp'
};
// Raw Admin/Mongo photo URL for a product. Admin stores the photo in
// img, image or imageUrl as a data: URI, an image-function URL
// (/.netlify/functions/image/<id> or /image/<id>), a site path, or an
// external URL. data: photos are served by /product-image/<slug> so
// the base64 never ships inside HTML/JSON.
const imgSrc = (p, slug) => {
  if (IMG_OVERRIDES[slug]) return IMG_OVERRIDES[slug];
  const fields = [p.img, p.image, p.imageUrl].filter(v => typeof v === 'string' && v.trim());
  const url = fields.find(v => !v.startsWith('data:'));
  if (url) return /^(https?:|\/)/.test(url) ? url : '/' + url;
  if (fields.length || p.hasImg) return `/product-image/${slug}`;
  return '';
};
// Admin photos are served directly from the Admin portal/Mongo image
// function (immutable cache headers in image.js). Do NOT route them
// through the Netlify Image CDN transform: census 2027-01-01 showed
// the transform origin timing out (504 after ~10s) for 147/158 catalog
// photos under normal parallel browser loading, which is what made
// the catalog look blank. No static catalog folder, no git images:
// a new/changed Admin photo shows with no code deploy.
const thumb = (src, w = 480) => src;
// On error: fall back to the raw (untransformed) src once; if that also
// fails, leave a visible placeholder with the alt text — never hide silently.
function imgTag(src, w, attrs) {
  const shown = thumb(src, w);
  const fallback = shown !== src
    ? `if(!this.dataset.fbk){this.dataset.fbk=1;this.src='${src.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}';}else{this.removeAttribute('src');this.classList.add('img-missing');}`
    : `this.removeAttribute('src');this.classList.add('img-missing');`;
  // esc() for the attribute, then restore the JS string quotes (the src
  // itself is backslash-escaped above, so this cannot break out).
  return `<img src="${esc(shown)}" onerror="${esc(fallback).replace(/&#39;/g, "'")}" ${attrs}>`;
}

// Visible placeholder when Admin has no photo for a design yet —
// never a silent blank card.
const imgPlaceholder = (name) =>
  `<div class="img-missing" style="aspect-ratio:3/4" role="img" aria-label="${esc(name)} — photo coming soon">Photo coming soon<br>please enquire</div>`;

const KEYWORDS = [
  ['rose petal', /rose petal/i], ['carnation', /carnation/i], ['mum', /\bmum/i],
  ['gajre', /gajr|bracelet/i], ['temple', /temple|ganesh|pooja|deity/i],
  ['lei-style', /lei/i], ['baby\'s breath', /baby'?s breath/i], ['orchid', /orchid/i],
  ['marigold', /marigold/i], ['jasmine', /jasmine/i], ['rose', /rose/i],
  ['veni jada billa', /veni|jada/i], ['bouquet', /bouquet/i]
];
const hay = p => [p.name,p.title,p.flowers,p.material,p.metaKeywords,p.seoKeywords,p.category,p.wearableType].filter(Boolean).join(' ');
function relatedFor(current, all) {
  const curSlug = slugOf(current), curCat = normCat(current), curHay = hay(current);
  const matched = KEYWORDS.filter(([,re]) => re.test(curHay)).map(([k]) => k);
  const scored = all.filter(p => slugOf(p) !== curSlug && !isOurMission(p)).map(p => {
    const h = hay(p);
    let score = matched.filter(k => KEYWORDS.find(([x])=>x===k)[1].test(h)).length * 10;
    if (normCat(p) === curCat) score += 5;
    if (current.wearableType && p.wearableType === current.wearableType) score += 8;
    return { p, score, when: new Date(p.updatedAt || p.createdAt || 0).getTime() || 0 };
  }).sort((a,b) => b.score - a.score || b.when - a.when);
  const picked = scored.filter(x => x.score > 0).slice(0,6).map(x=>x.p);
  if (picked.length < 4) for (const x of scored) { if (picked.length>=6) break; if (!picked.includes(x.p)) picked.push(x.p); }
  const top = matched.find(k => picked.some(p => KEYWORDS.find(([x])=>x===k)[1].test(hay(p))));
  const heading = isTanjore(current) ? 'More Tanjore art'
    : isSoap(current) ? 'More handmade soaps'
    : isWearableItem(current) ? 'More wearable florals'
    : top ? `More ${top} garlands` : 'You may also like';
  return { items: picked, heading };
}

function reply(statusCode, type, body, extra = {}, headers = {}) {
  const cache = statusCode === 200 ? { 'Netlify-CDN-Cache-Control': 'public, s-maxage=300' } : {};
  return { statusCode, headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=0, must-revalidate', ...cache, ...headers }, body, ...extra };
}

const GA = `<script async src="https://www.googletagmanager.com/gtag/js?id=G-LR6Z43N367"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-LR6Z43N367');</script><script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-THDN6KP6');</script>`;
const FONTS = `<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Poppins:wght@300;400;600&display=swap" rel="stylesheet">`;
const FLOATING = `<div style="position:fixed;right:14px;bottom:14px;z-index:9999;display:flex;gap:8px"><a href="sms:+19196028947" style="background:#13286A;color:#fff;padding:10px 14px;border-radius:999px;text-decoration:none;font:600 14px Poppins,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25)">💬 Text</a><a href="https://wa.me/19196028947" style="background:#25D366;color:#fff;padding:10px 14px;border-radius:999px;text-decoration:none;font:600 14px Poppins,sans-serif;display:flex;align-items:center;gap:6px;box-shadow:0 8px 24px rgba(0,0,0,.25)"><svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.2 14.2c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.4-.7-2.9-1.2-4.7-4.1-4.9-4.3-.1-.2-1.1-1.5-1.1-2.9s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .6l-.4.6-.4.5c-.1.1-.3.3-.1.6.2.3.8 1.4 1.8 2.2 1.2 1.1 2.3 1.5 2.6 1.6.3.1.5.1.7-.1l1-1.2c.2-.3.4-.2.7-.1l2.1 1c.3.2.5.3.6.4 0 .1 0 .7-.2 1.3z"/></svg>WhatsApp</a></div>`;
const BRAND_HEADER = `<header><a class="brand" href="/">bloomsby<span style="color:#C8202E">Visaka</span></a><nav><a href="/catalog">Catalog</a><a href="/wedding-garlands">Wedding Garlands</a><a href="/wearable-florals">Wearable Florals</a><a href="/temple-pooja-garlands">Temple &amp; Pooja</a><a href="/tanjore-paintings">Tanjore</a><a href="/fragrant-soaps">Soaps</a><a href="${SHOP}">Shop Online</a></nav></header>`;
const SITE_FOOTER = `<footer><div class="wrap"><div class="cols"><div class="col" style="max-width:34ch"><a class="logo" href="/"><span class="b1">bloomsby</span><span class="b2">Visaka</span></a><p style="margin-top:.8rem">Journey started in Newark, CA in 2017; handmade to order in Plainfield, IL from 2026, shipped overnight across the USA. Enquiry first.</p><div class="socials"><a href="https://www.instagram.com/bloomsbyvisaka" target="_blank" rel="noopener" aria-label="Instagram"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><defs><linearGradient id="igGrad" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#feda75"/><stop offset=".35" stop-color="#fa7e1e"/><stop offset=".6" stop-color="#d62976"/><stop offset=".85" stop-color="#962fbf"/><stop offset="1" stop-color="#4f5bd5"/></linearGradient></defs><rect x="1" y="1" width="22" height="22" rx="6" fill="url(#igGrad)"/><rect x="5" y="5" width="14" height="14" rx="4.5" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="12" cy="12" r="3.4" fill="none" stroke="#fff" stroke-width="1.8"/><circle cx="16.6" cy="7.4" r="1.2" fill="#fff"/></svg>Instagram</a><a href="https://www.tiktok.com/@bloomsbyvisaka" target="_blank" rel="noopener" aria-label="TikTok"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="1" y="1" width="22" height="22" rx="6" fill="#fff"/><path d="M16.6 3c.4 2 1.8 3.6 3.9 3.9v3c-1.5 0-2.9-.5-3.9-1.3v6.6c0 3.4-2.4 5.8-5.6 5.8A5.5 5.5 0 0 1 5.5 15c0-3.2 2.7-5.7 6-5.4v3.1c-1.5-.3-2.9.7-2.9 2.2 0 1.3 1 2.3 2.3 2.3 1.5 0 2.6-1.1 2.6-3V3h3.1z" fill="#25F4EE" transform="translate(-.7,.7)"/><path d="M16.6 3c.4 2 1.8 3.6 3.9 3.9v3c-1.5 0-2.9-.5-3.9-1.3v6.6c0 3.4-2.4 5.8-5.6 5.8A5.5 5.5 0 0 1 5.5 15c0-3.2 2.7-5.7 6-5.4v3.1c-1.5-.3-2.9.7-2.9 2.2 0 1.3 1 2.3 2.3 2.3 1.5 0 2.6-1.1 2.6-3V3h3.1z" fill="#FE2C55" transform="translate(.7,-.7)"/><path d="M16.6 3c.4 2 1.8 3.6 3.9 3.9v3c-1.5 0-2.9-.5-3.9-1.3v6.6c0 3.4-2.4 5.8-5.6 5.8A5.5 5.5 0 0 1 5.5 15c0-3.2 2.7-5.7 6-5.4v3.1c-1.5-.3-2.9.7-2.9 2.2 0 1.3 1 2.3 2.3 2.3 1.5 0 2.6-1.1 2.6-3V3h3.1z" fill="#000"/></svg>TikTok</a><a href="https://www.facebook.com/bloomsbyvisaka" target="_blank" rel="noopener" aria-label="Facebook"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="11" fill="#1877F2"/><path d="M15.5 21v-6.2h2.1l.3-2.4h-2.4V10.8c0-.7.2-1.2 1.2-1.2h1.3V7.5c-.2 0-1-.1-1.9-.1-1.9 0-3.2 1.2-3.2 3.3v1.7H10.7v2.4h2.2V21h2.6z" fill="#fff"/></svg>Facebook</a><a href="https://www.youtube.com/@bloomsbyvisaka" target="_blank" rel="noopener" aria-label="YouTube"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="1" y="4" width="22" height="16" rx="4.5" fill="#FF0000"/><path d="m10 8.8 5.2 3.2L10 15.2z" fill="#fff"/></svg>YouTube</a><a href="https://wa.me/19196028947" target="_blank" rel="noopener" aria-label="WhatsApp"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="11" fill="#25D366"/><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.2 14.2c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.4-.7-2.9-1.2-4.7-4.1-4.9-4.3-.1-.2-1.1-1.5-1.1-2.9s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .6l-.4.6-.4.5c-.1.1-.3.3-.1.6.2.3.8 1.4 1.8 2.2 1.2 1.1 2.3 1.5 2.6 1.6.3.1.5.1.7-.1l1-1.2c.2-.3.4-.2.7-.1l2.1 1c.3.2.5.3.6.4 0 .1 0 .7-.2 1.3z" fill="#fff" transform="translate(2.4 2.4) scale(.8)"/></svg>WhatsApp</a></div></div><div class="col contact"><h4>Contact</h4><a href="tel:+19196028947"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="1" y="1" width="22" height="22" rx="6" fill="#fff"/><path d="M7.2 4.5h2.7l1.3 3.8-1.7 1.6a11.5 11.5 0 0 0 4.6 4.6l1.6-1.7 3.8 1.3v2.7c0 .6-.5 1.2-1.1 1.2C11.6 17.6 6.4 12.4 6 5.6c0-.6.5-1.1 1.2-1.1z" fill="#1B3A8F"/></svg>(919) 602-8947</a><a href="sms:+19196028947"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="1" y="1" width="22" height="22" rx="6" fill="#fff"/><path d="M5 5h14a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-8l-5 4v-4H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z" fill="#34B7F1"/><circle cx="8.2" cy="10.5" r="1.2" fill="#fff"/><circle cx="12" cy="10.5" r="1.2" fill="#fff"/><circle cx="15.8" cy="10.5" r="1.2" fill="#fff"/></svg>Text</a><a href="https://wa.me/19196028947" target="_blank" rel="noopener"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="11" fill="#25D366"/><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.2 14.2c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.4-.7-2.9-1.2-4.7-4.1-4.9-4.3-.1-.2-1.1-1.5-1.1-2.9s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .6l-.4.6-.4.5c-.1.1-.3.3-.1.6.2.3.8 1.4 1.8 2.2 1.2 1.1 2.3 1.5 2.6 1.6.3.1.5.1.7-.1l1-1.2c.2-.3.4-.2.7-.1l2.1 1c.3.2.5.3.6.4 0 .1 0 .7-.2 1.3z" fill="#fff" transform="translate(2.4 2.4) scale(.8)"/></svg>WhatsApp</a><a href="mailto:soundaryas@bloomsbyvisaka.com"><svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect x="1" y="1" width="22" height="22" rx="6" fill="#fff"/><rect x="4" y="6.5" width="16" height="11" rx="1.5" fill="#C8202E"/><path d="m4.8 7.2 7.2 5.4 7.2-5.4" fill="none" stroke="#fff" stroke-width="1.8"/></svg>soundaryas@bloomsbyvisaka.com</a><p>Made in the USA · Ships nationwide</p></div><div class="col"><h4>Explore</h4><a href="/catalog">Catalog</a><a href="/reviews.html">Reviews</a><a href="/submit-review.html">Submit a review</a><a href="/about.html">About</a><a href="/enquiry.html">Send an enquiry</a><a href="/faq.html">FAQ</a><a href="/return-policy">Return Policy</a><a href="/shipping-policy">Shipping Policy</a><a href="https://shop.bloomsbyvisaka.com">Shop online</a></div></div><div class="legal">© <span id="yr">2027</span> Soundaryas LLC. All rights reserved.</div></div></footer>`;
const BASE_CSS = `
body{margin:0;background:#F4F6FA;color:#23262E;font:300 1rem/1.7 Poppins,sans-serif}
header,main{max-width:1000px;margin:auto;padding:1.2rem}
a{color:#1B3A8F}
.brand{font:700 1.6rem 'Cormorant Garamond',serif;text-decoration:none;color:#13286A}
header nav{display:flex;flex-wrap:wrap;gap:1rem;margin-top:.3rem}
header nav a{text-decoration:none;font-weight:600;font-size:.92rem}
h1{font:700 2.4rem/1.15 'Cormorant Garamond',serif;color:#13286A;margin:.2rem 0}
h2{font:700 2rem 'Cormorant Garamond',serif;color:#13286A}
.price{font-size:1.2rem;font-weight:600;color:#C8202E}
.btn{display:inline-block;background:#C8202E;color:#fff;padding:.8rem 1.8rem;border-radius:999px;text-decoration:none;font-weight:600}
.img-missing{background:linear-gradient(160deg,#1B3A8F,#13286A);color:#fff;display:flex;align-items:center;justify-content:center;text-align:center;padding:1rem;box-sizing:border-box}
footer{background:#13286A;color:#F3D9D0;padding:60px 0 40px;text-align:left;font-size:1rem}footer .wrap{max-width:1180px;margin:0 auto;padding:0 26px}footer .cols{display:flex;flex-wrap:wrap;gap:44px;justify-content:space-between}footer .logo{font-family:Poppins,sans-serif;font-weight:600;font-size:1.46rem;text-decoration:none}footer .logo .b1{color:#fff}footer .logo .b2{color:#E2515E}footer .col h4{font-size:.74rem;letter-spacing:.2em;text-transform:uppercase;color:#F3D9D0;margin:0 0 .9rem}footer .col a,footer .col p{display:block;font-size:.94rem;margin:.34rem 0;color:#E4BEB3;text-decoration:none}footer .col a:hover{color:#fff}footer .col.contact a{display:flex;align-items:center;gap:.55rem}.socials{display:flex;gap:14px;flex-wrap:wrap;margin-top:14px}.socials a{display:inline-flex;align-items:center;gap:7px}.socials svg,.col.contact svg{width:22px;height:22px;flex:none}footer .legal{margin-top:34px;font-size:.85rem;color:#E4BEB3}
footer{margin-top:3rem}footer .logo .b1{color:#fff}`;

function altFor(p) {
  const name = displayName(p);
  if (isTanjore(p)) return `${name} — Tanjore painting at BloomsbyVisaka, shipped across USA`;
  if (isSoap(p)) return `${name} — handmade fragrant soap at BloomsbyVisaka, shipped across USA`;
  const flowers = p.flowers || p.material || '';
  return name + (flowers ? ', ' + cleanText(flowers) : '') +
    ' — BloomsbyVisaka fresh handmade in Plainfield IL, shipped across USA';
}

// Policy copy, consistent with the shop except the website lead time:
// enquiry/preorder at least 15 days before the event on this website;
// urgent 36-hour designs live in the online shop only.
function policyCopy(p) {
  if (isTanjore(p)) return `<p class="local">Tanjore artwork, enquiry first — call or text <a href="tel:+19196028947">${PHONE}</a> to confirm size and shipping.</p>`;
  if (isSoap(p)) return `<p class="local">Handmade fragrant soaps, enquiry first — call or text <a href="tel:+19196028947">${PHONE}</a> to choose your fragrances.</p>`;
  return `<p class="local">Handmade fresh to order in Plainfield, IL. We send photos for your approval before dispatch, shipped overnight across the USA. Enquiry first — call or text <a href="tel:+19196028947">(${PHONE.slice(0, 3)}) ${PHONE.slice(4)}</a>.</p>`;
}

function page(p, slug, related = { items: [], heading: 'You may also like' }) {
  const name = displayName(p);
  const flowers = cleanText(p.flowers || p.material || '');
  const desc = cleanDesc(p.desc || p.description || '');
  const url = `${SITE}/products/${slug}.html`;
  const src = imgSrc(p, slug);
  const absImg = src && (src.startsWith('http') ? src : SITE + src);
  const title = cleanText(p.seoTitle || p.metaTitle || `${name} | BloomsbyVisaka`);
  let meta = cleanText(p.seoDescription || p.metaDescription || desc.slice(0, 155).replace(/\s+\S*$/,'') || `${name}: handcrafted to order, shipped across the USA.`);
  const keywords = isTanjore(p)
    ? 'Tanjore painting, Thanjavur painting, Indian devotional art USA, BloomsbyVisaka'
    : isSoap(p)
      ? 'handmade fragrant soap, natural soap USA, BloomsbyVisaka soaps'
      : [p.metaKeywords,p.seoKeywords,'Indian wedding garland Naperville','varmala Aurora','jaimala Bolingbrook','fresh flower garlands Chicago','Plainfield IL garlands','fresh flower garlands for indian weddings in usa'].filter(Boolean).join(', ');
  // Google needs a numeric price: use the leading amount, but skip ranges and "From $45"
  const price = /\$\s?(\d[\d,]*(\.\d{2})?)(?![\d,.])(?!\s*(-|–|—\s*\$|to\b|\+))/.exec(p.price || '');
  const rate = shippingRateFor(p);
  const shippingDetails = isFresh(p) ? {
    '@type': 'OfferShippingDetails',
    shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'US' },
    ...(rate ? { shippingRate: { '@type': 'MonetaryAmount', value: rate, currency: 'USD' } } : {}),
    // Website enquiry/preorder lead is 15 days; urgent 36-hour designs are
    // shop-only and are explained in the page copy, not promised here.
    deliveryTime: { '@type': 'ShippingDeliveryTime',
      handlingTime: { '@type': 'QuantitativeValue', minValue: 15, maxValue: 15, unitCode: 'DAY' },
      transitTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 1, unitCode: 'DAY' } }
  } : undefined;
  const ld = price && JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Product', name, description: desc || meta,
    image: absImg || undefined, brand: { '@type': 'Brand', name: 'BloomsbyVisaka' }, category: normCat(p), areaServed: ['Plainfield','Naperville','Aurora','Bolingbrook','Joliet','Chicago'].map(name=>({'@type':'City',name})).concat([{'@type':'Country',name:'United States'}]),
    offers: { '@type': 'Offer', url, priceCurrency: 'USD', price: price[1].replace(/,/g, ''),
      // Fresh flowers are made to order (PreOrder); paintings and soaps are
      // existing stock, not preorders.
      availability: isFresh(p) ? 'https://schema.org/PreOrder' : 'https://schema.org/InStock',
      ...(shippingDetails ? { shippingDetails } : {}),
      hasMerchantReturnPolicy: { '@type': 'MerchantReturnPolicy', applicableCountry: 'US', returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted' } }
  }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(meta)}">
<meta name="keywords" content="${esc(keywords)}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="product">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(meta)}">
<meta property="og:url" content="${url}">
${absImg ? `<meta property="og:image" content="${esc(absImg)}">` : ''}
${ld ? `<script type="application/ld+json">${ld}</script>` : ''}
${FONTS}
<style>${BASE_CSS}
main{display:flex;flex-wrap:wrap;gap:2.5rem}
main>*{flex:1 1 320px;min-width:0}
main img{width:100%;height:auto;border-radius:12px}
.desc{white-space:pre-line}
.local{color:#4a423c}.links a{margin-right:1rem}
.related{max-width:1000px;margin:auto;padding:0 1.2rem 3rem}
.rgrid{display:grid;grid-template-columns:repeat(2,1fr);gap:1rem}@media(min-width:760px){.rgrid{grid-template-columns:repeat(3,1fr)}}
.rcard{background:#fff;border-radius:12px;overflow:hidden;text-decoration:none;color:inherit;box-shadow:0 10px 30px -18px rgba(19,40,106,.45)}
.rcard img{width:100%;aspect-ratio:3/4;object-fit:cover}.rcard div{padding:.8rem}.rcard h3{margin:.2rem 0;font:700 1.25rem/1.15 'Cormorant Garamond',serif;color:#13286A}.rcard .price{font-size:1rem}
</style>
${GA}</head>
<body>
${BRAND_HEADER}
<main>
${src ? `<div>${imgTag(src, 900, `width="900" height="1200" style="aspect-ratio:3/4" fetchpriority="high" decoding="async" alt="${esc(altFor(p))}"`)}</div>` : `<div>${imgPlaceholder(name)}</div>`}
<div>
<a href="/catalog">All products</a>
<h1>${esc(name)}</h1>
${flowers ? `<p>${esc(flowers)}</p>` : ''}
<p class="price">${esc(displayPrice(p))}</p>
<p class="desc">${esc(desc)}</p>
${policyCopy(p)}
<p class="links"><a href="/shipping-policy">Shipping Policy</a> · <a href="/return-policy">Return Policy</a></p>
<a class="btn" href="/?product=${esc(encodeURIComponent(rawName(p)))}#enquiry">Enquire</a>
</div>
</main>
${related.items.length ? `<section class="related"><h2>${esc(related.heading)}</h2><div class="rgrid">${related.items.map(r=>{const rs=slugOf(r),ri=imgSrc(r,rs);return `<a class="rcard" href="/products/${rs}.html">${ri?imgTag(ri, 480, `width="480" height="640" alt="${esc(altFor(r))}" loading="lazy"`):imgPlaceholder(displayName(r))}<div><span>${esc(normCat(r))}</span><h3>${esc(displayName(r))}</h3><p class="price">${esc(displayPrice(r))}</p></div></a>`;}).join('')}</div></section>` : ''}
${SITE_FOOTER}
${FLOATING}</body>
</html>`;
}

function card(x, i = 99) {
  const ri = imgSrc(x, slugOf(x));
  const load = i < 4 ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
  return `<a class="card" href="/products/${slugOf(x)}.html">${ri ? imgTag(ri, 480, `width="480" height="640" alt="${esc(altFor(x))}" ${load} decoding="async"`) : imgPlaceholder(displayName(x))}<h2>${esc(displayName(x))}</h2><p class="price">${esc(displayPrice(x))}</p></a>`;
}

function listingPage({ title, metaDesc, canonical, intro, items, sections }) {
  const firstImg = items.map(x => imgSrc(x, slugOf(x))).find(Boolean);
  const absImg = firstImg && (firstImg.startsWith('http') ? firstImg : SITE + firstImg);
  const itemList = JSON.stringify({
    '@context': 'https://schema.org', '@type': 'ItemList', name: title,
    numberOfItems: items.length,
    itemListElement: items.map((x, i) => ({
      '@type': 'ListItem', position: i + 1,
      url: `${SITE}/products/${slugOf(x)}.html`, name: displayName(x)
    }))
  }).replace(/</g, '\\u003c');
  const grid = list => list.length
    ? `<div class="grid">${list.map((x,i)=>card(x,i)).join('')}</div>`
    : '<p>No designs here yet — please enquire and we will help you choose.</p>';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | BloomsbyVisaka</title><meta name="description" content="${esc(metaDesc)}"><link rel="canonical" href="${canonical}"><meta property="og:type" content="website"><meta property="og:site_name" content="BloomsbyVisaka"><meta property="og:title" content="${esc(title)} | BloomsbyVisaka"><meta property="og:description" content="${esc(metaDesc)}"><meta property="og:url" content="${canonical}">${absImg ? `<meta property="og:image" content="${esc(absImg)}">` : ''}<meta name="twitter:card" content="summary_large_image"><script type="application/ld+json">${itemList}</script>${FONTS}${GA}<style>${BASE_CSS}
header,main,footer{max-width:1100px}
.intro{max-width:760px;color:#4a423c}
.count{font-weight:600;color:#13286A}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:16px}
.card{background:#fff;border-radius:12px;overflow:hidden;text-decoration:none;color:inherit;box-shadow:0 10px 30px -18px rgba(19,40,106,.45);padding-bottom:.8rem}
.card img{width:100%;aspect-ratio:3/4;object-fit:cover;background:#F4F6FA}.card img.img-missing,.rcard img.img-missing{object-fit:contain;color:#fff;font:600 .9rem Poppins,sans-serif}
.card h2{font-size:1.25rem;margin:.6rem .8rem .2rem}
.card .price{font-size:1rem;margin:.2rem .8rem}
</style></head><body>${BRAND_HEADER}<main><h1>${esc(title)}</h1><p class="intro">${esc(intro)}</p><p class="count">${items.length} design${items.length === 1 ? '' : 's'} · Enquiry first: call or text ${PHONE} · <a href="/shipping-policy">Shipping Policy</a> · <a href="/return-policy">Return Policy</a></p>${sections ? sections.map(([cat, list]) => `<section><h2>${esc(cat)}</h2>${grid(list)}</section>`).join('') : grid(items)}</main>${SITE_FOOTER}${FLOATING}</body></html>`;
}

// Category pages. Garland SEO categories exclude wearable florals/Gajra,
// Tanjore, soaps and Our Mission. Each has its own intro copy; the three
// broad SEO pages differ in focus (nationwide / maalai / shipping) and
// the maalai page narrows to maalai-named designs when enough exist.
const garlandOnly = x => isGarland(x) || (isFresh(x) && !isWearableItem(x));
const weddingGarland = x => garlandOnly(x) && !isTemple(x) &&
  (/wedding|bridal/i.test(normCat(x)) || /wedding|varmala|jaimala|maalai/i.test(hay(x)));
const CATS = {
  'north-indian-garlands': {
    title: 'North Indian Garlands in USA',
    metaDesc: 'Fresh varmala and jaimala garlands for North Indian weddings, handmade to order in Plainfield IL and shipped overnight across the USA. Enquiry first, 15 days before your event.',
    intro: 'Varmala and jaimala garlands for North Indian weddings, handmade fresh to order in Plainfield, IL.',
    filter: x => garlandOnly(x) && !isTemple(x) && /north indian|varmala|jaimala/i.test(hay(x))
  },
  'wedding-garlands': {
    title: 'Fresh Indian Wedding Garlands',
    metaDesc: 'Fresh Indian wedding garlands handmade to order in Plainfield IL, shipped overnight across the USA. Enquiry first, 15 days before your wedding.',
    intro: 'Wedding garland designs, each handmade fresh to order in Plainfield, IL — every design is different.',
    filter: x => garlandOnly(x) && /wedding/i.test(normCat(x))
  },
  'wearable-florals': {
    title: 'Wearable Florals — Gajre Veni Corsage Bouquet',
    metaDesc: 'Fresh wearable florals handmade to order in Plainfield IL: Gajre hand bracelets, Gajra and veni hair florals, corsages, boutonnieres and bouquets, shipped across the USA.',
    intro: 'Fresh wearable florals handmade to order: Gajre hand bracelets, Gajra and veni hair florals, corsages, boutonnieres and bouquets.',
    filter: x => isWearableItem(x) && isFresh(x)
  },
  'temple-pooja-garlands': {
    title: 'Temple Pooja Garlands',
    metaDesc: 'Fresh temple and pooja garlands for deities and festivals, handmade to order in Plainfield IL and shipped overnight across the USA. Enquiry first.',
    intro: 'Fresh garlands for temple, pooja and festival offerings, handmade to order in Plainfield, IL.',
    filter: x => isFresh(x) && !isWearableItem(x) && /temple|pooja/i.test(hay(x) + normCat(x))
  },
  'tanjore-paintings': {
    title: 'Tanjore Art — Thanjavur Paintings',
    metaDesc: 'Tanjore (Thanjavur) paintings at BloomsbyVisaka. Enquiry first for size, availability and shipping across the USA.',
    intro: 'Tanjore (Thanjavur) paintings, offered enquiry-first so we can confirm the exact artwork, size and shipping with you before ordering. Call or WhatsApp us and we will walk you through what is available.',
    filter: x => isTanjore(x)
  },
  'fragrant-soaps': {
    title: 'Handmade Fragrant Soaps',
    metaDesc: 'Handmade fragrant soaps at BloomsbyVisaka, $10 each or 3 for $24. Enquiry first, shipped across the USA.',
    intro: 'Handmade fragrant soaps, $10 each or 3 for $24. Enquiry first to choose your fragrances and confirm shipping — call, text or WhatsApp us and we will put your set together.',
    filter: x => isSoap(x)
  },
  'indian-wedding-garlands-usa': {
    title: 'Indian Wedding Garlands USA — Fresh Varmala Jaimala Maalai Shipped Nationwide',
    metaDesc: 'Fresh Indian wedding garlands — varmala, jaimala and maalai — handmade in Plainfield IL and shipped overnight anywhere in the USA. Enquiry first, 15 days before your wedding.',
    intro: 'Varmala, jaimala and maalai designs handmade to order in Plainfield, IL, shipped overnight anywhere in the USA.',
    filter: weddingGarland
  },
  'wedding-maalai': {
    title: 'Custom Wedding Maalai USA — Fresh Flower Maalai Handmade to Order',
    metaDesc: 'Custom fresh flower wedding maalai handmade to order in Plainfield IL, shipped overnight across the USA. Enquiry first, 15 days before your wedding.',
    intro: 'Wedding maalai made fresh to order in Plainfield, IL, each one strung by hand for your muhurtham.',
    // Narrow to maalai-named designs; fall back to all wedding garlands
    // (maalai first) if too few are named that way in the data.
    filter: x => weddingGarland(x) && /maalai|malai|\bmala\b/i.test(hay(x)),
    fallback: weddingGarland,
    sort: (a, b) => (/maalai|malai|\bmala\b/i.test(hay(b)) - /maalai|malai|\bmala\b/i.test(hay(a)))
  },
  'wedding-garlands-shipping-usa': {
    title: 'Wedding Garlands Shipping USA — Overnight Fresh Garland Delivery',
    metaDesc: 'How fresh wedding garlands ship across the USA: FedEx overnight with ice, Mon–Thu, Single $110 / Pair $150. Handmade in Plainfield IL, enquiry first 15 days ahead.',
    intro: 'Fresh garlands handmade in Plainfield, IL and shipped overnight anywhere in the USA.',
    filter: weddingGarland,
    sort: (a, b) => (new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
  }
};

function notFoundPage() {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page Not Found | BloomsbyVisaka</title><meta name="robots" content="noindex">${FONTS}<style>${BASE_CSS}
main{text-align:left}.actions{display:flex;flex-wrap:wrap;gap:1rem;margin-top:1.5rem}
.btn.secondary{background:#13286A}.btn.wa{background:#25D366}
</style></head><body>${BRAND_HEADER}<main><h1>We could not find that page</h1><p>The design or page you are looking for may have moved. Browse the catalog of fresh handmade garlands, or message us — we are happy to help you choose.</p><div class="actions"><a class="btn" href="/catalog">Browse the Catalog</a><a class="btn secondary" href="/">Home</a><a class="btn wa" href="https://wa.me/19196028947">WhatsApp ${PHONE}</a></div><p>Enquiry first: call or text <a href="tel:+19196028947">${PHONE}</a>. Handmade in Plainfield, IL, shipped overnight across the USA.</p></main>${SITE_FOOTER}${FLOATING}</body></html>`;
}

exports.handler = async (event) => {
  try {
    const products = (await getDb()).collection('products');
    const list = await products.aggregate([
      { $match: { status: 'published' } },
      // Same order as the homepage API, so the product kept when two share
      // a slug is the one customers see first there.
      { $sort: { sortOrder: 1, createdAt: -1 } },
      { $project: { name:1, title:1, slug:1, updatedAt:1, createdAt:1, category:1, wearableType:1,
          flowers:1, material:1, metaKeywords:1, seoKeywords:1, price:1,
          // Admin photo may live in img, image or imageUrl. Strip data:
          // values here (imgSrc routes those to /product-image/<slug>);
          // URL/path values pass through for the CDN transform.
          img: { $cond: [{ $regexMatch: { input: { $ifNull: ['$img',''] }, regex: '^data:' } }, '', { $ifNull: ['$img',''] }] },
          image: { $cond: [{ $regexMatch: { input: { $ifNull: ['$image',''] }, regex: '^data:' } }, '', { $ifNull: ['$image',''] }] },
          imageUrl: { $cond: [{ $regexMatch: { input: { $ifNull: ['$imageUrl',''] }, regex: '^data:' } }, '', { $ifNull: ['$imageUrl',''] }] },
          hasImg: { $cond: [{ $gt: [{ $add: [
            { $strLenCP: { $ifNull: ['$img',''] } },
            { $strLenCP: { $ifNull: ['$image',''] } },
            { $strLenCP: { $ifNull: ['$imageUrl',''] } } ] }, 0] }, true, false] } } }
    ]).toArray();

    // Duplicate slugs: the first product wins routing/catalog/sitemap and
    // the rest are hidden. That used to be silent — now each hidden
    // duplicate is logged and listed in an X-Duplicate-Slugs response
    // header so it can be found and fixed in admin (rename/re-slug).
    const seenSlug = new Map();
    const duplicates = [];
    const deduped = list.filter(x => {
      const s = slugOf(x);
      if (seenSlug.has(s)) { duplicates.push({ slug: s, kept: seenSlug.get(s), hidden: x }); return false; }
      seenSlug.set(s, x);
      return true;
    });
    for (const d of duplicates) {
      console.warn(`[product] duplicate slug "${d.slug}": kept "${rawName(d.kept)}" (${d.kept._id}), hidden "${rawName(d.hidden)}" (${d.hidden._id}) — fix the slug/name in admin`);
    }
    const dupHeaders = duplicates.length
      ? { 'X-Duplicate-Slugs': duplicates.map(d => d.slug).join(',').slice(0, 500) }
      : {};
    list.length = 0; list.push(...deduped);
    // Our Mission is not a product: keep it out of catalog, categories,
    // sitemap and related grids. Its direct URL still resolves.
    const visible = list.filter(x => !isOurMission(x));

    const catSlug = event.path.split('/').filter(Boolean).pop();
    if (CATS[catSlug]) {
      const cat = CATS[catSlug];
      let items = visible.filter(cat.filter);
      if (cat.fallback && items.length < 6) items = visible.filter(cat.fallback);
      if (cat.sort) items = [...items].sort(cat.sort);
      return reply(200, 'text/html; charset=utf-8', listingPage({
        title: cat.title, metaDesc: cat.metaDesc, canonical: `${SITE}/${catSlug}`,
        intro: cat.intro, items
      }), {}, dupHeaders);
    }

    if (/catalog/.test(event.path)) {
      const byCat = {};
      visible.forEach(x => { (byCat[normCat(x)] ||= []).push(x); });
      const ORDER = ['Wedding', 'Bridal', 'Pooja & Festival', 'Wearable Florals', 'Tanjore Art'];
      const cats = Object.keys(byCat).sort((a, b) => {
        if (a === 'Fragrant Soaps') return 1; // soaps always last
        if (b === 'Fragrant Soaps') return -1;
        const ia = ORDER.indexOf(a), ib = ORDER.indexOf(b);
        return (ia === -1 ? ORDER.length : ia) - (ib === -1 ? ORDER.length : ib) || a.localeCompare(b);
      });
      return reply(200, 'text/html; charset=utf-8', listingPage({
        title: 'Fresh Flower Garlands Catalog — Indian Flowers in USA',
        metaDesc: 'Fresh flower garlands for Indian weddings in USA, North Indian varmala jaimala, wearable florals, temple garlands, Tanjore art and handmade soaps. Handmade Plainfield IL, shipped across USA, enquiry first.',
        canonical: `${SITE}/catalog`,
        intro: 'Every design is handmade fresh to order in Plainfield, IL — never kept in stock, never imported. Enquiry first.',
        items: visible,
        sections: cats.map(cat => [cat, byCat[cat]])
      }), {}, dupHeaders);
    }

    if (/sitemap/.test(event.path)) {
      const urls = [`${SITE}/`, `${SITE}/catalog`, `${SITE}/north-indian-garlands`, `${SITE}/wedding-garlands`, `${SITE}/wearable-florals`, `${SITE}/temple-pooja-garlands`, `${SITE}/tanjore-paintings`, `${SITE}/fragrant-soaps`, `${SITE}/indian-wedding-garlands-usa`, `${SITE}/wedding-maalai`, `${SITE}/wedding-garlands-shipping-usa`, `${SITE}/return-policy`, `${SITE}/shipping-policy`].map(u => `<url><loc>${u}</loc></url>`)
        .concat(visible.map(p => `<url><loc>${SITE}/products/${slugOf(p)}.html</loc>${p.updatedAt ? `<lastmod>${new Date(p.updatedAt).toISOString().slice(0, 10)}</lastmod>` : ''}</url>`));
      return reply(200, 'application/xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`, {}, dupHeaders);
    }

    const slug = event.path.split('/').filter(Boolean).pop().replace(/\.html$/, '');
    const hit = list.find(p => slugOf(p) === slug);
    if (!hit) return reply(404, 'text/html; charset=utf-8', notFoundPage(), {}, dupHeaders);
    const p = await products.findOne({ _id: new ObjectId(hit._id) });

    if (/product-image|\/image\//.test(event.path)) {
      const fields = [p.img, p.image, p.imageUrl].filter(v => typeof v === 'string' && v.trim());
      const dataUri = fields.find(v => v.startsWith('data:'));
      if (!dataUri) {
        // Photo stored as a URL/path in Admin: send the browser (and
        // the Image CDN) straight to it instead of 404ing.
        const url = fields[0];
        if (url) return reply(302, 'text/plain', '', {}, { Location: /^(https?:|\/)/.test(url) ? url : '/' + url });
        return reply(404, 'text/plain', 'No image');
      }
      const m = /^data:([^;]+);base64,(.+)$/s.exec(dataUri);
      if (!m) return reply(404, 'text/plain', 'No image');
      // Cache the Admin photo at browser + Netlify CDN so repeat views
      // and CDN transforms do not re-pull the original from Mongo.
      // One day fresh, stale-while-revalidate after that: an Admin
      // photo change for the same slug appears within a day.
      const crypto = require('crypto');
      const etag = '"' + crypto.createHash('sha1')
        .update(m[2].slice(0, 4096) + m[2].length).digest('hex') + '"';
      const imgHeaders = {
        'X-Content-Type-Options': 'nosniff', ETag: etag,
        'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
        'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=86400, stale-while-revalidate=604800'
      };
      const inm = event.headers['if-none-match'] || event.headers['If-None-Match'];
      if (inm === etag) return { statusCode: 304, headers: imgHeaders, body: '' };
      return { statusCode: 200, headers: { 'Content-Type': m[1], ...imgHeaders },
        body: m[2], isBase64Encoded: true };
    }
    return reply(200, 'text/html; charset=utf-8', page(p, slug, relatedFor(p, visible)), {}, dupHeaders);
  } catch (err) {
    console.error(err);
    return reply(500, 'text/plain', 'Something went wrong. Please try again.');
  }
};

exports.page = page;
exports.relatedFor = relatedFor;
exports.slugOf = slugOf;
exports.thumb = thumb;
exports.imgSrc = imgSrc;
exports.imgTag = imgTag;
exports.IMG_OVERRIDES = IMG_OVERRIDES;
exports.cleanText = cleanText;
exports.cleanDesc = cleanDesc;
exports.displayPrice = displayPrice;
exports.shippingRateFor = shippingRateFor;
exports.listingPage = listingPage;
exports.notFoundPage = notFoundPage;
exports.CATS = CATS;
