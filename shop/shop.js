(function () {
  'use strict';
  const STORAGE_KEY = 'epl-cart';
  const MAX_QUANTITY = 10;
  const el = (id) => document.getElementById(id);
  let store;
  let products = [];
  let cart = {};

  function make(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const money = (cents) =>
    new Intl.NumberFormat('en-US', { style: 'currency', currency: store.currency }).format(cents / 100);

  function loadCart() {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY)) || {}; } catch { /* start empty */ }
    cart = {};
    for (const product of products) {
      const quantity = saved[product.id];
      if (Number.isInteger(quantity) && quantity > 0) {
        cart[product.id] = Math.min(quantity, MAX_QUANTITY);
      }
    }
  }

  function setQuantity(id, quantity) {
    if (quantity > 0) cart[id] = Math.min(quantity, MAX_QUANTITY);
    else delete cart[id];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cart));
    renderCart();
  }

  function productCard(product) {
    const card = make('article', 'product');
    if (product.image) {
      const image = make('img');
      image.src = product.image;
      image.alt = product.name;
      card.append(image);
    }
    card.append(make('h3', '', product.name));
    if (product.size) card.append(make('p', 'form', product.size));
    card.append(make('p', '', product.description));
    const details = make('details');
    details.append(make('summary', '', product.directions ? 'Ingredients and directions' : 'Ingredients'));
    details.append(make('p', '', product.ingredients));
    if (product.directions) details.append(make('p', '', product.directions));
    card.append(details);
    if (product.demo) card.append(make('p', 'demo', 'Demo only. Checkout uses sample details and never charges you.'));
    const buy = make('div', 'buy');
    const button = make('button', 'button', 'Add to cart');
    buy.append(make('span', 'price', money(product.priceCents)));
    button.addEventListener('click', () => {
      setQuantity(product.id, (cart[product.id] || 0) + 1);
      el('message').textContent = product.name + ' is in your cart.';
    });
    buy.append(button);
    card.append(buy);
    return card;
  }

  function renderCart() {
    const lines = products.filter((product) => cart[product.id]);
    const box = el('cart-items');
    box.replaceChildren();
    let subtotal = 0;
    let count = 0;
    for (const product of lines) {
      const quantity = cart[product.id];
      subtotal += product.priceCents * quantity;
      count += quantity;
      const line = make('div', 'line');
      const select = make('select');
      select.setAttribute('aria-label', 'Quantity of ' + product.name);
      for (let n = 0; n <= MAX_QUANTITY; n++) select.append(new Option(n === 0 ? 'Remove' : String(n), n));
      select.value = String(quantity);
      select.addEventListener('change', () => setQuantity(product.id, Number(select.value)));
      line.append(make('span', '', product.name), select);
      box.append(line);
    }
    if (lines.length) {
      const total = make('p', 'total');
      total.append(make('span', '', 'Subtotal'), make('strong', '', money(subtotal)));
      const demo = lines.every((product) => product.demo);
      const shipping = demo ? 'This is a demo order. No payment is taken.' : store.shippingCents ? money(store.shippingCents) + ' shipping is added at checkout.' : 'Shipping is free.';
      box.append(total, make('p', '', shipping));
    } else {
      box.append(make('p', '', 'Your cart is empty.'));
    }
    el('cart-count').textContent = count;
    el('checkout').disabled = !lines.length;
    el('checkout').textContent = lines.length && lines.every((product) => product.demo) ? 'Place demo order' : 'Check out with PayPal';
  }

  /** Finds the sign-in from the account page, so the order shows in that customer's history. */
  async function signInHeader() {
    try {
      if (!localStorage.getItem('sb-zlrtjbydndlvaismsljj-auth-token')) return {};
      const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2.49.4');
      const client = createClient('https://zlrtjbydndlvaismsljj.supabase.co', 'sb_publishable_osye-6eEprMyxkSpbQc0yA_EMN6McJt');
      const { data } = await client.auth.getSession();
      return data.session ? { Authorization: 'Bearer ' + data.session.access_token } : {};
    } catch {
      return {}; // Check out as a guest.
    }
  }

  async function loadProducts() {
    const response = await fetch('/api/products');
    if (!response.ok) throw new Error('Products unavailable');
    ({ store, products } = await response.json());
    el('products').replaceChildren(...(products.length ? products.map(productCard) : [make('p', '', 'New products are coming soon.')]));
    loadCart();
    renderCart();
  }

  async function checkout() {
    const button = el('checkout');
    button.disabled = true;
    el('message').textContent = 'Starting checkout…';
    const lines = products.filter((product) => cart[product.id]);
    try {
      const response = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await signInHeader()) },
        body: JSON.stringify({
          items: lines.map(({ id }) => ({ id, quantity: cart[id] })),
          subtotalCents: lines.reduce((sum, { id, priceCents }) => sum + priceCents * cart[id], 0),
        }),
      });
      const result = await response.json();
      if (result.refresh) await loadProducts();
      if (!response.ok) throw new Error(result.error);
      location.assign(result.url);
    } catch (error) {
      el('message').textContent = error.message || 'We could not start checkout. Please try again.';
      button.disabled = !Object.keys(cart).length;
    }
  }

  async function start() {
    try {
      await loadProducts();
    } catch {
      el('products').replaceChildren(make('p', '', 'We could not load the products. Please refresh the page.'));
      return;
    }
    if (store.contactEmail) el('contact').textContent = 'Questions? Email ' + store.contactEmail;
    el('checkout').addEventListener('click', checkout);
  }

  // Coming back from PayPal with the Back button can restore a frozen page.
  window.addEventListener('pageshow', (event) => { if (event.persisted) location.reload(); });
  start();
})();
