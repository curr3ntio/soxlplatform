"use strict";
// Live trades from Finnhub, using the visitor's own key. The key stays in this browser.
const Live = (() => {
  const STORE = "finnhub-key";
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
      (history[t.s] ||= new Map()).set(Math.floor(t.t / 1000 / HOUR) * HOUR, t.p);
      moved.set(t.s, t.p - last[t.s].shown);
    }
  }
  const HOUR = 3600;
  // Today's hourly prices, starting from the previous close, with live trades added.
  function trend(h) {
    const points = new Map(h.trend || []);
    if (api.on) for (const [t, p] of history[h.symbol] || []) {
      if (!(Date.parse(h.priceTime) / 1000 >= t + HOUR)) points.set(t, p);
    }
    const all = [...points].sort((a, b) => a[0] - b[0]);
    if (!all.length) return [];
    const day = eastern(all.at(-1)[0] * 1000).day;
    const start = h.regularTime && eastern(Date.parse(h.regularTime)).day === day ? h.previous : h.regular;
    return [start, ...all.filter(([t]) => eastern(t * 1000).day === day).map(x => x[1])].filter(v => typeof v === "number");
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
      if (!newest) return "Connected. Waiting for the first trade…";
      return "Live. Last trade " + new Date(newest).toLocaleTimeString("en-US", { timeZone: "America/New_York" }) + " ET";
    },
  };
  return api;
})();
