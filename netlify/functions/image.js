const { MongoClient, ObjectId } = require('mongodb');
const crypto = require('crypto');
const MONGO_URI = process.env.MONGODB_URI;
const DB_NAME = process.env.MONGODB_DB || 'bloomsbyvisaka';
let cachedClient = null;
async function getDb() {
  if (!cachedClient) { cachedClient = new MongoClient(MONGO_URI); await cachedClient.connect(); }
  return cachedClient.db(DB_NAME);
}
exports.handler = async (event) => {
  const id = event.path.split('/').pop();
  if (!id || id.length !== 24) return { statusCode: 400, body: 'Invalid image ID' };
  try {
    const db = await getDb();
    const image = await db.collection('images').findOne({ _id: new ObjectId(id) }, { projection: { data: 1, mimeType: 1 } });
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
