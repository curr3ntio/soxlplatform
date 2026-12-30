"use strict";
// The row of related ETFs. The visitor's list is kept in this browser.
const Etfs = (() => {
  const START = ["SOXX", "SMH", "SOXS", "QQQ", "TQQQ"];
  let list = START, known = {}, editing = false, changed = () => {};
  try { const saved = JSON.parse(localStorage.getItem("etfs")); if (Array.isArray(saved)) list = saved.filter(s => /^[A-Z][A-Z.-]{0,5}$/.test(s)); } catch { /* keep the starting list */ }

  // Percent since the last close. Symbols outside the published list have only the live feed's own figure.
  function figures(symbol) {
    const e = known[symbol], t = Live.get(e || { symbol });
    if (!e) return t ? { price: t.price, pct: t.pct } : {};
    const price = t ? t.price : e.price, base = t ? Live.base(e, t.time) : e.base;
    return { price, pct: (price / base - 1) * 100, name: e.name };
  }
  function draw() {
    $("etfs").innerHTML = list.map(s => {
      const { price, pct, name } = figures(s), d = dir(pct);
      const value = has(pct) ? `<span class="${d}">${{ up: "▲", down: "▼", flat: "■" }[d]} ${num(Math.abs(pct))}%</span>` : `<span class="flat">–</span>`;
      const title = has(price) ? `${name ? name + ", " : ""}${usd(price)}, change since last close` : Live.on ? "Waiting for the first live trade" : "Needs live prices";
      return `<li title="${esc(title)}"><b>${esc(s)}</b> ${value}${editing ? `<button type="button" data-remove="${esc(s)}" aria-label="Remove ${esc(s)}">✕</button>` : ""}</li>`;
    }).join("");
  }
  function save(next) {
    list = next;
    localStorage.setItem("etfs", JSON.stringify(list));
    changed(); draw();
  }
  function say(text) { $("etfinfo").textContent = text; $("etfinfo").hidden = !text; }

  function start(onChange) {
    changed = onChange;
    $("editetfs").addEventListener("click", () => {
      editing = !editing;
      $("addetf").hidden = !editing;
      $("editetfs").textContent = editing ? "Done" : "Edit";
      $("editetfs").setAttribute("aria-pressed", String(editing));
      say(""); draw();
    });
    $("etfs").addEventListener("click", e => {
      const s = e.target.dataset.remove;
      if (s) { save(list.filter(x => x !== s)); say(""); }
    });
    $("addetf").addEventListener("submit", e => {
      e.preventDefault();
      const s = $("newetf").value.trim().toUpperCase();
      if (!/^[A-Z][A-Z.-]{0,5}$/.test(s)) return say("Type a US ticker, such as SMH.");
      if (list.includes(s)) return say(`${s} is already in the row.`);
      if (list.length >= 15) return say("The row holds 15. Remove one first.");
      save([...list, s]);
      $("newetf").value = "";
      say(known[s] ? "" : Live.on ? `${s} fills in at its next live trade. If it stays blank, check the ticker.` : `${s} needs live prices. Press Go live to see it.`);
    });
  }
  return {
    draw, start,
    symbols: () => list,
    load(etfs) {
      known = Object.fromEntries((etfs || []).map(e => [e.symbol, e]));
      $("etfnames").innerHTML = Object.values(known).map(e => `<option value="${esc(e.symbol)}">${esc(e.name)}</option>`).join("");
      draw();
    },
  };
})();
