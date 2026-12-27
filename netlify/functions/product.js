// Product pages, product photos and sitemap, built from MongoDB on request.
const { MongoClient, ObjectId } = require('mongodb');

const SITE = 'https://bloomsbyvisaka.com';
let client = null;

async function getDb() {
  if (client) {
    try { await client.db('admin').command({ ping: 1 }); }
    catch (e) { client = null; }
  }
  if (!client) {
    const c = new MongoClient(process.env.MONGODB_URI);
    await c.connect();
    client = c;
  }
  return client.db(process.env.MONGODB_DB || 'bloomsbyvisaka');
}

// Must match slugOf() in index.html
const slugify = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const slugOf = p => slugify(p.slug || p.name || p.title) || String(p._id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const WEARABLE_OLD = { 'Gajra/Gajre/Bracelet':'Floral Bracelets', 'Corsages':'Corsage', 'Boutonnieres':'Boutonniere', 'Bridal Bouquets':'Bouquets', 'Floral Jewellery':'' };
const normCat = p => (p.category in WEARABLE_OLD || p.category === 'Wearable Florals') ? 'Wearable Florals' : (p.category || 'Other');
const imgSrc = (p, slug) => {
  const img = p.img || p.image || p.imageUrl || '';
  if (img.startsWith('data:') || (p.hasImg && !img)) return `/product-image/${slug}`;
  return img && !/^(https?:|\/)/.test(img) ? '/' + img : img;
};
const thumb = (src,w=480) => !src || src.startsWith('/.netlify/images') || src.startsWith('data:') ? src : `/.netlify/images?url=${encodeURIComponent(src)}&w=${w}&q=70&fm=webp`;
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
  const scored = all.filter(p => slugOf(p) !== curSlug).map(p => {
    const h = hay(p);
    let score = matched.filter(k => KEYWORDS.find(([x])=>x===k)[1].test(h)).length * 10;
    if (normCat(p) === curCat) score += 5;
    if (current.wearableType && p.wearableType === current.wearableType) score += 8;
    return { p, score, when: new Date(p.updatedAt || p.createdAt || 0).getTime() || 0 };
  }).sort((a,b) => b.score - a.score || b.when - a.when);
  const picked = scored.filter(x => x.score > 0).slice(0,6).map(x=>x.p);
  if (picked.length < 4) for (const x of scored) { if (picked.length>=6) break; if (!picked.includes(x.p)) picked.push(x.p); }
  const top = matched.find(k => picked.some(p => KEYWORDS.find(([x])=>x===k)[1].test(hay(p))));
  return { items: picked, heading: top ? `More ${top} garlands` : 'You may also like' };
}

function reply(statusCode, type, body, extra = {}) {
  const cache = statusCode === 200 ? { 'Netlify-CDN-Cache-Control': 'public, s-maxage=300' } : {};
  return { statusCode, headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=0, must-revalidate', ...cache }, body, ...extra };
}

function page(p, slug, related = { items: [], heading: 'You may also like' }) {
  const name = p.name || p.title || 'Garland';
  const flowers = p.flowers || p.material || '';
  const desc = p.desc || p.description || '';
  const img = p.img || p.image || p.imageUrl || '';
  const url = `${SITE}/products/${slug}.html`;
  const src = imgSrc(p, slug);
  const absImg = src && (src.startsWith('http') ? src : SITE + src);
  const title = p.seoTitle || p.metaTitle || `${name} | BloomsbyVisaka`;
  let meta = p.seoDescription || p.metaDescription || desc.slice(0, 155).replace(/\s+\S*$/,'') || `${name}: handcrafted to order, shipped across the USA.`;
  // Google needs a numeric price: use the leading amount, but skip ranges and "From $45"
  const price = /\$\s?(\d[\d,]*(\.\d{2})?)(?![\d,.])(?!\s*(-|–|—\s*\$|to\b|\+))/.exec(p.price || '');
  const ld = price && JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Product', name, description: desc || meta,
    image: absImg || undefined, brand: { '@type': 'Brand', name: 'BloomsbyVisaka' }, category: normCat(p), areaServed: ['Plainfield','Naperville','Aurora','Bolingbrook','Joliet','Chicago'].map(name=>({'@type':'City',name})).concat([{'@type':'Country',name:'United States'}]),
    offers: { '@type': 'Offer', url, priceCurrency: 'USD', price: price[1].replace(/,/g, ''), availability: 'https://schema.org/PreOrder', shippingDetails: { '@type': 'OfferShippingDetails', shippingDestination: { '@type': 'DefinedRegion', addressCountry: 'US' }, deliveryTime: { '@type': 'ShippingDeliveryTime', handlingTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 3, unitCode: 'DAY' }, transitTime: { '@type': 'QuantitativeValue', minValue: 1, maxValue: 1, unitCode: 'DAY' } } }, hasMerchantReturnPolicy: { '@type': 'MerchantReturnPolicy', applicableCountry: 'US', returnPolicyCategory: 'https://schema.org/MerchantReturnNotPermitted' } }
  }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(meta)}">
<meta name="keywords" content="${esc([p.metaKeywords,p.seoKeywords,'Indian wedding garland Naperville','varmala Aurora','jaimala Bolingbrook','fresh flower garlands Chicago','Plainfield IL garlands','fresh flower garlands for indian weddings in usa'].filter(Boolean).join(', '))}">
<link rel="canonical" href="${url}">
<meta property="og:type" content="product">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(meta)}">
<meta property="og:url" content="${url}">
${absImg ? `<meta property="og:image" content="${esc(absImg)}">` : ''}
${ld ? `<script type="application/ld+json">${ld}</script>` : ''}
<link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600;700&family=Poppins:wght@300;400;600&display=swap" rel="stylesheet">
<style>
body{margin:0;background:#F4F6FA;color:#23262E;font:300 1rem/1.7 Poppins,sans-serif}
header,main{max-width:1000px;margin:auto;padding:1.2rem}
a{color:#1B3A8F}
.brand{font:700 1.6rem 'Cormorant Garamond',serif;text-decoration:none}
main{display:flex;flex-wrap:wrap;gap:2.5rem}
main>*{flex:1 1 320px;min-width:0}
img{width:100%;border-radius:12px}
h1{font:700 2.4rem/1.15 'Cormorant Garamond',serif;color:#13286A;margin:.2rem 0}
.price{font-size:1.2rem;font-weight:600;color:#C8202E}
.desc{white-space:pre-line}
.local{color:#4a423c}.links a{margin-right:1rem}
.related{max-width:1000px;margin:auto;padding:0 1.2rem 3rem}.related h2{font:700 2rem 'Cormorant Garamond',serif;color:#13286A}
.rgrid{display:grid;grid-template-columns:repeat(2,1fr);gap:1rem}@media(min-width:760px){.rgrid{grid-template-columns:repeat(3,1fr)}}
.rcard{background:#fff;border-radius:12px;overflow:hidden;text-decoration:none;color:inherit;box-shadow:0 10px 30px -18px rgba(19,40,106,.45)}
.rcard img{aspect-ratio:3/4;object-fit:cover}.rcard div{padding:.8rem}.rcard h3{margin:.2rem 0;font:700 1.25rem/1.15 'Cormorant Garamond',serif;color:#13286A}.rcard .price{font-size:1rem}
.btn{display:inline-block;background:#C8202E;color:#fff;padding:.8rem 1.8rem;border-radius:999px;text-decoration:none;font-weight:600}
</style>
<script async src="https://www.googletagmanager.com/gtag/js?id=G-LR6Z43N367"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-LR6Z43N367');</script><script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-THDN6KP6');</script></head>
<body>
<header><a class="brand" href="/">bloomsby<span style="color:#C8202E">Visaka</span></a></header>
<main>
${src ? `<div><img src="${esc(thumb(src,900))}" fetchpriority="high" decoding="async" onerror="this.style.display='none'" alt="${esc(name + (flowers ? ', ' + flowers : '') + ' — BloomsbyVisaka fresh handmade in Plainfield IL, shipped across USA')}"></div>` : ''}
<div>
<a href="/#collection">All products</a>
<h1>${esc(name)}</h1>
<p>${esc(flowers)}</p>
<p class="price">${esc(p.price)}</p>
<p class="desc">${esc(desc)}</p>
<p class="local">Handmade to order in Plainfield, IL — serving Naperville, Aurora, Bolingbrook, Joliet and Chicago, shipped overnight across the USA. Enquiry first, call <a href="tel:+19196028947">(919) 602-8947</a>.</p>
<p class="links"><a href="/shipping-policy.html">Shipping Policy</a><a href="/return-policy.html">Return Policy</a></p>
<a class="btn" href="/?product=${esc(encodeURIComponent(name))}#enquiry">Enquire</a>
</div>
</main>
${related.items.length ? `<section class="related"><h2>${esc(related.heading)}</h2><div class="rgrid">${related.items.map(r=>{const rs=slugOf(r),rn=r.name||r.title||'Garland',ri=imgSrc(r,rs);return `<a class="rcard" href="/products/${rs}.html">${ri?`<img src="${esc(thumb(ri))}" onerror="this.style.display='none'" alt="${esc(rn + ' — BloomsbyVisaka fresh handmade garland, shipped across USA')}" loading="lazy">`:''}<div><span>${esc(normCat(r))}</span><h3>${esc(rn)}</h3><p class="price">${esc(r.price||'')}</p></div></a>`;}).join('')}</div></section>` : ''}
<div style="position:fixed;right:14px;bottom:14px;z-index:9999;display:flex;gap:8px"><a href="sms:+19196028947" style="background:#13286A;color:#fff;padding:10px 14px;border-radius:999px;text-decoration:none;font:600 14px Poppins,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25)">💬 Text</a><a href="https://wa.me/19196028947" style="background:#25D366;color:#fff;padding:10px 14px;border-radius:999px;text-decoration:none;font:600 14px Poppins,sans-serif;display:flex;align-items:center;gap:6px;box-shadow:0 8px 24px rgba(0,0,0,.25)"><svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.2 14.2c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.4-.7-2.9-1.2-4.7-4.1-4.9-4.3-.1-.2-1.1-1.5-1.1-2.9s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .6l-.4.6-.4.5c-.1.1-.3.3-.1.6.2.3.8 1.4 1.8 2.2 1.2 1.1 2.3 1.5 2.6 1.6.3.1.5.1.7-.1l1-1.2c.2-.3.4-.2.7-.1l2.1 1c.3.2.5.3.6.4 0 .1 0 .7-.2 1.3z"/></svg>WhatsApp</a></div></body>
</html>`;
}

exports.handler = async (event) => {
  try {
    const products = (await getDb()).collection('products');
    const list = await products.aggregate([
      { $match: { status: 'published' } },
      { $project: { name:1, title:1, slug:1, updatedAt:1, createdAt:1, category:1, wearableType:1,
          flowers:1, material:1, metaKeywords:1, seoKeywords:1, price:1,
          image: { $cond: [{ $regexMatch: { input: { $ifNull: ['$img',''] }, regex: '^data:' } }, '', '$img'] },
          hasImg: { $cond: [{ $gt: [{ $strLenCP: { $ifNull: ['$img',''] } }, 0] }, true, false] } } }
    ]).toArray();
    const seenSlug=new Set(); const deduped=list.filter(x=>{const s=slugOf(x); if(seenSlug.has(s))return false; seenSlug.add(s); return true;}); list.length=0; list.push(...deduped);



    const CATS={'north-indian-garlands':['North Indian Garlands in USA',x=>/north indian|varmala|jaimala/i.test(hay(x))],'wedding-garlands':['Fresh Indian Wedding Garlands',x=>/wedding/i.test(normCat(x))],'wearable-florals':['Wearable Florals — Gajre Veni Corsage Bouquet',x=>normCat(x)==='Wearable Florals'],'temple-pooja-garlands':['Temple Pooja Garlands',x=>/temple|pooja/i.test(hay(x)+normCat(x))],'tanjore-paintings':['Tanjore Art — Thanjavur Paintings',x=>normCat(x)==='Tanjore Art'],'fragrant-soaps':['Handmade Fragrant Soaps',x=>normCat(x)==='Fragrant Soaps'],'indian-wedding-garlands-usa':['Indian Wedding Garlands USA — Fresh Varmala Jaimala Maalai Shipped Nationwide',x=>/wedding|varmala|jaimala|maalai/i.test(hay(x)+normCat(x))],'wedding-maalai':['Custom Wedding Maalai USA — Fresh Flower Maalai Handmade to Order',x=>/maalai|varmala|jaimala|wedding/i.test(hay(x)+normCat(x))],'wedding-garlands-shipping-usa':['Wedding Garlands Shipping USA — Overnight Fresh Garland Delivery',x=>/wedding|varmala|jaimala/i.test(hay(x)+normCat(x))]};
    const catSlug=event.path.split('/').filter(Boolean).pop();
    if (CATS[catSlug]) {
      const [title,fn]=CATS[catSlug]; const items=list.filter(fn);
      return reply(200,'text/html; charset=utf-8',`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} | BloomsbyVisaka</title><meta name="description" content="${esc(title)} handmade to order in Plainfield IL, shipped across USA. Enquiry first call 919-602-8947."><link rel="canonical" href="${SITE}/${catSlug}"><meta property="og:type" content="website"><meta property="og:site_name" content="BloomsbyVisaka"><meta property="og:title" content="${esc(title)} | BloomsbyVisaka"><meta property="og:description" content="${esc(title)} handmade to order in Plainfield IL, shipped overnight across USA. Enquiry first."><meta property="og:url" content="${SITE}/${catSlug}"><meta name="twitter:card" content="summary_large_image"><script async src="https://www.googletagmanager.com/gtag/js?id=G-LR6Z43N367"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-LR6Z43N367');</script><script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-THDN6KP6');</script><style>body{font-family:Poppins,Arial,sans-serif;margin:0;background:#fff8f3;color:#2b1a12}header,main{max-width:1100px;margin:auto;padding:20px}a{color:#7a1f2b}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:16px}.card{background:#fff;border:1px solid #ead9ce;border-radius:16px;padding:10px;text-decoration:none}.card img{width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:12px;background:#f3e2d8}.price{font-weight:700}</style></head><body><header><a href="/">bloomsbyVisaka</a> <a href="/catalog">Catalog</a></header><main> <h1>${esc(title)}</h1><p>Handmade Plainfield IL, ships USA, enquiry first.</p><div class="grid">${items.map(x=>{const ri=imgSrc(x,slugOf(x));return `<a class="card" href="/products/${slugOf(x)}.html">${ri?`<img src="${esc(thumb(ri))}" alt="${esc(x.name||'Garland')} — BloomsbyVisaka" loading="lazy" width="480" height="640">`:''}<h2>${esc(x.name||x.title||'Product')}</h2><p class="price">${esc(x.price||'')}</p></a>`;}).join('')}</div></main><div style="position:fixed;right:14px;bottom:14px;z-index:9999;display:flex;gap:8px"><a href="sms:+19196028947" style="background:#13286A;color:#fff;padding:10px 14px;border-radius:999px;text-decoration:none;font:600 14px Poppins,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25)">💬 Text</a><a href="https://wa.me/19196028947" style="background:#25D366;color:#fff;padding:10px 14px;border-radius:999px;text-decoration:none;font:600 14px Poppins,sans-serif;display:flex;align-items:center;gap:6px;box-shadow:0 8px 24px rgba(0,0,0,.25)"><svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.2 14.2c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.4-.7-2.9-1.2-4.7-4.1-4.9-4.3-.1-.2-1.1-1.5-1.1-2.9s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .6l-.4.6-.4.5c-.1.1-.3.3-.1.6.2.3.8 1.4 1.8 2.2 1.2 1.1 2.3 1.5 2.6 1.6.3.1.5.1.7-.1l1-1.2c.2-.3.4-.2.7-.1l2.1 1c.3.2.5.3.6.4 0 .1 0 .7-.2 1.3z"/></svg>WhatsApp</a></div></body></html>`);
    }

    if (/catalog/.test(event.path)) {
      const byCat={}; list.forEach(x=>{(byCat[normCat(x)] ||= []).push(x)});
      const sections=Object.entries(byCat).sort((a,b)=>(a[0]==='Fragrant Soaps')-(b[0]==='Fragrant Soaps')).map(([cat,items])=>`<section><h2>${esc(cat)}</h2><div class="grid">${items.map(x=>{const ri=imgSrc(x,slugOf(x));return `<a class="card" href="/products/${slugOf(x)}.html">${ri?`<img src="${esc(thumb(ri))}" alt="${esc(x.name||'Garland')} — BloomsbyVisaka" loading="lazy" width="480" height="640">`:''}<h3>${esc(x.name||x.title||'Product')}</h3><p class="price">${esc(x.price||'')}</p></a>`;}).join('')}</div></section>`).join('');
      return reply(200,'text/html; charset=utf-8',`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fresh Flower Garlands Catalog | Indian Flowers in USA — BloomsbyVisaka</title><meta name="description" content="Fresh flower garlands for Indian weddings in USA, North Indian varmala jaimala, wearable florals, temple garlands and soaps. Handmade Plainfield IL, shipped across USA, enquiry first."><link rel="canonical" href="${SITE}/catalog"><meta property="og:type" content="website"><meta property="og:site_name" content="BloomsbyVisaka"><meta property="og:title" content="Fresh Flower Garlands Catalog | BloomsbyVisaka"><meta property="og:description" content="Fresh handmade garlands shipped across USA. Enquiry first."><meta property="og:url" content="${SITE}/catalog"><meta name="twitter:card" content="summary_large_image"><script async src="https://www.googletagmanager.com/gtag/js?id=G-LR6Z43N367"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','G-LR6Z43N367');</script><script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer','GTM-THDN6KP6');</script><style>body{font-family:Poppins,Arial,sans-serif;margin:0;background:#fff8f3;color:#2b1a12}header,main{max-width:1100px;margin:auto;padding:20px}a{color:#7a1f2b}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:16px}.card{background:#fff;border:1px solid #ead9ce;border-radius:16px;padding:10px;text-decoration:none}.card img{width:100%;aspect-ratio:3/4;object-fit:cover;border-radius:12px;background:#f3e2d8}.price{font-weight:700}</style></head><body><header><a href="/">bloomsbyVisaka</a></header><main><h1>Fresh Flower Garlands for Indian Weddings in USA</h1><p>Handmade to order in Plainfield, IL, shipped overnight across the USA. Enquiry first: call 919-602-8947.</p>${sections}</main><div style="position:fixed;right:14px;bottom:14px;z-index:9999;display:flex;gap:8px"><a href="sms:+19196028947" style="background:#13286A;color:#fff;padding:10px 14px;border-radius:999px;text-decoration:none;font:600 14px Poppins,sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.25)">💬 Text</a><a href="https://wa.me/19196028947" style="background:#25D366;color:#fff;padding:10px 14px;border-radius:999px;text-decoration:none;font:600 14px Poppins,sans-serif;display:flex;align-items:center;gap:6px;box-shadow:0 8px 24px rgba(0,0,0,.25)"><svg width="18" height="18" viewBox="0 0 24 24" fill="#fff" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.2 14.2c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.4-.7-2.9-1.2-4.7-4.1-4.9-4.3-.1-.2-1.1-1.5-1.1-2.9s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.9 2.1c.1.2.1.4 0 .6l-.4.6-.4.5c-.1.1-.3.3-.1.6.2.3.8 1.4 1.8 2.2 1.2 1.1 2.3 1.5 2.6 1.6.3.1.5.1.7-.1l1-1.2c.2-.3.4-.2.7-.1l2.1 1c.3.2.5.3.6.4 0 .1 0 .7-.2 1.3z"/></svg>WhatsApp</a></div></body></html>`);
    }

    if (/sitemap/.test(event.path)) {
      const urls = [`${SITE}/`, `${SITE}/catalog`, `${SITE}/north-indian-garlands`, `${SITE}/wedding-garlands`, `${SITE}/wearable-florals`, `${SITE}/temple-pooja-garlands`, `${SITE}/tanjore-paintings`, `${SITE}/fragrant-soaps`, `${SITE}/indian-wedding-garlands-usa`, `${SITE}/wedding-maalai`, `${SITE}/wedding-garlands-shipping-usa`, `${SITE}/return-policy`, `${SITE}/shipping-policy`].map(u => `<url><loc>${u}</loc></url>`)
        .concat(list.map(p => `<url><loc>${SITE}/products/${slugOf(p)}.html</loc>${p.updatedAt ? `<lastmod>${new Date(p.updatedAt).toISOString().slice(0, 10)}</lastmod>` : ''}</url>`));
      return reply(200, 'application/xml', `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`);
    }

    const slug = event.path.split('/').filter(Boolean).pop().replace(/\.html$/, '');
    const hit = list.find(p => slugOf(p) === slug);
    if (!hit) return reply(404, 'text/html', '<p>This product is not available. <a href="/">See all products</a></p>');
    const p = await products.findOne({ _id: new ObjectId(hit._id) });

    if (/product-image|\/image\//.test(event.path)) {
      const m = /^data:([^;]+);base64,(.+)$/s.exec(p.img || p.image || p.imageUrl || '');
      if (!m) return reply(404, 'text/plain', 'No image');
      return reply(200, m[1], m[2], { isBase64Encoded: true });
    }
    return reply(200, 'text/html; charset=utf-8', page(p, slug, relatedFor(p, list)));
  } catch (err) {
    console.error(err);
    return reply(500, 'text/plain', 'Something went wrong. Please try again.');
  }
};

exports.page = page;
exports.relatedFor = relatedFor;
exports.slugOf = slugOf;
