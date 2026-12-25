const { isAvailable, loadShop } = require('./_lib/catalog');

/** The public product list. Only finished, published products are included. */
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  try {
    const { store, products } = await loadShop();
    return res.status(200).json({
      store,
      products: products.filter((product) => isAvailable(product, store))
        .map(({ labelVerified, active, ...product }) => product),
    });
  } catch (error) {
    console.error('Products not loaded:', error.message);
    return res.status(502).json({ error: 'We could not load the products.' });
  }
};
