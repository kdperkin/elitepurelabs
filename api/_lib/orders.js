const { catalog } = require('./catalog');
const { paypal } = require('./paypal');
const { setting } = require('./settings');

const SUPABASE_URL = 'https://zlrtjbydndlvaismsljj.supabase.co';

// Marks orders made by this shop, so other sales on the same PayPal account are ignored.
const SHOP_ID = 'epl-shop';

/** Supabase's older service_role keys also have to be sent as a bearer token. */
function databaseHeaders() {
  const key = setting('SUPABASE_SECRET_KEY');
  return key?.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
}

const isShopOrder = (order) => order.purchase_units?.[0]?.custom_id === SHOP_ID;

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
  if (!catalog.store.shipToCountries.includes(country)) return { refused: 'country' };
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
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/elite_record_paypal_order`, {
    method: 'POST',
    headers: { ...databaseHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      p_paypal_order_id: order.id,
      p_status: status,
      p_total_cents: Math.round(Number(unit.amount.value) * 100),
      p_email: order.payer?.email_address || null,
      p_shipping: unit.shipping || null,
      p_items: (unit.items || []).map(({ sku, name, quantity, unit_amount }) => ({
        sku, name, quantity: Number(quantity), price: unit_amount.value,
      })),
    }),
  });
  if (!response.ok) throw new Error(`The database returned ${response.status}: ${await response.text()}`);
}

module.exports = { SUPABASE_URL, databaseHeaders, SHOP_ID, isShopOrder, orderStatus, getOrder, takePayment, saveOrder };
