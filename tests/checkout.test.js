const test = require('node:test');
const assert = require('node:assert');
const { catalog, missingProductFields } = require('../api/_lib/catalog');
const checkout = require('../api/checkout');
const listProducts = require('../api/products');

const original = structuredClone(catalog);
const realFetch = global.fetch;

function call(handler, body, method = 'POST') {
  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.code = code; return this; },
    json(data) { this.data = data; return this; },
  };
  return Promise.resolve(handler({ method, body, headers: { host: 'shop.test' } }, res)).then(() => res);
}

function makeReady() {
  Object.assign(catalog.store, { shippingCents: 500, contactEmail: 'help@shop.test', returnPolicy: '30 days.' });
  Object.assign(catalog.products[0], {
    priceCents: 2500, size: '30 mL', ingredients: ['Water'], directions: 'Apply to skin.', image: '/x.jpg', labelVerified: true,
  });
}

test.beforeEach(() => {
  Object.assign(catalog.store, structuredClone(original.store));
  catalog.products.forEach((p, i) => Object.assign(p, structuredClone(original.products[i])));
  process.env.STRIPE_SECRET_KEY = 'sk_test_fake';
  delete process.env.SITE_URL;
  global.fetch = () => assert.fail('Stripe should not be called');
});
test.after(() => { global.fetch = realFetch; });

const id = original.products[0].id;

test('an unfinished product cannot be bought', async () => {
  const res = await call(checkout, { items: [{ id: original.products[1].id, quantity: 1 }] });
  assert.equal(res.code, 400);
});

test('a finished product starts Stripe with the server price and real name', async () => {
  makeReady();
  let sent;
  global.fetch = async (url, options) => {
    sent = { url, options };
    return { ok: true, json: async () => ({ url: 'https://checkout.stripe.com/pay' }) };
  };
  const res = await call(checkout, { items: [{ id, quantity: 2, priceCents: 1 }] });
  assert.equal(res.code, 200);
  assert.equal(res.data.url, 'https://checkout.stripe.com/pay');
  const params = sent.options.body;
  assert.equal(params.get('line_items[0][price_data][unit_amount]'), '2500');
  assert.equal(params.get('line_items[0][quantity]'), '2');
  assert.equal(params.get('line_items[0][price_data][product_data][name]'), 'Copper Peptide Face Serum, 30 mL');
  assert.equal(params.get('success_url'), 'https://shop.test/order-complete.html');
});

test('bad carts are refused', async () => {
  makeReady();
  for (const items of [undefined, [], [{ id: 'nope', quantity: 1 }], [{ id, quantity: 0 }], [{ id, quantity: 1.5 }],
    [{ id, quantity: 11 }], [{ id, quantity: 6 }, { id, quantity: 6 }], [null]]) {
    assert.equal((await call(checkout, { items })).code, 400);
  }
});

test('drug ingredients cannot be sold as a cosmetic or supplement', () => {
  makeReady();
  assert.deepEqual(missingProductFields(catalog.products[0]), []);
  catalog.products[0].ingredients = ['Water', 'BPC-157'];
  assert.deepEqual(missingProductFields(catalog.products[0]), ['not a cosmetic or supplement']);
});

test('checkout stays closed without a Stripe key', async () => {
  makeReady();
  delete process.env.STRIPE_SECRET_KEY;
  assert.equal((await call(checkout, { items: [{ id, quantity: 1 }] })).code, 503);
});

test('a Stripe error is not shown to the shopper', async () => {
  makeReady();
  global.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: { message: 'secret detail' } }) });
  const res = await call(checkout, { items: [{ id, quantity: 1 }] });
  assert.equal(res.code, 502);
  assert.doesNotMatch(res.data.error, /secret/);
});

test('the product list marks what can be bought', async () => {
  assert.ok((await call(listProducts, undefined, 'GET')).data.products.every((p) => !p.available));
  makeReady();
  assert.equal((await call(listProducts, undefined, 'GET')).data.products[0].available, true);
});
