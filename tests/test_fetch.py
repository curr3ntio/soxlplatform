import pathlib, sys, unittest
sys.path.insert(0, str(pathlib.Path(__file__).parent.parent / "scripts"))
import fetch_quotes as f

Q = dict(regular=100, regular_time=1000, previous=90, last=101, last_time=2000)


class T(unittest.TestCase):
    def test_new_trade_rolls_baseline(self):
        h = dict(price=99, priceTime=f.iso(1000))
        f.apply_quote(h, Q, "then")
        self.assertEqual((h["price"], h["checkPrice"], h["checkTime"], h["base"]), (101, 99, "then", 100))

    def test_same_trade_keeps_last_move(self):
        h = dict(price=101, priceTime=f.iso(2000), checkPrice=99, checkTime="then")
        f.apply_quote(h, Q, "later")
        self.assertEqual((h["checkPrice"], h["checkTime"]), (99, "then"))

    def test_regular_session_uses_previous_close(self):
        h = {}
        f.apply_quote(h, {**Q, "last": 100, "last_time": 1000}, "then")
        self.assertEqual(h["base"], 90)
        self.assertNotIn("checkPrice", h)

    def test_market_cap_follows_price(self):
        h = dict(price=99, priceTime=f.iso(1000), shares=10)
        f.apply_quote(h, Q, "then")
        self.assertEqual(h["marketCap"], 1010)

    def test_holdings_skip_swaps_and_cash(self):
        head = "Fund\n\nTradeDate,AccountTicker,StockTicker,SecurityDescription,Shares,Price,MarketValue,Cusip,HoldingsPercent\n"
        row = "12/29/2026 12:00:00 AM,SOXL,{},{},1,1,5,x,{}\n"
        raw = head + row.format("", "ICESEMI SWAP", 50) + "".join(row.format("A" + chr(65 + i), "CO", i) for i in range(12))
        date, top = f.parse_holdings(raw)
        self.assertEqual((date, len(top), top[0]["symbol"]), ("2026-12-29", 10, "AL"))


unittest.main()
