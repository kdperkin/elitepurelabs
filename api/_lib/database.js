const { setting } = require('./settings');

const SUPABASE_URL = 'https://zlrtjbydndlvaismsljj.supabase.co';

/** Supabase's older service_role keys also have to be sent as a bearer token. */
function databaseHeaders() {
  const key = setting('SUPABASE_SECRET_KEY');
  return key?.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
}

async function send(path, options) {
  const response = await fetch(`${SUPABASE_URL}${path}`, { ...options, headers: { ...databaseHeaders(), ...options.headers } });
  const text = await response.text();
  if (!response.ok) {
    const error = new Error(`The database returned ${response.status}: ${text}`);
    try { error.code = JSON.parse(text).code; } catch { /* not a coded error */ }
    throw error;
  }
  return text ? JSON.parse(text) : null;
}

/** Calls the database with full access. Only use it on the server. Writes return the changed rows. */
const database = (method, path, body) => send(`/rest/v1/${path}`, {
  method,
  headers: { 'Content-Type': 'application/json', Prefer: 'return=representation' },
  body: body && JSON.stringify(body),
});

const PHOTO_PATH = '/storage/v1/object/public/elite-products/';

/** Saves a product photo and returns its public address. */
async function savePhoto(name, contentType, bytes) {
  await send(`/storage/v1/object/elite-products/${name}`, { method: 'POST', headers: { 'Content-Type': contentType }, body: bytes });
  return `${SUPABASE_URL}${PHOTO_PATH}${name}`;
}

/** Removes a photo saved by savePhoto. Pictures that ship with the site are left alone. */
async function deletePhoto(url) {
  const name = url?.split(PHOTO_PATH)[1];
  if (name) await send(`/storage/v1/object/elite-products/${name}`, { method: 'DELETE' });
}

/** Returns the id of the signed-in person, or null. */
async function signedInUser(req) {
  const token = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return null;
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    method: 'GET',
    headers: { apikey: setting('SUPABASE_SECRET_KEY'), Authorization: `Bearer ${token}` },
  });
  if (response.status >= 500) throw new Error(`The sign-in service returned ${response.status}`);
  return response.ok ? (await response.json()).id : null;
}

module.exports = { SUPABASE_URL, databaseHeaders, database, savePhoto, deletePhoto, signedInUser };
