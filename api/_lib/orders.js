const { randomUUID } = require('node:crypto');
const { SHIP_TO_COUNTRIES } = require('./catalog');
const { database } = require('./database');
const { paypal } = require('./paypal');

// Marks orders made by this shop, so other sales on the same PayPal account are ignored.
const SHOP_ID = 'epl-shop';

// The label can carry the signed-in customer too, as "epl-shop:<customer id>".
const orderLabel = (customerId) => (customerId ? `${SHOP_ID}:${customerId}` : SHOP_ID);
const readLabel = (order) => (order.purchase_units?.[0]?.custom_id || '').split(':');
const isShopOrder = (order) => readLabel(order)[0] === SHOP_ID;

/** Turns PayPal's payment result into our order status, or null if no payment was attempted. */
function orderStatus(order) {
  const captures = (order.purchase_units || []).flatMap((unit) => unit.payments?.captures || []);
  const has = (...statuses) => captures.some(({ status }) => statuses.includes(status));
  if (has('COMPLETED', 'PARTIALLY_REFUNDED')) return 'paid';
  if (has('PENDING')) return 'pending';
  if (has('REFUNDED')) return 'refunded';
  if (has('DECLINED', 'FAILED')) return 'cancelled';
  return null;
}

const getOrder = (orderId, token) => paypal('GET', `/v2/checkout/orders/${orderId}`, { token });

/**
 * Takes the payment for an approved order. Safe to call twice for one order.
 * Returns the order, or a reason why it was not charged.
 */
async function takePayment(orderId, token) {
  let order = await getOrder(orderId, token);
  if (!isShopOrder(order)) return { refused: 'not-found' };
  if (order.status === 'COMPLETED') return { order };
  if (order.status !== 'APPROVED') return { refused: 'not-approved' };
  const country = order.purchase_units[0].shipping?.address?.country_code;
  if (!SHIP_TO_COUNTRIES.includes(country)) return { refused: 'country' };
  try {
    await paypal('POST', `/v2/checkout/orders/${orderId}/capture`, { token, body: {}, requestId: `capture-${orderId}` });
  } catch (error) {
    // The thank-you page and the webhook can both get here at the same moment.
    if (error.issue !== 'ORDER_ALREADY_CAPTURED') throw error;
  }
  order = await getOrder(orderId, token);
  return { order };
}

/** Saves the order, or updates its status if it is already saved. */
async function saveOrder(order, status) {
  const [unit] = order.purchase_units;
  await database('POST', 'rpc/elite_save_order', {
    p_paypal_order_id: order.id,
    p_status: status,
    p_total_cents: Math.round(Number(unit.amount.value) * 100),
    p_email: order.payer?.email_address || null,
    p_shipping: unit.shipping || null,
    p_items: (unit.items || []).map(({ sku, name, quantity, unit_amount }) => ({
      sku, name, quantity: Number(quantity), price: unit_amount.value,
    })),
    p_customer_id: readLabel(order)[1] || null,
  });
}

/** Saves a made-up paid order for the demo product. PayPal is never contacted. */
function saveDemoOrder(cart, customerId) {
  return database('POST', 'rpc/elite_save_order', {
    p_paypal_order_id: `DEMO-${randomUUID()}`,
    p_status: 'paid',
    p_total_cents: cart.reduce((sum, [product, quantity]) => sum + product.priceCents * quantity, 0),
    p_email: 'demo.shopper@example.com',
    p_shipping: {
      name: { full_name: 'Demo Shopper (test data)' },
      address: { address_line_1: '123 Example Street', admin_area_2: 'Sampletown', admin_area_1: 'NC', postal_code: '00000', country_code: 'US' },
    },
    p_items: cart.map(([product, quantity]) => ({
      sku: product.sku, name: product.name, quantity, price: (product.priceCents / 100).toFixed(2),
    })),
    p_customer_id: customerId,
  });
}

module.exports = { orderLabel, isShopOrder, orderStatus, getOrder, takePayment, saveOrder, saveDemoOrder };
