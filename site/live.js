"use strict";
// Live trades from Finnhub, using the visitor's own key. The key stays in this browser.
const Live = (() => {
  const STORE = "finnhub-key", STEPS = { seconds: 1, minutes: 60, hours: 3600 };
  let ws, key, symbols = [], onTick, retry, timer, wait = 1000;
  let state = "off", problem = "", everOpened = false;
  let last = {}, regularLast = {}, history = {}, moved = new Map();

  const ET = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  function eastern(ms) {
    const p = Object.fromEntries(ET.formatToParts(ms).map(x => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, mins: p.hour * 60 + +p.minute };
  }
  function session(ms) {
    const { mins } = eastern(ms);
    return mins < 570 ? "pre" : mins < 960 ? "regular" : "post";
  }
  // Which close a trade at this time should be compared with.
  function base(h, ms) {
    if (!h.regularTime) return h.base;
    const now = eastern(ms), snap = eastern(Date.parse(h.regularTime)), sameDay = now.day === snap.day;
    const kind = session(ms);
    if (kind === "regular") return sameDay ? h.previous : h.regular;
    if (kind === "post" && !(sameDay && snap.mins >= 960)) {
      const r = regularLast[h.symbol];
      if (r && r.day === now.day) return r.price;
    }
    return h.regular;
  }

  function receive(trades) {
    for (const t of trades) {
      const old = last[t.s];
      if (!symbols.includes(t.s) || typeof t.p !== "number" || (old && t.t < old.time)) continue;
      if (session(t.t) === "regular") regularLast[t.s] = { price: t.p, day: eastern(t.t).day };
      last[t.s] = { price: t.p, time: t.t, first: old && old.first != null ? old.first : t.p, shown: old ? old.shown : t.p };
      record(t);
      moved.set(t.s, t.p - last[t.s].shown);
    }
  }
  const POINTS = 30;
  // Points for a trend line. Seconds exist only while live; the rest start from the last refresh.
  function trend(h, step) {
    if (step === "days" || step === "weeks") return closes(h, step);
    const size = STEPS[step], points = new Map(step === "minutes" ? h.minutes : step === "hours" ? h.trend : []);
    if (api.on) for (const [t, p] of (history[h.symbol] || {})[step] || []) {
      if (!(Date.parse(h.priceTime) / 1000 >= t + size)) points.set(t, p);
    }
    const all = [...points].sort((a, b) => a[0] - b[0]);
    if (step !== "hours") return all.slice(-POINTS).map(x => x[1]);
    if (!all.length) return [];
    // The hourly line covers one day and starts from the previous close.
    const day = eastern(all.at(-1)[0] * 1000).day;
    const start = h.regularTime && eastern(Date.parse(h.regularTime)).day === day ? h.previous : h.regular;
    return [start, ...all.filter(([t]) => eastern(t * 1000).day === day).map(x => x[1])].filter(v => typeof v === "number");
  }
  // Past closes, ending with the latest price as the current day or week.
  function closes(h, step) {
    const list = h[step] || [];
    if (!list.length) return [];
    const live = api.get(h), now = live ? live.time : Date.parse(h.priceTime);
    const period = ms => {
      const day = eastern(ms).day;
      if (step === "days") return day;
      const d = new Date(day + "T00:00:00Z");
      d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
      return d.toISOString().slice(0, 10);
    };
    const values = list.map(x => x[1]), last = period(list.at(-1)[0] * 1000);
    if (now && period(now) >= last) {
      if (period(now) === last) values.pop();
      values.push(live ? live.price : h.price);
    }
    return values.slice(-list.length);
  }
  function record(t) {
    const steps = history[t.s] ||= { seconds: new Map(), minutes: new Map(), hours: new Map() };
    for (const [name, size] of Object.entries(STEPS)) {
      const m = steps[name];
      m.set(Math.floor(t.t / 1000 / size) * size, t.p);
      if (m.size > POINTS) m.delete(m.keys().next().value);
    }
  }
  function flush() {
    const batch = moved;
    moved = new Map();
    for (const s of batch.keys()) last[s].shown = last[s].price;
    onTick(batch);
  }

  function connect() {
    state = "connecting";
    const socket = ws = new WebSocket("wss://ws.finnhub.io?token=" + encodeURIComponent(key));
    socket.onopen = () => {
      if (socket !== ws) return;
      state = "open"; everOpened = true; problem = ""; wait = 1000;
      symbols.forEach(symbol => socket.send(JSON.stringify({ type: "subscribe", symbol })));
    };
    socket.onmessage = e => {
      if (socket !== ws) return;
      const m = JSON.parse(e.data);
      if (m.type === "trade") receive(m.data || []);
      else if (m.type === "error") problem = String(m.msg || "unknown error");
    };
    socket.onclose = () => {
      if (socket !== ws) return;
      state = "waiting";
      retry = setTimeout(connect, wait);
      wait = Math.min(wait * 2, 60000);
    };
  }

  const api = {
    on: false, since: null, session, base, trend,
    savedKey: () => localStorage.getItem(STORE),
    start(k, list, tick) {
      key = k; symbols = list; onTick = tick;
      localStorage.setItem(STORE, k);
      api.on = true; everOpened = false; wait = 1000; last = {}; api.restart();
      clearInterval(timer);
      timer = setInterval(flush, 1000);
      connect();
    },
    stop() {
      api.on = false; state = "off";
      clearInterval(timer); clearTimeout(retry);
      const socket = ws; ws = null;
      if (socket) socket.close();
      localStorage.removeItem(STORE);
      last = {}; moved = new Map(); problem = "";
    },
    restart() {
      api.since = new Date().toISOString();
      for (const s in last) last[s].first = last[s].price;
    },
    active: () => api.on && Object.keys(last).length > 0,
    // Which session the shown price comes from, and when it traded.
    label(h) {
      const t = api.get(h), ms = t ? t.time : Date.parse(h.priceTime);
      if (!ms) return "";
      const { day, mins } = eastern(ms), today = day === eastern(Date.now()).day;
      const name = !t && h.priceTime === h.regularTime && mins >= 960 ? "Close" : { pre: "Pre-market", regular: "", post: "After hours" }[session(ms)];
      const when = new Date(ms).toLocaleString("en-US", { timeZone: "America/New_York", ...(today ? { hour: "numeric", minute: "2-digit" } : { month: "short", day: "numeric" }) }).replace(/\s/g, "\u00a0");
      return name ? `${name.replace(" ", "\u00a0").replace("-", "\u2011")} ${when}` : when;
    },
    // Live price for a holding, unless the scheduled refresh has a newer one.
    get(h) {
      const t = api.on && last[h.symbol];
      return t && !(h.priceTime && Date.parse(h.priceTime) > t.time + 60000) ? t : null;
    },
    message() {
      if (problem) return `Finnhub reported: ${problem}`;
      if (state === "waiting") return everOpened ? "Live feed lost. Reconnecting…" : "Could not connect. Check the key, or close other tabs using it.";
      if (state === "connecting") return everOpened ? "Reconnecting…" : "Connecting…";
      const newest = Math.max(0, ...Object.values(last).map(t => t.time));
      if (!newest) return "Connected, but no live trades yet.";
      return "Live. Last trade " + new Date(newest).toLocaleTimeString("en-US", { timeZone: "America/New_York" }) + " ET";
    },
  };
  return api;
})();
