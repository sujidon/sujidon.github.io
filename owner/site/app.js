"use strict";
// Tehila Owner: figures from one or more pharmacies, decrypted on this phone. manage.js holds what a phone may change.
const SERVER = "https://tehila-owner.devanaudi.workers.dev";
const LETTERS = /^[A-HJKMNP-TV-Z2-9]{16}$/;
const root = document.getElementById("app");
const text = new TextEncoder();
let shops = load("shops", []), account = load("account", null), current = 0, figures = null, catalogue = null, tab = "today", period = "today", chosen = "", problem = "", busy = false, installer = null, lastDrawn = 0;
const open = new Set();

function load(name, fallback) { try { return JSON.parse(localStorage.getItem("tehila-owner-" + name)) ?? fallback; } catch { return fallback; } }
function save(name, value) { try { localStorage.setItem("tehila-owner-" + name, JSON.stringify(value)); return true; } catch { return false; } }

// The app can be open twice on one phone (its icon and the browser). They share what is saved, so the copy that is
// behind takes over the newer links instead of writing its old ones back, which would disconnect the phone.
let kept = true;
function adopt() {
  const saved = kept ? load("shops", null) : null;
  if (kept) account = load("account", null);
  if (!Array.isArray(saved) || saved.map((s) => s.token).join() === shops.map((s) => s.token).join()) return false;
  const was = shops[current];
  shops = saved.map((s) => shops.find((mine) => mine.token === s.token) || s);
  current = Math.max(0, shops.findIndex((s) => s.token === was?.token || s.key === was?.key));
  if (shops[current] !== was) { figures = null; catalogue = null; }
  if (was && !shops.length) problem = was.ref ? "This phone was signed out. Sign in again." : `This phone is no longer connected to ${was.name}. Ask for a new code in Tehila.`;
  return true;
}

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
function svg(tag, props, ...children) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(props || {})) if (key.startsWith("on")) el.addEventListener(key.slice(2), value); else if (value != null) el.setAttribute(key, value);
  el.append(...children.flat(Infinity).filter((c) => c != null)); return el;
}
const ICONS = {
  today: "M4 11.2 12 4l8 7.2V20h-5.2v-5.4H9.2V20H4z", analytics: "M5 20v-6M12 20V4M19 20v-9.5", stock: "M4 8l8-4 8 4v8.2L12 20l-8-3.8zM4 8l8 4 8-4M12 12v8",
  orders: "M3 6h11v10H3zM14 9.5h4l3 3.4V16h-7M7.2 19a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6zM17.4 19a1.8 1.8 0 1 0 0-3.6 1.8 1.8 0 0 0 0 3.6z",
  staff: "M9 11.2a3.6 3.6 0 1 0 0-7.2 3.6 3.6 0 0 0 0 7.2zM2.8 20c.3-3.6 2.8-5.6 6.2-5.6s5.900 2 6.200 5.6M15.600 4.400a3.600 3.600 0 0 1 0 6.600M17.600 14.900c2.100.700 3.400 2.500 3.600 5.100",
  refresh: "M19.500 12a7.500 7.500 0 1 1-2.300-5.400M19.800 3.800v4h-4", bell: "M6 16.500V11a6 6 0 1 1 12 0v5.500l1.500 1.500h-15zM10 20.500h4", phone: "M7 3h10v18H7zM11 18h2",
  chevron: "M9 5.500 15.500 12 9 18.500", back: "M15 5.500 8.500 12l6.500 6.500", down: "M6 9.500l6 6 6-6", up: "M7 17 17 7M9 7h8v8", fall: "M7 7l10 10M17 9v8H9",
  scan: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 8.500v7M12 8.500v7M16 8.500v7", low: "M12 4v10M7.500 10l4.500 4.500L16.500 10M5 20h14", clock: "M12 20.500a8.500 8.500 0 1 0 0-17 8.500 8.500 0 0 0 0 17zM12 7.500V12l3 2",
  warn: "M12 4 21 20H3zM12 10v4.500M12 17v.300", lock: "M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3", out: "M10 4H5v16h5M14 8l4.500 4-4.500 4M18.500 12H9.500", check: "M5 12.500 10 17.500 19.500 7", shop: "M4 9.500 5.500 4h13L20 9.500M4 9.500h16M5.500 9.500V20h13V9.500M10 20v-5.500h4V20", save: "M12 4v11M7.500 11l4.500 4.500 4.500-4.500M5 20h14", key: "M8.500 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12.500 12H21M18 12v3.500",
};
const icon = (name) => svg("svg", { viewBox: "0 0 24 24", class: "icon", "aria-hidden": "true" }, svg("path", { d: ICONS[name] }));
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
async function unpack(data) { // large lists arrive compressed
  if (data[0] !== 31 || data[1] !== 139) return JSON.parse(new TextDecoder().decode(data));
  return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream("gzip"))).json();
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
  if (!response.ok) throw Object.assign(new Error("The server could not answer. Try again in a few minutes."), { status: response.status, wait: (await response.json().catch(() => ({}))).wait || 0 });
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
    if (error.status === 404) throw new Error(shops.length ? "This code was already used or has expired. This phone is still connected, so you do not need a new one. Press Show my figures." : "That code has expired or was already used. In Tehila, press Add a Phone to get a new one.");
    if (error.status === 409) throw new Error("This pharmacy already has 10 phones. Remove one in Tehila first.");
    throw error;
  }
  adopt();
  const opened = await unseal(wrapKey, result.wrapped, "tehila-owner-key-1");
  // 32 bytes is the key alone: this phone may look. Otherwise it also holds this phone's own key for making changes.
  const bundle = opened.length === 32 ? { k: btoa(String.fromCharCode(...opened)) } : JSON.parse(new TextDecoder().decode(opened));
  const same = shops.filter((s) => s.key === bundle.k);
  shops = shops.filter((s) => !same.includes(s)); // connected before: the new permission replaces the old one
  for (const old of same) call("/v1/unpair", { token: old.token, body: {} }).catch(() => {});
  shops.push({ token: result.token, key: bundle.k, tag: bundle.t, own: bundle.c, name: same[0]?.name || "My pharmacy", last: null });
  if (!(kept = save("shops", shops))) problem = "This browser is not keeping data, so you will have to pair again next time. Turn off private browsing.";
  current = shops.length - 1; figures = null; catalogue = null; tab = "today";
  navigator.storage?.persist?.().catch(() => {});
}

// ----- the Tehila account
const hex = (data) => [...new Uint8Array(data)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha = async (value) => hex(await crypto.subtle.digest("SHA-256", text.encode(value)));
const saveAccount = () => { kept = save("account", account) && kept; };
/** What the server knows the account by, the proof it checks, and the key that never leaves this phone. */
async function accountParts(email, password) {
  const base = await crypto.subtle.importKey("raw", text.encode(password), "PBKDF2", false, ["deriveBits"]);
  const raw = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: text.encode("tehila-account-1:" + email), iterations: 600000 }, base, 512);
  return { login: await sha("tehila-login-1:" + email), auth: hex(raw.slice(0, 32)), wrap: new Uint8Array(raw.slice(32)) };
}
function accountError(error) {
  if (error.status === 403) return new Error("The email address or password is not correct.");
  if (error.status === 429 && error.wait) return new Error(`Too many wrong passwords. Try again in ${count(Math.max(1, Math.round(error.wait / 60)), "minute")}, or set a new password in Tehila on the pharmacy's computer.`);
  return error;
}
async function signIn(address, password) {
  const email = address.trim().toLowerCase();
  return openAccount(email, await accountParts(email, password));
}
async function openAccount(email, { login, auth, wrap }, google = false) {
  let result; try { result = await call("/v1/account/signin", { body: { login, auth, name: phoneName() } }); }
  catch (error) { throw google && error.status === 403 ? new Error(`Tehila on the pharmacy's computer is no longer connected to ${email}. There, open Settings, then Phone App, and connect Google again.`) : accountError(error); }
  adopt();
  if (account) call("/v1/account/signout", { token: account.token, body: {} }).catch(() => {});
  account = { token: result.token, key: btoa(String.fromCharCode(...await unseal(wrap, result.wrapped, "tehila-account-key-1"))), email, google }; saveAccount();
  await usePharmacies(result.pharmacies);
  current = 0; figures = null; catalogue = null; tab = "today"; problem = "";
  navigator.storage?.persist?.().catch(() => {});
}
// ----- Continue with Google. What opens the account is kept in the owner's own Google account, in an area only Tehila
// can read. This phone fetches it from there directly; the Tehila server never gets it.
const GOOGLE_ID = "";
const GOOGLE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";
function goToGoogle() {
  const state = hex(crypto.getRandomValues(new Uint8Array(16)));
  save("google", { state, at: Date.now() });
  location.assign("https://accounts.google.com/o/oauth2/v2/auth?" + new URLSearchParams({ client_id: GOOGLE_ID, redirect_uri: location.origin + location.pathname, response_type: "token",
    scope: GOOGLE_SCOPE, state, prompt: "select_account", include_granted_scopes: "false" }));
}
async function backFromGoogle(answer) {
  const asked = load("google", null); save("google", null);
  if (!asked || asked.state !== answer.get("state") || Date.now() - asked.at > 15 * 60000) throw new Error("That Google sign-in is out of date. Press Continue with Google again.");
  if (answer.get("error")) throw new Error(answer.get("error") === "access_denied" ? "You did not give permission, so you are not signed in." : "Google could not sign you in. Try again.");
  if (!(answer.get("scope") || "").split(" ").includes(GOOGLE_SCOPE)) throw new Error("Tehila needs the permission on Google's page. Try again and tick the box.");
  const token = answer.get("access_token");
  const drive = async (path) => {
    let r; try { r = await fetch("https://www.googleapis.com/drive/v3/" + path, { headers: { Authorization: "Bearer " + token } }); } catch { throw new Error("No internet connection. Try again."); }
    if (!r.ok) throw new Error("Google could not answer. Try again in a few minutes."); return r.json();
  };
  const { user } = await drive("about?fields=user(emailAddress)"), email = user.emailAddress.toLowerCase();
  const { files } = await drive("files?" + new URLSearchParams({ q: "name='tehila-account.json'", spaces: "appDataFolder", fields: "files(id)", orderBy: "modifiedTime desc" }));
  if (!files?.length) throw new Error(`${email} is not connected to a Tehila account yet. In Tehila on the pharmacy's computer, open Settings, then Phone App, and create your account with Google or press Connect Google.`);
  const kept = await drive(`files/${encodeURIComponent(files[0].id)}?alt=media`);
  await openAccount(email, { login: kept.login, auth: kept.auth, wrap: new Uint8Array(kept.wrap.match(/../g).map((x) => parseInt(x, 16))) }, true);
}

/** Makes the list of pharmacies match the account. Pharmacies connected with a code stay as they are. */
async function usePharmacies(list) {
  const shop = shops[current], next = [];
  for (const { ref, bundle } of list) {
    const b = JSON.parse(new TextDecoder().decode(await unseal(bytes(account.key), bundle, "tehila-account-pharmacy-1"))), token = await sha(account.token + ":" + ref);
    const known = shops.find((s) => s.token === token) || {}, coded = shops.filter((s) => !s.ref && s.key === b.k);
    for (const old of coded) call("/v1/unpair", { token: old.token, body: {} }).catch(() => {});
    next.push(Object.assign(known, { token, ref, key: b.k, tag: b.t, own: b.c, name: known.name || coded[0]?.name || "My pharmacy", last: known.last || null }));
  }
  shops = [...next, ...shops.filter((s) => !s.ref && !next.some((n) => n.key === s.key))];
  if (!(kept = save("shops", shops))) problem = "This browser is not keeping data, so you will have to sign in again next time. Turn off private browsing.";
  current = Math.max(0, shops.findIndex((s) => s === shop || s.key === shop?.key));
  if (shops[current] !== shop) { figures = null; catalogue = null; }
}
/** Asks which pharmacies are in the account. False when this phone has been signed out. */
async function syncAccount() {
  if (!account) return false;
  const token = account.token;
  try { const { pharmacies } = await call("/v1/account", { token }); if (account?.token === token) await usePharmacies(pharmacies); return true; }
  catch (error) {
    if (error.status !== 401) throw error;
    if (account?.token === token) dropAccount();
    return false;
  }
}
function dropAccount() {
  for (const s of shops) if (s.ref) globalThis.caches?.delete("tehila-list-" + s.token.slice(0, 8));
  shops = shops.filter((s) => !s.ref); save("shops", shops); account = null; saveAccount(); current = 0; figures = null; catalogue = null; tab = "today";
}

const startShell = (...content) => show(h("div.start", {}, h("div.brand", {}, h("img", { src: "icon-192.png", alt: "" }), h("span", {}, "Tehila Owner")), ...content));
function startScreen(message = "", code = "", byCode = !!code) {
  const back = shops.length ? h("button.plain", { type: "button", onclick: () => { render(); refresh(); } }, "Show my figures") : null;
  if (byCode) return codeScreen(message, code, back);
  return !back && !message && !browserIsFine && needsInstall() && /Android|iPhone|iPad|iPod/.test(navigator.userAgent + (isApple ? " iPad" : "")) ? installScreen() : signInScreen(message, back);
}
let browserIsFine = false;
/** In the phone's browser the first step is the app itself; signing in happens inside it. */
function installScreen(done = false) {
  const later = h("button.plain", { type: "button", onclick() { browserIsFine = true; startScreen(); } }, "Use it in the browser instead");
  const steps = isApple ? ["Press the Share button in Safari.", "Choose Add to Home Screen, then Add.", "Open Tehila Owner from its icon and sign in."]
    : ["Open the browser's menu: three dots or three lines.", "Press Install app, or Add to Home screen.", "Open Tehila Owner from its icon and sign in."];
  startShell(h("h1", {}, done ? "Now open it from its icon" : "Your pharmacy, wherever you are"),
    h("div.panel", { id: "install" }, done ? [h("p.lead", {}, "Tehila Owner is being added to your phone. This can take a few seconds. Find its icon with your other apps, open it and sign in."), later]
      : installer ? [h("p.lead", {}, "Install the app, then sign in one time. After that it opens straight to your figures."), h("button.primary", { type: "button", async onclick() {
        const p = installer; installer = null; await p.prompt(); const { outcome } = await p.userChoice;
        if (outcome === "accepted") { save("installed", true); installScreen(true); } else installScreen();
      } }, icon("save"), "Install app"), later]
      : [h("p.lead", {}, "Install the app, then sign in one time:"), h("ol", {}, steps.map((x) => h("li", {}, x))), later]), h("div.help", {}));
}
function signInScreen(message, back) {
  const email = h("input", { id: "email", type: "email", autocomplete: "username", inputmode: "email", autocapitalize: "none", spellcheck: "false", maxlength: "200", value: account?.email || load("email", "") });
  const password = h("input", { id: "password", type: "password", autocomplete: "current-password", maxlength: "200" });
  const see = h("button.link", { type: "button", onclick() { const hidden = password.type === "password"; password.type = hidden ? "text" : "password"; see.textContent = hidden ? "Hide" : "Show"; see.setAttribute("aria-label", hidden ? "Hide password" : "Show password"); } }, "Show");
  see.setAttribute("aria-label", "Show password");
  const alert = h("p", { role: "alert" }, message), button = h("button.primary", { type: "submit" }, "Sign in");
  startShell(h("h1", {}, "Your pharmacy, wherever you are"),
    h("form.panel", { novalidate: true, async onsubmit(event) {
      event.preventDefault(); if (button.disabled) return; alert.textContent = "";
      if (!/^\S+@\S+\.\S+$/.test(email.value.trim())) { alert.textContent = "Enter your email address."; return email.focus(); }
      if (!password.value) { alert.textContent = "Enter your password."; return password.focus(); }
      button.disabled = true; button.textContent = "Signing in…";
      try { await signIn(email.value, password.value); save("email", account.email); render(); refresh(); }
      catch (error) { alert.textContent = error.message; button.disabled = false; button.textContent = "Sign in"; }
    } }, h("label", { for: "email" }, "Email address"), email, h("label", { for: "password" }, "Password"), h("div.secret", {}, password, see), alert, button, GOOGLE_ID ? [h("div.or", {}, h("span", {}, "Or")), h("button.plain.google", { type: "button", onclick: goToGoogle }, "Continue with Google")] : null, back),
    h("div.help", {}, h("details", {}, h("summary", {}, h("span", {}, "I do not have an account yet")), h("p", {}, "Make one on the pharmacy's computer: open Tehila, sign in, then go to Settings, Phone App, and press Create a Tehila Account.")),
      h("details", {}, h("summary", {}, h("span", {}, "I forgot my password")), h("p", {}, "On a phone that is still signed in, tap your letter at the top right, then Change password. You need your PIN. Or ask another Admin to reset your password in Tehila on the pharmacy's computer.")),
      h("button.link", { type: "button", onclick: () => startScreen("", "", true) }, "I was given a code")));
}
function codeScreen(message, code, back) {
  const field = h("input", { id: "code", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: "120", placeholder: "XXXX-XXXX-XXXX-XXXX", value: code && spaced(code) });
  const alert = h("p", { role: "alert" }, message), button = h("button.primary", { type: "submit" }, "Connect");
  startShell(h("h1", {}, "Connect with a code"),
    h("form.panel", { async onsubmit(event) {
      event.preventDefault(); alert.textContent = ""; button.disabled = true; button.textContent = "Connecting…";
      try { await pair(cleanCode(field.value)); render(); refresh(); if (shops[current].own) choosePin(); }
      catch (error) { alert.textContent = error.message; button.disabled = false; button.textContent = "Connect"; }
    } }, h("p.lead", {}, "The Admin gets a code in Tehila under Settings, Phone App. It works for 15 minutes."), h("label", { for: "code" }, "Code"), field, alert, button, back),
    h("div.help", {}, h("button.link", { type: "button", onclick: () => startScreen() }, "Sign in with an email address instead")));
}

// An iPhone keeps a Home Screen app's data apart from Safari's, so the code must be used inside the app.
function appleScreen(code) {
  const copy = h("button.primary", { async onclick() { try { await navigator.clipboard.writeText(spaced(code)); copy.textContent = "Copied"; } catch { copy.textContent = "Press and hold the code to copy it"; } } }, "Copy code");
  startShell(h("h1", {}, "Add Tehila Owner to your Home Screen"),
    h("div.panel", {}, h("p.lead", {}, "On an iPhone, do this before you connect."), h("p.code", {}, spaced(code)), copy,
      h("ol", {}, h("li", {}, "Press the Share button in Safari."), h("li", {}, "Choose Add to Home Screen, then Add."),
        h("li", {}, "Open Tehila Owner from the Home Screen, press \u201cI was given a code\u201d and paste it.")),
      h("button.plain", { onclick: () => startScreen("", code) }, "Use it in Safari instead")));
}

// ----- setting up: its own icon, and alerts
const needsInstall = () => !isInstalled() && !load("installed", false);
async function install() {
  if (installer) { const p = installer; installer = null; await p.prompt(); const { outcome } = await p.userChoice; if (outcome === "accepted") save("installed", true); return render(); }
  const box = sheet("Install the app", [h("ol", {}, (isApple ? ["Press the Share button in Safari.", "Choose Add to Home Screen, then Add.", "Open Tehila Owner from its icon and sign in there one time."]
    : ["Open the browser's menu: three dots or three lines.", "Press Install app, or Add to Home screen.", "Open Tehila Owner from its icon. You stay signed in."]).map((x) => h("li", {}, x))),
    h("button.primary", { type: "button", onclick() { save("installed", true); box.close(); render(); } }, "I have the icon"), h("button.plain", { type: "button", onclick: () => box.close() }, "Later")]);
}
function setupCard() {
  const alerts = shops[current].own && !shops[current].alerts && !load("quiet", false), add = needsInstall();
  if (!alerts && !add) return null;
  const row = (name, title, small, label, go) => h("div.step", {}, icon(name), h("span", {}, title, h("small", {}, small)), h("button.small-button", { type: "button", onclick: go }, label));
  return h("section.setup", {}, add ? row("save", "Install the app", "Its own icon, like your other apps", installer ? "Install app" : "Show me how", install) : null,
    alerts ? row("bell", "Hear about every sale", "Even when this app is closed", "Turn on alerts", chooseAlerts) : null);
}

// ----- figures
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

// ----- charts: one measure per axis, and a colour that always means the same thing
const shortNumber = (n) => { const a = Math.abs(n); for (const [limit, unit] of [[1e9, "B"], [1e6, "M"], [1e3, "K"]]) if (a >= limit) return +(n / limit).toFixed(1) + unit; return String(+n.toFixed(a < 10 ? 1 : 0)); };
function axisTop(value) { // an axis whose four steps are round numbers
  if (value <= 0) return 1;
  const size = 10 ** Math.floor(Math.log10(value / 4)); return 4 * [1, 2, 2.5, 5, 10].map((m) => m * size).find((step) => 4 * step >= value * 0.9999);
}
/** Lines sharing one axis. Tap or slide to read a day; `text(i)` is written above the chart. */
function lineChart(title, labels, series, text) {
  const W = 340, H = 190, left = 38, right = 6, top = 8, bottom = 22, all = series.flatMap((s) => s.values);
  const low = Math.min(...all) < 0 ? -axisTop(-Math.min(...all)) : 0, high = axisTop(Math.max(...all)), step = (W - left - right) / Math.max(1, labels.length - 1);
  const x = (i) => left + step * i, y = (v) => top + (high - v) / (high - low) * (H - top - bottom);
  const note = h("p.reading", { "aria-live": "polite" }), marker = svg("g", {}), picture = svg("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": title, class: "plot" });
  const read = (i) => {
    note.replaceChildren(...[text(i)].flat());
    marker.replaceChildren(svg("line", { x1: x(i), x2: x(i), y1: top, y2: H - bottom, class: "cross" }), ...series.map((s) => svg("circle", { cx: x(i), cy: y(s.values[i]), r: 4.5, class: "dot " + s.tone })));
  };
  for (let t = 0; t <= 4; t++) { const v = low + (high - low) * t / 4; picture.append(svg("line", { x1: left, x2: W - right, y1: y(v), y2: y(v), class: "grid" }), svg("text", { x: left - 5, y: y(v) + 3.5, "text-anchor": "end" }, shortNumber(v))); }
  const every = Math.ceil(labels.length / 5);
  for (let i = labels.length - 1; i >= 0; i -= every) picture.append(svg("text", { x: x(i), y: H - 6, "text-anchor": i === labels.length - 1 ? "end" : i === 0 ? "start" : "middle" }, labels[i]));
  for (const s of series) picture.append(svg("path", { d: s.values.map((v, i) => (i ? "L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1)).join(""), class: "line " + s.tone }));
  picture.append(marker);
  const pick = (e) => { const box = picture.getBoundingClientRect(); read(Math.max(0, Math.min(labels.length - 1, Math.round(((e.clientX - box.left) * W / box.width - left) / step)))); };
  picture.addEventListener("pointerdown", pick); picture.addEventListener("pointermove", (e) => { if (e.buttons || e.pointerType === "mouse") pick(e); });
  read(labels.length - 1);
  return [h("div.legend", {}, series.map((s) => h("span", {}, h("i." + s.tone, {}), s.name))), note, picture];
}
const METHODS = [["Cash", "c1"], ["M-PESA", "c2"], ["On Account", "c3"], ["Card", "c4"], ["Bank Transfer", "c5"], ["Other", "c6"]];
function payShares(pay) {
  const totals = {};
  for (const [method, value] of Object.entries(pay)) { let name = /^M-?PESA/i.test(method) ? "M-PESA" : method; if (!METHODS.some((m) => m[0] === name)) name = "Other"; totals[name] = (totals[name] || 0) + value; }
  return METHODS.filter(([name]) => totals[name] > 0).map(([name, tone]) => [name, totals[name], tone]);
}
/** A ring with every part named beside it. */
function ring(title, parts, write) {
  parts = parts.filter((p) => p[1] > 0); const total = parts.reduce((s, p) => s + p[1], 0); if (!total) return null;
  const R = 44, round = 2 * Math.PI * R, gap = parts.length > 1 ? 3 : 0; let from = 0;
  const percent = (v) => { const p = 100 * v / total; return p < 1 ? "under 1%" : Math.round(p) + "%"; };
  return h("section", {}, h("h2", {}, title), h("div.ring", {},
    svg("svg", { viewBox: "0 0 110 110", role: "img", "aria-label": parts.map((p) => `${p[0]} ${percent(p[1])}`).join(", ") }, parts.map(([, value, tone]) => {
      const size = round * value / total, arc = svg("circle", { cx: 55, cy: 55, r: R, class: "arc " + tone, "stroke-dasharray": `${Math.max(1, size - gap)} ${round}`, "stroke-dashoffset": -from, transform: "rotate(-90 55 55)" }); from += size; return arc;
    })), h("div", {}, parts.map(([name, value, tone]) => h("p", {}, h("i." + tone, {}), h("b", {}, `${name} ${percent(value)}`), h("small", {}, write(value)))))));
}
/** Columns with one marked. Tap one to read it above. */
function columns(title, items, best, text, foot) {
  if (!items.some((i) => i[1] > 0)) return null;
  const top = Math.max(...items.map((i) => i[1])), note = h("p.reading", { "aria-live": "polite" }, text(best));
  const bars = items.map(([label, value], i) => h("button", { type: "button", "aria-label": text(i), "aria-pressed": String(i === best), onclick() { note.textContent = text(i); bars.forEach((b, j) => b.setAttribute("aria-pressed", String(i === j))); } }, h("i", { height: Math.max(1, 100 * Math.max(0, value) / top) + "%" })));
  return h("section", {}, h("h2", {}, title), note, h("div.bars", {}, bars), h("div.names", {}, items.map((i) => h("span", {}, i[0]))), foot ? h("p.small", {}, foot) : null);
}
let trendDays = 30;
function trendCard() {
  const today = todayKey(), keys = Array.from({ length: trendDays }, (_, i) => shift(today, i - trendDays + 1)), days = keys.map((k) => add(k, k));
  if (!days.some((d) => d.n)) return null;
  return h("section", {}, h("h2", {}, "Sales and gross profit"), h("div.chips.inside", {}, [[14, "14 days"], [30, "30 days"], [60, "60 days"]].map(([n, label]) => h("button", { type: "button", "aria-pressed": String(trendDays === n), onclick() { trendDays = n; render(); } }, label))),
    lineChart("Sales and gross profit by day", keys.map((k) => nice(k, { day: "numeric", month: "short" })), [{ name: "Sales", tone: "c1", values: days.map((d) => d.sales / 100) }, { name: "Gross profit", tone: "c3", values: days.map((d) => d.profit / 100) }],
      (i) => [h("b", {}, dayName(keys[i])), ` Sales ${money(days[i].sales)}, profit ${money(days[i].profit)}`]));
}
function todayHours() {
  const g = figures.graphs; if (!g || figures.today !== todayKey() || (!g.today.length && !g.week_ago.length)) return null;
  const hours = [...g.today, ...g.week_ago].map((x) => x[0]), first = Math.min(...hours), now = Number(new Date().toLocaleString("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", hour12: false })) % 24;
  const last = Math.max(...hours, now), span = Array.from({ length: Math.max(2, last - first + 1) }, (_, i) => first + i), sum = (rows, until) => rows.reduce((s, [hour, value]) => s + (hour <= until ? value : 0), 0) / 100;
  const clock = (n) => `${n % 12 || 12}${n % 24 < 12 ? "am" : "pm"}`, week = nice(shift(todayKey(), -7), { weekday: "long" });
  return h("div.curve", {}, lineChart("Running total today and last " + week, span.map((n) => clock(n + 1)), [{ name: "Today", tone: "c1", values: span.map((n) => sum(g.today, Math.min(n, now))) }, { name: "Last " + week, tone: "c6", values: span.map((n) => sum(g.week_ago, n)) }],
    (i) => [h("b", {}, "By " + clock(span[i] + 1)), ` ${money(sum(g.today, Math.min(span[i], now)) * 100)}, last ${week} ${money(sum(g.week_ago, span[i]) * 100)}`]));
}
function weekdays() {
  const today = todayKey(), names = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], groups = names.map(() => []); let begun = false;
  for (let i = 56; i >= 1; i--) { const key = shift(today, -i), d = add(key, key); begun ||= d.n > 0; if (begun) groups[(new Date(key + "T12:00:00Z").getUTCDay() + 6) % 7].push(d.sales); }
  const average = groups.map((g) => g.length ? g.reduce((a, b) => a + b, 0) / g.length : 0), best = average.indexOf(Math.max(...average));
  return columns("Average sales by weekday", names.map((n, i) => [n.slice(0, 3), average[i]]), best, (i) => `${names[i]}: ${money(average[i])} on average`, "From the last 8 weeks, without today.");
}
function monthPace() {
  const today = todayKey(), start = today.slice(0, 8) + "01", month = add(start, today), done = Number(today.slice(8)), end = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 0)).getUTCDate(), last = figures.months?.at(-2);
  if (done < 5 || month.sales <= 0) return null;
  const pace = Math.round((month.sales - add(today, today).sales) / (done - 1) * end), name = nice(today, { month: "long" });
  return h("section", {}, h("h2", {}, name + " so far"), h("p.big", {}, money(month.sales)), h("div.meter.tall", {}, h("i", { width: Math.min(100, 100 * month.sales / Math.max(1, pace, month.sales)) + "%" })),
    h("p.lead", {}, `At this pace ${name} ends near ${money(pace)}.` + (last?.[2] > 0 ? ` Last month was ${money(last[2])}.` : "")), h("p.small", {}, "An estimate from the average day so far."));
}
const levelsRing = () => { const l = figures.graphs?.levels; return l ? ring("Stock levels", [["Enough", l[0], "c1"], ["Low", l[1], "c2"], ["Out of stock", l[2], "bad"]], (n) => count(n, "product")) : null; };
function expiryChart() {
  const e = figures.graphs?.expiring; if (!e) return null; const name = (k, o) => nice(k + "-01", o), first = e.findIndex((x) => x[1] > 0);
  return columns("Stock expiring by month", e.map(([k, v]) => [name(k, { month: "short" }).slice(0, 3), v]), Math.max(0, first), (i) => `${name(e[i][0], { month: "long", year: "numeric" })}: ${money(e[i][1])} at cost`);
}
function recentSales() {
  const r = figures.graphs?.recent; if (!r?.length) return null;
  const when = (at) => { const d = nairobi.format(new Date(at)); return (d === todayKey() ? "" : nice(d, { day: "numeric", month: "short" }) + ", ") + new Date(at).toLocaleTimeString("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", minute: "2-digit" }); };
  const rows = r.map(([at, who, total, paid, lines]) => line(when(at), money(total), `${who}, ${paid.replaceAll(",", ", ") || "not paid yet"}, ${count(lines, "product")}`));
  return h("section", {}, h("h2", {}, "Latest sales"), rows.slice(0, open.has("recent") ? 25 : 5), rows.length > 5 ? h("button.plain", { type: "button", onclick() { open.has("recent") ? open.delete("recent") : open.add("recent"); render(); } }, open.has("recent") ? "Show fewer" : "Show more") : null);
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

const MARKS = { low: "low", near: "clock", expired: "warn" };
function group(id, title, value, tone, rows, total) {
  if (!total) return null;
  const more = total - rows.length;
  return h("details", { open: open.has(id), ontoggle(e) { e.target.open ? open.add(id) : open.delete(id); } },
    h("summary", {}, MARKS[id] ? h("i.mark" + (tone ? "." + tone : ""), {}, icon(MARKS[id])) : null, h("span", {}, title), h("b" + (tone ? "." + tone : ""), {}, value)), rows, more > 0 ? h("p.small", {}, `And ${more} more. The full list is in Tehila.`) : null);
}

const marked = (name, title, value) => h("div.row.marked", {}, h("i.mark.red", {}, icon(name)), h("span", {}, title), h("span.red", {}, value));
function attention() {
  const f = figures, date = (k) => nice(k, { day: "numeric", month: "short", year: "numeric" });
  const items = [
    group("low", "Low or out of stock", f.low.count, "amber", f.low.rows.map(([name, left, level]) => line(name, left > 0 ? number.format(left) + " left" : "Out of stock", "Reorder at " + number.format(level), left > 0 ? "" : "red")), f.low.count),
    group("near", `Expiring within ${f.near.within} days`, f.near.count, "amber", f.near.rows.map(([name, when, qty, value]) => line(name, date(when), `${number.format(qty)} in stock, cost ${money(value)}`)), f.near.count),
    group("expired", "Expired, still on the shelf", f.expired.count, "red", f.expired.rows.map(([name, when, qty, value]) => line(name, date(when), `${number.format(qty)} in stock, cost ${money(value)}`)), f.expired.count),
    f.suppliers.overdue ? marked("orders", "Overdue to suppliers", money(f.suppliers.overdue)) : null,
    !f.backup || Date.now() - Date.parse(f.backup) > 3 * 864e5 ? marked("save", "Last backup", f.backup ? ago(f.backup) : "Never") : null,
  ].filter(Boolean);
  return h("section.attention", {}, h("h2", {}, "Needs attention"), items.length ? items : h("p.lead", {}, "Nothing right now."));
}

function owing() {
  const f = figures;
  return h("section", {}, h("h2", {}, "Money and stock"),
    line("Customers owe you", money(f.customers.owed), f.customers.count ? count(f.customers.count, "customer") : ""),
    f.suppliers.count ? group("suppliers", "You owe suppliers", money(f.suppliers.owed), "", f.suppliers.rows.map(([name, owed, overdue, due]) =>
      line(name, money(owed), overdue ? money(overdue) + " overdue" : due ? "Due " + dayName(due) : "", overdue ? "red" : "")), f.suppliers.count) : line("You owe suppliers", money(0)),
    line("Stock on hand, at cost", money(f.stock)));
}

function chooseShop(index) {
  current = index; figures = null; catalogue = null; view = null; tab = "today"; chosen = ""; problem = ""; pin = "";
  render(); openSaved().then(() => { render(); refresh(); });
}
function shopSheet() {
  const box = sheet("Your pharmacies", shops.map((s, i) => h("button.item", { type: "button", onclick() { box.close(); chooseShop(i); } }, h("span", {}, s.name), h("span", {}, i === current ? icon("check") : null))));
}
const TITLES = { analytics: "Analytics", stock: "Stock", orders: "Orders", staff: "Staff", account: "Account" };
function render() {
  if (!shops.length) return account ? emptyAccount() : startScreen(problem);
  const shop = shops[current] || shops[current = 0], f = figures;
  const stale = f && Date.now() - Date.parse(f.at) > 35 * 60000, manages = !!shop.own;
  const name = shops.length > 1 ? h("button.shop", { type: "button", "aria-label": `${shop.name}. Choose another pharmacy`, onclick: shopSheet }, h("span", {}, shop.name), icon("down")) : null;
  const status = h("p.status", {}, h("i" + (f && !stale && !problem ? ".live" : ""), {}), f ? "Updated " + ago(f.at) : "Waiting for figures");
  const head = h("header", {}, h("div.in", {}, h("div.grow", {}, tab === "today" ? [name || h("h1", {}, shop.name), status] : [h("h1", {}, TITLES[tab]), name || h("p.status", {}, shop.name)]),
    h("button.round.refresh" + (busy ? ".busy" : ""), { type: "button", disabled: busy, "aria-label": "Refresh", onclick: () => refresh(true) }, icon("refresh")),
    h("button.round.me", { type: "button", "aria-label": "Account", "aria-current": tab === "account" ? "page" : null, onclick() { tab = "account"; view = null; render(); scrollTo(0, 0); } }, (account?.email || shop.name).slice(0, 1).toUpperCase())));
  const main = h("main", {}), notes = [];
  if (problem) notes.push(h("p.note", { role: "status" }, problem));
  if (f && stale && !problem) notes.push(h("p.note", { role: "status" }, `The pharmacy's computer last sent figures ${ago(f.at)}. The computer may be off, or without internet. You are seeing its last figures.`));
  if (manages) notes.push(...waitingNotes());
  if (tab === "account") main.append(...notes, ...accountPage().filter(Boolean));
  else if (!f) main.append(...notes, busy ? h("section", { "aria-busy": "true" }, h("p.lead", {}, "Getting the latest figures…"), h("div.ghost.tall", {}), h("div.ghost", {}), h("div.ghost", {})) : h("section", {}, h("h2", {}, "No figures yet"), h("p.lead", {}, "They arrive a few minutes after the pharmacy's computer is on.")));
  else {
    const parts = ({ today: todayPage, analytics: analyticsPage, stock: stockPage, orders: ordersPage, staff: staffPage }[tab] || todayPage)().filter(Boolean);
    if (tab === "today") main.append(parts.shift(), ...notes, ...[setupCard()].filter(Boolean), ...parts); else main.append(...notes, ...parts);
  }
  const tabs = [["today", "Today"], ["analytics", "Analytics"], ...(manages ? [["stock", "Stock"], ["orders", "Orders"], ["staff", "Staff"]] : [])];
  const bar = h("nav", { "aria-label": "Pages" }, h("div.in", {}, tabs.map(([id, label]) =>
    h("button", { type: "button", "aria-current": tab === id ? "page" : null, onclick() { tab = id; view = null; chosen = ""; render(); scrollTo(0, 0); } }, h("i", {}, icon(id)), h("span", {}, label)))));
  const y = scrollY, strip = document.querySelector(".periods")?.scrollLeft || 0;
  show(head, main, bar); scrollTo(0, y); const periods = document.querySelector(".periods"); if (periods) periods.scrollLeft = strip; lastDrawn = Date.now();
}
function emptyAccount() {
  startShell(h("h1", {}, "No pharmacy in this account"), h("div.panel", {}, h("p.lead", {}, `You are signed in as ${account.email}. In Tehila on the pharmacy's computer, open Settings, then Phone App, and add the pharmacy to this account.`),
    h("button.primary", { type: "button", async onclick() { try { await syncAccount(); problem = ""; } catch (error) { problem = error.message; } render(); refresh(); } }, "Look again"), problem ? h("p", { role: "alert" }, problem) : null, h("button.plain", { type: "button", onclick: signOut }, "Sign out")));
}

/** One plain sentence: how these sales compare with the same time before. */
function against(sales, r) {
  const g = figures.graphs; let before, than;
  if (!chosen && period === "today" && g?.week_ago.length && figures.today === todayKey()) {
    const now = Number(new Date().toLocaleString("en-GB", { timeZone: "Africa/Nairobi", hour: "2-digit", hour12: false })) % 24;
    before = g.week_ago.reduce((s, [hour, value]) => s + (hour <= now ? value : 0), 0); than = `last ${nice(shift(todayKey(), -7), { weekday: "long" })} by this time`;
  } else if (r.before && r.before[0] >= figures.first) { before = add(...r.before).sales; than = /^(The|Same|All)/.test(r.than) ? r.than[0].toLowerCase() + r.than.slice(1) : r.than; }
  if (before === undefined) return null;
  const gap = sales - before;
  return h("p.against" + (gap < 0 ? ".less" : ""), {}, gap ? icon(gap > 0 ? "up" : "fall") : null, h("span", {}, gap ? [h("b", {}, money(Math.abs(gap))), gap > 0 ? " more than " : " less than ", than] : `The same as ${than}`));
}

function todayPage() {
  const f = figures, today = todayKey(), r = range(), t = add(r.from, r.to);
  return [
    h("section.hero", {}, h("div.periods", {}, [["today", "Today"], ["yesterday", "Yesterday"], ["week", "7 days"], ["month", "This month"], ["last", "Last month"]].map(([id, label]) =>
      h("button", { type: "button", "aria-pressed": String(!chosen && period === id), onclick() { period = id; chosen = ""; render(); } }, label))),
      h("p.lead", {}, "Sales, " + r.title.replace(/^Today/, "today")), h("p.big", {}, money(t.sales)), against(t.sales, r),
      !chosen && period === "today" ? todayHours() : null,
      h("div.trio", {}, h("div", {}, h("span", {}, "Gross profit"), h("b", {}, money(t.profit))), h("div", {}, h("span", {}, "Receipts"), h("b", {}, whole.format(t.n))),
        h("div", {}, h("span", {}, "Average sale"), h("b", {}, t.n ? money(t.gross / t.n) : "-"))),
      h("p.small", {}, (t.refunds ? `Refunds of ${money(t.refunds)} are taken off. ` : "") + "Profit is before rent, salaries and other costs.")),
    attention(), chart(today), recentSales(), ring("How customers paid", payShares(t.pay), money),
    split("By staff", Object.entries(t.staff).map(([name, [n, value]]) => [name, value, count(n, "receipt")]), t.gross), owing(),
    f.top.length ? h("section", {}, h("h2", {}, "Best sellers, last 7 days"), f.top.map(([name, qty, value]) => line(name, money(value), number.format(qty) + " sold"))) : null,
  ];
}

// ----- analytics
let ranking = "products", looking = "sales";
function monthChart(months) {
  const top = Math.max(1, ...months.map((m) => m[2])), pick = months.find((m) => m[0] === chosenMonth) || months.at(-1);
  const name = (key, options) => nice(key + "-01", options);
  return h("section", {}, h("h2", {}, "Sales by month"),
    h("p.lead", {}, name(pick[0], { month: "long", year: "numeric" })), h("p.big", {}, money(pick[2])),
    h("p.lead", {}, `Gross profit ${money(pick[3])} from ${count(pick[1], "receipt")}`),
    h("div.bars.gap", {}, months.map((m) => h("button", { type: "button", "aria-label": `${name(m[0], { month: "long", year: "numeric" })}: ${money(m[2])}`, "aria-pressed": String(m === pick), onclick() { chosenMonth = m[0]; render(); } },
      h("i", { height: Math.max(1, 100 * Math.max(0, m[2]) / top) + "%" })))),
    h("div.axis", {}, h("span", {}, name(months[0][0], { month: "short", year: "numeric" })), h("span", {}, "Tap a bar to see that month"), h("span", {}, "Now")));
}
let chosenMonth = "", chosenHour = null;
function hourChart(hours) {
  if (!hours.length) return null;
  const first = hours[0][0], last = hours.at(-1)[0], all = Array.from({ length: last - first + 1 }, (_, i) => hours.find((x) => x[0] === first + i) || [first + i, 0, 0]);
  const top = Math.max(1, ...all.map((x) => x[2])), pick = all.find((x) => x[0] === chosenHour) || all.reduce((a, b) => (b[2] > a[2] ? b : a));
  const clock = (n) => `${n % 12 || 12} ${n < 12 ? "am" : "pm"}`;
  return h("section", {}, h("h2", {}, "Busiest hours, last 30 days"), h("p.lead", {}, `${clock(pick[0])} to ${clock((pick[0] + 1) % 24)}: ${money(pick[2])} from ${count(pick[1], "receipt")}`),
    h("div.bars.gap", {}, all.map((x) => h("button", { type: "button", "aria-label": `${clock(x[0])}: ${money(x[2])}`, "aria-pressed": String(x === pick), onclick() { chosenHour = x[0]; render(); } }, h("i", { height: Math.max(1, 100 * x[2] / top) + "%" })))),
    h("div.axis", {}, h("span", {}, clock(first)), h("span", {}, "Tap a bar"), h("span", {}, clock(last))));
}
function analyticsPage() {
  const f = figures, m = f.more;
  if (!m) return [h("section", {}, h("p.lead", {}, "Update Tehila on the pharmacy's computer to version 1.5.0 to see this page."))];
  const lists = { products: ["Most sold", m.products], earners: ["Most profit", m.earners], losing: ["Sold at a loss", m.losing] };
  if (!lists[ranking][1].length) ranking = "products";
  const groups = m.groups.filter((g) => g[1] > 0), total = groups.reduce((sum, g) => sum + g[1], 0), day = (k) => nice(k, { day: "numeric", month: "short" });
  const from = shift(todayKey(), -29), month = add(from, todayKey()), staff = Object.entries(month.staff).map(([name, [n, value]]) => [name, value, count(n, "receipt")]);
  const parts = [["sales", "Sales"], ["products", "Products"], ["stock", "Stock"], ["checks", "Staff"]];
  const pages = { sales: () => [trendCard(), monthPace(), monthChart(f.months), weekdays(), hourChart(m.hours), ring("How customers paid, last 30 days", payShares(month.pay), money)],
  products: () => [m.products.length ? h("section", {}, h("h2", {}, "Products, last 30 days"), h("div.chips.inside", {}, Object.entries(lists).filter(([, l]) => l[1].length).map(([id, [label]]) =>
      h("button", { type: "button", "aria-pressed": String(ranking === id), onclick() { ranking = id; render(); } }, label))),
      lists[ranking][1].slice(0, open.has("rank") ? 40 : 8).map(([name, qty, sales, profit]) => ranking === "products" ? line(name, money(sales), `${number.format(qty)} sold, profit ${money(profit)}`)
        : line(name, money(profit), `${number.format(qty)} sold for ${money(sales)}`, profit < 0 ? "red" : "")),
      lists[ranking][1].length > 8 ? h("button.plain", { type: "button", onclick() { open.has("rank") ? open.delete("rank") : open.add("rank"); render(); } }, open.has("rank") ? "Show fewer" : "Show more") : null) : null,
    groups.length > 1 ? split("Sales by category, last 30 days", groups.map(([name, sales, profit]) => [name, sales, "Profit " + money(profit)]), total) : null, m.products.length ? null : h("section", {}, h("p.lead", {}, "Nothing sold in the last 30 days."))],
  checks: () => [staff.length ? split("Sales by staff, last 30 days", staff, month.gross) : null, h("section", {}, h("h2", {}, "Checks, last 30 days"),
      group("discounts", "Discounts given", money(m.discounts.reduce((s, d) => s + d[3], 0)), "", m.discounts.map(([d, r, who, amount, of]) => line(`${who}, ${day(d)}`, money(amount), `Receipt ${r}, ${Math.round(100 * amount / Math.max(1, of))}% of ${money(of)}`)), m.discounts.length),
      group("refunds", "Refunds", money(m.refunds.reduce((s, d) => s + d[3], 0)), "", m.refunds.map(([d, r, who, amount, how]) => line(`${who}, ${day(d)}`, money(amount), `Receipt ${r}, ${how}`)), m.refunds.length),
      group("cash", "Cash counts", String(m.cash.length), "", m.cash.map(([at, who, details]) => line(`${who}, ${day(at.slice(0, 10))}`, "", details)), m.cash.length),
      m.discounts.length || m.refunds.length || m.cash.length ? null : h("p.lead", {}, "No discounts, refunds or cash counts."))],
  stock: () => [levelsRing(), expiryChart(), h("section", {}, h("h2", {}, "Stock, last 30 days"), line("Stock on hand, at cost", money(f.stock)), line("Stock bought", money(m.bought)), line("Stock written off", money(m.written), "", m.written ? "red" : "")),
    m.slow.count ? h("section", {}, h("h2", {}, "Not sold for 90 days"), h("p.lead", {}, `${count(m.slow.count, "product")} worth ${money(m.slow.value)} at cost.`),
      group("slow", "See them", "", "", m.slow.rows.map(([name, qty, value]) => line(name, money(value), number.format(qty) + " in stock")), m.slow.count)) : null] };
  return [h("div.tabs", { role: "group", "aria-label": "Analytics" }, parts.map(([id, label]) => h("button", { type: "button", "aria-pressed": String(looking === id), onclick() { looking = id; render(); scrollTo(0, 0); } }, label))), ...pages[looking]()];
}

async function leave() {
  const shop = shops[current];
  if (!await sure(`Disconnect from ${shop.name}?`, "You will need a new code to connect this phone again.", "Disconnect")) return;
  try { await call("/v1/unpair", { token: shop.token, body: {} }); }
  catch (error) { if (error.status !== 401) { problem = error.message + " The phone was not disconnected."; return render(); } }
  adopt(); shops = shops.filter((s) => s.token !== shop.token); save("shops", shops); current = 0; figures = null; catalogue = null; tab = "today"; caches?.delete("tehila-list-" + shop.token.slice(0, 8)); problem = ""; await openSaved(); render(); if (shops.length) refresh();
}

async function signOut() {
  if (!await sure("Sign out?", "This phone stops showing your pharmacies and stops getting alerts.", "Sign out")) return;
  const token = account?.token;
  try { if (token) await call("/v1/account/signout", { token, body: {} }); }
  catch (error) { if (error.status !== 401) { problem = error.message + " You are still signed in."; return render(); } }
  try { if (!shops.some((s) => !s.ref && s.alerts)) await (await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription())?.unsubscribe(); } catch { /* the server has already ended them */ }
  dropAccount(); problem = ""; await openSaved(); render(); if (shops.length) refresh();
}

async function read(shop, sealed) { return unpack(await unseal(bytes(shop.key), sealed, "tehila-owner-data-1")); }
async function openSaved() {
  const shop = shops[current];
  if (shop?.last) try { figures = await read(shop, shop.last); } catch { shop.last = null; }
  if (shop?.own) await openList(shop);
}

async function refresh(asked, retried) {
  if (busy || changing) return;
  if (adopt()) await openSaved();
  const shop = shops[current];
  if (!shop || busy) return;
  busy = true; if (asked || !figures) render();
  const before = JSON.stringify([shop.last, shop.waiting, listVersion, problem]), drawn = !asked && figures && Date.now() - lastDrawn < 60000;
  let again = false;
  try {
    const result = await call("/v1/summary", { token: shop.token });
    if (result.data) {
      const fresh = await read(shop, result.data);
      shop.last = result.data; shop.name = fresh.pharmacy; saveShops();
      if (shops[current] === shop) figures = fresh;
    }
    if (shop.own) await syncManage(shop, result.catalogue);
    problem = "";
  } catch (error) {
    if (error.status === 401 && (adopt() || !shops.includes(shop))) { again = true; await openSaved(); } // linked again meanwhile, in the other copy
    else if (error.status === 401 && shop.ref) {
      try {
        if (await syncAccount()) { again = shops.length > 0 && !retried; if (!again && shops.length) problem = "The figures could not be opened. Try again in a few minutes."; }
        else problem = "This phone was signed out. Sign in again.";
        await openSaved();
      } catch (e) { problem = e.message; }
    }
    else if (error.status === 401) {
      shops = shops.filter((s) => s.token !== shop.token); save("shops", shops); current = 0; figures = null;
      problem = `This phone is no longer connected to ${shop.name}. Ask for a new code in Tehila.`; await openSaved();
    } else problem = error.offline ? "No internet connection. These are the last figures this phone received." : error.message || "The figures could not be opened.";
  }
  busy = false;
  if (again) return refresh(asked, true);
  if (drawn && before === JSON.stringify([shop.last, shop.waiting, listVersion, problem])) return; // nothing new: leave the page alone
  const typing = root.contains(document.activeElement) && /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName) && document.activeElement.closest("main");
  if ((!document.querySelector(".start") && !typing) || !shops.length) render();
}

// ----- start
addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); installer = e; if (document.querySelector("#install")) installScreen(); if (shops.length && !document.querySelector(".start")) render(); });
addEventListener("appinstalled", () => { installer = null; save("installed", true); if (document.querySelector("#install")) installScreen(true); else if (shops.length && !document.querySelector(".start")) render(); });
document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
setInterval(() => { if (!document.hidden) refresh(); }, 20000);
addEventListener("online", () => refresh());
addEventListener("pageshow", (e) => { if (e.persisted) refresh(); });
addEventListener("storage", (e) => { if (e.key === "tehila-owner-shops" && !document.querySelector("dialog") && adopt()) openSaved().then(() => { render(); refresh(); }); });
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data === "news") refresh(); }); // a sale alert came in
async function begin() {
  if (/^#(?=.*\bstate=)(access_token|error|state|token_type)/.test(location.hash)) {
    const answer = new URLSearchParams(location.hash.slice(1)); history.replaceState(null, "", location.pathname); // the key must not stay in the address
    await openSaved(); show(h("p.loading", {}, "Signing in…"));
    try { await backFromGoogle(answer); render(); return refresh(); } catch (error) { browserIsFine = true; return startScreen(error.message); }
  }
  const code = location.hash.startsWith("#pair=") ? cleanCode(location.hash) : "";
  if (code) history.replaceState(null, "", location.pathname);
  await openSaved();
  if (code && isApple && !isInstalled()) return appleScreen(code);
  if (code) {
    show(h("p.loading", {}, "Connecting to the pharmacy…"));
    try { await pair(code); if (shops[current].own) { render(); refresh(); return choosePin(); } } catch (error) { return startScreen(error.message, error.offline ? code : ""); }
  }
  render(); refresh();
  if (account) syncAccount().then((still) => { if (!still) problem = "This phone was signed out. Sign in again."; return openSaved(); }).then(() => { if (!document.querySelector("dialog, .start form")) render(); refresh(); }).catch(() => {}); // a pharmacy may have been added
}
addEventListener("hashchange", begin);
addEventListener("DOMContentLoaded", begin);
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
