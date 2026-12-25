const { catalog, isAvailable } = require('./_lib/catalog');

const STRIPE_VERSION = '2026-12-16.endive';
const MAX_QUANTITY = 10;

/** Merges the cart and looks every item up on the server. Browser prices are never used. */
function readCart(items) {
  if (!Array.isArray(items) || !items.length || items.length > 50) throw new Error('Your cart is empty.');
  const quantities = new Map();
  for (const item of items) {
    const product = catalog.products.find((p) => p.id === item?.id);
    if (!product || !isAvailable(product, catalog.store)) {
      throw new Error('An item in your cart is not available. Please remove it and try again.');
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1) throw new Error('Please check your quantities.');
    quantities.set(product, (quantities.get(product) || 0) + item.quantity);
  }
  for (const quantity of quantities.values()) {
    if (quantity > MAX_QUANTITY) throw new Error(`The limit is ${MAX_QUANTITY} of each item per order.`);
  }
  return [...quantities];
}

function sessionParams(cart, origin) {
  const { store } = catalog;
  const params = new URLSearchParams({
    mode: 'payment',
    success_url: `${origin}/order-complete.html`,
    cancel_url: `${origin}/shop.html`,
    'automatic_tax[enabled]': String(store.automaticTax === true),
    'shipping_options[0][shipping_rate_data][type]': 'fixed_amount',
    'shipping_options[0][shipping_rate_data][display_name]': store.shippingCents ? 'Standard shipping' : 'Free shipping',
    'shipping_options[0][shipping_rate_data][fixed_amount][amount]': String(store.shippingCents),
    'shipping_options[0][shipping_rate_data][fixed_amount][currency]': store.currency,
  });
  store.shipToCountries.forEach((country, i) => {
    params.set(`shipping_address_collection[allowed_countries][${i}]`, country);
  });
  cart.forEach(([product, quantity], i) => {
    const price = `line_items[${i}][price_data]`;
    params.set(`line_items[${i}][quantity]`, String(quantity));
    params.set(`${price}[currency]`, store.currency);
    params.set(`${price}[unit_amount]`, String(product.priceCents));
    params.set(`${price}[product_data][name]`, `${product.name}, ${product.size}`);
    params.set(`${price}[product_data][description]`, product.description);
    params.set(`${price}[product_data][metadata][product_id]`, product.id);
  });
  return params;
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const origin = process.env.SITE_URL?.replace(/\/+$/, '') || `https://${req.headers.host}`;

  let cart;
  try {
    cart = readCart(req.body?.items);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    console.error('STRIPE_SECRET_KEY is not set.');
    return res.status(503).json({ error: 'Checkout is not open yet.' });
  }

  try {
    const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Stripe-Version': STRIPE_VERSION },
      body: sessionParams(cart, origin),
    });
    const session = await response.json();
    if (!response.ok) throw new Error(session.error?.message || `Stripe returned ${response.status}`);
    return res.status(200).json({ url: session.url });
  } catch (error) {
    console.error('Stripe checkout failed:', error.message);
    return res.status(502).json({ error: 'We could not start checkout. Please try again.' });
  }
};
