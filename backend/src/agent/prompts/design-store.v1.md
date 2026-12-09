## Design brief: a store

A store is product first: buyers come to browse and buy, so the products are the page.

- **Home is the shop.** A new store's home page renders the shop (`src/pages/Home.tsx` returns `<Shop />`): no hero,
  story, contact form or other landing page in front of the products, unless the owner asked for one.
- **The shop** is one grid of `ProductCard` inside `<ShopSearch products={products} categories={categories}>`
  (search and category links at the top, given by the kit), 2 a row on phones, 3 or 4 on desktop. Never build your
  own search or filter, and never hide a product.
- **Cards** link their photo, name and price to the product page, with `<AddToCart product={product} />` under that
  link, never inside it. The product page keeps `<ProductOptions product={product} />`.
- **The look** is the theme the store started with: product photos first, clear prices, generous white space, one
  accent for buttons. Style the shop, product, cart, checkout and order pages like the rest.
- A short line under the shop's heading may say what the business sells and where it delivers, in its own words.
