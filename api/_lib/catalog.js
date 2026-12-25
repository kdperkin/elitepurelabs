const catalog = require('../../shop/products.json');

const TYPES = ['cosmetic', 'supplement'];

// Unapproved or prescription-only drug ingredients. These can't be sold as
// cosmetics or supplements, whatever the listing is called.
const DRUG_INGREDIENTS = /retatrutide|\breta\b|tirzepatide|semaglutide|cagrilintide|bpc[\s-]?157|injectable|injection/i;

const filled = (value) => typeof value === 'string' && value.trim() !== '';
const isCents = (value, min) => Number.isInteger(value) && value >= min;

/** Returns what the store settings still need before any sale can happen. */
function missingStoreFields(store) {
  const missing = [];
  if (!isCents(store.shippingCents, 0)) missing.push('shippingCents');
  if (!filled(store.contactEmail)) missing.push('contactEmail');
  if (!filled(store.returnPolicy)) missing.push('returnPolicy');
  return missing;
}

/** Returns what a product still needs before it can be sold. Empty means ready. */
function missingProductFields(product) {
  const missing = [];
  if (!TYPES.includes(product.type)) missing.push('type');
  if (!isCents(product.priceCents, 50)) missing.push('priceCents');
  for (const field of ['name', 'form', 'description', 'size', 'directions', 'image']) {
    if (!filled(product[field])) missing.push(field);
  }
  const ingredients = Array.isArray(product.ingredients) ? product.ingredients : [];
  if (!ingredients.length || !ingredients.every(filled)) missing.push('ingredients');
  if (product.labelVerified !== true) missing.push('labelVerified');
  const text = [product.id, product.name, product.form, product.description, product.directions, ...ingredients].join(' ');
  if (DRUG_INGREDIENTS.test(text)) missing.push('not a cosmetic or supplement');
  return missing;
}

const isAvailable = (product, store) =>
  missingStoreFields(store).length === 0 && missingProductFields(product).length === 0;

module.exports = { catalog, missingStoreFields, missingProductFields, isAvailable };
