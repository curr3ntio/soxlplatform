"""Refresh site/data/quotes.json. Standard library only.

Usage: fetch_quotes.py PREVIOUS_JSON OUTPUT_JSON

Holdings and weights: Direxion's daily holdings file. Prices: Yahoo Finance.
Market cap and analyst targets: Nasdaq. A source that fails keeps the previous
values and adds a warning, so one outage never blanks the page.
"""
import csv, io, json, re, sys, time, urllib.request
from datetime import datetime, timezone

FUND, TOP = "SOXL", 10
UA = {"User-Agent": "Mozilla/5.0", "Accept": "application/json,text/csv,*/*"}


def get(url):
    for attempt in range(3):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
                return r.read().decode("utf-8-sig")
        except OSError:
            if attempt == 2:
                raise
            time.sleep(2 * (attempt + 1))


def iso(ts):
    return datetime.fromtimestamp(ts, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def number(v):
    m = re.search(r"-?[\d,]*\.?\d+", str(v or ""))
    return float(m.group().replace(",", "")) if m else None


def parse_quote(raw):
    """Yahoo 1-day chart -> regular price, previous close and latest trade."""
    r = json.loads(raw)["chart"]["result"][0]
    m = r["meta"]
    q = dict(regular=m["regularMarketPrice"], regular_time=m["regularMarketTime"],
             previous=m.get("previousClose") or m["chartPreviousClose"],
             period=m["currentTradingPeriod"])
    q["last"], q["last_time"] = q["regular"], q["regular_time"]
    closes = r.get("indicators", {}).get("quote", [{}])[0].get("close") or []
    points = [(t, c) for t, c in zip(r.get("timestamp") or [], closes) if c is not None]
    reg = q["period"]["regular"]
    if points and points[-1][0] > q["regular_time"] and not reg["start"] <= points[-1][0] < reg["end"]:
        q["last_time"], q["last"] = points[-1]
    return q


def parse_holdings(raw):
    """Direxion CSV -> (date, top stock holdings). Swaps and cash are skipped."""
    lines = raw.splitlines()
    start = next(i for i, l in enumerate(lines) if "StockTicker" in l)
    total = {}
    date = None
    for row in csv.DictReader(io.StringIO("\n".join(lines[start:]))):
        s, w = (row.get("StockTicker") or "").strip(), number(row.get("HoldingsPercent"))
        if not re.fullmatch(r"[A-Z]{1,5}", s) or w is None or "SWAP" in row["SecurityDescription"].upper():
            continue
        date = row["TradeDate"]
        total[s] = dict(symbol=s, name=row["SecurityDescription"].title(), weight=w,
                        marketValue=number(row["MarketValue"]))
    if len(total) < TOP:
        raise ValueError("fewer holdings than expected")
    return date, sorted(total.values(), key=lambda h: -h["weight"])[:TOP]


def consensus(buy, hold, sell):
    n = buy + hold + sell
    if not n:
        return None
    score = (buy - sell) / n
    return ("Strong Buy" if score >= .7 else "Moderate Buy" if score >= .3 else
            "Hold" if score > -.3 else "Moderate Sell" if score > -.7 else "Strong Sell")


def fundamentals(sym):
    out = {}
    s = json.loads(get(f"https://api.nasdaq.com/api/quote/{sym}/summary?assetclass=stocks"))
    out["marketCap"] = number(s["data"]["summaryData"]["MarketCap"]["value"])
    t = json.loads(get(f"https://api.nasdaq.com/api/analyst/{sym}/targetprice"))
    o = t["data"]["consensusOverview"]
    out["target"] = number(o["priceTarget"])
    out["consensus"] = consensus(*(int(o.get(k) or 0) for k in ("buy", "hold", "sell")))
    y = json.loads(get(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=1y&interval=1d"))["chart"]["result"][0]
    c = [x for x in y["indicators"]["quote"][0]["close"] if x is not None]
    out["yearGain"] = round((c[-1] / c[0] - 1) * 100, 2)
    return {k: v for k, v in out.items() if v is not None}


def quote(sym):
    return parse_quote(get(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=1d&interval=1m&includePrePost=true"))


def fund_view(old, q):
    ch = q["regular"] - q["previous"]
    reg = q["period"]["regular"]
    f = dict(symbol=FUND, name=old["name"], price=round(q["regular"], 2), change=round(ch, 2),
             changePct=round(ch / q["previous"] * 100, 2), time=iso(q["regular_time"]),
             open=reg["start"] <= time.time() < reg["end"], ext=None)
    if q["last_time"] > q["regular_time"] and not f["open"]:
        d = q["last"] - q["regular"]
        f["ext"] = dict(label="Pre-market" if q["last_time"] < reg["start"] else "After hours",
                        price=round(q["last"], 2), change=round(d, 2),
                        changePct=round(d / q["regular"] * 100, 2), time=iso(q["last_time"]))
    return f


def apply_quote(h, q, prev_checked):
    """Roll the 'last check' baseline only when a newer trade has arrived."""
    new_time = iso(q["last_time"])
    if h.get("priceTime") != new_time:
        if h.get("price") is not None:
            h["checkPrice"], h["checkTime"] = h["price"], prev_checked
        h["price"], h["priceTime"] = round(q["last"], 4), new_time
    # Outside the regular session, compare with that session's close.
    h["base"] = q["regular"] if q["last_time"] > q["regular_time"] else q["previous"]


def refresh(old):
    new, warn = json.loads(json.dumps(old)), []
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    known = {h["symbol"]: h for h in old["holdings"]}
    daily = old.get("fundamentalsDate") != today
    if daily:
        try:
            new["holdingsDate"], top = parse_holdings(get(f"https://www.direxion.com/holdings/{FUND}.csv"))
            new["holdings"] = [{**known.get(h["symbol"], {}), **h,
                                "name": known.get(h["symbol"], h)["name"]} for h in top]
        except Exception as e:
            print("holdings:", repr(e), file=sys.stderr)
            warn.append("The holdings list could not be updated today.")
    updated, missed, missed_f = 0, [], []
    for h in new["holdings"]:
        try:
            apply_quote(h, quote(h["symbol"]), old["generatedAt"])
            updated += 1
        except Exception as e:
            print(h["symbol"], repr(e), file=sys.stderr)
            missed.append(h["symbol"])
        if daily:
            try:
                h.update(fundamentals(h["symbol"]))
            except Exception as e:
                print(h["symbol"], "fundamentals:", repr(e), file=sys.stderr)
                missed_f.append(h["symbol"])
    if not updated:
        raise SystemExit("No prices could be loaded; keeping the published data.")
    try:
        new["fund"] = fund_view(old["fund"], quote(FUND))
    except Exception as e:
        print(FUND, repr(e), file=sys.stderr)
        missed.append(FUND)
    if missed:
        warn.append("Prices not updated for " + ", ".join(missed) + ".")
    if missed_f:
        warn.append("Analyst and market cap figures not updated for " + ", ".join(missed_f) + ".")
    if daily and not missed_f:
        new["fundamentalsDate"] = today
    new.update(generatedAt=iso(time.time()), snapshot=False, warnings=warn)
    return new


if __name__ == "__main__":
    with open(sys.argv[1]) as f:
        result = refresh(json.load(f))
    with open(sys.argv[2], "w") as f:
        json.dump(result, f, indent=1)
    print("updated", result["generatedAt"], result["warnings"])
