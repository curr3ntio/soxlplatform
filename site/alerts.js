"use strict";
// Alerts: company news, and how the holdings are moving.
const Alerts = (() => {
  const KEEP = 60, DAY = 864e5, KEYS = "alpaca-news";
  const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
  let items = read("alerts", []).filter(a => Date.now() - a.t < DAY), seen = new Set(read("news-seen", []));
  let names = [], sound = localStorage.getItem("sound-choice") !== "off", audio, unread = 0;
  let checked = null, ws, retry, wait = 1000, instant = "off";

  // ---- sound: browsers stay silent until the person has clicked or tapped the page once
  let greeted = false;
  function unlock() {
    if (!audio) { audio = new (window.AudioContext || window.webkitAudioContext)(); audio.onstatechange = controls; loadOwn(); }
    // One ping confirms that sound works once the first click has allowed it.
    if (audio.state !== "running") audio.resume().then(() => { controls(); if (!greeted) { greeted = true; ping(); } }, () => {});
    controls();
  }
  // Break sounds, as { up, down }: the site's own files, and any the visitor chose, kept in this browser.
  const standard = {}, own = {};
  async function useFile(name, file) {
    if (file.size > 2e6) throw new Error("That file is over 2 MB. Please choose a shorter one.");
    const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
    unlock();
    try { own[name] = await decodeSound(url); } catch { throw new Error("This browser cannot play that file. Please try a WAV or MP3."); }
    try { localStorage.setItem("sound-" + name, url); } catch { throw new Error("There was no room to save that file, so it works only until you close this page."); }
  }
  const decodeSound = url => audio.decodeAudioData(Uint8Array.from(atob(url.split(",")[1]), c => c.charCodeAt(0)).buffer);
  let loaded; // settles once the site's break sounds are ready
  function loadOwn() {
    loaded = Promise.all([["up", "break-above"], ["down", "break-below"]].map(([name, file]) =>
      fetch(`sounds/${file}.wav`).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); }).then(b => audio.decodeAudioData(b))
        .then(b => { standard[name] = b; }, e => console.error("break sound not loaded, using tones", e))));
    for (const name of ["up", "down"]) {
      const url = localStorage.getItem("sound-" + name);
      if (url) decodeSound(url).then(b => { own[name] = b; }, e => console.error("saved sound not playable", e));
    }
  }
  // Tones, as lists of [pitch, start in seconds, wave]. The break ones play only if the files fail to load.
  const SOUNDS = {
    news: [[880, 0], [1320, 0.16]],
    up: [[523, 0, "triangle"], [659, 0.13, "triangle"], [784, 0.26, "triangle"], [1047, 0.39, "triangle"]],
    down: [[440, 0, "triangle"], [330, 0.2, "triangle"], [220, 0.4, "triangle"]],
  };
  const audible = () => sound && !!audio && audio.state === "running";
  function ping(name = "news", delay = 0) {
    if (!audible()) return;
    if (own[name] || standard[name]) {
      const s = audio.createBufferSource();
      s.buffer = own[name] || standard[name];
      s.connect(audio.destination);
      s.start(audio.currentTime + delay, 0, 4); // at most 4 seconds
      return;
    }
    SOUNDS[name].forEach(([freq, start, wave = "sine"]) => {
      const at = start + delay;
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + at;
      o.type = wave; o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.connect(g).connect(audio.destination);
      o.start(t); o.stop(t + 0.55);
    });
  }

  // ---- list
  const TYPES = {
    analyst: ["Analyst note", '<circle cx="8" cy="8" r="6.2"/><circle cx="8" cy="8" r="2.6"/><path d="M8 0v3M8 13v3M0 8h3M13 8h3"/>'],
    important: ["Important news", '<path class="fill" d="M8 1.2 15.3 14.4H.7z"/><path class="cut" d="M8 6v4M8 11.7v1.1"/>'],
    update: ["Regular update", '<path d="M1.5 2.5h10v11h-10zM11.5 6h3v6a1.5 1.5 0 0 1-3 0M4 5.5h5M4 8h5M4 10.5h5"/>'],
  };
  const icon = k => `<svg class="ico ${k}" viewBox="0 0 16 16" role="img" aria-label="${TYPES[k][0]}"><title>${TYPES[k][0]}</title>${TYPES[k][1]}</svg>`;
  function add(list, loud, fresh = true) {
    if (!list.length) return;
    items = [...list.map(a => ({ ...a, got: fresh ? Date.now() : 0 })), ...items].sort((a, b) => b.t - a.t).slice(0, KEEP);
    localStorage.setItem("alerts", JSON.stringify(items));
    if (document.hidden) { unread += list.length; document.title = `(${unread}) SOXL holdings tracker`; }
    if (loud) [].concat(loud).forEach((name, i) => ping(name, i * 1.1));
    draw();
  }
  function when(ms) {
    const o = { timeZone: "America/New_York" }, day = d => new Date(d).toLocaleDateString("en-US", o);
    return new Date(ms).toLocaleString("en-US", { ...o, ...(day(ms) === day(Date.now()) ? {} : { month: "short", day: "numeric" }), hour: "numeric", minute: "2-digit" });
  }
  function draw() {
    $("alerts").innerHTML = items.map(a => {
      const body = a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener">${esc(a.text)}</a>` : esc(a.text);
      const tag = a.kind === "news" ? `${icon(type(a))} <b class="tag">${esc(a.syms.slice(0, 3).join(" ") || "News")}</b>` : a.d ? `<b class="${a.d}">${a.d === "up" ? "▲" : "▼"}</b>` : "";
      return `<li class="${a.kind}${Date.now() - a.got < 6e4 ? " new" : ""}"><time>${when(a.t)}</time><span>${tag} ${body}${a.src ? ` <small>${esc(a.src)}</small>` : ""}</span></li>`;
    }).join("") || `<li><span>News and price moves will appear here.</span></li>`;
    controls();
  }
  function controls() {
    const muted = sound && (!audio || audio.state !== "running");
    $("sound").textContent = !sound ? "Sound off" : muted ? "Click to enable sound" : "Sound on";
    if (muted) $("muted").hidden = false; else setTimeout(() => { $("muted").hidden = !sound || audible(); }, 600); // stay put until the click is over
    $("sound").setAttribute("aria-pressed", String(sound));
    $("instant").textContent = instant === "off" ? "Instant news" : "Stop instant news";
    $("newsinfo").textContent = { on: "News: live from Alpaca", connecting: "News: connecting to Alpaca…", bad: "News: Alpaca rejected the keys" }[instant]
      || (checked ? `News checked ${when(checked)}, can be 10 to 20 min late` : "News has not loaded yet");
  }

  // ---- news
  function terms(h) {
    const words = h.name.split(" "), n = /^(Advanced|Texas|Analog|Monolithic)$/.test(words[0]) ? 2 : 1;
    return new RegExp(`\\b${h.symbol}\\b|\\b${words.slice(0, n).join(" ")}\\b`);
  }
  // Keep headlines that name a holding, or that concern chips and are tagged with one.
  function matched(headline, tagged) {
    const named = names.filter(h => h.re.test(headline)).map(h => h.symbol);
    if (named.length) return named;
    const ours = tagged.filter(s => names.some(h => h.symbol === s));
    return ours.length && /\b(chips?|chipmakers?|semiconductors?|SOXL?|memory|foundry|export controls?|tariffs?)\b/i.test(headline) ? ours : [];
  }
  // Stock-picking columns are listed, but do not ping.
  const opinion = a => /motley fool|zacks|24\/7 wall|trefis|tikr|simply wall|insider monkey|gurufocus/i.test(a.src)
    || /\b(prediction|better buy|should you buy|best stocks?|stocks? to buy|worth this much|could turn)\b/i.test(a.text);
  // Sorted on the wording of the headline alone, so some will land in the wrong group.
  const ANALYST = /\b(analysts?|strategists?|upgrade[sd]?|downgrade[sd]?|price (target|objective)s?|(raises|lowers|cuts|hikes|boosts|trims) (price )?targets?|targets? (raised|lowered|cut)|overweight|underweight|outperform|underperform|(buy|sell|hold|neutral) rating|(initiat|reiterat|resum)\w* .*(coverage|buy|sell|hold|neutral|rating)|(initiates|starts|resumes|assumes) coverage|wall street (sees|expects|predicts))\b/i;
  const BROKER = /\bPT\b|\b(Mizuho|Morgan Stanley|Goldman( Sachs)?|JPMorgan|J\.P\. Morgan|BofA|Bank of America|Citi(group)?|UBS|Barclays|Wells Fargo|Jefferies|KeyBanc|Bernstein|Evercore|Stifel|Wedbush|Cantor|Rosenblatt|Susquehanna|Needham|TD Cowen|Piper Sandler|Raymond James|Oppenheimer|Deutsche Bank|HSBC|Melius|Truist|Baird|Benchmark) (picks|says|sees|expects|raises|lifts|cuts|lowers|trims|names|warns|keeps|maintains)\b/i;
  const IMPORTANT = new RegExp("\\b(" + [
    "(quarterly|q[1-4]|first|second|third|fourth)[ -]?(quarter)? (results|earnings|revenue|profit|sales)", "(reports|posts|announces) .*(results|earnings|revenue|profit|loss)", "(beats|misses|tops) .*(estimates|expectations|forecasts?)", "guidance", "profit warning", "(raises|cuts|lowers|lifts|slashes|withdraws) .*(forecast|outlook|dividend)",
    "acqui(re|res|red|sition)", "merger", "takeover", "buyout", "to buy .*(billion|million|bn)", "deal", "contract", "loan", "stake", "buyback (plan|program)", "(announces|approves|authorizes) .*buyback", "stock split", "(stock|share|debt|bond) (offering|sale)",
    "export (controls?|curbs?|ban|licen[sc]es?|restrictions?)", "tariffs?", "trump", "white house", "commerce department", "sanctions?", "bans?", "banned", "antitrust", "probe", "investigat\\w+", "lawsuit", "sues?", "sued", "settle(s|ment)", "subpoena\\w*", "fined",
    "recall\\w*", "halt(s|ed)?", "outage", "delay(s|ed)?", "shortage", "strike", "layoffs?", "job cuts", "bankruptcy", "breach", "earthquake",
    "(ceo|cfo|chief executive|chief financial officer) .*(resigns?|steps down|departs?|retires?|ousted|leaves|named|replaced)", "(names|appoints) .*(ceo|cfo|chief executive)",
    "plunge[sd]?", "plummet(s|ed)?", "crash(es|ed)?", "soar(s|ed)?", "surge[sd]?", "tumble[sd]?"].join("|") + ")\\b", "i");
  const type = a => ANALYST.test(a.text) || BROKER.test(a.text) ? "analyst" : IMPORTANT.test(a.text) && !opinion(a) ? "important" : "update";
  function news(list, quiet) {
    const fresh = [];
    for (const n of list) {
      const id = n.headline.toLowerCase().replace(/\W+/g, " ").slice(0, 90);
      if (seen.has(id)) continue;
      const syms = matched(n.headline, n.symbols || []);
      if (!syms.length || Date.now() - n.t > DAY) continue;
      seen.add(id);
      fresh.push({ kind: "news", t: n.t, text: n.headline, url: /^https:\/\//.test(n.url) ? n.url : "", src: n.source, syms });
    }
    localStorage.setItem("news-seen", JSON.stringify([...seen].slice(-400)));
    add(fresh, !quiet && fresh.some(a => Date.now() - a.t < 36e5 && !opinion(a)) && "news", !quiet);
  }
  async function poll() {
    try {
      const r = await fetch(`data/news.json?t=${Date.now()}`, { cache: "no-store" });
      if (!r.ok) return;
      const d = await r.json(), first = !seen.size;
      checked = Date.parse(d.checkedAt);
      news(d.items.map(n => ({ ...n, t: n.time * 1000 })), first);
    } catch (e) { console.error("news refresh failed", e); }
    draw();
  }
  // Optional push news with the visitor's own Alpaca keys, kept only in this browser.
  function connect() {
    const keys = read(KEYS, null);
    if (!keys) return;
    instant = "connecting";
    const socket = ws = new WebSocket("wss://stream.data.alpaca.markets/v1beta1/news");
    socket.onmessage = e => {
      if (socket !== ws) return;
      const list = JSON.parse(e.data);
      for (const m of list) {
        if (m.T === "success" && m.msg === "connected") socket.send(JSON.stringify({ action: "auth", ...keys }));
        else if (m.T === "success" && m.msg === "authenticated") { instant = "on"; wait = 1000; socket.send(JSON.stringify({ action: "subscribe", news: ["*"] })); }
        else if (m.T === "error" && [401, 402, 403].includes(m.code)) { ws = null; socket.close(); localStorage.removeItem(KEYS); instant = "bad"; }
        else if (m.T === "error") console.error("Alpaca news:", m.code, m.msg);
      }
      news(list.filter(m => m.T === "n").map(m => ({ headline: decodeText(m.headline), url: m.url, source: m.source, symbols: m.symbols, t: Date.parse(m.created_at) })));
      controls();
    };
    socket.onclose = () => {
      if (socket !== ws) return;
      instant = "connecting";
      retry = setTimeout(connect, wait);
      wait = Math.min(wait * 2, 60000);
      controls();
    };
    controls();
  }
  function decodeText(s) { const t = document.createElement("textarea"); t.innerHTML = s; return t.value; }

  // ---- price moves
  const broken = read("levels-broken", {}); // furthest level already announced, by stock and direction
  let windows = {}, levels = {}, session = null, lastSummary = 0;
  const signed = v => (v < 0 ? "−" : "+") + num(Math.abs(v)) + "%";
  // rows: [{ symbol, price, pct }], pct being the change since the last close
  function prices(rows, fund) {
    const kind = Markets.state("us").kind, now = Date.now(), out = [], sounds = [];
    if (kind !== session) { session = kind; windows = {}; levels = {}; }
    if (kind === "closed") return;
    const calm = kind === "open" ? 1 : 2; // thin trading outside regular hours needs a bigger move
    for (const r of [fund, ...rows]) {
      if (!has(r.price) || !has(r.pct)) continue;
      const isFund = r === fund, jump = (isFund ? 1.5 : 0.5) * calm, step = isFund ? 3 : 1;
      const w = windows[r.symbol] = (windows[r.symbol] || []).filter(x => now - x.t < 3e5);
      if (!w.length || w.at(-1).p !== r.price) w.push({ t: now, p: r.price });
      const lo = Math.min(...w.map(x => x.p)), hi = Math.max(...w.map(x => x.p));
      const rise = (r.price / lo - 1) * 100, fall = (r.price / hi - 1) * 100, move = rise >= -fall ? rise : fall;
      const level = Math.trunc(r.pct / step) * step, l = levels[r.symbol] ||= { hi: Math.max(0, level), lo: Math.min(0, level) };
      const crossed = level > l.hi || level < l.lo;
      l.hi = Math.max(l.hi, level); l.lo = Math.min(l.lo, level);
      if (Math.abs(move) >= jump) {
        out.push({ kind: "move", t: now, d: move > 0 ? "up" : "down", text: `${r.symbol} ${signed(move)} within 5 minutes, now ${usd(r.price)} (${signed(r.pct)} since last close)` });
        windows[r.symbol] = [{ t: now, p: r.price }];
      } else if (crossed) {
        out.push({ kind: "move", t: now, d: level > 0 ? "up" : "down", text: `${r.symbol} is now ${signed(r.pct)} since last close, at ${usd(r.price)}` });
      }
    }
    for (const r of [fund, ...rows]) {
      const b = r.tech && r.tech.broke, id = b && `${r.symbol} ${b.dir}`;
      if (!b) continue;
      // Once per level and trading day, so a price hovering around a level does not repeat it.
      const old = broken[id];
      if (old && old.day === r.tech.day && (b.dir === "up" ? b.level <= old.level : b.level >= old.level)) continue;
      broken[id] = { day: r.tech.day, level: b.level };
      localStorage.setItem("levels-broken", JSON.stringify(broken));
      if (!sounds.includes(b.dir)) sounds.push(b.dir);
      out.push({ kind: "level", t: now, d: b.dir, text: `${r.symbol} broke ${b.dir === "up" ? "above resistance" : "below support"} at ${usd(b.level)}, now ${usd(r.price)}` });
    }
    const known = rows.filter(r => has(r.pct)).sort((a, b) => b.pct - a.pct);
    if (known.length && now - Math.max(lastSummary, ...items.filter(a => a.kind === "summary").map(a => a.t)) >= 9e5) {
      lastSummary = now;
      const up = known.filter(r => r.pct > 0).length, down = known.filter(r => r.pct < 0).length;
      out.push({ kind: "summary", t: now, text: `${up} up, ${down} down since last close. Strongest ${known[0].symbol} ${signed(known[0].pct)}, weakest ${known.at(-1).symbol} ${signed(known.at(-1).pct)}. SOXL ${signed(fund.pct)}.` });
    }
    add(out, sounds.length && sounds);
    if (sounds.includes("up")) confetti("😎");
  }

  function start(holdings) {
    const first = !names.length;
    names = holdings.map(h => ({ symbol: h.symbol, re: terms(h) }));
    if (!first) return;
    $("legend").innerHTML = Object.keys(TYPES).map(k => `<span>${icon(k)} ${TYPES[k][0]}</span>`).join("")
      + `<button type="button" data-sound="up" title="Play this sound and the confetti"><b class="up">▲</b> Broke above ♪</button><button type="button" data-sound="down" title="Play this sound"><b class="down">▼</b> Broke below ♪</button>`;
    $("legend").addEventListener("click", async e => {
      const b = e.target.closest("[data-sound]");
      if (!b) return;
      unlock(); await audio.resume(); await loaded; ping(b.dataset.sound);
      if (b.dataset.sound === "up") confetti("😎", true);
    });
    unlock(); // works without a click where the browser allows it
    draw(); poll(); connect();
    setInterval(poll, 60000);
    ["pointerdown", "keydown"].forEach(e => document.addEventListener(e, unlock));
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      unread = 0; document.title = "SOXL holdings tracker";
      poll();
    });
    $("muted").addEventListener("click", unlock);
    // Pressing the mouse button already unlocks sound, so note how it was before that. Without
    // this, releasing it a moment later would switch the sound straight off again.
    let wasMuted = false;
    ["pointerdown", "keydown"].forEach(e => $("sound").addEventListener(e, () => { wasMuted = !audible(); }));
    $("sound").addEventListener("click", async () => {
      // The first click only unlocks sound; later clicks switch it.
      if (sound && wasMuted) unlock();
      else if (sound) sound = false;
      else { sound = true; unlock(); await audio.resume(); ping(); }
      localStorage.setItem("sound-choice", sound ? "on" : "off");
      controls();
    });
    $("choose").addEventListener("click", () => {
      $("mysounds").hidden = !$("mysounds").hidden;
      $("choose").setAttribute("aria-expanded", String(!$("mysounds").hidden));
    });
    const label = { up: "Broke above", down: "Broke below" };
    $("mysounds").addEventListener("change", async e => {
      const name = e.target.dataset.for, file = e.target.files[0];
      if (!file) return;
      try { await useFile(name, file); await audio.resume(); ping(name); $("soundinfo").textContent = `${label[name]} now plays your sound.`; }
      catch (err) { $("soundinfo").textContent = err.message; }
    });
    $("mysounds").addEventListener("click", async e => {
      const name = e.target.dataset.reset;
      if (!name) return;
      delete own[name]; localStorage.removeItem("sound-" + name);
      $("mysounds").querySelector(`[data-for=${name}]`).value = "";
      $("soundinfo").textContent = `${label[name]} is back to the standard sound.`;
      unlock(); await audio.resume(); ping(name);
    });
    $("instant").addEventListener("click", () => {
      if (instant === "off" || instant === "bad") { $("newskeys").hidden = !$("newskeys").hidden; if (!$("newskeys").hidden) $("alpacakey").focus(); return; }
      const socket = ws; ws = null; clearTimeout(retry); if (socket) socket.close();
      localStorage.removeItem(KEYS); instant = "off"; controls();
    });
    $("newskeys").addEventListener("submit", e => {
      e.preventDefault();
      localStorage.setItem(KEYS, JSON.stringify({ key: $("alpacakey").value.trim(), secret: $("alpacasecret").value.trim() }));
      e.target.reset(); e.target.hidden = true; connect();
    });
  }
  return { start, prices, type, audible };
})();
