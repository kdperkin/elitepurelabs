const { randomUUID } = require('node:crypto');
const { TYPES, missingFields, demoAllowed, loadShop } = require('./_lib/catalog');
const { database, savePhoto, deletePhoto, signedInUser } = require('./_lib/database');

const ORDER_STATUSES = ['pending', 'paid', 'processing', 'shipped', 'cancelled', 'refunded'];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const MAX_CENTS = 1_000_000;
const PHOTO_TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** A problem the person using the dashboard can fix. */
class InputError extends Error {}

function readText(value, label, max, required = false) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (required && !text) throw new InputError(`Please add ${label}.`);
  if (text.length > max) throw new InputError(`Please shorten ${label} to ${max} characters.`);
  return text || null;
}

function readCents(value, label) {
  if (value === null || value === undefined) return null;
  if (!Number.isInteger(value) || value < 0 || value > MAX_CENTS) throw new InputError(`Please check ${label}.`);
  return value;
}

function readId(value) {
  if (typeof value !== 'string' || !UUID.test(value)) throw new InputError('We could not find that item. Refresh the page and try again.');
  return value;
}

function readPhoto(value) {
  const [, type, data] = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value) || [];
  if (!type) throw new InputError('Please use a JPG, PNG or WebP photo.');
  return { type, bytes: Buffer.from(data, 'base64') };
}

const removeOldPhoto = (url) => deletePhoto(url).catch((error) => console.error('Old photo not removed:', error.message));

const ACTIONS = {
  async saveProduct({ product = {}, photo }) {
    const id = product.id ? readId(product.id) : null;
    const row = {
      name: readText(product.name, 'a name', 100, true),
      sku: readText(product.sku, 'a SKU', 50, true),
      description: readText(product.description, 'the description', 2000),
      size: readText(product.size, 'the size', 60),
      ingredients: readText(product.ingredients, 'the ingredient list', 4000),
      directions: readText(product.directions, 'the directions', 2000),
      type: TYPES.includes(product.type) ? product.type : 'supplement',
      price_cents: readCents(product.priceCents, 'the price'),
      label_verified: product.labelVerified === true,
      active: product.active === true,
    };
    const file = photo ? readPhoto(photo) : null;
    const before = id ? (await database('GET', `elite_products?id=eq.${id}&select=image_url`))[0] : null;
    if (id && !before) throw new InputError('That product was deleted. Refresh the page.');
    if (file) row.image_url = await savePhoto(`${randomUUID()}.${PHOTO_TYPES[file.type]}`, file.type, file.bytes);
    try {
      await (id ? database('PATCH', `elite_products?id=eq.${id}`, row) : database('POST', 'elite_products', row));
    } catch (error) {
      if (row.image_url) await removeOldPhoto(row.image_url);
      if (error.code === '23505') throw new InputError('Another product already uses that SKU.');
      throw error;
    }
    if (file && before?.image_url) await removeOldPhoto(before.image_url);
  },

  async deleteProduct({ id }) {
    const [removed] = await database('DELETE', `elite_products?id=eq.${readId(id)}`);
    if (removed?.image_url) await removeOldPhoto(removed.image_url);
  },

  async updateOrder({ id, status }) {
    if (!ORDER_STATUSES.includes(status)) throw new InputError('Please choose a status.');
    await database('PATCH', `elite_orders?id=eq.${readId(id)}`, { status });
  },

  async saveSettings({ settings = {} }) {
    const email = readText(settings.contactEmail, 'the support email', 200);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new InputError('Please check the support email.');
    await database('PATCH', 'elite_shop_settings?id=is.true', {
      shipping_cents: readCents(settings.shippingCents, 'the shipping price'),
      contact_email: email,
      policies_reviewed: settings.policiesReviewed === true,
    });
  },
};

/** Everything the dashboard shows. */
async function overview() {
  const [{ store, products }, orders] = await Promise.all([
    loadShop(),
    database('GET', 'elite_orders?select=id,paypal_order_id,status,total_cents,email,shipping,items,created_at&order=created_at.desc&limit=200'),
  ]);
  return {
    store,
    demoAllowed: demoAllowed(),
    statuses: ORDER_STATUSES,
    products: products.map((product) => ({ ...product, missing: missingFields(product, store) })),
    orders: orders.map(({ paypal_order_id: reference, ...order }) => ({ ...order, demo: Boolean(reference?.startsWith('DEMO-')) })),
  };
}

/** The dashboard's data. Every request must come from a signed-in admin. */
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  try {
    const user = await signedInUser(req);
    if (!user) return res.status(401).json({ error: 'Please sign in.' });
    const admins = await database('GET', `elite_admins?user_id=eq.${user}&select=user_id`);
    if (!admins.length) return res.status(403).json({ error: 'This account does not have dashboard access yet.' });

    if (req.method === 'POST') {
      const { action, ...input } = req.body || {};
      if (!Object.hasOwn(ACTIONS, action)) return res.status(400).json({ error: 'Unknown action.' });
      await ACTIONS[action](input);
    }
    return res.status(200).json(await overview());
  } catch (error) {
    if (error instanceof InputError) return res.status(400).json({ error: error.message });
    console.error('Dashboard request failed:', error.message);
    return res.status(502).json({ error: 'Something went wrong. Please try again.' });
  }
};
