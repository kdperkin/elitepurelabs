const { randomUUID } = require('node:crypto');
const { CURRENCY, isAvailable, loadShop } = require('./_lib/catalog');
const { signedInUser } = require('./_lib/database');
const { orderLabel, saveDemoOrder } = require('./_lib/orders');
const { getAccessToken, paypal } = require('./_lib/paypal');
const { missingSettings } = require('./_lib/settings');

const MAX_QUANTITY = 10;

/** Merges the cart and looks every item up on the server. Browser prices are never used. */
function readCart(items, { products, store }) {
  if (!Array.isArray(items) || !items.length || items.length > 50) throw new Error('Your cart is empty.');
  const quantities = new Map();
  for (const item of items) {
    const product = products.find((p) => p.id === item?.id);
    if (!product || !isAvailable(product, store)) {
      throw new Error('An item in your cart is not available. Please remove it and try again.');
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1) throw new Error('Please check your quantities.');
    quantities.set(product, (quantities.get(product) || 0) + item.quantity);
  }
  for (const quantity of quantities.values()) {
    if (quantity > MAX_QUANTITY) throw new Error(`The limit is ${MAX_QUANTITY} of each item per order.`);
  }
  const cart = [...quantities];
  if (cart.some(([product]) => product.demo) && !cart.every(([product]) => product.demo)) {
    throw new Error('Please check out the demo product on its own.');
  }
  return cart;
}

const itemTotal = (cart) => cart.reduce((sum, [product, quantity]) => sum + product.priceCents * quantity, 0);

function orderBody(cart, store, origin, customerId) {
  const money = (cents) => ({ currency_code: CURRENCY, value: (cents / 100).toFixed(2) });
  return {
    intent: 'CAPTURE',
    purchase_units: [{
      custom_id: orderLabel(customerId),
      amount: {
        ...money(itemTotal(cart) + store.shippingCents),
        breakdown: { item_total: money(itemTotal(cart)), shipping: money(store.shippingCents) },
      },
      items: cart.map(([product, quantity]) => ({
        name: [product.name, product.size].filter(Boolean).join(', ').slice(0, 127),
        description: product.description.slice(0, 127),
        sku: product.sku,
        quantity: String(quantity),
        unit_amount: money(product.priceCents),
        category: 'PHYSICAL_GOODS',
      })),
    }],
    payment_source: {
      paypal: {
        experience_context: {
          brand_name: 'Elite Pure Lab',
          shipping_preference: 'GET_FROM_FILE',
          user_action: 'PAY_NOW',
          return_url: `${origin}/order-complete.html`,
          cancel_url: `${origin}/shop.html`,
        },
      },
    },
  };
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const origin = process.env.SITE_URL?.replace(/\/+$/, '') || `https://${req.headers.host}`;

  const missing = missingSettings();
  if (missing.length) {
    console.error('Checkout is closed. Missing settings:', missing.join(', '));
    return res.status(503).json({ error: 'Checkout is not open yet.' });
  }

  try {
    const [shop, customerId] = await Promise.all([loadShop(), signedInUser(req)]);
    let cart;
    try {
      cart = readCart(req.body?.items, shop);
    } catch (error) {
      return res.status(400).json({ error: error.message });
    }
    // Prices can change in the dashboard while someone is shopping.
    if (req.body.subtotalCents !== itemTotal(cart)) {
      return res.status(409).json({ error: 'A price has changed. Please check your cart and try again.', refresh: true });
    }
    if (cart[0][0].demo) {
      await saveDemoOrder(cart, customerId);
      return res.status(200).json({ url: '/order-complete.html?demo=1' });
    }

    const token = await getAccessToken();
    const body = orderBody(cart, shop.store, origin, customerId);
    const order = await paypal('POST', '/v2/checkout/orders', { token, body, requestId: randomUUID() });
    const link = order.links?.find(({ rel }) => rel === 'payer-action' || rel === 'approve');
    if (!link) throw new Error('PayPal sent no approval link.');
    return res.status(200).json({ url: link.href });
  } catch (error) {
    console.error('Checkout failed:', error.message);
    return res.status(502).json({ error: 'We could not start checkout. Please try again.' });
  }
};
