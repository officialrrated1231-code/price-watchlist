# Price watchlist

Paste a product link in the app and a GitHub job checks its price every morning, then alerts your phone about drops, sales and targets.

- `index.html`, `sw.js`: the app. On iPhone, open the site in Safari, tap Share, then Add to Home Screen.
- `.github/workflows/watch.yml`, `scripts/check.mjs`: the price check. It acts only on issues opened by the repository owner.
- `data/watch.json`: tracked links, targets and price history. This file is public.

Repository secrets (Settings, Secrets and variables, Actions):

- `SERPAPI_KEY`: a key from serpapi.com, used for Amazon, Walmart and Home Depot links.
- `PUSH_KEYS`: the setup code from the app's Settings, one per line for more than one phone.

Other stores are read directly when their pages publish a price. Stores that refuse automatic checks show a message on the item.
