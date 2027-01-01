const { MongoClient, ObjectId } = require('mongodb');

const MONGO_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'bloomsbyvisaka';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'changeme';

let cachedClient = null;

async function getDb() {
  if (cachedClient) {
    try {
      await cachedClient.db('admin').command({ ping: 1 });
      return cachedClient.db(DB_NAME);
    } catch (err) {
      cachedClient = null;
    }
  }
  cachedClient = new MongoClient(MONGO_URI);
  await cachedClient.connect();
  return cachedClient.db(DB_NAME);
}

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Content-Type': 'application/json'
  };
}

// Must match slugOf() in index.html / product.js
const slugify = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
const slugOf = p => slugify(p.slug || p.name || p.title) || String(p._id);
// Strip base64 image data from a public product: point the homepage at the
// image route instead of shipping the whole photo inside the JSON payload.
function publicProduct(p) {
  const slug = slugOf(p);
  const out = { ...p };
  let hasBase64 = false;
  for (const field of ['img', 'image', 'imageUrl']) {
    if (typeof out[field] === 'string' && out[field].startsWith('data:')) {
      hasBase64 = true;
      delete out[field];
    }
  }
  if (hasBase64 && !out.img && !out.image && !out.imageUrl) out.img = `/product-image/${slug}`;
  return out;
}

function unauthorized() {
  return { statusCode: 401, headers: corsHeaders(), body: JSON.stringify({ error: 'Unauthorized' }) };
}

function checkAuth(event) {
  const auth = event.headers['authorization'] || event.headers['Authorization'] || '';
  const token = auth.replace('Bearer ', '');
  return token === ADMIN_PASSWORD;
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers: corsHeaders(), body: '' };
  }

  const path = event.path.replace('/.netlify/functions/api', '').replace('/api', '');
  const method = event.httpMethod;

  try {
    const db = await getDb();

    // ─── PUBLIC ROUTES ───────────────────────────────────────────────────────

    // PUBLIC: Get published products. Project only the fields the homepage
    // uses (normalizeProduct in index.html) and never send base64 image
    // data in the list payload — photos load from /product-image/<slug>.
    // Admin routes below still return full documents.
    if (path === '/products' && method === 'GET') {
      const status = event.queryStringParameters?.status;
      const query = status ? { status } : { status: 'published' };
      const products = await db.collection('products').find(query)
        .sort({ sortOrder: 1, createdAt: -1 })
        .project({ name: 1, title: 1, slug: 1, category: 1, wearableType: 1, type: 1,
          flowers: 1, material: 1, desc: 1, description: 1, price: 1,
          img: 1, image: 1, imageUrl: 1 })
        .toArray();
      // Our Mission is not a product; the homepage already filters it, and
      // it stays out of the enquiry/review selects this way too.
      const visible = products
        .filter(p => slugOf(p) !== 'our-mission' &&
          String(p.name || p.title || '').trim().toLowerCase() !== 'our mission')
        .map(publicProduct);
      return { statusCode: 200, headers: corsHeaders(), body: JSON.stringify(visible) };
    }

    // PUBLIC: Submit enquiry
    if (path === '/enquiries' && method === 'POST') {
      const body = JSON.parse(event.body);
      const enquiry = { ...body, status: 'new', createdAt: new Date() };
      await db.collection('enquiries').insertOne(enquiry);
      return { statusCode: 201, headers: corsHeaders(), body: JSON.stringify({ success: true }) };
    }

    // PUBLIC: Submit a review (goes into pending queue — admin must approve)
    if (path === '/reviews' && method === 'POST') {
      const body = JSON.parse(event.body);
      if (!body.customerName || !body.reviewText || !body.rating) {
        return { statusCode: 400, headers: corsHeaders(), body: JSON.stringify({ error: 'Name, rating and review text are required.' }) };
      }
      const review = {
        customerName: String(body.customerName).trim().substring(0, 100),
        rating: Math.min(5, Math.max(1, parseInt(body.rating) || 5)),
        reviewText: String(body.reviewText).trim().substring(0, 1000),
        productName: String(body.productName || '').trim().substring(0, 200),
        approved: false,
        createdAt: new Date()
      };
      await db.collection('reviews').insertOne(review);
      return { statusCode: 201, headers: corsHeaders(), body: JSON.stringify({ success: true }) };
    }

    // PUBLIC: Get approved reviews (optionally filter by productName)
    if (path === '/reviews' && method === 'GET') {
      const productName = event.queryStringParameters?.productName;
      const query = { approved: true };
      if (productName) query.productName = productName;
      const reviews = await db.collection('reviews').find(query).sort({ createdAt: -1 }).toArray();
      return { statusCode: 200, headers: corsHeaders(), body: JSON.stringify(reviews) };
    }

    // ─── ADMIN ROUTES (all require auth) ─────────────────────────────────────

    if (!checkAuth(event)) return unauthorized();

    // ADMIN: Get all products
    if (path === '/admin/products' && method === 'GET') {
      const products = await db.collection('products').find({}).sort({ sortOrder: 1, createdAt: -1 }).toArray();
      return { statusCode: 200, headers: corsHeaders(), body: JSON.stringify(products) };
    }

    // ADMIN: Create product
    if (path === '/admin/products' && method === 'POST') {
      const body = JSON.parse(event.body);
      const product = { ...body, createdAt: new Date(), updatedAt: new Date(), sortOrder: body.sortOrder || 0 };
      const result = await db.collection('products').insertOne(product);
      return { statusCode: 201, headers: corsHeaders(), body: JSON.stringify({ _id: result.insertedId, ...product }) };
    }

    // ADMIN: Update product
    if (path.startsWith('/admin/products/') && method === 'PUT') {
      const id = path.split('/').pop();
      const body = JSON.parse(event.body);
      delete body._id;
      body.updatedAt = new Date();
      await db.collection('products').updateOne({ _id: new ObjectId(id) }, { $set: body });
      return { statusCode: 200, headers: corsHeaders(), body: JSON.stringify({ success: true }) };
    }

    // ADMIN: Delete product
    if (path.startsWith('/admin/products/') && method === 'DELETE') {
      const id = path.split('/').pop();
      await db.collection('products').deleteOne({ _id: new ObjectId(id) });
      return { statusCode: 200, headers: corsHeaders(), body: JSON.stringify({ success: true }) };
    }

    // ADMIN: Get enquiries
    if (path === '/admin/enquiries' && method === 'GET') {
      const enquiries = await db.collection('enquiries').find({}).sort({ createdAt: -1 }).toArray();
      return { statusCode: 200, headers: corsHeaders(), body: JSON.stringify(enquiries) };
    }

    // ADMIN: Update enquiry status
    if (path.startsWith('/admin/enquiries/') && method === 'PUT') {
      const id = path.split('/').pop();
      const body = JSON.parse(event.body);
      await db.collection('enquiries').updateOne({ _id: new ObjectId(id) }, { $set: body });
      return { statusCode: 200, headers: corsHeaders(), body: JSON.stringify({ success: true }) };
    }

    // ADMIN: Get all reviews (pending + approved)
    if (path === '/admin/reviews' && method === 'GET') {
      const reviews = await db.collection('reviews').find({}).sort({ approved: 1, createdAt: -1 }).toArray();
      return { statusCode: 200, headers: corsHeaders(), body: JSON.stringify(reviews) };
    }

    // ADMIN: Approve a review
    if (path.startsWith('/admin/reviews/') && path.endsWith('/approve') && method === 'PUT') {
      const parts = path.split('/');
      const id = parts[3]; // /admin/reviews/:id/approve
      await db.collection('reviews').updateOne({ _id: new ObjectId(id) }, { $set: { approved: true } });
      return { statusCode: 200, headers: corsHeaders(), body: JSON.stringify({ success: true }) };
    }

    // ADMIN: Delete/reject a review
    if (path.startsWith('/admin/reviews/') && !path.endsWith('/approve') && method === 'DELETE') {
      const id = path.split('/').pop();
      await db.collection('reviews').deleteOne({ _id: new ObjectId(id) });
      return { statusCode: 200, headers: corsHeaders(), body: JSON.stringify({ success: true }) };
    }

    // ADMIN: Dashboard stats
    if (path === '/admin/stats' && method === 'GET') {
      const [published, drafts, total, newEnquiries, pendingReviews] = await Promise.all([
        db.collection('products').countDocuments({ status: 'published' }),
        db.collection('products').countDocuments({ status: 'draft' }),
        db.collection('products').countDocuments(),
        db.collection('enquiries').countDocuments({ status: 'new' }),
        db.collection('reviews').countDocuments({ approved: false })
      ]);
      return { statusCode: 200, headers: corsHeaders(), body: JSON.stringify({ published, drafts, total, newEnquiries, pendingReviews }) };
    }

    return { statusCode: 404, headers: corsHeaders(), body: JSON.stringify({ error: 'Not found' }) };

  } catch (err) {
    console.error(err);
    return { statusCode: 500, headers: corsHeaders(), body: JSON.stringify({ error: err.message }) };
  }
};
