"use strict";
const $ = id => document.getElementById(id);
const DATA = "data/quotes.json";
let data = null, sort = { key: "weight", dir: -1 }, sortedAt = 0;
try { sort = JSON.parse(localStorage.getItem("sort")) || sort; } catch { /* keep the default */ }

const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const num = (v, d = 2) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const has = v => typeof v === "number" && isFinite(v);
const usd = v => has(v) ? "$" + num(v) : "–";
const pct = v => has(v) ? num(v) + "%" : "–";
const big = v => !has(v) ? "–" : v >= 1e12 ? `$${num(v / 1e12)}T` : v >= 1e9 ? `$${num(v / 1e9)}B` : `$${num(v / 1e6)}M`;
const dir = v => !has(v) ? "flat" : v > 0 ? "up" : v < 0 ? "down" : "flat";
const time = (iso, opts) => new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", hour: "numeric", minute: "2-digit", ...opts }) + " ET";
const stamp = iso => time(iso, { month: "short", day: "numeric" });

function move(change, percent) {
  if (!has(change)) return `<span class="flat">–</span>`;
  const d = dir(change);
  const [arrow, word] = { up: ["▲", "Up"], down: ["▼", "Down"], flat: ["■", "Unchanged"] }[d];
  return `<span class="${d}"><span aria-hidden="true">${arrow}</span><span aria-label="${word}"></span> $${num(Math.abs(change))} (${num(Math.abs(percent))}%)</span>`;
}

const TRENDS = {
  seconds: ["Seconds", "Last 30 one-second prices"],
  minutes: ["Minutes", "Last 30 one-minute prices"],
  hours: ["Hours", "Latest trading day, hour by hour"],
  days: ["Days", "Last 22 trading days"],
  weeks: ["Weeks", "Last 26 weeks"],
};
let step = localStorage.getItem("trend-step");
if (!TRENDS[step]) step = "hours";

function renderSteps() {
  $("steps").innerHTML = Object.entries(TRENDS).map(([k, [name]]) =>
    `<label><input type="radio" name="step" value="${k}"${k === step ? " checked" : ""}><span>${name}</span></label>`).join("");
}
function stepHint() {
  $("hint").textContent = step !== "seconds" ? TRENDS[step][1]
    : !Live.on ? "Seconds need live prices. Press Go live to draw them."
    : TRENDS.seconds[1] + ". Lines appear as trades arrive.";
}

// Trend line: green where the price rose, red where it fell.
function spark(h) {
  const v = Live.trend(h, step);
  if (v.length < 2) return `<span class="spark"></span>`;
  const W = 120, H = 32, lo = Math.min(...v), hi = Math.max(...v);
  const xy = v.map((p, i) => [2 + i / (v.length - 1) * (W - 4), hi === lo ? H / 2 : 2 + (hi - p) / (hi - lo) * (H - 4)].map(n => n.toFixed(1)).join(" "));
  const runs = [];
  for (let i = 1; i < v.length; i++) {
    const d = dir(v[i] - v[i - 1]), run = runs.at(-1);
    if (run && run.d === d) run.pts.push(xy[i]); else runs.push({ d, pts: [xy[i - 1], xy[i]] });
  }
  const label = `${TRENDS[step][1]}: started ${usd(v[0])}, low ${usd(lo)}, high ${usd(hi)}, latest ${usd(v.at(-1))}, ${v.at(-1) < v[0] ? "down" : "up"} ${num(Math.abs(v.at(-1) / v[0] - 1) * 100)}%`;
  return `<svg class="spark" preserveAspectRatio="none" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${label}"><title>${label}</title><rect width="${W}" height="${H}" fill="none" pointer-events="all"/>${runs.map(r => `<polyline class="${r.d}" points="${r.pts.join(" ")}"/>`).join("")}</svg>`;
}

// Support and resistance: the nearest past turning points below and above the price.
// "Broke" means the price has passed a level since the last finished day, by a tenth of a
// normal day's move, so that a few cents either way do not count.
function technical(l, price) {
  if (!l || !has(price)) return null;
  const all = l.points.map(p => p[0]), gap = l.range / 10;
  const support = all.filter(p => p < price).at(-1), resistance = all.find(p => p >= price);
  const over = all.filter(p => p > l.close && p <= price - gap).at(-1), under = all.find(p => p < l.close && p >= price + gap);
  const broke = has(over) ? { dir: "up", level: over } : has(under) ? { dir: "down", level: under } : null;
  const near = p => has(p) && Math.abs(price - p) <= l.range / 4;
  const testing = broke ? null : near(resistance) && resistance > l.close ? "resistance" : near(support) && support < l.close ? "support" : null;
  const away = Math.min(...[support, resistance].filter(has).map(p => Math.abs(p / price - 1) * 100));
  return { support, resistance, broke, testing, away: broke ? 0 : away, day: l.day };
}
function levelsView(t, price) {
  if (!t) return `<span class="flat">–</span>`;
  const line = (name, p, none) => `<span class="lv"><i>${name}</i> ${has(p) ? `${usd(p)} <small>${num(Math.abs(p / price - 1) * 100, 1)}%</small>` : `<small>${none}</small>`}</span>`;
  const sign = t.broke ? `<b class="sign broke ${t.broke.dir}">${t.broke.dir === "up" ? "▲ Broke above" : "▼ Broke below"} ${usd(t.broke.level)}</b>`
    : t.testing === "resistance" ? `<b class="sign up">Close to upside break <span aria-hidden="true">😎</span></b>`
    : t.testing ? `<b class="sign down">Close to downside break <span aria-hidden="true">😮\u200d💨</span></b>` : "";
  return sign + line("Resistance", t.resistance, "none, at 1-year high") + line("Support", t.support, "none, at 1-year low");
}

// Derived figures: "check" compares with the previous price refresh, "day" with the last close.
// With live prices, "check" is the moment the page went live or Restart check was pressed.
function derive(h) {
  const t = Live.get(h);
  if (t) h = { ...h, price: t.price, base: Live.base(h, t.time), marketCap: h.shares ? h.shares * t.price : h.marketCap };
  if (t) h = { ...h, checkPrice: t.first, checkTime: Live.since };
  const diff = (a, b) => has(a) && has(b) && b ? [a - b, (a / b - 1) * 100] : [null, null];
  const [check, checkPct] = diff(h.price, h.checkPrice);
  const [day, dayPct] = diff(h.price, h.base);
  const [, upside] = diff(h.target, h.price);
  const tech = technical(h.levels, h.price);
  return { ...h, check, checkPct, day, dayPct, upside, tech, away: tech ? tech.away : null };
}

// The time most rows are measured from. A row with an older starting point shows its own.
let since = null;
const start = iso => stamp(iso).replace(" ET", "").replace(/\s/g, "\u00a0");
function setSince(rows) {
  since = Live.active() ? Live.since : rows.map(r => r.checkTime).filter(Boolean).sort().at(-1) || null;
}
const heading = (key, label) => key === "checkPct" ? (since ? start(since) : "Change") : label;

const COLS = [
  ["symbol", "Name", h => `<a href="https://www.tipranks.com/stocks/${esc(h.symbol.toLowerCase())}" target="_blank" rel="noopener">${esc(h.symbol)}</a><small title="${esc(h.name)}">${esc(h.name)}</small>`],
  ["price", "Last price", h => `${usd(h.price)}${spark(h)}<small class="when">${esc(Live.label(h))}</small>`],
  ["checkPct", "Since", h => `<span class="check">${move(h.check, h.checkPct)}</span>${h.checkTime && h.checkTime !== since ? `<small class="own">${start(h.checkTime)}</small>` : ""}`],
  ["dayPct", "Since last close", h => move(h.day, h.dayPct)],
  ["away", "Support and resistance", h => levelsView(h.tech, h.price)],
  ["weight", "Weight %", h => pct(h.weight)],
  ["marketValue", "Market value", h => big(h.marketValue)],
  ["marketCap", "Market cap", h => big(h.marketCap)],
  ["yearGain", "Yearly gain", h => `<span class="${dir(h.yearGain)}">${pct(h.yearGain)}</span>`],
  ["consensus", "Analyst consensus", h => `<span class="${/buy/i.test(h.consensus || "") ? "buy" : /sell/i.test(h.consensus || "") ? "down" : "flat"}">${esc(h.consensus || "–")}</span>`],
  ["target", "Analyst price target", h => `<span class="target">${usd(h.target)}</span>${has(h.upside) ? `<span class="sub">(${num(Math.abs(h.upside))}% ${h.upside < 0 ? "downside" : "upside"})</span>` : ""}`],
];

const SESSION = { pre: "Pre-market hours", open: "Market hours", post: "After hours", closed: "Market closed" };

function fundView() {
  let f = data.fund;
  const t = Live.get(f);
  if (t) {
    const base = Live.base(f, t.time), change = t.price - base, changePct = change / base * 100;
    const time = new Date(t.time).toISOString(), session = Live.session(t.time);
    f = session === "regular" ? { ...f, price: t.price, change, changePct, time, open: true, ext: null }
      : { ...f, open: false, ext: { label: session === "pre" ? "Pre-market" : "After hours", price: t.price, change, changePct, time } };
  }
  return f;
}

function alertPrices(rows) {
  const f = fundView(), latest = f.ext || f;
  Alerts.prices(rows.map(h => ({ symbol: h.symbol, price: h.price, pct: h.dayPct, tech: h.tech })), { symbol: f.symbol, price: latest.price, pct: latest.changePct, tech: technical(f.levels, latest.price) });
}

// Plays an effect whenever SOXL crosses a whole percent since the last close, up or down.
// Crossing back over the same line needs another 0.3% beyond it, so hovering there does not repeat it.
let steps = null; // { base, cell: whole percent below the price, line: last one crossed }
try { // carry on after a reload, so a step crossed meanwhile is not lost
  const saved = JSON.parse(sessionStorage.getItem("steps"));
  if (saved && Date.now() - saved.at < 6e5) steps = saved;
} catch { /* start fresh */ }
function milestone(pct, base) {
  if (!has(pct)) return;
  let crossed = null;
  // The close can be corrected by a few cents; only a real change starts over.
  if (!steps || Math.abs(base / steps.base - 1) > 0.005) steps = { base, cell: Math.floor(pct), line: null };
  const { cell, line } = steps;
  if (pct >= cell + 1 + (line === cell + 1 ? 0.3 : 0)) { steps.cell = Math.floor(pct); steps.line = steps.cell; crossed = "up"; }
  else if (pct <= cell - (line === cell ? 0.3 : 0)) { steps.cell = Math.ceil(pct) - 1; steps.line = steps.cell + 1; crossed = "down"; }
  steps.at = Date.now();
  sessionStorage.setItem("steps", JSON.stringify(steps));
  if (crossed) celebrate(crossed, `${steps.line > 0 ? "+" : steps.line < 0 ? "−" : ""}${Math.abs(steps.line)}%`);
}
let effect;
// 80 icons falling over the page. One shower at a time: another icon waits its turn, the same
// one is skipped, and a preview starts over.
let shower = null, waiting = null, missed = null;
function confetti(icon, preview) {
  if (document.hidden) { waiting = icon; return; } // shown when the page is looked at again
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches; // fade in place instead of falling
  if (shower && !preview) { if (icon !== shower.icon) waiting = icon; return; }
  if (shower) { clearTimeout(shower.timer); shower.box.remove(); waiting = null; }
  const box = document.createElement("div"), rand = (a, b) => a + Math.random() * (b - a);
  box.className = still ? "confetti still" : "confetti";
  box.setAttribute("aria-hidden", "true");
  box.innerHTML = Array.from({ length: 80 }, (_, i) =>
    `<i style="${still ? `top:${rand(0, 95).toFixed(0)}%;` : ""}left:${(i * 1.25 + rand(-1, 1)).toFixed(1)}%;font-size:${rand(18, 40).toFixed(0)}px;--x:${rand(-90, 90).toFixed(0)}px;--turn:${rand(-540, 540).toFixed(0)}deg;animation-duration:${rand(2.4, 4).toFixed(2)}s;animation-delay:${rand(0, 1.2).toFixed(2)}s">${icon}</i>`).join("");
  document.body.append(box);
  shower = { icon, box, timer: setTimeout(() => {
    box.remove(); shower = null;
    const next = waiting; waiting = null;
    if (next) confetti(next);
  }, 5300) };
}
let shown = ["up", "+1%"]; // the last effect played, for the E key
function celebrate(way, text, preview) {
  shown = [way, text];
  if (document.hidden) { missed = [way, text]; return; }
  const icon = way === "up" ? "🚀" : "📉";
  confetti(icon, preview);
  const t = $("ticker");
  clearTimeout(effect);
  t.querySelector(".burst")?.remove();
  t.classList.remove("go-up", "go-down");
  void t.offsetWidth; // restart the animation
  const b = document.createElement("span");
  b.className = "burst";
  b.setAttribute("aria-hidden", "true");
  b.innerHTML = `<b>${icon} ${text}</b>` + Array.from({ length: 12 }, (_, i) => `<i style="--a:${i * 30}deg;--r:${50 + i % 3 * 22}px"></i>`).join("");
  t.append(b);
  t.classList.add("go-" + way);
  effect = setTimeout(() => { t.classList.remove("go-up", "go-down"); b.remove(); }, 3200);
}
let demo = "down";
$("ticker").addEventListener("click", () => { demo = demo === "up" ? "down" : "up"; celebrate(demo, demo === "up" ? "+1%" : "−1%", true); });
document.addEventListener("keydown", e => {
  if (e.key.toLowerCase() !== "e" || e.repeat || e.metaKey || e.ctrlKey || e.altKey || e.target.closest("input, select, textarea")) return;
  if (data) celebrate(...shown, true);
});

function renderFund() {
  const f = fundView(), sign = v => (v < 0 ? "-" : "+") + num(Math.abs(v));
  const now = SESSION[Markets.state("us").kind];
  // The title is not redrawn with the prices, so its effect can play to the end.
  if (!$("ticker").children.length) $("ticker").innerHTML = `<span class="sr">${esc(f.symbol)}</span>` + [...f.symbol].map((c, i) => `<i aria-hidden="true" style="--i:${i}">${esc(c)}</i>`).join("");
  $("session").textContent = now;
  const latest = f.ext || f;
  milestone(latest.changePct, latest.price - latest.change);
  $("fundbody").innerHTML = `<p class="mute">${esc(f.name)}</p>
    <p class="big">${usd(f.price)} <span class="${dir(f.change)}">${sign(f.change)} (${sign(f.changePct)}%)</span></p>
    <p class="mute">${f.open ? "Market open" : "At close"}: ${stamp(f.time)}</p>` +
    (f.ext ? `<p class="ext"><b class="extprice">${usd(f.ext.price)}</b> <span class="${dir(f.ext.change)}">${sign(f.ext.change)} (${sign(f.ext.changePct)}%)</span><br><span class="mute">${esc(f.ext.label)}: ${stamp(f.ext.time)}</span></p>` : "") +
    (f.levels ? `<div class="fundlevels">${levelsView(technical(f.levels, (f.ext || f).price), (f.ext || f).price)}</div>` : "");
}

function renderTally(rows) {
  const count = w => rows.filter(r => has(r.check) && r.checkTime === since && dir(r.check) === w).length;
  $("tally").innerHTML = since ? `<span class="up">▲ ${count("up")} up</span> · <span class="down">▼ ${count("down")} down</span> since ${time(since)}` : "";
}

// The price box keeps its colour until the next change.
function paint(cell, h) {
  const t = Live.tone(h);
  cell.className = t ? `tone ${t.color} l${t.level}` : "";
  cell.title = t ? t.text : "";
}

// Once a second while live: rewrite only the rows that traded, keeping their order.
function tick(moved) {
  if (!data) return;
  if (moved.has(data.fund.symbol)) renderFund();
  if (Etfs.symbols().some(s => moved.has(s))) Etfs.draw();
  const rows = data.holdings.map(derive), before = since;
  setSince(rows);
  if (since !== before) return render(); // the first live trade moves the starting time
  // Live columns are put back in order every 10 seconds, so rows can be read in between.
  if (["price", "check", "checkPct", "dayPct", "away", "marketCap"].includes(sort.key) && Date.now() - sortedAt > 1e4) return render();
  for (const h of rows) {
    const tr = moved.has(h.symbol) && document.querySelector(`tr[data-symbol="${CSS.escape(h.symbol)}"]`);
    if (!tr) continue;
    COLS.forEach((c, i) => { if (i) tr.cells[i].innerHTML = c[2](h); });
    paint(tr.cells[1], h);
  }
  renderTally(rows);
  alertPrices(rows);
  status();
}

const written = {};
function render() {
  renderFund();
  Etfs.load(data.etfs);

  const rows = data.holdings.map(derive);
  setSince(rows);
  const { key, dir: d } = sort;
  rows.sort((a, b) => {
    const x = a[key], y = b[key];
    if (x == null || y == null) return (x == null) - (y == null);
    return (typeof x === "string" ? x.localeCompare(y) : x - y) * d;
  });
  // Rewritten only when something changed, so a list that is open or a heading in focus is left alone.
  const put = (id, html) => { if (written[id] !== html) { $(id).innerHTML = html; written[id] = html; } };
  const arrow = k => k === key ? `<span class="on">${d < 0 ? "↓" : "↑"}</span>` : `<span class="off">↕</span>`;
  const button = (k, label) => `<button type="button" data-key="${k}" title="Sort. Click again to reverse."><b>${label}</b> ${arrow(k)}</button>`;
  put("head", COLS.map(([k, label]) => {
    const on = k === key || k === "checkPct" && key === "check";
    return `<th scope="col" aria-sort="${on ? (d < 0 ? "descending" : "ascending") : "none"}">${k === "checkPct"
      ? `${heading(k, label)}<span class="by">${button("checkPct", "By %")}${button("check", "By $")}</span>` : button(k, label)}</th>`;
  }).join(""));
  const from = since ? ` change from ${start(since)}` : " change";
  const options = COLS.flatMap(([k, label]) => k === "checkPct" ? [[k, `%${from}`], ["check", `$${from}`]] : [[k, label]]);
  put("sort", options.map(([k, label]) => `<option value="${k}">${label}</option>`).join(""));
  $("sort").value = key;
  const words = { symbol: ["Z to A", "A to Z"], consensus: ["Z to A", "A to Z"], away: ["Farthest", "Closest"] }[key] || ["Highest", "Lowest"];
  $("dir").textContent = d < 0 ? `↓ ${words[0]}` : `↑ ${words[1]}`;
  sortedAt = Date.now();
  $("rows").innerHTML = rows.map(h => `<tr role="row" data-symbol="${esc(h.symbol)}">${COLS.map(c => `<td role="cell" data-label="${heading(c[0], c[1])}">${c[2](h)}</td>`).join("")}</tr>`).join("");

  Alerts.start(data.holdings);
  alertPrices(rows);
  rows.forEach((h, i) => paint($("rows").rows[i].cells[1], h));
  renderTally(rows);
  $("foot").textContent = `${Live.on ? "Price box: green after a rise, red after a fall, stronger when the last few changes keep going one way, orange when they go up and down without getting anywhere. " : ""}Times are New York time (ET). The date and time above the first change column is where that change is measured from: ${Live.active() ? "when you went live or last pressed Restart from now" : "the previous price refresh"}. Support and resistance are past turning points from the last year of daily prices; a break is measured from the last finished trading day and does not mean the move will continue. Hourly trend lines start from the previous close. Prices include pre-market and after-hours trades and may be delayed. ` +
    `Weights as of ${data.holdingsDate}. Analyst consensus and price targets are a TipRanks snapshot from ${data.analystDate} and do not update; the upside is recalculated from the latest price. Market cap is estimated from the latest price. For information only, not investment advice.`;
  status();
}

let failed = false;
function status() {
  stepHint();
  $("live").textContent = Live.on ? "Stop live" : "Go live";
  $("refresh").textContent = Live.on ? "Restart from now" : "Refresh";
  if (!data) { $("updated").textContent = "Prices could not be loaded."; return; }
  const mins = Math.max(0, Math.round((Date.now() - new Date(data.generatedAt)) / 6e4));
  const ago = mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : mins < 2880 ? `${Math.round(mins / 60)} h ago` : `${Math.round(mins / 1440)} days ago`;
  $("updated").textContent = Live.on ? Live.message() + (Live.active() ? "" : ` Showing prices from ${time(data.generatedAt)} (${ago}).`) : `Prices checked ${stamp(data.generatedAt)} (${ago})`;
  const notes = [];
  if (failed) notes.push("The latest refresh failed, so these are the last prices loaded.");
  if (data.snapshot) notes.push("These figures are a saved snapshot from 29 December. Live prices replace them after the first automatic update.");
  notes.push(...(data.warnings || []));
  $("notice").hidden = !notes.length;
  $("notice").textContent = notes.join(" ");
}

// Browsers may keep old page files for 10 minutes, so an open or cached page reloads itself,
// once, when a new version has been published.
async function checkVersion() {
  const mine = document.documentElement.dataset.version;
  if (mine === "dev") return;
  try {
    const r = await fetch(`version.txt?t=${Date.now()}`, { cache: "no-store" });
    const latest = r.ok ? (await r.text()).trim() : mine;
    if (latest === mine || sessionStorage.getItem("reloaded-for") === latest) return;
    // A reload can silence sound until the next click, so while sound is on, ask first.
    if (Alerts.audible()) { $("update").hidden = false; return; }
    sessionStorage.setItem("reloaded-for", latest);
    location.reload();
  } catch (e) { console.error("version check failed", e); }
}

async function load() {
  checkVersion();
  $("refresh").disabled = true;
  try {
    const r = await fetch(`${DATA}?t=${Date.now()}`, { cache: "no-store" });
    if (!r.ok) throw new Error(r.status);
    data = await r.json();
    failed = false;
    render();
  } catch (e) { console.error("refresh failed", e); failed = true; status(); }
  $("refresh").disabled = false;
}

// Phones have no column headings to tap, so they get a list and a details button.
const firstDir = k => ["symbol", "consensus", "away"].includes(k) ? 1 : -1;
$("sort").addEventListener("change", e => {
  setSort(e.target.value, firstDir(e.target.value));
});
$("dir").addEventListener("click", () => setSort(sort.key, -sort.dir));
function setSort(key, dir) {
  sort = { key, dir };
  localStorage.setItem("sort", JSON.stringify(sort));
  if (data) render();
}
function setDetails(on) {
  document.body.classList.toggle("details", on);
  $("more").textContent = on ? "Hide details" : "Show details";
  $("more").setAttribute("aria-pressed", String(on));
  localStorage.setItem("details", on ? "on" : "off");
}
$("more").addEventListener("click", () => setDetails(!document.body.classList.contains("details")));
setDetails(localStorage.getItem("details") === "on");
// Phones drop connections while locked or in another app.
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  const late = missed, icon = waiting;
  missed = null;
  if (late) celebrate(...late); else if (icon && !shower) { waiting = null; confetti(icon); }
  Live.wake();
  load();
});
$("head").addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b) return;
  const k = b.dataset.key;
  setSort(k, sort.key === k ? -sort.dir : firstDir(k));
  document.querySelector(`[data-key="${k}"]`).focus();
});
$("steps").addEventListener("change", e => {
  step = e.target.value;
  localStorage.setItem("trend-step", step);
  if (data) render(); else stepHint();
});
$("update").addEventListener("click", () => location.reload());
renderSteps();
$("refresh").addEventListener("click", () => { if (Live.on) { Live.restart(); render(); } else load(); });
$("live").addEventListener("click", () => {
  if (Live.on) { Live.stop(); render(); return; }
  if (data) startLive();
});
const followed = () => [...new Set([data.fund.symbol, ...data.holdings.map(h => h.symbol), ...Etfs.symbols()])];
Etfs.start(() => { if (Live.on && data) Live.follow(followed()); });
function startLive() {
  Live.start(followed(), tick);
  render();
}
const drawMarkets = () => { $("markets").innerHTML = Markets.html(); };
drawMarkets();
setInterval(drawMarkets, 10000);
setInterval(load, 60000);
load().then(() => { if (Live.wanted() && data) startLive(); });
