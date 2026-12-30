import json, pathlib, sys, unittest
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "scripts"))
import fetch_quotes as f

Q = dict(regular=100, regular_time=1000, previous=90, last=101, last_time=2000)


class T(unittest.TestCase):
    def test_new_trade_rolls_baseline(self):
        h = dict(price=99, priceTime=f.iso(1000))
        f.apply_quote(h, Q, "then", now=2000)
        self.assertEqual((h["price"], h["checkPrice"], h["checkTime"], h["base"]), (101, 99, "then", 100))

    def test_same_trade_keeps_last_move(self):
        h = dict(price=101, priceTime=f.iso(2000), checkPrice=99, checkTime="then")
        f.apply_quote(h, Q, "later", now=2000)
        self.assertEqual((h["checkPrice"], h["checkTime"]), (99, "then"))

    def test_regular_session_uses_previous_close(self):
        h = {}
        f.apply_quote(h, {**Q, "last": 100, "last_time": 1000}, "then", now=2000)
        self.assertEqual(h["base"], 90)
        self.assertNotIn("checkPrice", h)

    def test_no_premarket_trade_keeps_after_hours_price(self):
        h = dict(price=101, priceTime=f.iso(2000), checkPrice=99, checkTime="then")
        f.apply_quote(h, {**Q, "last": 100, "last_time": 1000}, "later", now=90000)
        self.assertEqual((h["price"], h["checkPrice"], h["base"]), (101, 99, 100))

    def test_next_day_compares_with_last_close(self):
        h = {}
        f.apply_quote(h, {**Q, "last": 100, "last_time": 1000}, "then", now=90000)
        self.assertEqual(h["base"], 100)

    def test_market_cap_follows_price(self):
        h = dict(price=99, priceTime=f.iso(1000), shares=10)
        f.apply_quote(h, Q, "then", now=2000)
        self.assertEqual(h["marketCap"], 1010)

    def test_trend_keeps_last_price_per_hour(self):
        meta = dict(regularMarketPrice=4, regularMarketTime=3700, previousClose=1,
                    currentTradingPeriod=dict(regular=dict(start=0, end=9000)))
        raw = json.dumps(dict(chart=dict(result=[dict(meta=meta, timestamp=[1800, 1860, 3600, 3660],
                         indicators=dict(quote=[dict(close=[2, 3, 4, None])]))])))
        self.assertEqual(f.parse_quote(raw)["trend"], [[0, 3], [3600, 4]])

    def test_weeks_keep_last_close(self):
        d = 86400
        got = f.day_week([(4 * d, 1), (8 * d, 2), (11 * d, 3)])  # Mon and Fri, then next Mon
        self.assertEqual(got["weeks"], [[8 * d, 2], [11 * d, 3]])
        self.assertEqual(len(got["days"]), 3)

    def test_levels_from_swings(self):
        d = 86400
        # Highs peak at 120 (day 7) and 121 (day 20), lows bottom at 90 (day 14).
        mid = [100] * 28
        bars = [(i * d + 60000, m + 5, m - 5, m) for i, m in enumerate(mid)]
        bars[7], bars[20], bars[14] = (7 * d + 60000, 120, 95, 100), (20 * d + 60000, 121, 95, 100), (14 * d + 60000, 105, 90, 100)
        got = f.levels(bars, now=40 * d)
        prices = [p for p, _ in got["points"]]
        self.assertEqual((prices[0], prices[-1], got["points"][-1][1], got["close"]), (90, 121, 2, 100))

    def test_levels_ignore_unfinished_day(self):
        d = 86400
        bars = [(i * d + 54000, 105, 95, 100) for i in range(20)] + [(20 * d + 54000, 200, 95, 190)]
        self.assertEqual(f.levels(bars, now=20 * d + 60000)["close"], 100)
        self.assertEqual(f.levels(bars, now=20 * d + 80000)["close"], 190)

    def test_etf_keeps_old_price_when_source_fails(self):
        first = f.etf_view(None, "SMH", dict(Q, name="Chips"))
        self.assertEqual((first["price"], first["name"]), (101, "Chips"))
        self.assertEqual(f.etf_view(first, "SMH", None), first)
        self.assertNotIn("price", f.etf_view(None, "SMH", None))

    def test_news_without_publisher_or_tickers(self):
        raw = json.dumps(dict(news=[dict(uuid="1", title="Micron up", link="https://x", providerPublishTime=5)]))
        self.assertEqual(f.parse_news(raw), [dict(id="1", headline="Micron up", url="https://x", source="", time=5, symbols=[])])

    def test_overnight_trade_is_still_after_hours(self):
        q = dict(regular=100, previous=90, last=101, period=dict(regular=dict(start=9e9, end=9e9)))
        label = lambda gap: f.fund_view(dict(name="x"), {**q, "regular_time": 1000, "last_time": 1000 + gap * 3600})["ext"]["label"]
        self.assertEqual([label(3.9), label(12.5)], ["After hours", "Pre-market"])

    def test_holdings_skip_swaps_and_cash(self):
        head = "Fund\n\nTradeDate,AccountTicker,StockTicker,SecurityDescription,Shares,Price,MarketValue,Cusip,HoldingsPercent\n"
        row = "12/29/2026 12:00:00 AM,SOXL,{},{},1,1,5,x,{}\n"
        raw = head + row.format("", "ICESEMI SWAP", 50) + "".join(row.format("A" + chr(65 + i), "CO", i) for i in range(12))
        date, top = f.parse_holdings(raw)
        self.assertEqual((date, len(top), top[0]["symbol"]), ("2026-12-29", 10, "AL"))


unittest.main()
