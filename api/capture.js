const { getAccessToken } = require('./_lib/paypal');
const { orderStatus, takePayment, saveOrder } = require('./_lib/orders');
const { missingSettings } = require('./_lib/settings');

const REFUSED = {
  'not-found': [404, 'We could not find that order.'],
  'not-approved': [409, 'This payment was not approved, so you have not been charged.'],
  country: [409, 'We do not ship to that address, so you have not been charged.'],
};
const DECLINED = 'PayPal did not accept the payment. Please try another payment method.';

/** Takes the payment after the shopper approves it on PayPal. Safe to call twice. */
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const orderId = req.body?.orderId;
  if (typeof orderId !== 'string' || !/^[A-Z0-9]{1,36}$/.test(orderId)) {
    return res.status(400).json({ error: 'We could not find that order.' });
  }
  if (missingSettings().length) return res.status(503).json({ error: 'Checkout is not open yet.' });

  try {
    const { order, refused } = await takePayment(orderId, await getAccessToken());
    if (refused) {
      const [code, error] = REFUSED[refused];
      return res.status(code).json({ error });
    }
    const status = orderStatus(order);
    if (status) {
      // The payment went through either way. PayPal's webhook saves the order if this fails.
      await saveOrder(order, status).catch((error) => console.error('Order not saved yet:', orderId, error.message));
    }
    if (status === 'refunded') return res.status(409).json({ error: 'This order was refunded.' });
    if (status !== 'paid' && status !== 'pending') return res.status(402).json({ error: DECLINED });
    return res.status(200).json({ status });
  } catch (error) {
    console.error('PayPal capture failed:', orderId, error.message);
    if (error.issue === 'INSTRUMENT_DECLINED') return res.status(402).json({ error: DECLINED });
    return res.status(502).json({ error: 'We could not confirm your payment. Refresh this page to check again before placing a new order.' });
  }
};
