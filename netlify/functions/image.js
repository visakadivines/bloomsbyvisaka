// Serves Admin-uploaded photos from MongoDB (images collection) by id.
// Upload returns /.netlify/functions/image/<id>; product pages request a
// Netlify Image CDN WebP transform of this URL and fall back to this
// raw URL on error. Immutable cache: an uploaded photo id never changes
// (a replacement upload gets a new id), so browser + CDN keep it.
const { MongoClient, ObjectId } = require('mongodb');
const crypto = require('crypto');
const MONGO_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'bloomsbyvisaka';
let cachedClient = null;
// Fail fast on a stale/dead Mongo connection instead of hanging the
// photo request until the platform timeout (30s 504s in census
// 2027-01-01): ping with a 2s cap, short timeouts, reconnect once.
const MONGO_OPTS = { serverSelectionTimeoutMS: 5000, connectTimeoutMS: 5000,
  socketTimeoutMS: 8000, maxPoolSize: 10 };
async function getDb(forceNew = false) {
  if (forceNew && cachedClient) {
    try { await cachedClient.close(); } catch (e) { /* already gone */ }
    cachedClient = null;
  }
  if (cachedClient) {
    try {
      await Promise.race([
        cachedClient.db('admin').command({ ping: 1 }),
        new Promise((_, reject) => setTimeout(() => reject(new Error('ping timeout')), 2000))
      ]);
    } catch (e) {
      try { await cachedClient.close(); } catch (_) { /* already gone */ }
      cachedClient = null;
    }
  }
  if (!cachedClient) {
    cachedClient = new MongoClient(MONGO_URI, MONGO_OPTS);
    await cachedClient.connect();
  }
  return cachedClient.db(DB_NAME);
}
async function fetchImage(id, forceNew = false) {
  const db = await getDb(forceNew);
  return db.collection('images').findOne(
    { _id: new ObjectId(id) }, { projection: { data: 1, mimeType: 1 } });
}
exports.handler = async (event) => {
  const id = event.path.split('/').filter(Boolean).pop() || '';
  if (!/^[0-9a-fA-F]{24}$/.test(id)) return { statusCode: 400, body: 'Invalid image ID' };
  try {
    let image;
    try {
      image = await fetchImage(id);
    } catch (err) {
      // Stale pooled connection (common after idle): reconnect once
      // instead of failing every photo until the next cold start.
      console.error('Image serve retry after:', err && err.message);
      image = await fetchImage(id, true);
    }
    if (!image) return { statusCode: 404, body: 'Image not found' };
    const etag = '"' + crypto.createHash('sha1').update(String(image.data).slice(0, 4096) + String(image.data).length).digest('hex') + '"';
    const headers = {
      'Content-Type': image.mimeType || 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'Netlify-CDN-Cache-Control': 'public, durable, s-maxage=31536000, stale-while-revalidate=86400',
      'ETag': etag, 'X-Content-Type-Options': 'nosniff', 'Access-Control-Allow-Origin': '*'
    };
    const inm = event.headers['if-none-match'] || event.headers['If-None-Match'];
    if (inm === etag) return { statusCode: 304, headers, body: '' };
    return { statusCode: 200, headers, body: image.data, isBase64Encoded: true };
  } catch (err) { console.error('Image serve error:', err); return { statusCode: 500, body: 'Error serving image' }; }
};
