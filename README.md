# SOXL holdings tracker

A page showing the SOXL price and its top 10 holdings, with an arrow, last price and % change since the last check.

`.github/workflows/site.yml` refreshes the prices about every 10 minutes from pre-market to after-hours and publishes `site/` to GitHub Pages. GitHub may start scheduled runs late, and pauses them after 60 days without a commit.

**One-time setup:** Settings > Pages > Source > **GitHub Actions**.

- Holdings and weights: Direxion's daily file
- Prices: Yahoo Finance (unofficial endpoint)
- Analyst consensus and targets: fixed TipRanks snapshot of 2026-12-29 (its terms ban automated reading).
- Market cap: estimated from the latest price

Run locally: `python3 -m http.server -d site`. Tests: `python3 tests/test_fetch.py`.
