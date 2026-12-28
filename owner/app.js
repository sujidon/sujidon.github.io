"use strict";
// Tehila Owner: view-only figures from one or more pharmacies. Everything is decrypted on this phone.
const SERVER = "https://tehila-owner.devanaudi.workers.dev";
const LETTERS = /^[A-HJKMNP-TV-Z2-9]{16}$/;
const root = document.getElementById("app");
const text = new TextEncoder();
let shops = load("shops", []), current = 0, figures = null, period = "today", chosen = "", problem = "", busy = false, installer = null;
const open = new Set();

function load(name, fallback) { try { return JSON.parse(localStorage.getItem("tehila-owner-" + name)) ?? fallback; } catch { return fallback; } }
function save(name, value) { try { localStorage.setItem("tehila-owner-" + name, JSON.stringify(value)); return true; } catch { return false; } }

// ----- drawing
function h(tag, props, ...children) {
  const [name, ...classes] = tag.split(".");
  const el = document.createElement(name || "div");
  if (classes.length) el.className = classes.join(" ");
  for (const [key, value] of Object.entries(props || {})) {
    if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else if (key === "width" || key === "height") el.style[key] = value;
    else if (value === true) el.setAttribute(key, "");
    else if (value !== false && value != null) el.setAttribute(key, value);
  }
  el.append(...children.flat(Infinity).filter((c) => c != null && c !== false));
  return el;
}
const show = (...nodes) => root.replaceChildren(...nodes);
const whole = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 0 });
const number = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });
const money = (cents) => (cents < 0 ? "-" : "") + (figures?.currency || "KES") + " " + whole.format(Math.abs(cents) / 100);
const count = (n, one, many) => number.format(n) + " " + (n === 1 ? one : many || one + "s");

// ----- dates: always the pharmacy's day in Kenya, wherever the owner is
const nairobi = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Nairobi", year: "numeric", month: "2-digit", day: "2-digit" });
const todayKey = () => nairobi.format(new Date());
const shift = (key, days) => { const d = new Date(key + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
const nice = (key, options) => new Date(key + "T12:00:00Z").toLocaleDateString("en-GB", { timeZone: "UTC", ...options });
const dayName = (key) => nice(key, { weekday: "short", day: "numeric", month: "short" });
function ago(iso) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (minutes < 2) return "just now";
  if (minutes < 60) return minutes + " minutes ago";
  if (minutes < 48 * 60) return count(Math.round(minutes / 60), "hour") + " ago";
  return count(Math.round(minutes / 1440), "day") + " ago";
}

// ----- encryption
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
async function unseal(rawKey, sealed, purpose) {
  const key = await crypto.subtle.importKey("raw", rawKey, "AES-GCM", false, ["decrypt"]);
  const data = bytes(sealed);
  return new Uint8Array(await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: data.slice(0, 12), additionalData: text.encode(purpose) }, key, data.slice(12)));
}
async function codeParts(code) {
  const base = await crypto.subtle.importKey("raw", text.encode(code), "PBKDF2", false, ["deriveBits"]);
  const bits = new Uint8Array(await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: text.encode("tehila-owner-pairing-1"), iterations: 200000 }, base, 512));
  return [[...bits.slice(0, 32)].map((b) => b.toString(16).padStart(2, "0")).join(""), bits.slice(32)];
}

async function call(path, options = {}) {
  let response;
  try {
    response = await fetch(SERVER + path, {
      method: options.body ? "POST" : "GET", body: options.body && JSON.stringify(options.body), cache: "no-store", credentials: "omit",
      headers: { ...(options.token && { Authorization: "Bearer " + options.token }), ...(options.body && { "Content-Type": "application/json" }) },
    });
  } catch { throw Object.assign(new Error("No internet connection."), { offline: true }); }
  if (!response.ok) throw Object.assign(new Error("The server could not answer. Try again in a few minutes."), { status: response.status });
  return response.json();
}

// ----- pairing
const cleanCode = (value) => { const m = /#pair=([^&]+)/.exec(value); return (m ? m[1] : value).toUpperCase().replace(/[^A-Z0-9]/g, ""); };
const spaced = (code) => code.match(/.{1,4}/g).join("-");
const isApple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isInstalled = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

function phoneName() {
  const model = /Android [\d.]+; ([^;)]+)/.exec(navigator.userAgent)?.[1]?.replace(/ Build.*/, "").trim();
  if (/iPhone/.test(navigator.userAgent)) return "iPhone";
  if (isApple) return "iPad";
  if (/Android/.test(navigator.userAgent)) return model && model !== "K" ? "Android " + model : "Android phone";
  return "Computer browser";
}

async function pair(code) {
  if (!LETTERS.test(code)) throw new Error("The code has 16 letters and numbers. Check it and try again.");
  const [lookup, wrapKey] = await codeParts(code);
  let result;
  try { result = await call("/v1/pair", { body: { code: lookup, name: phoneName() } }); }
  catch (error) {
    if (error.status === 404) throw new Error("That code has expired or was already used. In Tehila, press Add a Phone to get a new one.");
    if (error.status === 409) throw new Error("This pharmacy already has 10 phones. Remove one in Tehila first.");
    throw error;
  }
  const key = await unseal(wrapKey, result.wrapped, "tehila-owner-key-1");
  shops.push({ token: result.token, key: btoa(String.fromCharCode(...key)), name: "My pharmacy", last: null });
  if (!save("shops", shops)) problem = "This browser is not keeping data, so you will have to pair again next time. Turn off private browsing.";
  current = shops.length - 1; figures = null;
  navigator.storage?.persist?.().catch(() => {});
}

function startScreen(message = "", code = "") {
  const field = h("input", { id: "code", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: "120", placeholder: "XXXX-XXXX-XXXX-XXXX", value: code && spaced(code) });
  const alert = h("p", { role: "alert" }, message);
  const button = h("button.primary", { type: "submit" }, "Connect");
  const form = h("form", {
    async onsubmit(event) {
      event.preventDefault(); alert.textContent = ""; button.disabled = true; button.textContent = "Connecting…";
      try { await pair(cleanCode(field.value)); render(); refresh(); }
      catch (error) { alert.textContent = error.message; button.disabled = false; button.textContent = "Connect"; }
    },
  }, h("label", { for: "code" }, "Pairing code"), field, alert, button);
  show(h("div.start", {}, h("img", { src: "icon-192.png", alt: "" }), h("h1", {}, "See your pharmacy from anywhere"),
    h("p.lead", {}, "Connect this phone to Tehila on the pharmacy's computer:"),
    h("ol", {}, h("li", {}, "In Tehila, open Settings, then Phone App."), h("li", {}, "Press Add a Phone."),
      h("li", {}, "Scan the square code with this phone's camera, or type the code here.")),
    form, shops.length ? h("button.plain", { type: "button", onclick: () => { render(); } }, "Back") : null));
}

// An iPhone keeps a Home Screen app's data apart from Safari's, so the code must be used inside the app.
function appleScreen(code) {
  const copy = h("button.primary", { async onclick() { try { await navigator.clipboard.writeText(spaced(code)); copy.textContent = "Copied"; } catch { copy.textContent = "Press and hold the code to copy it"; } } }, "Copy code");
  show(h("div.start", {}, h("img", { src: "icon-192.png", alt: "" }), h("h1", {}, "Add Tehila Owner to your Home Screen"),
    h("p.lead", {}, "On an iPhone, do this before you connect:"), h("p.code", {}, spaced(code)), copy,
    h("ol", {}, h("li", {}, "Press the Share button in Safari."), h("li", {}, "Choose Add to Home Screen, then Add."),
      h("li", {}, "Open Tehila Owner from the Home Screen and paste the code.")),
    h("button.plain", { onclick: () => startScreen("", code) }, "Use it in Safari instead")));
}

// ----- figures
function add(from, to) {
  const total = { gross: 0, refunds: 0, cost: 0, n: 0, pay: {}, staff: {}, sales: 0, profit: 0 };
  for (const day of figures.days) {
    if (day.d < from || day.d > to) continue;
    total.gross += day.gross; total.refunds += day.refunds; total.cost += day.cost; total.n += day.n;
    for (const [name, value] of Object.entries(day.pay)) total.pay[name] = (total.pay[name] || 0) + value;
    for (const [name, [n, value]] of Object.entries(day.staff)) { const s = total.staff[name] ||= [0, 0]; s[0] += n; s[1] += value; }
  }
  total.sales = total.gross - total.refunds; total.profit = total.sales - total.cost;
  return total;
}

function range() {
  const today = todayKey(), month = today.slice(0, 8) + "01";
  if (chosen) return { from: chosen, to: chosen, title: dayName(chosen), before: [shift(chosen, -7), shift(chosen, -7)], than: dayName(shift(chosen, -7)) };
  if (period === "yesterday") { const d = shift(today, -1); return { from: d, to: d, title: dayName(d), before: [shift(d, -7), shift(d, -7)], than: dayName(shift(d, -7)) }; }
  if (period === "week") return { from: shift(today, -6), to: today, title: "Last 7 days", before: [shift(today, -13), shift(today, -7)], than: "The 7 days before" };
  const lastEnd = shift(month, -1), lastStart = lastEnd.slice(0, 8) + "01";
  if (period === "month") {
    const same = shift(lastStart, Number(today.slice(8)) - 1);
    return { from: month, to: today, title: nice(today, { month: "long", year: "numeric" }), before: [lastStart, same < lastEnd ? same : lastEnd], than: "Same days last month" };
  }
  if (period === "last") return { from: lastStart, to: lastEnd, title: nice(lastEnd, { month: "long", year: "numeric" }) };
  return { from: today, to: today, title: "Today, " + dayName(today), before: [shift(today, -7), shift(today, -7)], than: "All of last " + nice(today, { weekday: "long" }) };
}

const line = (left, right, small, tone) => h("div.row", {}, h("span", {}, left, small ? h("small", {}, small) : null), h("span" + (tone ? "." + tone : ""), {}, right));

function split(title, entries, total) {
  if (!entries.length) return null;
  return h("section", {}, h("h2", {}, title), entries.sort((a, b) => b[1] - a[1]).map(([name, value, small]) => [
    line(name, money(value), small), h("div.meter", {}, h("i", { width: Math.max(1, Math.round(100 * value / Math.max(1, total))) + "%" }))]));
}

function chart(today) {
  const keys = Array.from({ length: 14 }, (_, i) => shift(today, i - 13)), totals = keys.map((k) => add(k, k).sales), top = Math.max(1, ...totals);
  const r = range();
  return h("section", {}, h("h2", {}, "Sales, last 14 days"),
    h("div.bars", {}, keys.map((key, i) => h("button", {
      type: "button", "aria-label": dayName(key) + ": " + money(totals[i]), "aria-pressed": String(key >= r.from && key <= r.to),
      onclick() { chosen = key; render(); },
    }, h("i", { height: Math.max(1, 100 * Math.max(0, totals[i]) / top) + "%" })))),
    h("div.axis", {}, h("span", {}, dayName(keys[0])), h("span", {}, "Tap a bar to see that day"), h("span", {}, "Today")));
}

function group(id, title, value, tone, rows, total) {
  if (!total) return null;
  const more = total - rows.length;
  return h("details", { open: open.has(id), ontoggle(e) { e.target.open ? open.add(id) : open.delete(id); } },
    h("summary", {}, h("span", {}, title), h("b" + (tone ? "." + tone : ""), {}, value)), rows, more > 0 ? h("p.small", {}, `And ${more} more. The full list is in Tehila.`) : null);
}

function attention() {
  const f = figures, date = (k) => nice(k, { day: "numeric", month: "short", year: "numeric" });
  const items = [
    group("low", "Low or out of stock", f.low.count, "amber", f.low.rows.map(([name, left, level]) => line(name, left > 0 ? number.format(left) + " left" : "Out of stock", "Reorder at " + number.format(level), left > 0 ? "" : "red")), f.low.count),
    group("near", `Expiring within ${f.near.within} days`, f.near.count, "amber", f.near.rows.map(([name, when, qty, value]) => line(name, date(when), `${number.format(qty)} in stock, cost ${money(value)}`)), f.near.count),
    group("expired", "Expired, still on the shelf", f.expired.count, "red", f.expired.rows.map(([name, when, qty, value]) => line(name, date(when), `${number.format(qty)} in stock, cost ${money(value)}`)), f.expired.count),
    f.suppliers.overdue ? line("Overdue to suppliers", money(f.suppliers.overdue), "", "red") : null,
    !f.backup || Date.now() - Date.parse(f.backup) > 3 * 864e5 ? line("Last backup", f.backup ? ago(f.backup) : "Never", "", "red") : null,
  ].filter(Boolean);
  return h("section", {}, h("h2", {}, "Needs attention"), items.length ? items : h("p.lead", {}, "Nothing right now."));
}

function owing() {
  const f = figures;
  return h("section", {}, h("h2", {}, "Money and stock"),
    line("Customers owe you", money(f.customers.owed), f.customers.count ? count(f.customers.count, "customer") : ""),
    f.suppliers.count ? group("suppliers", "You owe suppliers", money(f.suppliers.owed), "", f.suppliers.rows.map(([name, owed, overdue, due]) =>
      line(name, money(owed), overdue ? money(overdue) + " overdue" : due ? "Due " + dayName(due) : "", overdue ? "red" : "")), f.suppliers.count) : line("You owe suppliers", money(0)),
    line("Stock on hand, at cost", money(f.stock)));
}

function render() {
  if (!shops.length) return startScreen(problem);
  const shop = shops[current] || shops[current = 0], f = figures;
  const stale = f && Date.now() - Date.parse(f.at) > 35 * 60000;
  const title = shops.length > 1
    ? h("select", { "aria-label": "Pharmacy", onchange(e) { current = Number(e.target.value); figures = null; chosen = ""; problem = ""; openSaved().then(() => { render(); refresh(); }); } },
      shops.map((s, i) => h("option", { value: i, selected: i === current }, s.name)))
    : h("h1", {}, shop.name);
  const head = h("header", {}, h("div.in", {}, h("div.grow", {}, title, h("p", {}, f ? "Updated " + ago(f.at) : "Waiting for figures")),
    h("button.refresh", { type: "button", disabled: busy, onclick: () => refresh(true) }, busy ? "Loading…" : "Refresh")));
  const main = h("main", {});
  if (problem) main.append(h("p.note", { role: "status" }, problem));
  if (!f) {
    main.append(h("section", {}, h("p.lead", {}, busy ? "Getting the latest figures…" : "No figures yet. They arrive a few minutes after Tehila is open on the pharmacy's computer.")));
  } else {
    const today = todayKey(), r = range(), t = add(r.from, r.to), before = r.before && r.before[0] >= f.first ? add(...r.before) : null;
    if (stale && !problem) main.append(h("p.note", { role: "status" }, `The pharmacy's computer last sent figures ${ago(f.at)}. Tehila may be closed, or the internet there may be off.`));
    main.append(
      h("div.chips", {}, [["today", "Today"], ["yesterday", "Yesterday"], ["week", "7 days"], ["month", "This month"], ["last", "Last month"]].map(([id, label]) =>
        h("button", { type: "button", "aria-pressed": String(!chosen && period === id), onclick() { period = id; chosen = ""; render(); } }, label))),
      h("section", {}, h("p.lead", {}, "Sales, " + r.title.replace(/^Today/, "today")), h("p.big", {}, money(t.sales)),
        before ? h("p.lead", {}, `${r.than}: ${money(before.sales)}`) : null,
        h("div.trio", {}, h("div", {}, h("span", {}, "Gross profit"), h("b", {}, money(t.profit))), h("div", {}, h("span", {}, "Receipts"), h("b", {}, whole.format(t.n))),
          h("div", {}, h("span", {}, "Average sale"), h("b", {}, t.n ? money(t.gross / t.n) : "-"))),
        h("p.small", {}, (t.refunds ? `Refunds of ${money(t.refunds)} are taken off. ` : "") + "Profit is before rent, salaries and other costs.")),
      ...[chart(today), split("How customers paid", Object.entries(t.pay), t.gross),
        split("By staff", Object.entries(t.staff).map(([name, [n, value]]) => [name, value, count(n, "receipt")]), t.gross), attention(), owing(),
        f.top.length ? h("section", {}, h("h2", {}, "Best sellers, last 7 days"), f.top.map(([name, qty, value]) => line(name, money(value), number.format(qty) + " sold"))) : null].filter(Boolean));
  }
  if (installer) main.append(h("button.primary", { async onclick() { const p = installer; installer = null; await p.prompt(); render(); } }, "Add to Home Screen"));
  main.append(h("button.plain", { onclick: () => { problem = ""; startScreen(); } }, "Add another pharmacy"), h("button.plain", { onclick: leave }, "Disconnect this phone"),
    h("p.small", {}, "Only phones connected in Tehila can read these figures. If you lose this phone, remove it in Tehila under Settings, Phone App."));
  const y = scrollY;
  show(head, main); scrollTo(0, y);
}

async function leave() {
  const shop = shops[current];
  if (!confirm(`Disconnect this phone from ${shop.name}? You will need a new code to connect it again.`)) return;
  try { await call("/v1/unpair", { token: shop.token, body: {} }); }
  catch (error) { if (error.status !== 401) { problem = error.message + " The phone was not disconnected."; return render(); } }
  shops.splice(current, 1); save("shops", shops); current = 0; figures = null; problem = ""; await openSaved(); render(); if (shops.length) refresh();
}

async function read(shop, sealed) { return JSON.parse(new TextDecoder().decode(await unseal(bytes(shop.key), sealed, "tehila-owner-data-1"))); }
async function openSaved() {
  const shop = shops[current];
  if (shop?.last) try { figures = await read(shop, shop.last); } catch { shop.last = null; }
}

async function refresh(asked) {
  const shop = shops[current];
  if (!shop || busy) return;
  busy = true; if (asked || !figures) render();
  try {
    const result = await call("/v1/summary", { token: shop.token });
    if (result.data) {
      const fresh = await read(shop, result.data);
      shop.last = result.data; shop.name = fresh.pharmacy; save("shops", shops);
      if (shops[current] === shop) figures = fresh;
    }
    problem = "";
  } catch (error) {
    if (error.status === 401) {
      shops = shops.filter((s) => s !== shop); save("shops", shops); current = 0; figures = null;
      problem = `This phone is no longer connected to ${shop.name}. Ask for a new code in Tehila.`; await openSaved();
    } else problem = error.offline ? "No internet connection. These are the last figures this phone received." : error.message || "The figures could not be opened.";
  }
  busy = false;
  if (!document.querySelector(".start") || !shops.length) render();
}

// ----- start
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installer = e; if (shops.length && !document.querySelector(".start")) render(); });
addEventListener("appinstalled", () => { installer = null; });
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
setInterval(() => { if (!document.hidden) refresh(); }, 60000);
async function begin() {
  const code = location.hash.startsWith("#pair=") ? cleanCode(location.hash) : "";
  if (code) history.replaceState(null, "", location.pathname);
  await openSaved();
  if (code && isApple && !isInstalled()) return appleScreen(code);
  if (code) {
    show(h("p.loading", {}, "Connecting to the pharmacy…"));
    try { await pair(code); } catch (error) { return startScreen(error.message, error.offline ? code : ""); }
  }
  render(); refresh();
}
addEventListener("hashchange", begin);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
begin();
