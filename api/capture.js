const { catalog } = require('./_lib/catalog');
const { isConfigured, getAccessToken, paypal } = require('./_lib/paypal');

const PAID = ['COMPLETED', 'PENDING'];

function paymentStatus(order) {
  const captures = (order.purchase_units || []).flatMap((unit) => unit.payments?.captures || []);
  return captures.find(({ status }) => PAID.includes(status))?.status;
}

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
  if (!isConfigured()) return res.status(503).json({ error: 'Checkout is not open yet.' });

  try {
    const token = await getAccessToken();
    let order = await paypal('GET', `/${orderId}`, { token });
    if (order.status !== 'COMPLETED') {
      const country = order.purchase_units?.[0]?.shipping?.address?.country_code;
      if (order.status !== 'APPROVED') {
        return res.status(409).json({ error: 'This payment was not approved, so you have not been charged.' });
      }
      if (!catalog.store.shipToCountries.includes(country)) {
        return res.status(409).json({ error: 'We do not ship to that address, so you have not been charged.' });
      }
      order = await paypal('POST', `/${orderId}/capture`, { token, body: {}, requestId: `capture-${orderId}` });
    }
    const status = paymentStatus(order);
    if (!status) return res.status(402).json({ error: 'PayPal did not accept the payment. Please try another payment method.' });
    return res.status(200).json({ status });
  } catch (error) {
    console.error('PayPal capture failed:', orderId, error.message);
    if (error.issue === 'INSTRUMENT_DECLINED') {
      return res.status(402).json({ error: 'PayPal did not accept the payment. Please try another payment method.' });
    }
    return res.status(502).json({ error: 'We could not confirm your payment. Refresh this page to check again before placing a new order.' });
  }
};
