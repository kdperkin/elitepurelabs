const { setting } = require('./settings');

const LIVE_URL = 'https://api-m.paypal.com';
const SANDBOX_URL = 'https://api-m.sandbox.paypal.com';
const BASE_URL = process.env.PAYPAL_ENV === 'live' ? LIVE_URL : SANDBOX_URL;

async function readJson(response) {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const issue = data.details?.[0]?.issue || data.name || data.error || 'unknown error';
    const error = new Error(`PayPal returned ${response.status}: ${issue}`);
    error.issue = issue;
    throw error;
  }
  return data;
}

async function getAccessToken(baseUrl = BASE_URL) {
  const login = `${setting('PAYPAL_CLIENT_ID')}:${setting('PAYPAL_CLIENT_SECRET')}`;
  const response = await fetch(`${baseUrl}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(login).toString('base64')}` },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
  });
  return (await readJson(response)).access_token;
}

/** Calls the PayPal REST API. A requestId makes a repeated POST safe. */
async function paypal(method, path, { token, body, requestId } = {}) {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  if (requestId) headers['PayPal-Request-Id'] = requestId;
  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    body: body && (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  return readJson(response);
}

/** Asks PayPal whether a webhook message is really from PayPal. */
async function isFromPayPal(headers, rawBody, token) {
  const details = {
    auth_algo: headers['paypal-auth-algo'],
    cert_url: headers['paypal-cert-url'],
    transmission_id: headers['paypal-transmission-id'],
    transmission_sig: headers['paypal-transmission-sig'],
    transmission_time: headers['paypal-transmission-time'],
    webhook_id: setting('PAYPAL_WEBHOOK_ID'),
  };
  if (!Object.values(details).every(Boolean)) return false;
  // PayPal needs the message exactly as it was sent, so it is added as raw text.
  const body = `${JSON.stringify(details).slice(0, -1)},"webhook_event":${rawBody}}`;
  const result = await paypal('POST', '/v1/notifications/verify-webhook-signature', { token, body });
  return result.verification_status === 'SUCCESS';
}

module.exports = { LIVE_URL, SANDBOX_URL, BASE_URL, getAccessToken, paypal, isFromPayPal };
