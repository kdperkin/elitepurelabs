# Elite Pure Lab shop

The shop page is `/shop.html`. Stripe hosts the payment page, so card details never touch this site.

## Files
- `shop/products.json`: products, prices and store settings. This is the only file to edit for day-to-day changes. It is publicly readable, so keep supplier names and costs out of it.
- `shop.html`, `order-complete.html`, `shop/shop.css`, `shop/shop.js`: the pages shoppers see
- `api/products.js`, `api/checkout.js`: the server side, run by Vercel
- `tests/checkout.test.js`: run with `node --test tests/checkout.test.js`

## Opening a product for sale
A product says "Coming soon" until all of these are filled in:
- `priceCents`: the price in cents, so 2500 is $25.00
- `size`, `directions` and `image`
- `ingredients`: the full list, copied from the finished product's label
- `labelVerified`: set to `true` once you have checked the listing against the real label

The store settings `shippingCents` (0 for free shipping), `contactEmail` and `returnPolicy` must be filled in too.

Only cosmetics and supplements taken by mouth belong here. Injectable, prescription and unapproved drug products do not.

## Connecting Stripe
In Vercel, open the project's Settings, then Environment Variables, and add:
- `STRIPE_SECRET_KEY`: from the Stripe dashboard. Start with a test key. Never put it in a file or a message.
- `SITE_URL`: the live address, such as `https://example.com`

Redeploy after adding them. Set `automaticTax` to `true` only after setting up Stripe Tax. Paid orders and shipping addresses appear in the Stripe dashboard. They are not yet copied into the site's customer order history.
