"""Writes site/data/quotes.json from the 29 Dec 2026 TipRanks screenshots.

Only used so the page has something to show before the first live refresh.
"""
import json, pathlib
R = """AVGO|Broadcom Inc.|5.48|807.92e6|397.25|-0.73|1.91e12|13.75|Strong Buy|487.89
AMD|Advanced Micro Devices|5.02|739.67e6|476.28|-0.67|789.05e9|123.73|Strong Buy|661.61
MU|Micron Technology|4.91|724.27e6|710.29|-2.06|859.51e9|165.17|Strong Buy|1286.45
INTC|Intel|4.30|634.04e6|57.32|-0.18|303.33e9|57.83|Hold|85.07
NVDA|Nvidia Corporation|4.15|611.51e6|139.55|-0.56|3.40e12|-24.80|Strong Buy|217.36
MRVL|Marvell Technology|2.47|364.41e6|158.60|-1.02|141.05e9|85.70|Strong Buy|266.54
MPWR|Monolithic Power Systems|2.43|358.61e6|1420.39|-5.67|70.00e9|50.57|Strong Buy|1781.25
NXPI|NXP Semiconductors|2.32|341.30e6|269.53|0.39|67.43e9|18.76|Moderate Buy|290.47
TXN|Texas Instruments|2.30|339.50e6|292.15|0.14|268.37e9|65.80|Moderate Buy|332.86
ADI|Analog Devices|2.29|336.84e6|358.56|-0.08|173.44e9|29.46|Strong Buy|437.55"""
rows = []
for line in R.splitlines():
    s, n, w, mv, p, ch, cap, yr, con, t = line.split("|")
    p, ch = float(p), float(ch)
    rows.append(dict(symbol=s, name=n, weight=float(w), marketValue=float(mv), price=p,
                     priceTime=None, base=round(p - ch, 4), checkPrice=None, checkTime=None,
                     marketCap=float(cap), shares=round(float(cap) / p), yearGain=float(yr), consensus=con, target=float(t)))
out = dict(generatedAt="2026-12-30T00:26:00Z", snapshot=True, holdingsDate="2026-12-29", fundamentalsDate=None, analystDate="2026-12-29",
           fund=dict(symbol="SOXL", name="Direxion Daily Semiconductor Bull 3x Shares", price=37.20,
                     change=-2.29, changePct=-5.79, time="2026-12-29T21:00:00Z", open=False,
                     ext=dict(label="After hours", price=36.86, change=-0.34, changePct=-0.91,
                              time="2026-12-30T00:26:00Z")),
           holdings=rows, warnings=[])
p = pathlib.Path(__file__).parent.parent / "site/data/quotes.json"
p.write_text(json.dumps(out, indent=1) + "\n")
