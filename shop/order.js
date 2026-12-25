(async function () {
  'use strict';
  function show(title, detail) {
    document.getElementById('title').textContent = title;
    document.getElementById('detail').textContent = detail;
  }

  if (new URLSearchParams(location.search).get('demo')) {
    localStorage.removeItem('epl-cart');
    return show('Demo order placed', 'No money was charged and nothing will ship. The order is now in the admin dashboard.');
  }

  // PayPal adds the order id to the address as "token".
  const orderId = new URLSearchParams(location.search).get('token');
  if (!orderId) return show('No order found', 'Go back to the shop to start an order.');

  try {
    const response = await fetch('/api/capture', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ orderId }),
    });
    const result = await response.json();
    if (!response.ok) return show('Your order is not complete', result.error);
    localStorage.removeItem('epl-cart');
    if (result.status === 'pending') {
      show('Thank you for your order', 'PayPal is still processing your payment. We will ship once it clears.');
    } else {
      show('Thank you for your order', 'Your payment went through. We will ship to the address you chose in PayPal.');
    }
  } catch {
    show('Your order is not confirmed yet', 'We could not reach the shop. Refresh this page to check again before placing a new order.');
  }
})();
