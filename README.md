# SOXL holdings tracker

A page showing the SOXL price and its top 10 holdings, with an arrow, last price and % change since the previous refresh, with its date and time.

`.github/workflows/site.yml` refreshes the prices about every 10 minutes from pre-market to after-hours and publishes `site/` to GitHub Pages. GitHub may start scheduled runs late, and pauses them after 60 days without a commit.

**One-time setup:** Settings > Pages > Source > **GitHub Actions**.

- Holdings and weights: Direxion's daily file
- Prices: Yahoo Finance (unofficial endpoint)
- Analyst consensus and targets: fixed TipRanks snapshot of 2026-12-29 (its terms ban automated reading).
- Trend lines: seconds (live only), minutes, hours, days or weeks, chosen on the page
- Market cap: estimated from the latest price

## Related ETFs
`ETFS` in `scripts/fetch_quotes.py` lists the ones that always have a price; any other US ticker works while live prices are on. The starting row is in `site/etfs.js`, and each visitor's edits stay in their browser.

## Support and resistance
Worked out once a day from a year of finished daily prices (`levels` in `scripts/fetch_quotes.py`): swing highs and lows (the extreme of the 5 days on either side) plus the year's high and low, merged when they are within half an average day's range. The page (`technical` in `site/app.js`) shows the nearest level on each side and marks a break once the price is a tenth of an average day's range past a level it had not passed at the last close. Each break is announced once per level and trading day, with its own sound above and below (`site/sounds`, supplied by the site owner, who holds the rights to use them publicly). **My sounds** replaces either with a file kept in the visitor's browser.

## Alerts and world markets

Headlines come from Yahoo Finance search with each scheduled refresh, so they can be 10 to 20 minutes late. **Instant news** streams them from Alpaca with the visitor's own keys, kept only in their browser. Each headline gets an icon (analyst note, important news, regular update) from the words in it, see `type` in `site/alerts.js`; the word lists there are what to edit when one is sorted wrongly. Price-move alerts are worked out in the page (`site/alerts.js`).

Market hours and 2027 holidays are listed in `site/markets.js`. **Update them each December.** Korea's 2027 holidays are projected dates.

## Live prices

**Go live** connects the visitor's browser to Yahoo Finance's website stream, redrawn once a second, from pre-market to after-hours. The stream and the price feed are unofficial, and Yahoo's terms do not allow automated access without permission, so either could stop working.

Run locally: `python3 -m http.server -d site`. Tests: `python3 tests/test_fetch.py`.
