const { getAccessToken, paypal, isFromPayPal } = require('./_lib/paypal');
const { isShopOrder, orderStatus, getOrder, takePayment, saveOrder } = require('./_lib/orders');
const { missingSettings } = require('./_lib/settings');

const APPROVED = 'CHECKOUT.ORDER.APPROVED';
const PAYMENT_EVENTS = [
  'PAYMENT.CAPTURE.COMPLETED',
  'PAYMENT.CAPTURE.PENDING',
  'PAYMENT.CAPTURE.DENIED',
  'PAYMENT.CAPTURE.REFUNDED',
  'PAYMENT.CAPTURE.REVERSED',
];
const MAX_BYTES = 1_000_000;

async function readRawBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new Error('Message too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/** Finds the order a payment message is about. Refund messages only link to the payment. */
async function findOrderId(resource, token) {
  const direct = resource.supplementary_data?.related_ids?.order_id;
  if (direct) return direct;
  const captureId = resource.links?.find(({ rel }) => rel === 'up')?.href.match(/\/captures\/([A-Z0-9]+)$/)?.[1];
  if (!captureId) return null;
  const capture = await paypal('GET', `/v2/payments/captures/${captureId}`, { token });
  return capture.supplementary_data?.related_ids?.order_id || null;
}

async function handleEvent(event, token) {
  if (event.event_type === APPROVED) {
    // Covers shoppers who close the browser before PayPal sends them back.
    const { order } = await takePayment(event.resource.id, token);
    const status = order && orderStatus(order);
    if (status) await saveOrder(order, status);
    return;
  }
  if (!PAYMENT_EVENTS.includes(event.event_type)) return;
  const orderId = await findOrderId(event.resource, token);
  if (!orderId) return;
  const order = await getOrder(orderId, token);
  if (!isShopOrder(order)) return;
  const status = event.event_type === 'PAYMENT.CAPTURE.REVERSED' ? 'refunded' : orderStatus(order);
  if (status) await saveOrder(order, status);
}

/** Receives payment updates from PayPal. An error reply makes PayPal try again later. */
module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  if (missingSettings().length) return res.status(503).json({ error: 'Not set up yet.' });

  let rawBody;
  let event;
  try {
    rawBody = await readRawBody(req);
    event = JSON.parse(rawBody);
  } catch {
    return res.status(400).json({ error: 'Unreadable message.' });
  }

  try {
    const token = await getAccessToken();
    if (!(await isFromPayPal(req.headers, rawBody, token))) {
      return res.status(401).json({ error: 'Signature check failed.' });
    }
    await handleEvent(event, token);
    return res.status(200).json({ received: true });
  } catch (error) {
    if (error.issue === 'INSTRUMENT_DECLINED') return res.status(200).json({ received: true });
    console.error('PayPal webhook failed:', event.event_type, event.id, error.message);
    return res.status(500).json({ error: 'Please try again.' });
  }
};

// The signature check needs the message exactly as PayPal sent it.
module.exports.config = { api: { bodyParser: false } };
