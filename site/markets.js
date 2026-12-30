"use strict";
// Opening hours, worked out from each exchange's timetable and its 2027 holiday calendar.
// Update the holiday lists each December. Korea's 2027 list is a projection until KRX publishes its own.
const Markets = (() => {
  const CALENDAR_END = "2027-12-31";
  const t = s => { const [h, m] = s.split(":"); return h * 60 + +m; };
  const days = s => new Set(s.split(" ").map(d => d.length === 5 ? "2027-" + d : d));
  const euro = "01-01 03-26 03-29";
  const LIST = {
    kr: { name: "Korea", tz: "Asia/Seoul", hours: [["pre", "8:00", "8:50"], ["open", "9:00", "15:30"], ["post", "15:30", "20:00"]],
      off: days("2026-12-31 01-01 02-08 02-09 03-01 05-03 05-05 05-13 07-19 08-16 09-14 09-15 09-16 10-04 10-11 12-27 12-31"),
      special: { "2027-01-04": [["open", "10:00", "15:30"], ["post", "15:30", "20:00"]] },
      note: "Pre-market and part of after hours run on Nextrade, Korea's second exchange" },
    tw: { name: "Taiwan", tz: "Asia/Taipei", hours: [["open", "9:00", "13:30"], ["post", "14:00", "14:30"]],
      off: days("01-01 02-02 02-03 02-04 02-05 02-08 02-09 02-10 03-01 04-05 04-06 04-30 06-09 09-15 09-28 10-11 10-25 12-24 12-31"),
      note: "After hours is a fixed-price session" },
    cn: { name: "China", tz: "Asia/Shanghai", hours: [["open", "9:30", "11:30"], ["lunch", "11:30", "13:00"], ["open", "13:00", "15:00"]],
      off: days("01-01 02-05 02-08 02-09 02-10 02-11 02-12 04-05 05-03 05-04 05-05 06-09 09-15 10-01 10-04 10-05 10-06 10-07"),
      note: "Shanghai and Shenzhen" },
    de: { name: "Frankfurt", tz: "Europe/Berlin", hours: [["open", "9:00", "17:30"]],
      off: days(`2026-12-31 ${euro} 12-24 12-31`), note: "Xetra" },
    eu: { name: "Paris, Amsterdam", tz: "Europe/Paris", hours: [["open", "9:00", "17:30"]], off: days(euro),
      special: Object.fromEntries(["2026-12-31", "2027-12-24", "2027-12-31"].map(d => [d, [["open", "9:00", "14:05"]]])), note: "Euronext" },
    gb: { name: "London", tz: "Europe/London", hours: [["open", "8:00", "16:30"]], off: days(`${euro} 05-03 05-31 08-30 12-27 12-28`),
      special: Object.fromEntries(["2026-12-31", "2027-12-24", "2027-12-31"].map(d => [d, [["open", "8:00", "12:30"]]])) },
    us: { name: "US", tz: "America/New_York", hours: [["pre", "4:00", "9:30"], ["open", "9:30", "16:00"], ["post", "16:00", "20:00"]],
      off: days("01-01 01-18 02-15 03-26 05-31 06-18 07-05 09-06 11-25 12-24"),
      special: { "2027-11-26": [["pre", "4:00", "9:30"], ["open", "9:30", "13:00"], ["post", "13:00", "17:00"]] } },
  };

  const formats = {};
  function parts(ms, tz) {
    const f = formats[tz] ||= new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    const p = Object.fromEntries(f.formatToParts(ms).map(x => [x.type, x.value]));
    return { day: `${p.year}-${p.month}-${p.day}`, wall: Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) };
  }
  // Local date and minutes past midnight -> real time.
  function instant(day, mins, tz) {
    const wall = Date.parse(day + "T00:00:00Z") + mins * 6e4;
    const offset = ms => parts(ms, tz).wall - Math.floor(ms / 6e4) * 6e4;
    return wall - offset(wall - offset(wall));
  }
  function sessions(m, day) {
    if (new Date(day).getUTCDay() % 6 === 0 || m.off.has(day)) return [];
    return ((m.special || {})[day] || m.hours).map(([kind, a, b]) => ({ kind, start: instant(day, t(a), m.tz), end: instant(day, t(b), m.tz) }));
  }
  // What a market is doing now, and when that next changes.
  function state(id, now = Date.now()) {
    const m = LIST[id], today = parts(now, m.tz).day, list = sessions(m, today);
    const current = list.find(s => now >= s.start && now < s.end);
    const kind = current ? current.kind : "closed";
    if (kind === "open") return { kind, until: Math.max(...list.filter(s => s.kind === "open").map(s => s.end)) };
    if (kind === "post") return { kind, until: current.end };
    for (let i = 0; i < 20; i++) {
      const day = new Date(Date.parse(today) + i * 864e5).toISOString().slice(0, 10);
      const next = sessions(m, day).find(s => s.kind === "open" && s.start > now);
      if (next) return { kind, until: next.start, holiday: m.off.has(today) };
    }
    return { kind, until: null };
  }
  function span(ms) {
    const mins = Math.max(1, Math.ceil(ms / 6e4)), d = Math.floor(mins / 1440), h = Math.floor(mins % 1440 / 60), m = mins % 60;
    return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`;
  }
  const WORDS = { pre: ["Pre-market", "opens in"], open: ["Open", "closes in"], lunch: ["Lunch break", "reopens in"], post: ["After hours", "ends in"], closed: ["Closed", "opens in"] };
  function html(now = Date.now()) {
    return ["kr", "tw", "cn", "de", "eu", "gb"].map(id => {
      const m = LIST[id], s = state(id, now), [word, verb] = WORDS[s.kind];
      const tip = [m.note, s.holiday && "Holiday today", s.until && `${verb.replace(" in", "")} ${new Date(s.until).toLocaleString("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "2-digit" })} ET`].filter(Boolean).join(". ");
      return `<li class="${s.kind}" title="${tip}"><b>${m.name}</b><span>${word}</span><span>${s.until ? `${verb} ${span(s.until - now)}` : ""}</span></li>`;
    }).join("") + (parts(now, "UTC").day > CALENDAR_END ? "<li>Holidays need updating</li>" : "");
  }
  return { state, html };
})();
