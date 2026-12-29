"use strict";
// What a phone with permission may change. Every request is locked with this phone's own key and checked by Tehila,
// which wants the PIN each time. Nothing is changed until Tehila on the pharmacy's computer has answered.
let view = null, pin = "", pinTimer = 0, listVersion = "", products = new Map(), codes = new Map(), shelves = new Map();
const shopNow = () => shops[current];
const saveShops = () => { adopt(); return save("shops", shops); };
const cents = (value) => Math.round(Number(String(value).replace(/,/g, "")) * 100);
const amount = (value) => { const n = Number(String(value).replace(/,/g, "").trim()); return String(value).trim() !== "" && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null; };
const plainCode = (code) => String(code).trim().toUpperCase().replace(/^0+(?=\d{8,})/, "");

// ----- the product list, kept locked on the phone
const listCache = (shop) => "tehila-list-" + shop.token.slice(0, 8);
function useList(list, version) {
  catalogue = list; listVersion = version; products = new Map(); codes = new Map(); shelves = new Map();
  for (const [id, sku, barcode, name, unit, price, cost, reorder, onOrder] of list.products) {
    const p = { id, sku, barcode, name, unit, price, cost, reorder, onOrder, stock: 0, find: `${name} ${sku} ${barcode}`.toLowerCase() };
    products.set(id, p); codes.set(plainCode(sku), p); if (barcode) codes.set(plainCode(barcode), p);
  }
  const today = todayKey();
  for (const [id, product, number, expiry, quantity, status] of list.batches) {
    const p = products.get(product); if (!p) continue;
    const b = { id, product: p, number, expiry, quantity, status }; shelves.set(id, b); (p.batches ||= []).push(b);
    if (status === "Active" && expiry > today) p.stock += quantity;
  }
}
async function openList(shop) {
  if (typeof caches === "undefined") return;
  try {
    const hit = await (await caches.open(listCache(shop))).match("list");
    if (hit) { const saved = await hit.json(); useList(await read(shop, saved.data), saved.version); }
  } catch { catalogue = null; }
}
async function syncManage(shop, version) {
  if (version && (version !== listVersion || !catalogue)) {
    const latest = await call("/v1/catalogue", { token: shop.token });
    if (latest.data && shops[current] === shop) {
      useList(await read(shop, latest.data), latest.version);
      try { await (await caches.open(listCache(shop))).put("list", new Response(JSON.stringify(latest))); } catch { /* kept in memory only */ }
    }
  }
  await collect(shop);
}

// ----- asking Tehila to do something
const newId = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
const base64 = (data) => { let s = ""; for (let i = 0; i < data.length; i += 8192) s += String.fromCharCode(...data.subarray(i, i + 8192)); return btoa(s); };
async function seal(shop, value, purpose) {
  const key = await crypto.subtle.importKey("raw", bytes(shop.own), "AES-GCM", false, ["encrypt"]), iv = crypto.getRandomValues(new Uint8Array(12));
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: text.encode(purpose) }, key, text.encode(JSON.stringify(value))));
  const all = new Uint8Array(12 + locked.length); all.set(iv); all.set(locked, 12); return base64(all);
}
async function openAnswer(shop, id, sealed) {
  try { return JSON.parse(new TextDecoder().decode(await unseal(bytes(shop.own), sealed, "tehila-owner-result-1:" + id))); }
  catch { return { ok: false, message: "Tehila could not read this request. Connect this phone again in Tehila." }; }
}
async function send(action, args, label, usedPin) {
  const shop = shopNow(), id = newId();
  // Remembered before sending, without its details, so a request is never lost from view.
  (shop.waiting ||= []).push({ id, label, action, at: Date.now() }); saveShops();
  try { await call("/v1/command", { token: shop.token, body: { id, body: shop.tag + "." + await seal(shop, { action, args, pin: usedPin }, "tehila-owner-command-1:" + id) } }); }
  catch (error) {
    // A lost reply can hide a request that did arrive. Take it back; keep watching it if that fails too.
    const gone = error.status ? true : await call("/v1/command/cancel", { token: shop.token, body: { id } }).then((r) => r.cancelled || null, () => false);
    if (gone !== false) forget(shop, id);
    throw new Error(error.offline ? (gone === false ? "The internet dropped while sending. Look at the top of the page to see if Tehila received it." : "No internet connection. Nothing was sent.") : error.message);
  }
  return id;
}
const forget = (shop, id) => { shop.waiting = (shop.waiting || []).filter((w) => w.id !== id); saveShops(); };
async function answersFor(shop, ids) {
  const { results } = await call("/v1/results", { token: shop.token, body: { ids } });
  const found = new Map(); found.arrived = new Set(results.map((r) => r.id));
  for (const r of results) if (r.result) found.set(r.id, await openAnswer(shop, r.id, r.result));
  return found;
}

let news = []; // answers that arrived after the person moved on
async function collect(shop) {
  const ids = (shop.waiting || []).filter((w) => !w.watched).map((w) => w.id).slice(0, 50);
  if (!ids.length) return;
  const answers = await answersFor(shop, ids);
  for (const id of ids) if (!answers.arrived.has(id)) answers.set(id, { ok: false, message: "not sent, because the internet dropped. Try again." });
  for (const [id, answer] of answers) {
    const w = shop.waiting.find((x) => x.id === id);
    if (w && w.action === "stock.count") { finishCount(id, answer); }
    else if (w) news.push({ ok: answer.ok, text: `${w.label}${w.order ? `, reference ${w.order.ref}` : ""}: ${answer.message || (answer.ok ? "done." : "not done.")}` + (!answer.ok && w.order?.opened ? " If you already sent it to the supplier, make this order again so Tehila has it." : "") });
    forget(shop, id);
  }
  shop.waiting = (shop.waiting || []).filter((w) => Date.now() - w.at < 3 * 864e5); saveShops();
}
function waitingNotes() {
  const shop = shopNow(), notes = news.map((n) => h("p.note" + (n.ok ? ".good" : ""), { role: "status" }, n.text, h("button.link", { type: "button", onclick() { news = news.filter((x) => x !== n); render(); } }, "Close")));
  for (const w of (shop.waiting || []).filter((x) => !x.watched && x.action !== "stock.count")) notes.push(h("p.note", { role: "status" }, `${w.label}: waiting for Tehila on the pharmacy's computer. It is done when that computer is on.`,
    w.order && catalogue ? h("button.link", { type: "button", onclick: () => orderWaiting(w) }, "Send to the supplier") : null,
    h("button.link", { type: "button", async onclick() {
      try { const r = await call("/v1/command/cancel", { token: shop.token, body: { id: w.id } }); if (r.cancelled) { forget(shop, w.id); if (w.order?.opened) await say("Order cancelled", "You opened the message for this order. If you sent it, tell the supplier not to deliver."); } else await collect(shop); } catch (error) { news.push({ ok: false, text: error.message }); }
      render();
    } }, "Cancel it")));
  return notes;
}

/** No figures for a while: the computer is off or has no internet. */
const computerQuiet = () => !!figures && Date.now() - Date.parse(figures.at) > 35 * 60000;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));
/** Ask Tehila and wait for its answer. Returns the answer, or null when it is still waiting and will be reported later. */
async function ask(action, args, label, { quiet = false, order = null } = {}) {
  for (;;) {
    const used = action === "pin.set" || action.startsWith("alerts.") ? "" : await getPin();
    if (used === null) return { ok: false, cancelled: true, message: "" };
    const shop = shopNow(), id = await send(action, args, label, used), entry = shop.waiting.find((w) => w.id === id);
    if (order) entry.order = order;
    entry.watched = true; const box = quiet ? null : busyBox(label); let answer = null;
    try {
      for (const start = Date.now(); Date.now() - start < (order && computerQuiet() ? 6000 : 90000) && !answer && !(box && box.left);) {
        await pause(Date.now() - start < 12000 ? 1200 : 2500);
        try { answer = (await answersFor(shop, [id])).get(id) || null; } catch { /* no internet for a moment */ }
      }
    } finally { delete entry.watched; box?.close(); saveShops(); }
    if (!answer) { render(); return null; }
    forget(shop, id);
    if (/^Wrong PIN\. \d/.test(answer.message || "")) { pin = ""; pinError = answer.message; continue; }
    if (/^Choose a PIN/.test(answer.message || "")) { pin = ""; if (await choosePin()) continue; }
    if (answer.ok) refresh(); else if (/^Wrong PIN/.test(answer.message || "")) pin = "";
    return answer;
  }
}
// Tehila watches for requests closely only while a phone is open, so the first one can take up to a minute.
function busyBox(label) {
  const note = h("p.lead", {}, "Waiting for Tehila on the pharmacy's computer. The first request can take up to a minute.");
  const box = sheet(label, [h("div.wait", { "aria-hidden": "true" }), note, h("button.plain", { type: "button", onclick() { box.left = true; box.close(); } }, "Do not wait")], { fixed: true });
  return box;
}

// ----- sheets
function sheet(title, content, { fixed = false } = {}) {
  const el = h("dialog", { "aria-label": title });
  el.append(h("div.top", {}, h("h2", {}, title), fixed ? null : h("button.link.close", { type: "button", onclick: () => box.close() }, "Close")), ...[content].flat(Infinity).filter(Boolean));
  const box = { el, left: false, onclose: null, close() { if (el.isConnected) { el.close(); el.remove(); box.onclose?.(); } } };
  el.addEventListener("cancel", (e) => { e.preventDefault(); if (!fixed) box.close(); });
  document.body.append(el); el.showModal(); return box;
}
const say = (title, message) => new Promise((done) => { const box = sheet(title, [h("p", {}, message), h("button.primary", { type: "button", onclick: () => box.close() }, "OK")]); box.onclose = done; });
const sure = (title, message, yes) => new Promise((done) => {
  let answer = false;
  const box = sheet(title, [h("p", {}, message), h("button.primary", { type: "button", onclick() { answer = true; box.close(); } }, yes), h("button.plain", { type: "button", onclick: () => box.close() }, "Go back")]);
  box.onclose = () => done(answer);
});
let fieldNumber = 0;
function field(label, props = {}) {
  const id = "f" + ++fieldNumber, input = props.options ? h("select.box", { id }, props.options) : h("input.box", { id, autocomplete: "off", ...props });
  return { input, row: [h("label", { for: id }, label), input] };
}
/** A form in a sheet. submit() returns an error text to show, or nothing when finished. */
function formSheet(title, parts, button, submit) {
  const alert = h("p", { role: "alert" }), go = h("button.primary", { type: "submit" }, button);
  const form = h("form", { novalidate: true, async onsubmit(event) {
    event.preventDefault(); if (go.disabled) return;
    alert.textContent = ""; go.disabled = true;
    try { const wrong = await submit(); if (wrong) alert.textContent = wrong; else box.close(); }
    catch (error) { alert.textContent = error.message; }
    go.disabled = false;
  } }, parts, alert, go);
  const box = sheet(title, form); return box;
}
/** Runs a change from a form: returns the error to show, or "" when done (or left waiting). */
async function change(action, args, label, done) {
  const answer = await ask(action, args, label);
  if (answer && !answer.ok) return answer.cancelled ? "Enter the PIN to do this." : answer.message;
  if (answer) await done?.(answer);
  return "";
}

// ----- PIN
let pinError = "";
const keepPin = (value) => { pin = value; clearTimeout(pinTimer); pinTimer = setTimeout(() => { pin = ""; }, 10 * 60000); };
const pinInput = (props) => ({ type: "password", inputmode: "numeric", maxlength: "6", pattern: "[0-9]*", ...props });
function getPin() {
  if (pin) { keepPin(pin); return Promise.resolve(pin); }
  return new Promise((done) => {
    let entered = null; const f = field("6-digit PIN", pinInput({}));
    const box = formSheet("Enter your PIN", [h("p.lead", {}, "It is asked for again after 10 minutes."), pinError ? h("p.red", { role: "alert" }, pinError) : null, f.row], "Continue", async () => {
      if (!/^\d{6}$/.test(f.input.value)) return "The PIN has 6 digits.";
      entered = f.input.value; keepPin(entered);
    });
    pinError = ""; box.onclose = () => done(entered); f.input.focus();
  });
}
function choosePin(changing = false) {
  return new Promise((done) => {
    let saved = false; const old = changing ? field("Current PIN", pinInput({})) : null, one = field("New PIN, 6 digits", pinInput({})), two = field("New PIN again", pinInput({}));
    const box = formSheet(changing ? "Change PIN" : "Choose a PIN for this phone", [h("p.lead", {}, "Tehila asks for it before this phone changes anything. Five wrong tries stop this phone from making changes."), old?.row, one.row, two.row], "Save PIN", async () => {
      if (!/^\d{6}$/.test(one.input.value)) return "The PIN must be 6 digits.";
      if (one.input.value !== two.input.value) return "The two PINs are not the same.";
      const answer = await ask("pin.set", { new: one.input.value, old: old?.input.value || "" }, "Saving your PIN");
      if (!answer) return "Tehila has not answered yet. Check that it is open on the pharmacy's computer.";
      if (!answer.ok) return answer.message;
      saved = true; keepPin(one.input.value);
    });
    box.onclose = () => { done(saved); render(); }; (old || one).input.focus();
  });
}

// ----- scanning
let reader = null;
async function getReader() {
  if (reader) return reader;
  const formats = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "data_matrix", "qr_code"];
  if ("BarcodeDetector" in window) try {
    const can = await BarcodeDetector.getSupportedFormats(), use = formats.filter((f) => can.includes(f));
    if (use.includes("ean_13")) { const native = new BarcodeDetector({ formats: use }); return reader = async (video) => (await native.detect(video)).map((c) => c.rawValue); }
  } catch { /* use our own reader */ }
  await new Promise((ok, no) => { const s = document.createElement("script"); s.src = "zxing.js"; s.onload = ok; s.onerror = () => no(new Error("The scanner could not be loaded. Check the internet connection.")); document.head.append(s); });
  ZXingWASM.prepareZXingModule({ overrides: { locateFile: (name, base) => name.endsWith(".wasm") ? "zxing_reader.wasm" : base + name } });
  const canvas = document.createElement("canvas"), draw = canvas.getContext("2d", { willReadFrequently: true });
  return reader = async (video) => {
    const scale = Math.min(1, 1100 / video.videoWidth); canvas.width = video.videoWidth * scale; canvas.height = video.videoHeight * scale;
    draw.drawImage(video, 0, 0, canvas.width, canvas.height);
    const found = await ZXingWASM.readBarcodes(draw.getImageData(0, 0, canvas.width, canvas.height), { formats: ["EAN13", "EAN8", "UPCA", "UPCE", "Code128", "Code39", "ITF", "DataMatrix", "QRCode"], maxNumberOfSymbols: 1, tryHarder: true });
    return found.map((r) => r.text);
  };
}
/** Square codes on medicine packs hold the product number, expiry and batch together (GS1). */
function readCode(raw) {
  const value = String(raw).replace(/^\](d2|C1|Q3)/, "").replace(/^\x1d/, "").trim(), result = { code: value };
  const m = /^\(?01\)?(\d{14})(.*)$/s.exec(value);
  if (!m) return result;
  result.code = m[1].replace(/^0/, ""); let rest = m[2];
  while (rest) {
    let part;
    if ((part = /^\x1d?\(?17\)?(\d{2})(\d{2})(\d{2})/.exec(rest))) { const last = new Date(Date.UTC(2000 + +part[1], +part[2], 0)).getUTCDate(); result.expiry = `20${part[1]}-${part[2]}-${part[3] === "00" ? String(last).padStart(2, "0") : part[3]}`; }
    else if ((part = /^\x1d?\(?11\)?\d{6}/.exec(rest))) { /* made on: not needed */ }
    else if ((part = /^\x1d?\(?10\)?([^\x1d(]{1,20})/.exec(rest))) result.batch = part[1];
    else if ((part = /^\x1d?\(?21\)?[^\x1d(]{1,20}/.exec(rest))) { /* serial number: not needed */ }
    else break;
    rest = rest.slice(part[0].length);
  }
  return result;
}
/** Opens the camera. onCode(read) returns true to keep scanning afterwards. */
function scan(title, onCode) {
  const video = h("video", { playsinline: true, muted: true, autoplay: true }), note = h("p.lead", { role: "status" }, "Starting the camera…");
  const typed = field("Or type the barcode or product code", { enterkeyhint: "go" }), light = h("button.plain", { type: "button", hidden: true }, "Light on");
  let stream = null, stopped = false, last = "", lastAt = 0, paused = false;
  const use = async (raw) => {
    paused = true; navigator.vibrate?.(60);
    const more = await onCode(readCode(raw)); lastAt = Date.now(); paused = false;
    if (!more) box.close(); else note.textContent = "Ready for the next one.";
  };
  const box = sheet(title, [h("div.camera", {}, video), note, light, h("form", { onsubmit(e) { e.preventDefault(); const v = typed.input.value.trim(); if (v && !paused) { typed.input.value = ""; typed.input.blur(); use(v); } } }, typed.row, h("button.plain", { type: "submit" }, "Find it"))]);
  box.onclose = () => { stopped = true; stream?.getTracks().forEach((t) => t.stop()); render(); };
  (async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("This browser cannot use the camera. Type the code instead.");
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      if (stopped) return stream.getTracks().forEach((t) => t.stop());
      video.srcObject = stream; await video.play().catch(() => {});
      const track = stream.getVideoTracks()[0];
      if (track.getCapabilities?.().torch) { let on = false; light.hidden = false; light.addEventListener("click", () => { on = !on; track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {}); light.textContent = on ? "Light off" : "Light on"; }); }
      const look = await getReader(); note.textContent = "Point the camera at the barcode.";
      while (!stopped) {
        await pause(120);
        if (paused || document.hidden || video.readyState < 2) continue;
        let found = []; try { found = await look(video); } catch { continue; }
        const value = found.find((v) => v && v.length >= 4);
        if (!value || stopped || paused) continue;
        if (value === last && Date.now() - lastAt < 2500) { lastAt = Date.now(); continue; } // the same pack is still in view
        last = value; await use(value);
      }
    } catch (error) { note.textContent = error.name === "NotAllowedError" ? "The camera is blocked. Allow it for this page in the phone's settings, or type the code." : error.name === "NotFoundError" ? "No camera was found. Type the code instead." : error.message; }
  })();
  return box;
}
const byCode = (code) => codes.get(plainCode(code));
const search = (words, limit = 30) => { const w = words.toLowerCase().split(/\s+/).filter(Boolean), out = []; if (w.length) for (const p of products.values()) if (w.every((x) => p.find.includes(x)) && out.push(p) >= limit) break; return out; };
/** Choose a product by typing part of its name. */
function pickProduct(title, onPick, onClose) {
  const f = field("Product name or code", { type: "search" }), list = h("div", {});
  const fill = () => { const found = search(f.input.value); list.replaceChildren(...(found.length ? found.map((p) => h("button.item", { type: "button", onclick() { box.onclose = null; box.close(); onPick(p); } }, h("span", {}, p.name, h("small", {}, `${number.format(p.stock)} in stock, ${p.sku}`)))) : [h("p.lead", {}, f.input.value.trim() ? "Nothing found." : "Type part of the name.")])); };
  f.input.addEventListener("input", fill); const box = sheet(title, [f.row, list]); box.onclose = onClose; fill(); f.input.focus();
}
/** The barcode is not known: offer to add it to a product already in Tehila. */
const unknownCode = (code, then) => new Promise((done) => {
  const box = sheet("Barcode not in Tehila", [h("p", {}, `No product has the barcode ${code}. If the medicine is already in Tehila, you can add this barcode to it.`),
    h("button.primary", { type: "button", onclick() { choosing = true; box.close(); pickProduct("Which product is it?", async (p) => {
      if (await sure("Add this barcode?", `${code} will belong to ${p.name}.`, "Add it")) try {
        const answer = await ask("product.barcode", { product: p.id, barcode: code }, "Adding a barcode");
        if (answer?.ok) { p.barcode = code; codes.set(plainCode(code), p); await then?.(p); } else if (answer && !answer.cancelled) await say("Not added", answer.message);
      } catch (error) { await say("Not added", error.message); }
      done();
    }, done); } }, "Choose the product"), h("button.plain", { type: "button", onclick: () => box.close() }, "Skip it")]);
  let choosing = false; box.onclose = () => { if (!choosing) done(); };
});

// ----- stock page
function needList() { return catalogue ? null : [h("section", {}, h("p.lead", {}, "The product list has not arrived yet. It comes a few minutes after Tehila is open on the pharmacy's computer."))]; }
let stockWords = "";
function stockPage() {
  if (needList()) return needList();
  const open = catalogue.stocktakes.find((s) => s[0] === view?.stocktake);
  if (open) return countPage(open);
  const results = h("div", {}), f = field("Find a product", { type: "search", value: stockWords, placeholder: "Name, code or barcode" });
  const fill = () => { stockWords = f.input.value; const found = search(stockWords); results.replaceChildren(...found.map((p) => h("button.item", { type: "button", onclick: () => productSheet(p) }, h("span", {}, p.name, h("small", {}, `Sells at ${money(p.price)}`)), h("span", {}, number.format(p.stock)))), ...(stockWords.trim() && !found.length ? [h("p.lead", {}, "Nothing found.")] : [])); };
  f.input.addEventListener("input", fill); fill();
  return [
    h("section", {}, h("h2", {}, "Stock take"), h("p.lead", {}, "Scan each medicine and enter how many are on the shelf. Sales can continue while you count."),
      catalogue.stocktakes.map((s) => { const { done, total } = progress(s); return h("button.item", { type: "button", onclick() { view = { stocktake: s[0] }; render(); scrollTo(0, 0); } }, h("span", {}, s[1], h("small", {}, `${done} of ${total} batches counted`)), h("span", {}, "Continue")); }),
      h("button." + (catalogue.stocktakes.length ? "plain" : "primary"), { type: "button", onclick: startCount }, "Start a new stock take")),
    h("section", {}, h("h2", {}, "Look up a product"), h("button.primary", { type: "button", onclick: () => scan("Scan a product", async ({ code }) => { const p = byCode(code); if (p) { productSheet(p); return false; } await unknownCode(code, productSheet); return true; }) }, icon("scan"), "Scan a barcode"), f.row, results)];
}
function productSheet(p) {
  sheet(p.name, [line("In stock", number.format(p.stock) + " " + p.unit), line("Selling price", money(p.price)), line("Last cost", money(p.cost)), line("Reorder level", number.format(p.reorder)), p.onOrder ? line("On order", number.format(p.onOrder)) : null,
    line("Code", p.sku), line("Barcode", p.barcode || "None"), h("h2.sub", {}, "Batches"), ...(p.batches || []).map((b) => line(b.number, number.format(b.quantity), `Expires ${nice(b.expiry, { day: "numeric", month: "short", year: "numeric" })}` + (b.status === "Active" ? "" : `, ${b.status.toLowerCase()}`), b.expiry <= todayKey() ? "red" : "")), p.batches ? null : h("p.lead", {}, "None in stock.")]);
}
function startCount() {
  const f = field("Name", { maxlength: "60", placeholder: "For example: December count" });
  formSheet("Start a stock take", [h("p.lead", {}, "Tehila notes what should be on the shelves now. Every batch must then be counted before you can finish."), f.row], "Start", () =>
    change("stock.start", { name: f.input.value.trim() }, "Starting the stock take", async (answer) => { view = { stocktake: answer.session }; await pause(1500); await refresh(true); }));
}
// Counts sent from this phone, shown at once and confirmed when Tehila answers.
const counts = () => (shopNow().counts ||= {});
function progress(session) {
  const saved = new Map(session[3]), mine = counts();
  for (const c of Object.values(mine)) if (c.session === session[0]) { if (c.failed) saved.set(c.batch, null); else saved.set(c.batch, c.quantity); }
  let done = 0; for (const v of saved.values()) if (v !== null) done++;
  return { saved, done, total: saved.size };
}
function finishCount(id, answer) {
  const c = counts()[id]; if (!c) return;
  if (answer.ok) c.sent = true; else { c.failed = answer.message; news.push({ ok: false, text: `${c.name}: ${answer.message}` }); if (/PIN/.test(answer.message)) pin = ""; }
  saveShops();
}
function tidyCounts(session) { // drop what the list from Tehila already shows
  const known = new Map(session[3]);
  for (const [id, c] of Object.entries(counts())) if (c.session === session[0] && c.sent && known.get(c.batch) === c.quantity) delete counts()[id];
}
function countPage(session) {
  tidyCounts(session); const { saved, done, total } = progress(session), left = [], counted = [];
  for (const [id, quantity] of saved) { const b = shelves.get(id); (quantity === null ? left : counted).push({ id, quantity, b }); }
  const waiting = Object.values(counts()).filter((c) => c.session === session[0] && !c.sent && !c.failed).length;
  const row = ({ id, quantity, b }) => h("button.item", { type: "button", onclick: () => b ? countSheet(session, b.product, id) : say("Batch not in stock", "This batch has been sold out since the count began. Count it in Tehila on the pharmacy's computer.") },
    h("span", {}, b ? b.product.name : "Sold-out batch", h("small", {}, b ? `Batch ${b.number}, expires ${nice(b.expiry, { month: "short", year: "numeric" })}` : "Count this one in Tehila")), h("span", {}, quantity === null ? "Count" : number.format(quantity)));
  return [h("button.link.back", { type: "button", onclick() { view = null; render(); } }, icon("back"), "Back to stock"),
    h("section", {}, h("h2", {}, session[1]), h("p.big", {}, `${done} of ${total}`), h("p.lead", {}, "batches counted" + (waiting ? `, ${waiting} being saved` : "")), h("div.meter", {}, h("i", { width: Math.round(100 * done / Math.max(1, total)) + "%" })),
      h("button.primary", { type: "button", onclick: () => scanCounts(session) }, icon("scan"), "Scan and count"),
      h("button.plain", { type: "button", onclick: () => pickProduct("Count without scanning", (p) => countSheet(session, p)) }, "Find by name")),
    left.length ? h("section", {}, h("h2", {}, `Still to count (${left.length})`), left.slice(0, 60).map(row), left.length > 60 ? h("p.small", {}, `And ${left.length - 60} more.`) : null) : null,
    counted.length ? h("section", {}, group("counted", "Counted", String(counted.length), "", counted.slice(0, 200).map(row), counted.length)) : null,
    h("section", {}, h("h2", {}, "Finish"), h("p.lead", {}, left.length ? "You can finish when every batch is counted. Enter 0 for a batch you cannot find." : waiting ? "Saving your last counts…" : "Tehila will correct its stock to match your count."),
      h("button.primary", { type: "button", disabled: left.length > 0 || waiting > 0, async onclick() {
        if (!await sure("Finish the stock take?", "Tehila changes its stock to match what you counted. This cannot be undone.", "Finish")) return;
        await finishTake("stock.post", session, "Finishing the stock take");
      } }, "Finish stock take"),
      h("button.plain", { type: "button", async onclick() {
        if (await sure("Cancel this stock take?", "All its counts are dropped. Tehila's stock stays as it is.", "Cancel the stock take")) await finishTake("stock.cancel", session, "Cancelling the stock take");
      } }, "Cancel stock take"))];
}
async function finishTake(action, session, label) {
  try {
    const answer = await ask(action, { session: session[0] }, label);
    if (answer?.ok) { view = null; for (const [id, c] of Object.entries(counts())) if (c.session === session[0]) delete counts()[id]; saveShops(); catalogue.stocktakes = catalogue.stocktakes.filter((s) => s[0] !== session[0]); render(); await say("Stock take", answer.message); }
    else if (answer && !answer.cancelled) await say("Not done", answer.message);
  } catch (error) { await say("Not done", error.message); }
}
async function scanCounts(session) {
  if (await getPin() === null) return; // asked once, before the camera opens
  scan("Scan and count", async ({ code }) => {
    const p = byCode(code);
    if (p) await countSheet(session, p); else await unknownCode(code, (found) => countSheet(session, found));
    return true;
  });
}
function countSheet(session, p, only) {
  return new Promise((done) => {
    const now = catalogue.stocktakes.find((s) => s[0] === session[0]) || session, { saved } = progress(now);
    const list = (p.batches || []).filter((b) => !only || b.id === only);
    if (!list.length) return say("No stock to count", `Tehila has no batch of ${p.name} in stock. If you found some, receive it in Tehila first, then count it.`).then(done);
    const rows = list.map((b) => ({ b, f: field(`Batch ${b.number}, expires ${nice(b.expiry, { month: "short", year: "numeric" })}`, { inputmode: "decimal", placeholder: `Tehila says ${number.format(b.quantity)}`, value: saved.get(b.id) ?? "" }) }));
    const box = formSheet(p.name, [h("p.lead", {}, `How many are on the shelf? Count in: ${p.unit}.` + (list.length > 1 ? " Leave a batch empty to count it later." : "")), rows.map((r) => r.f.row)], "Save count", async () => {
      const filled = rows.filter((r) => r.f.input.value.trim() !== "");
      if (!filled.length) return "Enter a number. Use 0 if there is none.";
      for (const r of filled) if (amount(r.f.input.value) === null) return "Enter numbers only.";
      const used = await getPin(); if (used === null) return "Enter the PIN to save.";
      for (const { b, f } of filled) {
        const quantity = amount(f.input.value); if (saved.get(b.id) === quantity) continue;
        const id = await send("stock.count", { session: session[0], batch: b.id, quantity }, p.name, used);
        for (const [old, c] of Object.entries(counts())) if (c.batch === b.id && c.session === session[0]) delete counts()[old];
        counts()[id] = { session: session[0], batch: b.id, quantity, name: p.name }; saveShops();
      }
      watchCounts();
    });
    box.onclose = () => { done(); render(); }; rows[0].f.input.focus();
  });
}
let watching = false;
async function watchCounts() {
  if (watching) return; watching = true; const shop = shopNow();
  for (let i = 0; i < 60 && shops[current] === shop && (shop.waiting || []).some((w) => w.action === "stock.count"); i++) {
    await pause(2500); const before = shop.waiting.length; try { await collect(shop); } catch { /* try again */ }
    if (shop.waiting.length !== before && !document.querySelector("dialog") && !root.contains(document.activeElement?.closest?.("input"))) render();
  }
  watching = false;
}

// ----- orders page
const draft = () => (shopNow().draft ||= { supplier: "", expected: "", notes: "", items: [] });
const supplierPhone = (value) => { const d = String(value).replace(/\D/g, ""); return /^0[17]\d{8}$/.test(d) ? "254" + d.slice(1) : /^254[17]\d{8}$/.test(d) ? d : ""; };
function ordersPage() {
  if (needList()) return needList();
  if (view?.newOrder) return newOrderPage();
  const order = catalogue.orders.find((o) => o[0] === view?.order);
  if (order) return orderPage(order);
  const isOpen = (o) => o[5] === "Open" || o[5] === "Partially Received", begun = draft().items.length;
  const row = (o) => h("button.item", { type: "button", onclick() { if (isOpen(o)) { view = { order: o[0] }; render(); scrollTo(0, 0); } else say(o[1], `${o[2]}, ${dayName(o[3])}. ${count(o[7], "product")}, ${money(o[6])}. ${o[5]}.`); } },
    h("span", {}, o[2], h("small", {}, `${o[1]}, ${nice(o[3], { day: "numeric", month: "short" })}, ${count(o[7], "product")}`)), h("span", {}, money(o[6]), h("small", {}, o[5] === "Partially Received" ? "Part received" : o[5])));
  const waiting = catalogue.orders.filter(isOpen), old = catalogue.orders.filter((o) => !isOpen(o));
  return [h("section", {}, h("h2", {}, "Order medicines"), h("p.lead", {}, catalogue.suggest.length ? `${count(catalogue.suggest.length, "product is", "products are")} at or below the reorder level.` : "Nothing is below its reorder level."),
    h("button.primary", { type: "button", onclick() { view = { newOrder: true }; render(); scrollTo(0, 0); } }, begun ? `Continue your order (${begun})` : "New order")),
    h("section", {}, h("h2", {}, "Waiting for delivery"), waiting.length ? waiting.map(row) : h("p.lead", {}, "No open orders.")),
    old.length ? h("section", {}, group("orders", "Earlier orders", String(old.length), "", old.map(row), old.length)) : null];
}
function newOrderPage() {
  const d = draft(), keep = () => saveShops(), known = new Map(catalogue.suppliers.map((s) => [String(s[0]), s]));
  d.items = d.items.filter((i) => products.has(i.id));
  const who = field("Supplier", { options: [h("option", { value: "" }, "Choose a supplier"), ...catalogue.suppliers.map((s) => h("option", { value: s[0], selected: String(s[0]) === String(d.supplier) }, s[1]))] });
  who.input.addEventListener("change", () => { d.supplier = who.input.value; keep(); render(); });
  const when = field("Expected delivery (optional)", { type: "date", value: d.expected, min: todayKey() }); when.input.addEventListener("change", () => { d.expected = when.input.value; keep(); });
  const name = known.get(String(d.supplier))?.[1], has = new Set(d.items.map((i) => i.id));
  const low = catalogue.suggest.filter(([id]) => !has.has(id) && products.has(id)), sells = new Set((catalogue.prices || []).filter((x) => String(x[1]) === String(d.supplier)).map((x) => x[0]));
  const fits = low.filter(([id, , last]) => !name || !last || last === name || sells.has(id)), others = low.filter((x) => !fits.includes(x));
  // Each supplier has their own price, so the cost follows the supplier until somebody types another.
  const lastPrices = (id) => (catalogue.prices || []).filter((x) => x[0] === id);
  const usual = (p) => String((lastPrices(p.id).find((x) => String(x[1]) === String(d.supplier))?.[2] ?? p.cost) / 100);
  for (const i of d.items) if (i.auto !== undefined && i.cost === i.auto) i.cost = i.auto = usual(products.get(i.id));
  const cheaper = (i) => { const best = lastPrices(i.id)[0], mine = amount(i.cost); return best && String(best[1]) !== String(d.supplier) && known.has(String(best[1])) && (mine === null || best[2] < cents(mine)) ? `${known.get(String(best[1]))[1]} last charged KES ${(best[2] / 100).toLocaleString("en-KE", { minimumFractionDigits: 2 })}` : ""; };
  const put = (p, quantity) => { if (!d.items.some((i) => i.id === p.id)) { const cost = usual(p); d.items.push({ id: p.id, quantity: String(quantity || ""), cost, auto: cost }); } keep(); };
  const total = h("b", {}), sum = () => { total.textContent = money(d.items.reduce((s, i) => s + (amount(i.quantity) || 0) * (amount(i.cost) || 0) * 100, 0)); }; sum();
  const alert = h("p", { role: "alert" });
  return [h("button.link.back", { type: "button", onclick() { view = null; render(); } }, icon("back"), "Back to orders"),
    h("section", {}, h("h2", {}, "New order"), who.row, h("button.link", { type: "button", onclick: addSupplier }, "Add a supplier"), when.row),
    h("section", {}, h("h2", {}, "Products"),
      fits.length ? h("button.plain", { type: "button", onclick() { for (const [id, quantity] of fits) put(products.get(id), quantity); render(); } }, `Add ${count(fits.length, "suggested product")}`) : null,
      others.length ? h("button.link", { type: "button", onclick() { for (const [id, quantity] of others) put(products.get(id), quantity); render(); } }, `Add ${count(others.length, "low product")} you buy from others`) : null,
      h("div.two", {}, h("button.plain", { type: "button", onclick: () => scan("Scan products to order", async ({ code }) => { const p = byCode(code); if (p) await quantitySheet(p, put); else await unknownCode(code, (x) => quantitySheet(x, put)); return true; }) }, "Scan"),
        h("button.plain", { type: "button", onclick: () => pickProduct("Add a product", async (p) => { await quantitySheet(p, put); render(); }) }, "Find by name")),
      d.items.map((item) => {
        const p = products.get(item.id), q = field("Quantity", { inputmode: "decimal", value: item.quantity }), c = field("Unit cost, KES", { inputmode: "decimal", value: item.cost });
        q.input.addEventListener("input", () => { item.quantity = q.input.value; keep(); sum(); }); c.input.addEventListener("input", () => { item.cost = c.input.value; keep(); sum(); });
        return h("div.product", {}, h("div.top", {}, h("span", {}, p.name, h("small", {}, `${number.format(p.stock)} in stock, reorder at ${number.format(p.reorder)}` + (p.onOrder ? `, ${number.format(p.onOrder)} on order` : "")), cheaper(item) ? h("small", {}, cheaper(item)) : null),
          h("button.link", { type: "button", "aria-label": "Remove " + p.name, onclick() { d.items = d.items.filter((i) => i !== item); keep(); render(); } }, "Remove")), h("div.two", {}, h("div", {}, q.row), h("div", {}, c.row)));
      }), d.items.length ? h("div.row", {}, h("span", {}, "Total"), h("span", {}, total)) : h("p.lead", {}, "No products yet.")),
    h("section", {}, alert, h("button.primary", { type: "button", async onclick() {
      alert.textContent = "";
      if (!known.has(String(d.supplier))) { alert.textContent = "Choose a supplier."; return; }
      if (!d.items.length) { alert.textContent = "Add at least one product."; return; }
      const items = [];
      for (const i of d.items) { const q = amount(i.quantity), c = amount(i.cost); if (!q || c === null) { alert.textContent = `Check the quantity and cost of ${products.get(i.id).name}.`; return; } items.push([i.id, q, cents(c)]); }
      const supplier = known.get(String(d.supplier));
      if (!await sure("Save this order?", `${count(items.length, "product")} from ${supplier[1]}, ${total.textContent} in total.`, "Save order")) return;
      try {
        // The supplier may get the message before Tehila numbers the order, so the phone gives it a reference that Tehila keeps too.
        const order = { supplier: supplier[0], ref: orderRef(), items: d.items.map((i) => [i.id, i.quantity]) };
        const answer = await ask("order.create", { supplier: supplier[0], items, expected: d.expected || null, notes: `Phone order ${order.ref}` }, `Order for ${supplier[1]}`, { order });
        if (answer && !answer.ok) { alert.textContent = answer.message; return; }
        const lines = d.items.map((i) => `${i.quantity} x ${products.get(i.id).name}`);
        shopNow().draft = null; saveShops(); view = null; render();
        if (answer) orderSaved(answer, supplier, lines); else { const w = (shopNow().waiting || []).find((x) => x.order?.ref === order.ref); if (w) orderWaiting(w); }
      } catch (error) { alert.textContent = error.message; }
    } }, "Save order"), h("button.plain", { type: "button", async onclick() { if (!d.items.length || await sure("Drop this order?", "The products you added are removed.", "Drop it")) { shopNow().draft = null; saveShops(); view = null; render(); } } }, "Drop order"))];
}
const quantitySheet = (p, put) => new Promise((done) => {
  const wanted = catalogue.suggest.find((s) => s[0] === p.id)?.[1], f = field("How many to order", { inputmode: "decimal", value: wanted || "" });
  const box = formSheet(p.name, [h("p.lead", {}, `${number.format(p.stock)} ${p.unit} in stock.`), f.row], "Add to order", async () => {
    const q = amount(f.input.value); if (!q) return "Enter a quantity.";
    const d = draft(), there = d.items.find((i) => i.id === p.id); if (there) { there.quantity = String(q); saveShops(); } else put(p, q);
  });
  box.onclose = done; f.input.focus();
});
const orderRef = () => { const letters = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; return "T" + [...crypto.getRandomValues(new Uint8Array(4))].map((n) => letters[n % letters.length]).join(""); };
const orderText = (supplier, number, lines) => `Hello ${supplier[1]}, this is ${shopNow().name}. Please supply order ${number}:\n${lines.join("\n")}`;
const sendButtons = (supplier, message, opened) => [
  h("a.primary", { href: `https://wa.me/${supplierPhone(supplier[2])}?text=${encodeURIComponent(message)}`, target: "_blank", rel: "noopener noreferrer", onclick: () => { opened?.(); } }, "Send on WhatsApp"),
  h("button.plain", { type: "button", async onclick(e) { opened?.(); try { await navigator.clipboard.writeText(message); e.target.textContent = "Copied"; } catch { e.target.textContent = "Could not copy"; } } }, "Copy the order")];
function orderSaved(answer, supplier, lines) {
  sheet("Order saved", [h("p", {}, answer.message + " Now send it to the supplier. Prices are not included in the message."), sendButtons(supplier, orderText(supplier, answer.number, lines))]);
}
/** The computer is off: the supplier can have the order now, and Tehila saves it later. */
function orderWaiting(w) {
  const supplier = catalogue.suppliers.find((x) => x[0] === w.order.supplier), lines = w.order.items.filter(([id]) => products.has(id)).map(([id, quantity]) => `${quantity} x ${products.get(id).name}`);
  if (!supplier || lines.length !== w.order.items.length) return say("The list has changed", "Tehila's product list has changed since this order. Look at the order in Tehila before you send it.");
  sheet("Send the order now", [h("p", {}, "The pharmacy's computer has not answered, but you can already send this order to the supplier. Tehila saves it when the computer comes on within 2 days, and this phone then tells you."),
    h("p.lead", {}, `The order's reference is ${w.order.ref}. Prices are not included in the message.`), sendButtons(supplier, orderText(supplier, w.order.ref, lines), () => { w.order.opened = true; saveShops(); })]);
}
function addSupplier() {
  const name = field("Supplier name", { maxlength: "80" }), phone = field("Phone (optional)", { type: "tel", maxlength: "30" });
  formSheet("Add a supplier", [name.row, phone.row], "Save supplier", async () => {
    const label = name.input.value.trim(); if (!label) return "Enter the supplier's name.";
    return change("supplier.add", { name: label, phone: phone.input.value.trim() }, "Adding the supplier", (answer) => { catalogue.suppliers.push([answer.supplier, label, phone.input.value.trim()]); draft().supplier = String(answer.supplier); saveShops(); render(); });
  });
}
function orderPage(o) {
  const lines = o[8], left = lines.filter((l) => l[3] - l[4] > 1e-9);
  return [h("button.link.back", { type: "button", onclick() { view = null; render(); } }, icon("back"), "Back to orders"),
    h("section", {}, h("h2", {}, `${o[1]}, ${o[2]}`), h("p.lead", {}, `Ordered ${dayName(o[3])}` + (o[4] ? `, expected ${dayName(o[4])}` : "") + `. ${money(o[6])} in total.`),
      h("button.primary", { type: "button", onclick: () => scan("Scan what arrived", async (found) => {
        const p = byCode(found.code), l = p && left.find((x) => x[1] === p.id);
        if (l) { await receiveSheet(o, l, found); return false; }
        if (p) await say("Not on this order", `${p.name} is not waiting on ${o[1]}.`); else await unknownCode(found.code); return true;
      }) }, icon("scan"), "Scan what arrived")),
    h("section", {}, h("h2", {}, "Products"), lines.map((l) => { const rest = l[3] - l[4]; return h("button.item", { type: "button", disabled: rest <= 1e-9, onclick: () => receiveSheet(o, l) }, h("span", {}, l[2], h("small", {}, `${number.format(l[3])} ordered at ${money(l[5])}` + (l[4] ? `, ${number.format(l[4])} received` : ""))), h("span", {}, rest > 1e-9 ? "Receive" : "Received")); }))];
}
function receiveSheet(o, l, found = {}) {
  return new Promise((done) => {
    const rest = Math.round((l[3] - l[4]) * 100) / 100;
    const q = field("Quantity received", { inputmode: "decimal", value: rest }), batch = field("Batch number", { maxlength: "60", value: found.batch || "" }), expiry = field("Expiry date", { type: "date", value: found.expiry || "", min: shift(todayKey(), 1) }),
      cost = field("Unit cost, KES", { inputmode: "decimal", value: l[5] / 100 }), note = field("Delivery note number (optional)", { maxlength: "60" });
    const box = formSheet("Receive " + l[2], [h("p.lead", {}, "If the pack shows only a month, choose the last day of that month."), q.row, batch.row, expiry.row, cost.row, note.row], "Receive into stock", async () => {
      const quantity = amount(q.input.value), price = amount(cost.input.value);
      if (!quantity || quantity > rest) return `Enter a quantity up to ${number.format(rest)}.`;
      if (!batch.input.value.trim()) return "Enter the batch number.";
      if (!expiry.input.value || expiry.input.value <= todayKey()) return "Enter an expiry date in the future.";
      if (price === null) return "Enter the unit cost.";
      return change("order.receive", { line: l[0], quantity, batch: batch.input.value.trim(), expiry: expiry.input.value, cost: cents(price), reference: note.input.value.trim() }, `Receiving ${l[2]}`, () => { l[4] += quantity; if (o[8].every((x) => x[3] - x[4] <= 1e-9)) view = null; render(); });
    });
    box.onclose = done;
  });
}

// ----- staff page
function staffPage() {
  if (needList()) return needList();
  return [h("section", {}, h("h2", {}, "People who use Tehila"), catalogue.users.map((u) => h("button.item", { type: "button", onclick: () => staffSheet(u) },
    h("span.who", {}, h("i", {}, u[1].slice(0, 1).toUpperCase()), h("span", {}, u[1], h("small", {}, u[2]))), h("span" + (u[3] ? "" : ".red"), {}, u[3] ? "Active" : "Blocked"))), h("p.small", {}, "Tap a name to change the password, or to block or unblock the person."))];
}
function staffSheet(u) {
  const [id, name, , active] = u;
  const box = sheet(name, [line("Role", u[2]), line("Status", active ? "Active" : "Blocked", "", active ? "" : "red"),
    h("button.primary", { type: "button", onclick() { box.close(); passwordSheet(id, name); } }, "Change password"),
    h("button.plain", { type: "button", async onclick() {
      box.close();
      if (!await sure(active ? `Block ${name}?` : `Unblock ${name}?`, active ? `${name} is signed out of Tehila within a minute and cannot sign in until you unblock them. An unfinished sale is lost.` : `${name} can sign in to Tehila again.`, active ? "Block" : "Unblock")) return;
      try {
        const answer = await ask("staff.active", { user: id, active: !active }, (active ? "Blocking " : "Unblocking ") + name);
        if (answer?.ok) { u[3] = active ? 0 : 1; render(); await say("Done", answer.message); } else if (answer && !answer.cancelled) await say("Not done", answer.message);
      } catch (error) { await say("Not done", error.message); }
    } }, active ? "Block this person" : "Unblock this person")]);
}
function passwordSheet(id, name) {
  const one = field("New password, at least 10 characters", { type: "password", autocomplete: "new-password", maxlength: "100" }), two = field("New password again", { type: "password", autocomplete: "new-password", maxlength: "100" });
  const see = h("button.link", { type: "button", onclick() { const to = one.input.type === "password" ? "text" : "password"; one.input.type = two.input.type = to; see.textContent = to === "text" ? "Hide password" : "Show password"; } }, "Show password");
  formSheet(`New password for ${name}`, [h("p.lead", {}, "Tell it to them in person or by phone call."), one.row, two.row, see], "Save password", async () => {
    if (one.input.value.length < 10) return "The password must have at least 10 characters.";
    if (one.input.value !== two.input.value) return "The two passwords are not the same.";
    return change("staff.password", { user: id, password: one.input.value }, `New password for ${name}`, (answer) => { setTimeout(() => say("Done", answer.message), 50); });
  });
}

// ----- this phone
const ALERTS = [["sales", "Every sale"], ["summary", "Daily summary at 8 pm"], ["large", "Large discounts and refunds"], ["stock", "Medicines that run out"]];
function chooseAlerts() {
  const before = shopNow().want || ALERTS.map((a) => a[0]), boxes = ALERTS.map(([id, label]) => { const box = h("input", { type: "checkbox", id: "want-" + id, checked: before.includes(id) }); return { id, box, row: h("label.tick", { for: "want-" + id }, box, label) }; });
  const on = shopNow().alerts, more = on ? h("button.plain", { type: "button", onclick() { box.close(); alertsOff(); } }, "Turn off alerts") : h("button.plain", { type: "button", onclick() { save("quiet", true); box.close(); render(); } }, "Not now");
  const box = formSheet("Which alerts do you want?", [h("p.lead", {}, "They arrive even when this app is closed."), boxes.map((b) => b.row)], on ? "Save" : "Turn on alerts", async () => {
    const want = boxes.filter((b) => b.box.checked).map((b) => b.id); if (!want.length) return "Choose at least one.";
    setTimeout(() => alertsOn(want), 0);
  }); box.el.append(more);
}
async function alertsOn(want) {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return say("Alerts", isApple && !isInstalled() ? "On an iPhone, add Tehila Owner to the Home Screen and open it from there. Then turn on alerts." : "This browser cannot show alerts. On Android, use Chrome.");
  if (!figures?.push) return say("Alerts", "Refresh, then try again.");
  try {
    if (await Notification.requestPermission() !== "granted") return say("Alerts", "Alerts are blocked for this page. Allow notifications in the phone's settings, then try again.");
    const registration = await navigator.serviceWorker.ready, key = Uint8Array.from(atob(figures.push.replace(/-/g, "+").replace(/_/g, "/") + "="), (c) => c.charCodeAt(0));
    // The pharmacies of one account share a sending key, so they also share this phone's one subscription.
    const old = await registration.pushManager.getSubscription(), same = old && String(new Uint8Array(old.options.applicationServerKey || [])) === String(key);
    if (old && !same) { await old.unsubscribe(); for (const x of shops) x.alerts = false; }
    const s = (same ? old : await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })).toJSON();
    const answer = await ask("alerts.on", { subscription: { endpoint: s.endpoint, keys: s.keys }, want }, "Turning on alerts");
    if (answer?.ok) { shopNow().alerts = true; shopNow().want = want; saveShops(); render(); } else if (answer) await say("Alerts", answer.message);
  } catch (error) { await say("Alerts", "Alerts could not be turned on. " + error.message); }
}
async function alertsOff() {
  try { const answer = await ask("alerts.off", {}, "Turning off alerts"); if (answer?.ok) { shopNow().alerts = false; saveShops(); render(); } else if (answer) await say("Alerts", answer.message); } catch (error) { await say("Alerts", error.message); }
}
function accountPage() {
  const shop = shopNow(), manages = !!shop.own, chosenAlerts = ALERTS.filter((a) => (shop.want || ALERTS.map((x) => x[0])).includes(a[0])).map((a) => a[1].toLowerCase());
  const go = (name, title, small, action) => h("button.item.go", { type: "button", onclick: action }, h("span.who", {}, icon(name), h("span", {}, title, small ? h("small", {}, small) : null)), icon("chevron"));
  const old = figures && Date.now() - Date.parse(figures.at) > 7 * 864e5;
  return [
    h("section.person", {}, h("i.big-me", {}, (account?.email || shop.name).slice(0, 1).toUpperCase()), h("div", {}, h("h2", {}, shop.ref ? account.email : shop.name), h("p.lead", {}, shop.ref ? (account.google ? "Signed in with Google" : "Signed in to your Tehila account") : manages ? "Connected with a code, as Admin" : "Connected with a code, to look only"))),
    account ? null : h("section", {}, h("h2", {}, "Use an account instead of codes"), h("p.lead", {}, "Sign in with your email address and password on this phone, or on any other."), h("button.primary", { type: "button", onclick() { problem = ""; startScreen(); } }, "Sign in")),
    h("section", {}, h("h2", {}, shops.length > 1 ? "Pharmacies" : "Pharmacy"), shops.map((s, i) => h("button.item.go", { type: "button", onclick: () => chooseShop(i) }, h("span.who", {}, icon("shop"), h("span", {}, s.name, s.ref || !account ? null : h("small", {}, "Connected with a code"))), i === current && shops.length > 1 ? icon("check") : icon("chevron")))),
    h("section", {}, h("h2", {}, "This phone"),
      manages ? go("bell", "Alerts" + (shops.length > 1 ? ` from ${shop.name}` : ""), shop.alerts ? "On: " + chosenAlerts.join(", ") : "Off", chooseAlerts) : null,
      manages ? go("lock", "Change PIN", "Asked for before you change anything", () => choosePin(true)) : null,
      isInstalled() ? null : go("save", "Install the app", "Give it its own icon", install),
      shop.ref ? go("key", account.google ? "Set a password" : "Change password", account.google ? "To sign in with a password as well as Google" : "For your phones and the computer", changePassword) : null,
      manages ? null : h("p.small", {}, "This phone can only look. To count stock, order and manage staff, sign in to the pharmacy's Tehila account.")),
    h("section", {}, h("h2", {}, "More"),
      go("phone", "Add a pharmacy with a code", "", () => { problem = ""; startScreen("", "", true); }),
      shop.ref && (old || shops.length > 1) ? go("shop", `Remove ${shop.name}`, "For a pharmacy whose computer is gone", () => dropPharmacy(shop)) : null,
      shop.ref ? go("out", "Sign out", "", signOut) : go("out", "Disconnect this phone", "", leave)),
    h("p.foot", {}, "If you lose this phone, open Tehila on the pharmacy's computer, go to Settings, then Phone App, and remove it there.")];
}
let changing = false;
/** Tehila on the computer makes the change. The server then signs every phone out, so this one signs in again by itself. */
function changePassword() {
  const a = field("New password", { type: "password", autocomplete: "new-password", maxlength: "200" }), b = field("New password again", { type: "password", autocomplete: "new-password", maxlength: "200" });
  formSheet("Change password", [h("p.lead", {}, "It changes on the pharmacy's computer too. Your other phones are signed out."), a.row, b.row], "Change password", async () => {
    const password = a.input.value, email = account.email;
    if (password.length < 10) return "Use at least 10 characters.";
    if (password !== b.input.value) return "The two passwords are not the same.";
    setTimeout(() => sendPassword(email, password), 0);
  }); a.input.focus();
}
async function sendPassword(email, password) {
  const used = await getPin(); if (used === null) return;
  const shop = shopNow(); let id, box, answer = null, signedOut = false;
  changing = true;
  try {
    id = await send("account.password", { password }, "New password", used); shop.waiting.find((w) => w.id === id).watched = true; box = busyBox("Changing your password");
    for (const start = Date.now(); Date.now() - start < 90000 && !answer && !signedOut && !box.left;) {
      await pause(1500);
      try { answer = (await answersFor(shop, [id])).get(id) || null; } catch (error) { signedOut = error.status === 401; }
    }
    if (answer?.ok || signedOut) { await signIn(email, password); signedOut = true; }
  } catch (error) { answer = { ok: false, message: error.message }; }
  const entry = (shop.waiting || []).find((w) => w.id === id); if (entry) delete entry.watched;
  changing = false; box?.close(); if (answer) forget(shop, id); render(); refresh();
  if (signedOut) return say("Password changed", "Use the new password on the pharmacy's computer too. Sign in again on your other phones.");
  if (!answer) return say("Not changed yet", "Tehila on the pharmacy's computer did not answer. The password changes when that computer is on, and this phone then asks you to sign in with the new one.");
  if (/^Wrong PIN|PIN/.test(answer.message)) pin = "";
  say("Password not changed", answer.message);
}
function dropPharmacy(shop) {
  const f = field("Your account password", { type: "password", autocomplete: "current-password" });
  formSheet(`Remove ${shop.name}?`, [h("p.lead", {}, "It leaves your account on every phone. The records on its computer are not touched." + (account.google ? " If you have only used Google, set a password first." : "")), f.row], "Remove it", async () => {
    const { login, auth } = await accountParts(account.email, f.input.value);
    try { await call("/v1/account/drop", { token: account.token, body: { login, auth, ref: shop.ref } }); } catch (error) { return accountError(error).message; }
    await syncAccount(); tab = "today"; await openSaved(); render(); refresh();
  }); f.input.focus();
}
