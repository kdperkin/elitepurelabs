const BASE_URL =
  process.env.PAYPAL_ENV === 'live' ? 'https://api-m.paypal.com' : 'https://api-m.sandbox.paypal.com';

const isConfigured = () => Boolean(process.env.PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);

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

async function getAccessToken() {
  const login = `${process.env.PAYPAL_CLIENT_ID}:${process.env.PAYPAL_CLIENT_SECRET}`;
  const response = await fetch(`${BASE_URL}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(login).toString('base64')}` },
    body: new URLSearchParams({ grant_type: 'client_credentials' }),
  });
  return (await readJson(response)).access_token;
}

/** Calls the PayPal Orders API. A requestId makes a repeated POST safe. */
async function paypal(method, path, { token, body, requestId } = {}) {
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Prefer: 'return=representation' };
  if (requestId) headers['PayPal-Request-Id'] = requestId;
  const response = await fetch(`${BASE_URL}/v2/checkout/orders${path}`, {
    method,
    headers,
    body: body && JSON.stringify(body),
  });
  return readJson(response);
}

module.exports = { isConfigured, getAccessToken, paypal };
