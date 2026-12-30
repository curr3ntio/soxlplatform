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

    def test_consensus(self):
        self.assertEqual([f.consensus(*x) for x in ((9, 1, 0), (5, 5, 0), (2, 8, 1), (0, 0, 0))],
                         ["Strong Buy", "Moderate Buy", "Hold", None])


unittest.main()
