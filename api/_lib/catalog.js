const { database } = require('./database');

const TYPES = ['cosmetic', 'supplement'];
const CURRENCY = 'USD';
const SHIP_TO_COUNTRIES = ['US'];

// Unapproved or prescription-only drugs, and anything sold for injection. These can't be
// sold as cosmetics or supplements, whatever the listing is called.
const NOT_ALLOWED = new RegExp([
  'retatrutide', '\\breta\\b', 'tirzepatide', '\\w*glutide\\b', 'cagrilintide', 'glp-?1', 'bpc[\\s-]?157', 'tb[\\s-]?500',
  'thymosin', 'ipamorelin', 'sermorelin', 'tesamorelin', 'cjc[\\s-]?1295', 'aod[\\s-]?9604', 'mots-?c', 'melanotan',
  'epitalon', 'selank', 'semax', '\\bhcg\\b', 'fat blaster', 'inject', 'intramuscular', 'subcutaneous', '\\bvials?\\b',
  'lyophili[sz]ed', 'reconstitut', 'bacteriostatic', 'research use only',
].join('|'), 'i');

const filled = (value) => typeof value === 'string' && value.trim() !== '';
const isCents = (value, min) => Number.isInteger(value) && value >= min;

/** Returns what the shop settings still need before any sale can happen. */
function missingStoreFields(store) {
  const missing = [];
  if (!isCents(store.shippingCents, 0)) missing.push('a shipping price in Shop settings');
  if (!filled(store.contactEmail)) missing.push('a support email in Shop settings');
  return missing;
}

/** Returns what a product still needs before it can be sold. Empty means ready. */
function missingProductFields(product) {
  const missing = [];
  if (!isCents(product.priceCents, 50)) missing.push('a price of at least $0.50');
  if (!filled(product.name)) missing.push('a name');
  if (!filled(product.description)) missing.push('a description');
  if (!filled(product.image)) missing.push('a photo');
  if (!filled(product.ingredients)) missing.push('the ingredient list');
  if (!TYPES.includes(product.type)) missing.push('a product type');
  if (product.labelVerified !== true) missing.push('the label check ticked');
  const text = [product.sku, product.name, product.description, product.size, product.ingredients, product.directions].join(' ');
  const match = text.match(NOT_ALLOWED);
  if (match) missing.push(`to be a cosmetic or supplement ("${match[0]}" can't be sold here)`);
  return missing;
}

/** Everything standing between a product and the public shop. */
function missingFields(product, store) {
  return [...missingProductFields(product), ...(product.demo ? [] : missingStoreFields(store))];
}

// Demo orders cost nothing to place, so the live site doesn't offer them.
const demoAllowed = () => process.env.VERCEL_ENV !== 'production';

const isAvailable = (product, store) =>
  product.active && missingFields(product, store).length === 0 && (!product.demo || demoAllowed());

const toProduct = (row) => ({
  id: row.id,
  sku: row.sku,
  name: row.name,
  type: row.type,
  description: row.description || '',
  size: row.size || '',
  ingredients: row.ingredients || '',
  directions: row.directions || '',
  priceCents: row.price_cents,
  image: row.image_url || '',
  labelVerified: row.label_verified,
  active: row.active,
  demo: row.is_demo,
});

const toStore = (row) => ({
  currency: CURRENCY,
  shippingCents: row.shipping_cents,
  contactEmail: row.contact_email || '',
  policiesReviewed: row.policies_reviewed,
});

/** Reads the current products and settings, so a saved change applies right away. */
async function loadShop() {
  const [products, [settings]] = await Promise.all([
    database('GET', 'elite_products?select=*&order=created_at,sku'),
    database('GET', 'elite_shop_settings?select=*'),
  ]);
  return { products: products.map(toProduct), store: toStore(settings) };
}

module.exports = { TYPES, CURRENCY, SHIP_TO_COUNTRIES, missingProductFields, missingFields, isAvailable, demoAllowed, loadShop };
