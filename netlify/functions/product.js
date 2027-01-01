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
  'red-rose-white-mum-baby-breath-gajra-pair': '/images/uploads/red-rose-white-mum-babys-breath-gajra-pair-bloomsbyvisaka-720.webp',
  '6a433b093bf086c0022c2db9': '/images/uploads/catalog/6a433b093bf086c0022c2db9-900.webp',
  '6a433b093bf086c0022c2dbb': '/images/uploads/catalog/6a433b093bf086c0022c2dbb-900.webp',
  '6a433b093bf086c0022c2dbc': '/images/uploads/catalog/6a433b093bf086c0022c2dbc-900.webp',
  '6a433b093bf086c0022c2dbd': '/images/uploads/catalog/6a433b093bf086c0022c2dbd-900.webp',
  '6a433b0a3bf086c0022c2dbe': '/images/uploads/catalog/6a433b0a3bf086c0022c2dbe-900.webp',
  '6a433b0a3bf086c0022c2dc1': '/images/uploads/catalog/6a433b0a3bf086c0022c2dc1-900.webp',
  '6a433b0a3bf086c0022c2dc3': '/images/uploads/catalog/6a433b0a3bf086c0022c2dc3-900.webp',
  'angel-blossoms': '/images/uploads/catalog/angel-blossoms-900.webp',
  'blush-champagne-white-rose': '/images/uploads/catalog/blush-champagne-white-rose-900.webp',
  'blush-pink-rose-bridal-floral-garland-with-pearl-details': '/images/uploads/catalog/blush-pink-rose-bridal-floral-garland-with-pearl-details-900.webp',
  'blush-pink-rose-wedding-garland-north-indian-varmala-jaimala': '/images/uploads/catalog/blush-pink-rose-wedding-garland-north-indian-varmala-jaimala-900.webp',
  'blush-rose-baby-breath-garland': '/images/uploads/catalog/blush-rose-baby-breath-garland-900.webp',
  'blush-rose-baby-breath-wedding-garland': '/images/uploads/catalog/blush-rose-baby-breath-wedding-garland-900.webp',
  'blush-rose-purple-baby-s-breath-veni-fresh-hair-florals': '/images/uploads/catalog/blush-rose-purple-baby-s-breath-veni-fresh-hair-florals-900.webp',
  'classic-red-and-white-rose-wedding-garland-with-baby-s-breath': '/images/uploads/catalog/classic-red-and-white-rose-wedding-garland-with-baby-s-breath-900.webp',
  'coral-rose-baby-s-breath-pearl-boutonniere': '/images/uploads/catalog/coral-rose-baby-s-breath-pearl-boutonniere-900.webp',
  'coral-rose-petal-babys-breath-wedding-garland': '/images/uploads/catalog/coral-rose-petal-babys-breath-wedding-garland-900.webp',
  'crimson-opulence': '/images/uploads/catalog/crimson-opulence-900.webp',
  'crimson-royale': '/images/uploads/catalog/crimson-royale-900.webp',
  'dewy-pearls': '/images/uploads/catalog/dewy-pearls-900.webp',
  'eucalyptus-shea-butter-soap-bar-bloomsbyvisaka': '/images/uploads/catalog/eucalyptus-shea-butter-soap-bar-bloomsbyvisaka-900.webp',
  'fresh-rose-petal-varmala-jaimala-kalyanamalai': '/images/uploads/catalog/fresh-rose-petal-varmala-jaimala-kalyanamalai-900.webp',
  'hot-pink-carnation-pink-rose-baby-s-breath-gajra-pair': '/images/uploads/catalog/hot-pink-carnation-pink-rose-baby-s-breath-gajra-pair-900.webp',
  'lavender-bliss-soap': '/images/uploads/catalog/lavender-bliss-soap-900.webp',
  'lavender-white-mum-baby-s-breath-gajra-pair-elegant-floral-hair-accessories': '/images/uploads/catalog/lavender-white-mum-baby-s-breath-gajra-pair-elegant-floral-hair-accessories-900.webp',
  'magenta-mum-baby-s-breath-floral-jewellery-set-earrings-bracelets-tikka': '/images/uploads/catalog/magenta-mum-baby-s-breath-floral-jewellery-set-earrings-bracelets-tikka-900.webp',
  'magenta-pink-carnation-rose-pearl-bridal-bouquet': '/images/uploads/catalog/magenta-pink-carnation-rose-pearl-bridal-bouquet-900.webp',
  'magenta-rose-petal-gold-jada-veni-fresh-hair-florals': '/images/uploads/catalog/magenta-rose-petal-gold-jada-veni-fresh-hair-florals-900.webp',
  'oatmeal-handmade-soap-bloomsbyvisaka': '/images/uploads/catalog/oatmeal-handmade-soap-bloomsbyvisaka-900.webp',
  'orange-rose-petal-ganesh-temple-garland': '/images/uploads/catalog/orange-rose-petal-ganesh-temple-garland-900.webp',
  'pastel-perfection': '/images/uploads/catalog/pastel-perfection-900.webp',
  'peach-carnation-rose': '/images/uploads/catalog/peach-carnation-rose-900.webp',
  'peach-coral-rose-carnation-bridal-bouquet': '/images/uploads/catalog/peach-coral-rose-carnation-bridal-bouquet-900.webp',
  'peach-icing': '/images/uploads/catalog/peach-icing-900.webp',
  'peach-rose-baby-breath-wedding-garland': '/images/uploads/catalog/peach-rose-baby-breath-wedding-garland-900.webp',
  'peach-rose-baby-s-breath-pearl-corsage': '/images/uploads/catalog/peach-rose-baby-s-breath-pearl-corsage-900.webp',
  'peach-rose-white-mum-garland': '/images/uploads/catalog/peach-rose-white-mum-garland-900.webp',
  'peach-rose-white-mum-wedding-garland': '/images/uploads/catalog/peach-rose-white-mum-wedding-garland-900.webp',
  'peach-white-carnation-green-wedding-garland': '/images/uploads/catalog/peach-white-carnation-green-wedding-garland-900.webp',
  'pink-and-white-mum-gajra-pair-elegant-floral-hair-accessories': '/images/uploads/catalog/pink-and-white-mum-gajra-pair-elegant-floral-hair-accessories-900.webp',
  'pink-carnation-baby-s-breath-veni-fresh-hair-florals': '/images/uploads/catalog/pink-carnation-baby-s-breath-veni-fresh-hair-florals-900.webp',
  'pink-carnation-red-rose-baby-s-breath-bridal-bouquet': '/images/uploads/catalog/pink-carnation-red-rose-baby-s-breath-bridal-bouquet-900.webp',
  'pink-gold-baby-s-breath-veni-only-fresh-hair-florals': '/images/uploads/catalog/pink-gold-baby-s-breath-veni-only-fresh-hair-florals-900.webp',
  'pink-magenta-rose-petal-wedding-garland': '/images/uploads/catalog/pink-magenta-rose-petal-wedding-garland-900.webp',
  'pink-orange-rose-petal-baby-breath-lei-wedding-garland': '/images/uploads/catalog/pink-orange-rose-petal-baby-breath-lei-wedding-garland-900.webp',
  'pink-rose-baby-breath-gajra-pair': '/images/uploads/catalog/pink-rose-baby-breath-gajra-pair-900.webp',
  'pink-rose-baby-breath-gajra-pair-in-hand': '/images/uploads/catalog/pink-rose-baby-breath-gajra-pair-in-hand-900.webp',
  'pink-rose-baby-breath-wedding-garland': '/images/uploads/catalog/pink-rose-baby-breath-wedding-garland-900.webp',
  'pink-rose-baby-s-breath-corsage-fresh-wearable-florals': '/images/uploads/catalog/pink-rose-baby-s-breath-corsage-fresh-wearable-florals-900.webp',
  'pink-rose-baby-s-breath-eucalyptus-boutonniere': '/images/uploads/catalog/pink-rose-baby-s-breath-eucalyptus-boutonniere-900.webp',
  'pink-rose-baby-s-breath-gajra-pair-elegant-floral-hair-accessories': '/images/uploads/catalog/pink-rose-baby-s-breath-gajra-pair-elegant-floral-hair-accessories-900.webp',
  'pink-rose-baby-s-breath-wedding-garland-varmala-jaimala-haar': '/images/uploads/catalog/pink-rose-baby-s-breath-wedding-garland-varmala-jaimala-haar-900.webp',
  'pink-rose-corsage-boutonniere-set': '/images/uploads/catalog/pink-rose-corsage-boutonniere-set-900.webp',
  'pink-rose-mum-rose-petal-wedding-garland': '/images/uploads/catalog/pink-rose-mum-rose-petal-wedding-garland-900.webp',
  'pink-rose-petal-baby-breath-gold-wedding-garland': '/images/uploads/catalog/pink-rose-petal-baby-breath-gold-wedding-garland-900.webp',
  'pink-rose-petal-gold-veni-fresh-hair-florals': '/images/uploads/catalog/pink-rose-petal-gold-veni-fresh-hair-florals-900.webp',
  'pink-rose-white-carnation-pearl-wedding-garland': '/images/uploads/catalog/pink-rose-white-carnation-pearl-wedding-garland-900.webp',
  'pink-rose-white-mum-pearl-tassel-wedding-garland': '/images/uploads/catalog/pink-rose-white-mum-pearl-tassel-wedding-garland-900.webp',
  'pink-rose-white-mum-wedding-garland': '/images/uploads/catalog/pink-rose-white-mum-wedding-garland-900.webp',
  'pink-white-carnation-gold-wedding-garland': '/images/uploads/catalog/pink-white-carnation-gold-wedding-garland-900.webp',
  'pink-white-mum-pearl-baby-s-breath-gajra-pair': '/images/uploads/catalog/pink-white-mum-pearl-baby-s-breath-gajra-pair-900.webp',
  'pink-white-rose-baby-breath-wedding-garland': '/images/uploads/catalog/pink-white-rose-baby-breath-wedding-garland-900.webp',
  'purple-mum-and-white-rose-wedding-garland-north-indian-garland': '/images/uploads/catalog/purple-mum-and-white-rose-wedding-garland-north-indian-garland-900.webp',
  'purple-mum-white-rose-gold-tassel-wedding-garland': '/images/uploads/catalog/purple-mum-white-rose-gold-tassel-wedding-garland-900.webp',
  'red-and-white-rose-wedding-garland-with-gold-bands-jaimala': '/images/uploads/catalog/red-and-white-rose-wedding-garland-with-gold-bands-jaimala-900.webp',
  'red-carnation-baby-breath-gold-pearl-beads-garland': '/images/uploads/catalog/red-carnation-baby-breath-gold-pearl-beads-garland-900.webp',
  'red-rose-and-baby-s-breath-wedding-garland-varmala-haar': '/images/uploads/catalog/red-rose-and-baby-s-breath-wedding-garland-varmala-haar-900.webp',
  'red-rose-baby-breath-gold-tassel-wedding-garland': '/images/uploads/catalog/red-rose-baby-breath-gold-tassel-wedding-garland-900.webp',
  'red-rose-baby-s-breath-bridal-bouquet': '/images/uploads/catalog/red-rose-baby-s-breath-bridal-bouquet-900.webp',
  'red-rose-baby-s-breath-bridal-bouquet-large': '/images/uploads/catalog/red-rose-baby-s-breath-bridal-bouquet-large-900.webp',
  'red-rose-baby-s-breath-gajra': '/images/uploads/catalog/red-rose-baby-s-breath-gajra-900.webp',
  'red-rose-baby-s-breath-gajra-pair-elegant-floral-hair-accessories': '/images/uploads/catalog/red-rose-baby-s-breath-gajra-pair-elegant-floral-hair-accessories-900.webp',
  'red-rose-baby-s-breath-ribbon-corsage': '/images/uploads/catalog/red-rose-baby-s-breath-ribbon-corsage-900.webp',
  'red-rose-baby-s-breath-ribbon-gajra-pair-elegant-floral-hair-accessories': '/images/uploads/catalog/red-rose-baby-s-breath-ribbon-gajra-pair-elegant-floral-hair-accessories-900.webp',
  'red-rose-babys-breath-indian-wedding-varmala-garland': '/images/uploads/catalog/red-rose-babys-breath-indian-wedding-varmala-garland-900.webp',
  'red-rose-carnation-gold-ribbon-gajra-pair': '/images/uploads/catalog/red-rose-carnation-gold-ribbon-gajra-pair-900.webp',
  'red-rose-corsage-boutonniere-set': '/images/uploads/catalog/red-rose-corsage-boutonniere-set-900.webp',
  'red-rose-jasmine-baby-breath-wedding-garland': '/images/uploads/catalog/red-rose-jasmine-baby-breath-wedding-garland-900.webp',
  'red-rose-petal-gold-veni-fresh-hair-florals': '/images/uploads/catalog/red-rose-petal-gold-veni-fresh-hair-florals-900.webp',
  'red-rose-petal-gold-wedding-garland': '/images/uploads/catalog/red-rose-petal-gold-wedding-garland-900.webp',
  'red-rose-petal-veni-gold-ribbon-fresh-hair-florals': '/images/uploads/catalog/red-rose-petal-veni-gold-ribbon-fresh-hair-florals-900.webp',
  'red-rose-petal-white-ganesh-temple-garland': '/images/uploads/catalog/red-rose-petal-white-ganesh-temple-garland-900.webp',
  'red-rose-wedding-garland-with-baby-s-breath-north-indian-varmala': '/images/uploads/catalog/red-rose-wedding-garland-with-baby-s-breath-north-indian-varmala-900.webp',
  'red-rose-white-carnation-wedding-garland': '/images/uploads/catalog/red-rose-white-carnation-wedding-garland-900.webp',
  'red-rose-white-mum-baby-breath-gajra-pair': '/images/uploads/catalog/red-rose-white-mum-baby-breath-gajra-pair-900.webp',
  'red-rose-white-mum-ganesh-temple-garland': '/images/uploads/catalog/red-rose-white-mum-ganesh-temple-garland-900.webp',
  'red-rose-white-yellow-mum-ganesh-temple-garland': '/images/uploads/catalog/red-rose-white-yellow-mum-ganesh-temple-garland-900.webp',
  'red-white-carnation': '/images/uploads/catalog/red-white-carnation-900.webp',
  'red-white-rose-baby-breath-wedding-garland': '/images/uploads/catalog/red-white-rose-baby-breath-wedding-garland-900.webp',
  'red-white-rose-baby-breath-wedding-garland-blue-saree': '/images/uploads/catalog/red-white-rose-baby-breath-wedding-garland-blue-saree-900.webp',
  'red-white-rose-gold-band-wedding-garland': '/images/uploads/catalog/red-white-rose-gold-band-wedding-garland-900.webp',
  'red-white-rose-pearl-tassel-wedding-garland': '/images/uploads/catalog/red-white-rose-pearl-tassel-wedding-garland-900.webp',
  'rose-petal-reverie': '/images/uploads/catalog/rose-petal-reverie-900.webp',
  'saffron-handmade-soap-bloomsbyvisaka': '/images/uploads/catalog/saffron-handmade-soap-bloomsbyvisaka-900.webp',
  'saffron-honey-rose-water-handmade-soap-bloomsbyvisaka': '/images/uploads/catalog/saffron-honey-rose-water-handmade-soap-bloomsbyvisaka-900.webp',
  'shikakai-amla-shampoo-bar': '/images/uploads/catalog/shikakai-amla-shampoo-bar-900.webp',
  'simple-one-color-red-rose-baby-s-breath-garland-4-feet': '/images/uploads/catalog/simple-one-color-red-rose-baby-s-breath-garland-4-feet-900.webp',
  'summer-meadow-yellow-mum-red-rose-ganesh-temple-garland': '/images/uploads/catalog/summer-meadow-yellow-mum-red-rose-ganesh-temple-garland-900.webp',
  'white-carnation-baby-s-breath-veni-fresh-hair-florals': '/images/uploads/catalog/white-carnation-baby-s-breath-veni-fresh-hair-florals-900.webp',
  'white-carnation-bun-veni-fresh-hair-florals': '/images/uploads/catalog/white-carnation-bun-veni-fresh-hair-florals-900.webp',
  'white-carnation-gajra-pair': '/images/uploads/catalog/white-carnation-gajra-pair-900.webp',
  'white-carnation-gold-baby-s-breath-veni-fresh-hair-florals': '/images/uploads/catalog/white-carnation-gold-baby-s-breath-veni-fresh-hair-florals-900.webp',
  'white-cream-rose-corsage-boutonniere-set': '/images/uploads/catalog/white-cream-rose-corsage-boutonniere-set-900.webp',
  'white-flower-red-rose-petal-gold-veni-fresh-hair-florals': '/images/uploads/catalog/white-flower-red-rose-petal-gold-veni-fresh-hair-florals-900.webp',
  'white-jasmine-red-rose-wedding-garland': '/images/uploads/catalog/white-jasmine-red-rose-wedding-garland-900.webp',
  'white-mum-baby-s-breath-gajra-pair-elegant-floral-hair-accessories': '/images/uploads/catalog/white-mum-baby-s-breath-gajra-pair-elegant-floral-hair-accessories-900.webp',
  'white-mum-pink-carnation-baby-s-breath-wedding-garland-varmala-jaimala-haar': '/images/uploads/catalog/white-mum-pink-carnation-baby-s-breath-wedding-garland-varmala-jaimala-haar-900.webp',
  'white-mum-red-rose-gajra-pair-elegant-floral-hair-accessories': '/images/uploads/catalog/white-mum-red-rose-gajra-pair-elegant-floral-hair-accessories-900.webp',
  'white-mum-red-rose-ganesh-temple-garland': '/images/uploads/catalog/white-mum-red-rose-ganesh-temple-garland-900.webp',
  'white-pink-rose-wedding-garland-pair': '/images/uploads/catalog/white-pink-rose-wedding-garland-pair-900.webp',
  'white-purple-mum-wedding-garland': '/images/uploads/catalog/white-purple-mum-wedding-garland-900.webp',
  'white-red-carnation-green-wedding-garland': '/images/uploads/catalog/white-red-carnation-green-wedding-garland-900.webp',
  'white-red-yellow-carnation-ganesh-temple-garland': '/images/uploads/catalog/white-red-yellow-carnation-ganesh-temple-garland-900.webp',
  'white-rose-baby-breath-nikkah-wedding-garland': '/images/uploads/catalog/white-rose-baby-breath-nikkah-wedding-garland-900.webp',
  'white-rose-baby-s-breath-boutonniere': '/images/uploads/catalog/white-rose-baby-s-breath-boutonniere-900.webp',
  'white-rose-baby-s-breath-bun-veni-fresh-hair-florals': '/images/uploads/catalog/white-rose-baby-s-breath-bun-veni-fresh-hair-florals-900.webp',
  'white-yellow-pink-rose-gajra-pair-elegant-floral-hair-accessories': '/images/uploads/catalog/white-yellow-pink-rose-gajra-pair-elegant-floral-hair-accessories-900.webp',
  'yellow-marigold-red-rose-wedding-garland': '/images/uploads/catalog/yellow-marigold-red-rose-wedding-garland-900.webp',
  'yellow-rose-petal-veni-fresh-hair-florals': '/images/uploads/catalog/yellow-rose-petal-veni-fresh-hair-florals-900.webp',
  'yellow-white-purple-mum-ganesh-temple-garland': '/images/uploads/catalog/yellow-white-purple-mum-ganesh-temple-garland-900.webp'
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
// Cards (480) and product pages (900) use a Netlify Image CDN WebP
// transform of the Admin/Mongo photo instead of the original-size
// photo. Already-optimized static files under /images/uploads/ (hero,
// featured, corrected Gajra) are served as-is. imgTag falls back to
// the raw Admin photo on error, then a visible placeholder.
const thumb = (src, w = 480) => {
  if (!src || src.startsWith('data:') || src.startsWith('/.netlify/images') || src.startsWith('/images/uploads/')) return src;
  return `/.netlify/images?url=${encodeURIComponent(src)}&w=${w}&q=70&fm=webp`;
};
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
const BRAND_HEADER = `<header><a class="brand" href="/">bloomsby<span style="color:#C8202E">Visaka</span></a><nav><a href="/catalog">Catalog</a><a href="/wedding-garlands">Wedding Garlands</a><a href="/wearable-florals">Wearable Florals</a><a href="${SHOP}">Shop Online</a></nav></header>`;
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
footer{max-width:1000px;margin:auto;padding:1.2rem 1.2rem 4.5rem;color:#4a423c;font-size:.92rem}
footer a{margin-right:1rem}`;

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
  if (isTanjore(p)) return `<p class="local">Tanjore (Thanjavur) artwork, enquiry first — call or text <a href="tel:+19196028947">${PHONE}</a> or WhatsApp us to confirm availability, size and shipping before ordering. No returns; if your painting arrives damaged, please contact us the same day with photos.</p>`;
  if (isSoap(p)) return `<p class="local">Handmade fragrant soaps, enquiry first — call or text <a href="tel:+19196028947">${PHONE}</a> or WhatsApp us to choose your fragrances and confirm shipping. No returns; if your order arrives damaged, please contact us the same day with photos.</p>`;
  const rate = shippingRateFor(p);
  const shipping = isGarland(p)
    ? 'Shipping: Single garland $110 · Pair $150, FedEx overnight with ice across the USA, shipped Mon–Thu (Saturday delivery extra).'
    : rate === 80
      ? 'Shipping: Gajre $80, FedEx overnight with ice across the USA, shipped Mon–Thu (Saturday delivery extra).'
      : 'Shipping by FedEx overnight with ice across the USA, shipped Mon–Thu (Saturday delivery extra), confirmed on enquiry.';
  const length = isGarland(p) ? ' Standard length 5 ft, 4 ft on request.' : '';
  return `<p class="local">Handmade to order in Plainfield, IL — serving Naperville, Aurora, Bolingbrook, Joliet and Chicago, shipped overnight across the USA.${length} We send photos for your approval before dispatch.</p>
<p class="local">Enquiry first: please enquire at least 15 days before your event on this website. Need it sooner? Urgent 36-hour designs are available in our <a href="${SHOP}">online shop</a>. ${shipping} No returns on fresh flowers. Cancellations at least 1 week before your event receive a 50% refund; under 1 week cannot be accepted. If your flowers arrive damaged, please contact us the same day with photos. Call <a href="tel:+19196028947">(${PHONE.slice(0, 3)}) ${PHONE.slice(4)}</a>.</p>`;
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
<p class="links"><a href="/shipping-policy.html">Shipping Policy</a><a href="/return-policy.html">Return Policy</a></p>
<a class="btn" href="/?product=${esc(encodeURIComponent(rawName(p)))}#enquiry">Enquire</a>
</div>
</main>
${related.items.length ? `<section class="related"><h2>${esc(related.heading)}</h2><div class="rgrid">${related.items.map(r=>{const rs=slugOf(r),ri=imgSrc(r,rs);return `<a class="rcard" href="/products/${rs}.html">${ri?imgTag(ri, 480, `width="480" height="640" alt="${esc(altFor(r))}" loading="lazy"`):imgPlaceholder(displayName(r))}<div><span>${esc(normCat(r))}</span><h3>${esc(displayName(r))}</h3><p class="price">${esc(displayPrice(r))}</p></div></a>`;}).join('')}</div></section>` : ''}
<footer><a href="/catalog">Catalog</a><a href="${SHOP}">Shop Online</a><a href="/shipping-policy.html">Shipping Policy</a><a href="/return-policy.html">Return Policy</a><span>Enquiry first: call or text ${PHONE}</span></footer>
${FLOATING}</body>
</html>`;
}

function card(x) {
  const ri = imgSrc(x, slugOf(x));
  return `<a class="card" href="/products/${slugOf(x)}.html">${ri ? imgTag(ri, 480, `width="480" height="640" alt="${esc(altFor(x))}" loading="lazy"`) : imgPlaceholder(displayName(x))}<h2>${esc(displayName(x))}</h2><p class="price">${esc(displayPrice(x))}</p></a>`;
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
    ? `<div class="grid">${list.map(card).join('')}</div>`
    : '<p>No designs here yet — please enquire and we will help you choose.</p>';
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | BloomsbyVisaka</title><meta name="description" content="${esc(metaDesc)}"><link rel="canonical" href="${canonical}"><meta property="og:type" content="website"><meta property="og:site_name" content="BloomsbyVisaka"><meta property="og:title" content="${esc(title)} | BloomsbyVisaka"><meta property="og:description" content="${esc(metaDesc)}"><meta property="og:url" content="${canonical}">${absImg ? `<meta property="og:image" content="${esc(absImg)}">` : ''}<meta name="twitter:card" content="summary_large_image"><script type="application/ld+json">${itemList}</script>${FONTS}${GA}<style>${BASE_CSS}
header,main,footer{max-width:1100px}
.intro{max-width:760px;color:#4a423c}
.count{font-weight:600;color:#13286A}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:16px}
.card{background:#fff;border-radius:12px;overflow:hidden;text-decoration:none;color:inherit;box-shadow:0 10px 30px -18px rgba(19,40,106,.45);padding-bottom:.8rem}
.card img{width:100%;aspect-ratio:3/4;object-fit:cover;background:#F4F6FA}
.card h2{font-size:1.25rem;margin:.6rem .8rem .2rem}
.card .price{font-size:1rem;margin:.2rem .8rem}
</style></head><body>${BRAND_HEADER}<main><h1>${esc(title)}</h1><p class="intro">${esc(intro)}</p><p class="count">${items.length} design${items.length === 1 ? '' : 's'} · Enquiry first: call or text ${PHONE}</p>${sections ? sections.map(([cat, list]) => `<section><h2>${esc(cat)}</h2>${grid(list)}</section>`).join('') : grid(items)}</main><footer><a href="/catalog">Catalog</a><a href="${SHOP}">Shop Online</a><a href="/shipping-policy.html">Shipping Policy</a><a href="/return-policy.html">Return Policy</a><span>Handmade in Plainfield, IL · Enquiry first: ${PHONE}</span></footer>${FLOATING}</body></html>`;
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
    intro: 'Varmala and jaimala garlands for North Indian weddings, handmade fresh to order in Plainfield, IL — never imported, never kept in stock. Standard length 5 ft, 4 ft on request, with photos sent for your approval before dispatch. Please enquire at least 15 days before your event; shipping is Single $110 / Pair $150 by FedEx overnight with ice, Mon–Thu (Saturday delivery extra).',
    filter: x => garlandOnly(x) && !isTemple(x) && /north indian|varmala|jaimala/i.test(hay(x))
  },
  'wedding-garlands': {
    title: 'Fresh Indian Wedding Garlands',
    metaDesc: 'Fresh Indian wedding garlands handmade to order in Plainfield IL, shipped overnight across the USA. Enquiry first, 15 days before your wedding.',
    intro: 'Our wedding garland designs, each one handmade fresh to order in Plainfield, IL from real flowers — every design is different, so take your time choosing. Standard length 5 ft, 4 ft on request, and we send photos for your approval before dispatch. Enquiry first, at least 15 days before your wedding; Single $110 / Pair $150 shipping by FedEx overnight with ice, Mon–Thu.',
    filter: x => garlandOnly(x) && /wedding/i.test(normCat(x))
  },
  'wearable-florals': {
    title: 'Wearable Florals — Gajre Veni Corsage Bouquet',
    metaDesc: 'Fresh wearable florals handmade to order in Plainfield IL: Gajre hand bracelets, Gajra and veni hair florals, corsages, boutonnieres and bouquets, shipped across the USA.',
    intro: 'Fresh wearable florals handmade to order in Plainfield, IL: Gajre are hand bracelets, Gajra and veni are hair florals, alongside corsages, boutonnieres and bouquets. Matching veni, bracelet or Gajra can be made to your garland design — ask on enquiry. Please enquire at least 15 days before your event; Gajre shipping is $80 by FedEx overnight with ice, Mon–Thu (Saturday delivery extra).',
    filter: x => isWearableItem(x) && isFresh(x)
  },
  'temple-pooja-garlands': {
    title: 'Temple Pooja Garlands',
    metaDesc: 'Fresh temple and pooja garlands for deities and festivals, handmade to order in Plainfield IL and shipped overnight across the USA. Enquiry first.',
    intro: 'Fresh garlands for temple, pooja and festival offerings, handmade to order in Plainfield, IL and priced by length where shown. Tell us the deity, size and date on enquiry and we will confirm flowers, price and shipping. Please enquire at least 15 days before you need them; they travel FedEx overnight with ice, shipped Mon–Thu.',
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
    intro: 'Fresh Indian wedding garlands for couples anywhere in the USA: varmala, jaimala and maalai designs handmade to order in Plainfield, IL from real flowers, never imported and never kept in stock. Standard length 5 ft, 4 ft on request, with photos for your approval before dispatch. Enquire at least 15 days before your wedding; Single $110 / Pair $150 by FedEx overnight with ice, Mon–Thu (Saturday delivery extra).',
    filter: weddingGarland
  },
  'wedding-maalai': {
    title: 'Custom Wedding Maalai USA — Fresh Flower Maalai Handmade to Order',
    metaDesc: 'Custom fresh flower wedding maalai handmade to order in Plainfield IL, shipped overnight across the USA. Enquiry first, 15 days before your wedding.',
    intro: 'Wedding maalai made fresh to order in Plainfield, IL — traditional South Indian maalai designs in roses, carnations, mums and baby\'s breath, each one strung by hand for your muhurtham. Standard length 5 ft, 4 ft on request, photos sent for approval before dispatch. Please enquire at least 15 days before your wedding; Single $110 / Pair $150 shipping by FedEx overnight with ice, Mon–Thu.',
    // Narrow to maalai-named designs; fall back to all wedding garlands
    // (maalai first) if too few are named that way in the data.
    filter: x => weddingGarland(x) && /maalai|malai|\bmala\b/i.test(hay(x)),
    fallback: weddingGarland,
    sort: (a, b) => (/maalai|malai|\bmala\b/i.test(hay(b)) - /maalai|malai|\bmala\b/i.test(hay(a)))
  },
  'wedding-garlands-shipping-usa': {
    title: 'Wedding Garlands Shipping USA — Overnight Fresh Garland Delivery',
    metaDesc: 'How fresh wedding garlands ship across the USA: FedEx overnight with ice, Mon–Thu, Single $110 / Pair $150. Handmade in Plainfield IL, enquiry first 15 days ahead.',
    intro: 'Fresh garlands can travel: every design below is handmade in Plainfield, IL, packed with ice and shipped FedEx overnight anywhere in the USA, Mon–Thu (Saturday delivery extra). Shipping is Single $110 / Pair $150, and we send photos for your approval before dispatch. This website is enquiry-first with a 15-day preorder lead — urgent 36-hour designs are in our online shop.',
    filter: weddingGarland,
    sort: (a, b) => (new Date(b.updatedAt || b.createdAt || 0) - new Date(a.updatedAt || a.createdAt || 0))
  }
};

function notFoundPage() {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page Not Found | BloomsbyVisaka</title><meta name="robots" content="noindex">${FONTS}<style>${BASE_CSS}
main{text-align:left}.actions{display:flex;flex-wrap:wrap;gap:1rem;margin-top:1.5rem}
.btn.secondary{background:#13286A}.btn.wa{background:#25D366}
</style></head><body>${BRAND_HEADER}<main><h1>We could not find that page</h1><p>The design or page you are looking for may have moved. Browse the catalog of fresh handmade garlands, or message us — we are happy to help you choose.</p><div class="actions"><a class="btn" href="/catalog">Browse the Catalog</a><a class="btn secondary" href="/">Home</a><a class="btn wa" href="https://wa.me/19196028947">WhatsApp ${PHONE}</a></div><p>Enquiry first: call or text <a href="tel:+19196028947">${PHONE}</a>. Handmade in Plainfield, IL, shipped overnight across the USA.</p></main><footer><a href="/wedding-garlands">Wedding Garlands</a><a href="/wearable-florals">Wearable Florals</a><a href="${SHOP}">Shop Online</a><a href="/shipping-policy.html">Shipping Policy</a><a href="/return-policy.html">Return Policy</a></footer>${FLOATING}</body></html>`;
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
        intro: 'Every design below is handmade fresh to order in Plainfield, IL — garlands are never kept in stock and never imported. Enquiry first, at least 15 days before your event on this website (urgent 36-hour designs are in our online shop). Single garland shipping $110 / Pair $150 / Gajre $80, FedEx overnight with ice, Mon–Thu.',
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
