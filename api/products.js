const { catalog, isAvailable } = require('./_lib/catalog');

module.exports = (req, res) => {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  const { store, products } = catalog;
  return res.status(200).json({
    store: {
      currency: store.currency,
      shippingCents: store.shippingCents,
      contactEmail: store.contactEmail,
      returnPolicy: store.returnPolicy,
    },
    products: products.map((product) => ({ ...product, available: isAvailable(product, store) })),
  });
};
