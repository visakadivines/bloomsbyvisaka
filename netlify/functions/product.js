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

function reply(statusCode, type, body, extra = {}) {
  const cache = statusCode === 200 ? { 'Netlify-CDN-Cache-Control': 'public, s-maxage=300' } : {};
  return { statusCode, headers: { 'Content-Type': type, 'Cache-Control': 'public, max-age=0, must-revalidate', ...cache }, body, ...extra };
}

function page(p, slug) {
  const name = p.name || p.title || 'Garland';
  const flowers = p.flowers || p.material || '';
  const desc = p.desc || p.description || '';
  const img = p.img || p.image || p.imageUrl || '';
  const url = `${SITE}/products/${slug}.html`;
  const src = img.startsWith('data:') ? `/product-image/${slug}` : (img && !/^(https?:|\/)/.test(img) ? '/' + img : img);
  const absImg = src && (src.startsWith('http') ? src : SITE + src);
  const title = p.seoTitle || p.metaTitle || `${name} | Blooms by Visaka`;
  const meta = p.seoDescription || p.metaDescription || desc.slice(0, 155) || `${name}: handcrafted to order, shipped across the USA.`;
  // Google needs a numeric price: use the leading amount, but skip ranges and "From $45"
  const price = /^\s*\$\s?(\d[\d,]*(\.\d{2})?)(?![\d,.])(?!\s*(-|–|—\s*\$|to\b|\+))/.exec(p.price || '');
  const ld = price && JSON.stringify({
    '@context': 'https://schema.org', '@type': 'Product', name, description: desc || meta,
    image: absImg || undefined, brand: { '@type': 'Brand', name: 'Blooms by Visaka' },
    offers: { '@type': 'Offer', url, priceCurrency: 'USD', price: price[1].replace(/,/g, ''), availability: 'https://schema.org/MadeToOrder' }
  }).replace(/</g, '\\u003c');

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(meta)}">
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
.btn{display:inline-block;background:#C8202E;color:#fff;padding:.8rem 1.8rem;border-radius:999px;text-decoration:none;font-weight:600}
</style>
</head>
<body>
<header><a class="brand" href="/">Blooms by Visaka</a></header>
<main>
${src ? `<div><img src="${esc(src)}" alt="${esc(name + (flowers ? ', ' + flowers : ''))}"></div>` : ''}
<div>
<a href="/#collection">All products</a>
<h1>${esc(name)}</h1>
<p>${esc(flowers)}</p>
<p class="price">${esc(p.price)}</p>
<p class="desc">${esc(desc)}</p>
<a class="btn" href="/?product=${esc(encodeURIComponent(name))}#enquiry">Enquire</a>
</div>
</main>
</body>
</html>`;
}

exports.handler = async (event) => {
  try {
    const products = (await getDb()).collection('products');
    const list = await products.find({ status: 'published' })
      .project({ name: 1, title: 1, slug: 1, updatedAt: 1 }).toArray();

    if (/sitemap/.test(event.path)) {
      const urls = [`${SITE}/`, `${SITE}/return-policy`].map(u => `<url><loc>${u}</loc></url>`)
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
    return reply(200, 'text/html; charset=utf-8', page(p, slug));
  } catch (err) {
    console.error(err);
    return reply(500, 'text/plain', 'Something went wrong. Please try again.');
  }
};
