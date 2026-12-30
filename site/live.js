"use strict";
// Live trades from Yahoo Finance's website stream, covering pre-market and after-hours.
// It is unofficial and can change without notice. Opt-in: it connects only after Go live.
const Live = (() => {
  const STORE = "live", STEPS = { seconds: 1, minutes: 60, hours: 3600 };
  let ws, symbols = [], onTick, retry, timer, wait = 1000, lastMessage = 0, lastPing = 0;
  let state = "off", everOpened = false;
  let last = {}, regularLast = {}, history = {}, moved = new Map(), moves = {};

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

  // Reads the fields needed from Yahoo's protobuf message: id, price, time and % change.
  function decode(text) {
    const b = Uint8Array.from(atob(text), c => c.charCodeAt(0)), view = new DataView(b.buffer), out = {};
    let i = 0;
    const varint = () => { let n = 0, m = 1, c; do { c = b[i++]; n += (c & 127) * m; m *= 128; } while (c & 128); return n; };
    while (i < b.length) {
      const tag = varint(), field = tag >> 3, type = tag & 7;
      if (type === 0) { const n = varint(); if (field === 3) out.t = n / 2; } // zigzag, always positive
      else if (type === 1) i += 8;
      else if (type === 5) { if (field === 2) out.p = Math.round(view.getFloat32(i, true) * 100) / 100; if (field === 8) out.c = view.getFloat32(i, true); i += 4; }
      else if (type === 2) { const n = varint(); if (field === 1) out.s = String.fromCharCode(...b.subarray(i, i + n)); i += n; }
      else return {};
    }
    return out;
  }
  // 4 AM to 8 PM New York time on weekdays.
  function trading(ms) {
    const { day, mins } = eastern(ms);
    return mins >= 240 && mins < 1200 && new Date(day).getUTCDay() % 6 !== 0;
  }

  function receive(trades) {
    for (const t of trades) {
      if (!trading(t.t) || t.t < Date.parse(api.since) - 60000) continue;
      const old = last[t.s];
      if (!symbols.includes(t.s) || typeof t.p !== "number" || (old && t.t < old.time)) continue;
      if (session(t.t) === "regular") regularLast[t.s] = { price: t.p, day: eastern(t.t).day };
      last[t.s] = { price: t.p, time: t.t, pct: t.c, first: old && old.first != null ? old.first : t.p, shown: old ? old.shown : t.p };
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
    const now = Date.now();
    if (state === "open" && now - lastPing > 15000) { subscribe(); lastPing = now; }
    // A connection can die silently, for example after the computer sleeps.
    if (state === "open" && trading(now) && now - lastMessage > 60000) { ws.close(); connect(); }
    const batch = moved;
    moved = new Map();
    for (const [s, change] of batch) {
      last[s].shown = last[s].price;
      if (change) moves[s] = [...(moves[s] || []), change].slice(-10);
    }
    onTick(batch);
  }
  // Colour for a price box, from its last 10 price changes. "Straight" is the net change divided
  // by the total distance travelled: 1 means every change went the same way, 0 means no progress.
  function tone(m) {
    if (!m || !m.length) return null;
    const net = m.reduce((a, b) => a + b, 0), straight = Math.abs(net) / m.reduce((a, b) => a + Math.abs(b), 0);
    if (m.length >= 6 && straight < 0.3) return { color: "chop", level: 2, text: "Moving sideways" };
    const clear = m.length >= 4 && straight >= 0.6;
    const up = (clear ? net : m.at(-1)) > 0;
    const level = !clear ? 1 : m.length >= 8 && straight >= 0.8 ? 3 : 2;
    return { color: up ? "rise" : "fall", level, text: (up ? "Up" : "Down") + ["", " on the last change", ", clear direction", ", strong direction"][level] };
  }
  function subscribe() { ws.send(JSON.stringify({ subscribe: symbols })); }

  function connect() {
    state = "connecting";
    const socket = ws = new WebSocket("wss://streamer.finance.yahoo.com/?version=2");
    socket.onopen = () => {
      if (socket !== ws) return;
      state = "open"; everOpened = true; wait = 1000;
      lastMessage = lastPing = Date.now();
      subscribe();
    };
    socket.onmessage = e => {
      if (socket !== ws) return;
      lastMessage = Date.now();
      try {
        const m = JSON.parse(e.data), t = m.type === "pricing" ? decode(m.message) : {};
        if (t.s && t.p && t.t) receive([t]);
      } catch (err) { console.error("unreadable live message", err); }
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
    wanted() {
      // Anyone who was live with a Finnhub key stays live; the key is no longer needed.
      if (localStorage.getItem("finnhub-key")) { localStorage.removeItem("finnhub-key"); localStorage.setItem(STORE, "on"); }
      return localStorage.getItem(STORE) === "on";
    },
    start(list, tick) {
      symbols = list; onTick = tick;
      localStorage.setItem(STORE, "on");
      api.on = true; everOpened = false; wait = 1000; last = {}; moves = {}; api.restart();
      clearInterval(timer);
      timer = setInterval(flush, 1000);
      connect();
    },
    // Follow another list of symbols without losing what has already arrived.
    follow(list) {
      symbols = list;
      if (state === "open") subscribe();
    },
    stop() {
      api.on = false; state = "off";
      clearInterval(timer); clearTimeout(retry);
      const socket = ws; ws = null;
      if (socket) socket.close();
      localStorage.removeItem(STORE);
      last = {}; moved = new Map();
    },
    wake() {
      if (!api.on || (state === "open" && Date.now() - lastMessage < 5000)) return;
      clearTimeout(retry);
      const socket = ws; ws = null; wait = 1000;
      if (socket) socket.close();
      connect();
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
    tone: h => api.on ? tone(moves[h.symbol]) : null,
    // Live price for a holding, unless the scheduled refresh has a newer one.
    get(h) {
      const t = api.on && last[h.symbol];
      return t && !(h.priceTime && Date.parse(h.priceTime) > t.time + 60000) ? t : null;
    },
    message() {
      if (state === "waiting") return everOpened ? "Live feed lost. Reconnecting…" : "Could not connect to live prices. Retrying…";
      if (state === "connecting") return everOpened ? "Reconnecting…" : "Connecting…";
      const newest = Math.max(0, ...Object.values(last).map(t => t.time));
      if (!newest) return "Connected, but no live trades yet.";
      return "Live. Last trade " + new Date(newest).toLocaleTimeString("en-US", { timeZone: "America/New_York" }) + " ET";
    },
  };
  return api;
})();
