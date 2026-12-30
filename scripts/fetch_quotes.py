"""Refresh site/data/quotes.json. Standard library only.

Usage: fetch_quotes.py PREVIOUS_JSON OUTPUT_JSON

Holdings and weights: Direxion's daily holdings file. Prices: Yahoo Finance.
Market cap is the latest price times the share count implied by the 29 Dec 2026
snapshot. Analyst figures are that snapshot's and are not refreshed: no free
source permits it. A source that fails keeps the previous values and adds a
warning, so one outage never blanks the page.
"""
import csv, io, json, os, re, sys, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

FUND, TOP = "SOXL", 10
# ETFs a visitor can add to the related row without live prices.
ETFS = ("SOXX SMH SOXS USD SSG XSD PSI FTXL SOXQ SMHX CHPX DRAM QQQ TQQQ SQQQ SPY IWM DIA XLK VGT TECL TECS "
        "SPXL UPRO AIQ BOTZ IGV ARKK EWY EWT KORU NVDL AMDL MUU").split()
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
    q = dict(name=m.get("longName"), regular=m["regularMarketPrice"], regular_time=m["regularMarketTime"],
             previous=m.get("previousClose") or m["chartPreviousClose"],
             period=m["currentTradingPeriod"])
    q["last"], q["last_time"] = q["regular"], q["regular_time"]
    closes = r.get("indicators", {}).get("quote", [{}])[0].get("close") or []
    points = [(t, c) for t, c in zip(r.get("timestamp") or [], closes) if c is not None]
    # Trend lines: the last 30 one-minute prices, and the last price in each hour of the day.
    q["minutes"] = [[t // 60 * 60, round(c, 2)] for t, c in points[-30:]]
    q["trend"] = [[t, round(c, 2)] for t, c in {t // 3600 * 3600: c for t, c in points}.items()]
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
        date = datetime.strptime(row["TradeDate"].split()[0], "%m/%d/%Y").strftime("%Y-%m-%d")
        total[s] = dict(symbol=s, name=row["SecurityDescription"].title(), weight=w,
                        marketValue=number(row["MarketValue"]))
    if len(total) < TOP:
        raise ValueError("fewer holdings than expected")
    return date, sorted(total.values(), key=lambda h: -h["weight"])[:TOP]


def history(sym):
    y = json.loads(get(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=1y&interval=1d"))["chart"]["result"][0]
    q = y["indicators"]["quote"][0]
    bars = [b for b in zip(y["timestamp"], q["high"], q["low"], q["close"]) if None not in b]
    points = [(t, round(c, 2)) for t, _, _, c in bars]
    return dict(yearGain=round((points[-1][1] / points[0][1] - 1) * 100, 2), levels=levels(bars), **day_week(points))


def levels(bars, now=None):
    """Support and resistance from a year of finished days, as (time, high, low, close).

    A level is a swing high or low (the extreme of the 5 days on either side), or the
    year's high or low. Levels within half a normal day's range of each other are merged.
    """
    ny = datetime.fromtimestamp(now or time.time(), ZoneInfo("America/New_York"))
    if eastern_day(bars[-1][0]) == ny.date() and ny.hour * 60 + ny.minute < 975:  # today is not finished
        bars = bars[:-1]
    highs, lows = [b[1] for b in bars], [b[2] for b in bars]
    inner = range(5, len(bars) - 5)
    top, bottom = max(highs), min(lows)
    swings = {("h", i): highs[i] for i in inner if highs[i] == max(highs[i - 5:i + 6])}
    swings |= {("l", i): lows[i] for i in inner if lows[i] == min(lows[i - 5:i + 6])}
    swings |= {("h", highs.index(top)): top, ("l", lows.index(bottom)): bottom}
    # Average true range over 14 days: the size of a normal day's move.
    ranges = [max(h, prev[3]) - min(l, prev[3]) for prev, (_, h, l, _) in zip(bars, bars[1:])][-14:]
    size = sum(ranges) / len(ranges)
    groups = []
    for p in sorted(swings.values()):
        if groups and p - groups[-1][0] <= size / 2:
            groups[-1].append(p)
        else:
            groups.append([p])
    price = lambda g: top if top in g else bottom if bottom in g else sum(g) / len(g)
    return dict(day=str(eastern_day(bars[-1][0])), close=round(bars[-1][3], 2), range=round(size, 2),
                points=[[round(price(g), 2), len(g)] for g in groups])


def day_week(points):
    """Daily closes -> the last 22 days, and the last close of each of the last 26 weeks."""
    weeks = {tuple(datetime.fromtimestamp(t, timezone.utc).isocalendar())[:2]: [t, c] for t, c in points}
    return dict(days=[list(p) for p in points[-22:]], weeks=list(weeks.values())[-26:])


def quote(sym):
    return parse_quote(get(f"https://query1.finance.yahoo.com/v8/finance/chart/{sym}?range=1d&interval=1m&includePrePost=true"))


def fund_view(old, q):
    ch = q["regular"] - q["previous"]
    reg = q["period"]["regular"]
    f = dict(symbol=FUND, name=old["name"], price=round(q["regular"], 2), change=round(ch, 2),
             changePct=round(ch / q["previous"] * 100, 2), time=iso(q["regular_time"]),
             regular=q["regular"], previous=q["previous"], regularTime=iso(q["regular_time"]),
             open=reg["start"] <= time.time() < reg["end"], ext=None)
    if q["last_time"] > q["regular_time"] and not f["open"]:
        d = q["last"] - q["regular"]
        f["ext"] = dict(label="Pre-market" if q["last_time"] - q["regular_time"] > 6 * 3600 else "After hours",
                        price=round(q["last"], 2), change=round(d, 2),
                        changePct=round(d / q["regular"] * 100, 2), time=iso(q["last_time"]))
    return f


def eastern_day(ts):
    return datetime.fromtimestamp(ts, ZoneInfo("America/New_York")).date()


def apply_quote(h, q, prev_checked, now=None):
    """Roll the 'last check' baseline only when a newer trade has arrived."""
    new_time = iso(q["last_time"])
    # Before a stock's first pre-market trade Yahoo falls back to the 4 PM close,
    # so never replace a later after-hours price with an older one.
    if new_time > (h.get("priceTime") or ""):
        if h.get("price") is not None:
            h["checkPrice"], h["checkTime"] = h["price"], prev_checked
        h["price"], h["priceTime"] = round(q["last"], 2), new_time
        if h.get("shares"):
            h["marketCap"] = h["shares"] * h["price"]
    # The live view needs both closes to pick the right one as the session changes.
    h.update(regular=q["regular"], previous=q["previous"], regularTime=iso(q["regular_time"]))
    if q.get("trend"):
        h["trend"], h["minutes"] = q["trend"], q["minutes"]
    # Outside the regular session, and from the next day on, compare with that session's close.
    after = h["priceTime"] > iso(q["regular_time"]) or eastern_day(now or time.time()) > eastern_day(q["regular_time"])
    h["base"] = round(q["regular"] if after else q["previous"], 2)


def etf_view(old, sym, q):
    e = dict(old or {}, symbol=sym)
    if q:
        apply_quote(e, q, None)
        e["name"] = q["name"] or sym
    keep = ("symbol", "name", "price", "priceTime", "regular", "previous", "regularTime", "base")
    return {k: e[k] for k in keep if k in e}


def refresh(old):
    new, warn = json.loads(json.dumps(old)), []
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    known = {h["symbol"]: h for h in old["holdings"]}
    daily = old.get("fundamentalsDate") != today or any("levels" not in h for h in old["holdings"] + [old["fund"]])
    if daily:
        try:
            new["holdingsDate"], top = parse_holdings(get(f"https://www.direxion.com/holdings/{FUND}.csv"))
            new["holdings"] = [{**known.get(h["symbol"], {}), **h,
                                "name": known.get(h["symbol"], h)["name"]} for h in top]
        except Exception as e:
            print("holdings:", repr(e), file=sys.stderr)
            warn.append("The holdings list could not be updated today.")
    def attempt(job):
        fn, sym = job
        try:
            return fn(sym)
        except Exception as e:
            print(fn.__name__, sym, repr(e), file=sys.stderr)

    symbols = [h["symbol"] for h in new["holdings"]]
    with ThreadPoolExecutor(4) as pool:
        quotes = list(pool.map(attempt, [(quote, s) for s in symbols + [FUND]]))
        gains = list(pool.map(attempt, [(history, s) for s in symbols + [FUND]])) if daily else []
        etfs = list(pool.map(attempt, [(quote, s) for s in ETFS]))
    before = {e["symbol"]: e for e in old.get("etfs", [])}
    views = [etf_view(before.get(s), s, q) for s, q in zip(ETFS, etfs)]
    new["etfs"] = [e for e in views if "price" in e]
    for h, q in zip(new["holdings"], quotes):
        if q:
            apply_quote(h, q, old["generatedAt"])
    for h, g in zip(new["holdings"], gains):
        if g is not None:
            h.update(g)
    missed = [s for s, q in zip(symbols + [FUND], quotes) if not q]
    missed_f = [s for s, g in zip(symbols + [FUND], gains) if g is None]
    if not any(quotes):
        raise SystemExit("No prices could be loaded; keeping the published data.")
    if quotes[-1]:
        new["fund"] = fund_view(old["fund"], quotes[-1])
    found = gains[-1]["levels"] if gains and gains[-1] else old["fund"].get("levels")
    if found:
        new["fund"]["levels"] = found
    if missed:
        warn.append("Prices not updated for " + ", ".join(missed) + ".")
    if missed_f:
        warn.append("Yearly gain, support and resistance, and daily history not updated for " + ", ".join(missed_f) + ".")
    if daily and not missed_f:
        new["fundamentalsDate"] = today
    new.update(generatedAt=iso(time.time()), snapshot=False, warnings=warn)
    return new


def parse_news(raw):
    """Yahoo search results -> headlines with a link and the tickers they are tagged with."""
    return [dict(id=n["uuid"], headline=n["title"], url=n["link"], source=n.get("publisher", ""),
                 time=n["providerPublishTime"], symbols=n.get("relatedTickers", []))
            for n in json.loads(raw).get("news", [])]


def news(symbols):
    def search(sym):
        return parse_news(get(f"https://query1.finance.yahoo.com/v1/finance/search?q={sym}&newsCount=10&quotesCount=0"))
    with ThreadPoolExecutor(4) as pool:
        found = {n["id"]: n for batch in pool.map(search, symbols) for n in batch}
    items = sorted(found.values(), key=lambda n: -n["time"])
    return dict(checkedAt=iso(time.time()), items=[n for n in items if n["time"] > time.time() - 86400][:80])


if __name__ == "__main__":
    with open(sys.argv[1]) as f:
        result = refresh(json.load(f))
    with open(sys.argv[2], "w") as f:
        json.dump(result, f, indent=1)
    print("updated", result["generatedAt"], result["warnings"])
    try:
        headlines = news([h["symbol"] for h in result["holdings"]])
        with open(os.path.join(os.path.dirname(sys.argv[2]), "news.json"), "w") as f:
            json.dump(headlines, f, indent=1)
        print("news", len(headlines["items"]))
    except Exception as e:  # keep the headlines already published
        print("news:", repr(e), file=sys.stderr)
