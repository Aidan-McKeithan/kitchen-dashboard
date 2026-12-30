/* Kitchen Dashboard front end (plain JS, no framework).
 *
 * How it works:
 *  - `state` holds everything we've downloaded from the Pi's API.
 *  - render() rebuilds the current tab's HTML from `state`.
 *  - Every few seconds we ask the server for its "rev" number; if it changed
 *    (someone edited something on another device) we re-download and re-render.
 *  - Clicks are handled in one place via data-action="..." attributes.
 */
"use strict";

const KIOSK = new URLSearchParams(location.search).has("kiosk");
const LOCALE = "en-US"; // the Pi's system locale is en-GB; we want "Monday, November 16" and 12-hour times
const $ = (sel, el = document) => el.querySelector(sel);

const state = {
  tab: "home",
  listTab: "todo",
  calMode: "month",                                   // "month" or "week"
  calMonth: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
  calSelected: null,                                  // YYYY-MM-DD picked in the month grid
  monthEvents: { key: null, events: [] },             // events for the month on screen
  photos: [],                                         // uploaded recipe-book photos
  uploadMsg: "",                                      // "Uploading 3 of 12…"
  showAllPhotos: false,
  hostname: "",                                      // this Pi's network name (Settings help)
  reader: { enabled: false, jobs: [] },             // Claude reading photos into recipes
  google: { configured: false, accounts: [] },        // Google Calendar sign-ins (More → Calendars)
  eventDraft: null,                                   // "Add event" popup state
  morePage: null,                                     // which page of the More tab is open (null = the menu)
  slides: [], icon: false, iconV: 0,                  // slideshow photos + custom app icon (More tab)
  slideMsg: "",                                       // "Uploading 3 of 12…" for slideshow photos
  recipes: [], sections: [], pantry: [],              // recipe box (from /api/recipes)
  mealsMode: "plan",                                  // Meals tab: "plan" or "recipes"
  recipeOpen: null,                                   // id of the recipe being viewed
  recipeQuery: "", recipeSection: "All", recipeOwner: "All", households: [], me: null,
  mealDraft: null,                                    // meal picker state while its popup is open
  groceryDraft: null,                                 // grocery builder items while its popup is open
  weather: null,
  events: [],
  calendars: [],
  lists: { todo: [], grocery: [] },
  meals: {},
  notes: [],                                          // Notes page (Lists tab, when turned on)
  activity: {},                                       // Training: "day|person|kind" -> 1 or miles
  settings: {},
  rev: null,
  nightWokenUntil: 0,
};

// ---------- tiny helpers ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const isoDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const fmtTime = (d) => d.toLocaleTimeString(LOCALE, { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M$/i, (m) => " " + m.trim());
const fmtShortTime = (d) => fmtTime(d).replace(":00", "");
const dayName = (d) => d.toLocaleDateString(LOCALE, { weekday: "long" });

function dayLabel(d) {
  const diff = Math.round((startOfDay(d) - startOfDay(new Date())) / 86400000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff > 1 && diff < 7) return dayName(d);
  return d.toLocaleDateString(LOCALE, { weekday: "short", month: "short", day: "numeric" });
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: opts.body ? { "Content-Type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (!res.ok) {
    let msg = `${res.status}`;
    try { const j = await res.json(); msg = typeof j.detail === "string" ? j.detail : (j.detail?.[0]?.msg ?? msg); } catch {}
    throw new Error(msg);
  }
  return res.json();
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 3500);
}

// ---------- icons (simple line icons, Lucide-style) ----------
const ICONS = {
  belt: '<path d="M2 9h20v4H2z"/><path d="M9.5 7.5h5v7h-5z"/><path d="m10.5 14.5-2 6.5"/><path d="m13.5 14.5 2 6.5"/>',
  dumbbell: '<path d="m6.5 6.5 11 11"/><path d="m21 21-1-1"/><path d="m3 3 1 1"/><path d="m18 22 4-4"/><path d="m2 6 4-4"/><path d="m3 10 7-7"/><path d="m14 21 7-7"/>',
  run: '<path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z"/><path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z"/><path d="M16 17h4"/><path d="M4 13h4"/>',
  flame: '<path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.07-2.14-.22-4.05 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.15.43-2.29 1-3a2.5 2.5 0 0 0 2.5 2.5z"/>',
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
  calendar: '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/>',
  calgrid: '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4M7.5 13h1M11.5 13h1M15.5 13h1M7.5 17h1M11.5 17h1M15.5 17h1"/>',
  lists: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3h3l2.6 12.2a1.5 1.5 0 0 0 1.5 1.2h8.5a1.5 1.5 0 0 0 1.5-1.2L21.5 8H6.3"/>',
  meals: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  checks: '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8M13 12h8M13 18h8"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4Z"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/>',
  moon: '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
  more: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
};
const icon = (name, cls = "") => `<svg class="ico ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

// ---------- weather icons (drawn here so they look the same on every device;
//            the Pi has no color-emoji font) ----------
const SUN = '<circle cx="12" cy="12" r="4.5" fill="#f5c04a"/><path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M4.9 19.1l1.8-1.8M17.3 6.7l1.8-1.8" stroke="#f5c04a" stroke-width="2" stroke-linecap="round"/>';
const MOON = '<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" fill="#d6e0f0"/>';
const CLOUD = (dy = 0) => `<path transform="translate(0 ${dy})" d="M7 19a4.5 4.5 0 0 1-.5-8.97A6 6 0 0 1 18 10a4.5 4.5 0 0 1-.5 9z" fill="#c3cfe0"/>`;
const WX_SVG = {
  sun: SUN,
  moon: MOON,
  partly: `<g transform="translate(-1.5 -1.5) scale(.7)">${SUN}</g><g transform="translate(3 3) scale(.85)">${CLOUD()}</g>`,
  partlyNight: `<g transform="translate(-1 -1.5) scale(.65)">${MOON}</g><g transform="translate(3 3) scale(.85)">${CLOUD()}</g>`,
  cloud: CLOUD(),
  fog: '<path d="M3 8h18M5 12h14M3 16h18M6 20h12" stroke="#c3cfe0" stroke-width="2" stroke-linecap="round"/>',
  rain: CLOUD(-4) + '<path d="M8 18.5l-1 3M12 18.5l-1 3M16 18.5l-1 3" stroke="#5b9cf5" stroke-width="2" stroke-linecap="round"/>',
  snow: CLOUD(-4) + '<circle cx="8" cy="19.5" r="1.2" fill="#fff"/><circle cx="12" cy="21.5" r="1.2" fill="#fff"/><circle cx="16" cy="19.5" r="1.2" fill="#fff"/>',
  storm: CLOUD(-4) + '<path d="M13 13.5 10 18h3l-1.5 4.5" stroke="#f5c04a" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
};
const wxIcon = (kind, cls = "wx") => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${WX_SVG[kind] || WX_SVG.cloud}</svg>`;

// ---------- weather codes (WMO) -> words + icon ----------
function wx(code, isDay = 1) {
  const table = [
    [[0], "Sunny", "sun"], [[1], "Mostly sunny", "partly"], [[2], "Partly cloudy", "partly"], [[3], "Cloudy", "cloud"],
    [[45, 48], "Fog", "fog"], [[51, 53, 55], "Drizzle", "rain"], [[56, 57], "Freezing drizzle", "rain"],
    [[61, 63, 65], "Rain", "rain"], [[66, 67], "Freezing rain", "rain"], [[71, 73, 75, 77], "Snow", "snow"],
    [[80, 81, 82], "Showers", "rain"], [[85, 86], "Snow showers", "snow"], [[95, 96, 99], "Thunderstorms", "storm"],
  ];
  let [, label, kind] = table.find(([codes]) => codes.includes(code)) || [, "—", "cloud"];
  if (!isDay) {
    if (code === 0) { label = "Clear"; kind = "moon"; }
    if (code === 1 || code === 2) { label = code === 1 ? "Mostly clear" : label; kind = "partlyNight"; }
  }
  return { label, kind };
}

// ---------- data loading ----------
async function loadLists() {
  const [todo, grocery] = await Promise.all([api("/api/lists/todo"), api("/api/lists/grocery")]);
  state.lists = { todo, grocery };
}
async function loadMeals() {
  state.meals = await api(`/api/meals?start=${isoDay(new Date())}&days=14`);
}
async function loadSettings() {
  state.settings = await api("/api/settings");
  if (!state.hostname) try { const i = await api("/api/info"); state.hostname = i.hostname; state.tsname = i.tsname; } catch {}
}
async function loadWeather() {
  try { state.weather = await api("/api/weather"); } catch (e) { console.warn("weather", e); }
}
async function loadEvents() {
  try {
    [state.events, state.calendars] = await Promise.all([api("/api/events?days=31"), api("/api/calendars")]);
  } catch (e) { console.warn("events", e); }
}
async function loadPhotos() {
  try { [state.photos, state.reader] = await Promise.all([api("/api/recipe-photos"), api("/api/recipe-reads")]); } catch {}
}
async function loadRecipes() {
  try {
    const d = await api("/api/recipes");
    state.recipes = d.recipes; state.sections = d.sections; state.pantry = d.pantry;
    state.households = d.households || []; state.me = d.me || null;
  } catch {}
}
async function loadSlides() {
  try { const d = await api("/api/slides"); state.slides = d.slides; state.icon = d.icon; state.iconV = d.icon_v; } catch {}
  if (KIOSK) learnAspects();
}
// Learn each slideshow photo's shape from its small thumbnail, so "Fill the
// screen" can pick tall partners for a tall photo without guessing.
function learnAspects() {
  for (const n of state.slides) {
    if (show.aspect[n]) continue;
    show.aspect[n] = -1;                                  // loading
    const i = new Image();
    i.onload = () => { show.aspect[n] = i.naturalWidth / i.naturalHeight; };
    i.onerror = () => { delete show.aspect[n]; };
    i.src = `/slides/${n}?thumb=1`;
  }
}
async function loadActivity() {
  try { state.activity = Object.fromEntries((await api("/api/activity")).map((r) => [`${r.day}|${r.person}|${r.kind}`, r.amount])); } catch {}
}
async function loadNotes() { try { state.notes = await api("/api/notes"); } catch {} }
async function loadGoogle() { try { state.google = await api("/api/google"); } catch {} }
async function loadLocal() { await Promise.all([loadLists(), loadMeals(), loadSettings(), loadPhotos(), loadRecipes(), loadSlides(), loadWhiteboard(), loadGoogle(), loadNotes(), loadActivity()]); }

// Ask the server "has anything changed?" — cheap, so we can do it often.
async function pollRev() {
  try {
    const { rev } = await api("/api/rev");
    if (rev !== state.rev) {
      state.rev = rev;
      await loadLocal();
      render();
    }
  } catch { /* server restarting or Wi-Fi blip; try again next tick */ }
}

// ---------- event helpers ----------
const evStart = (e) => new Date(e.all_day ? e.start.slice(0, 10) + "T00:00" : e.start);
const evEnd = (e) => new Date(e.all_day ? e.end.slice(0, 10) + "T00:00" : e.end);

function eventsOnDay(day, list = state.events) {
  const s = startOfDay(day), n = addDays(s, 1);
  return list.filter((e) => evStart(e) < n && (evEnd(e) > s || evStart(e) >= s));
}

// Month grid always shows 6 weeks starting on the Sunday on/before the 1st.
const monthKey = (m) => `${m.getFullYear()}-${pad(m.getMonth() + 1)}`;
const gridStart = (m) => addDays(m, -m.getDay());

async function loadMonth() {
  const key = monthKey(state.calMonth);
  try {
    const events = await api(`/api/events?start=${isoDay(gridStart(state.calMonth))}&days=42`);
    if (key === monthKey(state.calMonth)) state.monthEvents = { key, events }; // ignore if user moved on
  } catch (e) { console.warn("month", e); }
}

function evTimeText(e) {
  if (e.all_day) return "All day";
  return fmtTime(evStart(e));
}

// ---------- rendering: header ----------
function renderClock() {
  const now = new Date();
  const h = now.getHours();
  const greet = h < 5 ? "Good night" : h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
  const today = state.weather?.daily?.[0];
  const kind = today?.sunrise && today?.sunset
    ? (now >= new Date(today.sunrise) && now < new Date(today.sunset) ? "sun" : "moon")
    : (h >= 7 && h < 17 ? "sun" : "moon");          // fallback until the weather loads
  if ($("#greeting").dataset.v !== greet + kind) { // only touch the DOM when it changes
    $("#greeting").innerHTML = `${greet}! ${wxIcon(kind, "wx greet-ico")}`;
    $("#greeting").dataset.v = greet + kind;
  }
  $("#date").textContent = state.settings.home_layout === "calendar"
    ? now.toLocaleDateString(LOCALE, { weekday: "short", month: "short", day: "numeric", year: "numeric" })
    : now.toLocaleDateString(LOCALE, { weekday: "long", month: "long", day: "numeric" });
  const t = fmtTime(now).split(" ");
  $("#time").textContent = t[0];
  $("#ampm").textContent = t[1] || "";
  $("#night-clock").textContent = fmtTime(now);
}

// ---------- add an event to Google Calendar ----------
// Touch-friendly: no typing except the title; day and times are pick lists.
const pad2 = (n) => String(n).padStart(2, "0");
const hhmm = (mins) => `${pad2(Math.floor(mins / 60) % 24)}:${pad2(mins % 60)}`;
function timeLabel(mins) { const d = new Date(2000, 0, 1, 0, mins); return fmtTime(d); }

function eventEditor(day) {
  const cals = state.calendars.filter((c) => c.writable);
  if (!cals.length) return;
  const now = new Date();
  const startMins = Math.min(23 * 60, (now.getHours() + 1) * 60);       // next full hour
  const last = cals.find((c) => c.id === state.eventDraft?.cal);
  state.eventDraft = { cal: (last || cals[0]).id, allDay: false, start: startMins, end: startMins + 60 };
  const first = startOfDay(new Date());
  const pick = day ? startOfDay(new Date(day + "T12:00")) : first;
  const dayOpts = Array.from({ length: 366 }, (_, i) => addDays(first, i)).map((d) =>
    `<option value="${isoDay(d)}" ${isoDay(d) === isoDay(pick) ? "selected" : ""}>${esc(dayLabel(d) === "Today" || dayLabel(d) === "Tomorrow"
      ? `${dayLabel(d)} (${d.toLocaleDateString(LOCALE, { month: "short", day: "numeric" })})`
      : d.toLocaleDateString(LOCALE, { weekday: "short", month: "short", day: "numeric", year: d.getFullYear() !== now.getFullYear() ? "numeric" : undefined }))}</option>`).join("");
  const timeOpts = (sel) => Array.from({ length: 96 }, (_, i) => i * 15).map((m) =>
    `<option value="${m}" ${m === sel ? "selected" : ""}>${timeLabel(m)}</option>`).join("");
  openModal(`
    <h3>Add event</h3>
    <form data-form="event" class="event-form">
      <input name="title" placeholder="What's happening?" maxlength="200" autocomplete="off" required>
      <div class="ev-cals">${cals.map((c) => `
        <button type="button" class="ev-cal ${c.id === state.eventDraft.cal ? "on" : ""}" data-action="ev-cal" data-cal="${c.id}"
          style="--c:${esc(c.color)}"><i></i>${esc(c.name)}</button>`).join("")}</div>
      <div class="set-row"><span>Day</span><select name="date">${dayOpts}</select></div>
      <div class="set-row"><span>All day</span><button type="button" class="switch" data-action="ev-allday" aria-label="All day"></button></div>
      <div class="set-row ev-time"><span>Starts</span><select name="start" data-ev-start>${timeOpts(state.eventDraft.start)}</select></div>
      <div class="set-row ev-time"><span>Ends</span><select name="end" data-ev-end>${timeOpts(state.eventDraft.end % 1440)}</select></div>
      <div class="actions">
        <button type="button" class="btn" data-action="close">Cancel</button>
        <button class="btn primary">Add to calendar</button>
      </div>
    </form>`);
}

async function saveEvent(f) {
  const d = state.eventDraft, fd = new FormData(f);
  const title = String(fd.get("title") || "").trim();
  if (!title) { toast("Give it a name"); return; }
  const body = { cal: d.cal, title, date: fd.get("date"), all_day: d.allDay };
  if (!d.allDay) { body.start = hhmm(+fd.get("start")); body.end = hhmm(+fd.get("end")); }
  const btn = f.querySelector("button.primary");
  btn.disabled = true; btn.textContent = "Adding…";
  try {
    await api("/api/events", { method: "POST", body });
    closeModal();
    const cal = state.calendars.find((c) => c.id === d.cal);
    toast(`Added to ${cal ? cal.name : "the calendar"} ✓`);
    await Promise.all([loadEvents(), loadMonth()]);
    render();
  } catch (e) { btn.disabled = false; btn.textContent = "Add to calendar"; toast(e.message); }
}

// ---------- connect a Google account (personal Apps Script) ----------
async function googleConnect() {
  let sc;
  try { sc = await api("/api/google/script", { method: "POST" }); } catch (e) { toast(e.message); return; }
  openModal(`
    <h3>Connect a Google account</h3>
    <ol class="steps">
      <li>Open <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener"><b>script.google.com</b> → new project</a>
        (signed in as the account you're connecting).</li>
      <li>Delete what's in the editor and paste this:
        <textarea id="script-code" class="script-code" readonly rows="5">${esc(sc.code)}</textarea>
        <button class="btn" data-action="copy-script">Copy script</button> Then press <b>Cmd+S</b> (Ctrl+S) to save.</li>
      <li>Next to <b>▶ Run</b>, make sure <b>setup</b> is picked, then click <b>▶ Run</b> → <b>Review permissions</b> → pick the account →
        <b>Advanced</b> → <b>Go to Untitled project (unsafe)</b> → <b>Allow</b>. The log should say "… calendars OK".
        (No sign-in window? Allow pop-ups, or use Chrome.)</li>
      <li>Click <b>Deploy</b> (top right) → <b>New deployment</b> → the gear ⚙ → <b>Web app</b>.<br>
        Execute as: <b>Me</b> · Who has access: <b>Anyone</b> (not "Anyone with Google account") → <b>Deploy</b>.</li>
      <li>If it asks to <b>Authorize access</b>, do the same: account → <b>Advanced</b> → <b>Go to Untitled project (unsafe)</b> → <b>Allow</b>.</li>
      <li>Copy the <b>Web app URL</b> (ends in <code>/exec</code>) and paste it here. Keep <b>this</b> window open the whole time:
        each new one makes a new script.</li>
    </ol>
    <form class="add-row" data-form="gconnect" data-token="${esc(sc.token)}">
      <input name="url" placeholder="https://script.google.com/macros/s/…/exec" autocomplete="off">
      <button class="btn primary">Finish</button>
    </form>
    <div class="actions"><button class="btn" data-action="close">Cancel</button></div>`);
}

// ---------- Wi-Fi setup (wall screen only) ----------
// When a dashboard arrives in a new house with no internet, the wall screen
// offers this by itself: tap your network, type the password, done.
function wifiCard() {
  const w = state.wifi || {};
  return `<section class="card">
    <div class="card-h"><h2>Wi-Fi</h2></div>
    <div style="margin-bottom:.8rem">${w.ssid ? `Connected to <b>${esc(w.ssid)}</b>` : "Not connected"}${w.ssid && !w.online ? " (no internet)" : ""}</div>
    <button class="btn primary" data-action="wifi-open">Choose a network</button>
  </section>`;
}

function wifiSetup(auto) {
  state.wifiOpen = true;
  openModal(`
    <h3>${auto ? "No internet: connect to Wi-Fi" : "Connect to Wi-Fi"}</h3>
    ${auto ? `<p class="muted">The dashboard can't reach the internet. Pick your home Wi-Fi below.</p>` : ""}
    <div id="wifi-body"><p class="muted">Looking for networks…</p></div>
    <div class="actions"><button class="btn" data-action="wifi-rescan">Refresh</button>
      <button class="btn" data-action="close">${auto ? "Not now" : "Cancel"}</button></div>`);
  wifiList();
}

async function wifiList() {
  const box = $("#wifi-body");
  if (!box) return;
  box.innerHTML = `<p class="muted">Looking for networks…</p>`;
  let nets;
  try { nets = await api("/api/wifi/networks"); } catch (e) { box.innerHTML = `<p class="danger-text">${esc(e.message)}</p>`; return; }
  if (!$("#wifi-body")) return;
  box.innerHTML = nets.length ? `<div class="wifi-list">${nets.map((n) => `
    <button class="wifi-net ${n.connected ? "on" : ""}" data-action="wifi-pick" data-ssid="${esc(n.ssid)}" data-secure="${n.secure ? 1 : 0}">
      <span class="wifi-bars">${[25, 50, 75].map((t) => `<i class="${n.signal >= t ? "on" : ""}"></i>`).join("")}</span>
      <b>${esc(n.ssid)}</b>${n.secure ? " 🔒" : ""}${n.connected ? `<small class="muted"> connected</small>` : ""}
    </button>`).join("")}</div>` : `<p class="muted">No networks found. Tap Refresh.</p>`;
}

function wifiPick(ssid, secure) {
  const box = $("#wifi-body");
  box.innerHTML = `
    <p>Network: <b>${esc(ssid)}</b></p>
    <form data-form="wifi" data-ssid="${esc(ssid)}">
      ${secure ? `<input name="password" type="text" placeholder="Wi-Fi password" autocomplete="off" autocapitalize="off" spellcheck="false">
      <p class="muted" style="font-size:.85rem">Capital letters count. The password shows as you type so you can check it.</p>` : ""}
      <div class="actions"><button type="button" class="btn" data-action="wifi-rescan">Back</button>
        <button class="btn primary">Connect</button></div>
      <p id="wifi-msg"></p>
    </form>`;
  const pw = box.querySelector("input");
  if (pw) pw.focus();
  if (!secure) box.querySelector("form").requestSubmit();
}

async function wifiConnect(f) {
  const ssid = f.dataset.ssid, password = f.elements.password ? f.elements.password.value : "";
  const msg = $("#wifi-msg"), btn = f.querySelector(".btn.primary");
  msg.className = "muted"; msg.textContent = "Connecting… this can take up to 40 seconds.";
  btn.disabled = true;
  try {
    state.wifi = await api("/api/wifi/connect", { method: "POST", body: { ssid, password } });
    $("#wifi-body").innerHTML = `<p style="font-size:1.2rem">✅ Connected to <b>${esc(ssid)}</b>.</p>
      <p class="muted">${state.wifi.online ? "The internet is working." : "Connected, but the internet isn't reachable yet. Give it a minute."}</p>`;
    wifiOffline = 0;
    setTimeout(() => { if (state.wifiOpen) closeModal(); render(); }, 5000);
  } catch (e) {
    msg.className = "danger-text"; msg.textContent = e.message;
    btn.disabled = false;
  }
}

// Check the connection every 30 s. Offline = act like a phone: quietly ask the Pi
// to rejoin the saved Wi-Fi about once a minute (forever). Only if that keeps
// failing for ~4 minutes (or no saved network is nearby, e.g. a new house) offer
// the password screen. Never pops up over night mode; it waits for morning.
let wifiOffline = 0, wifiSnoozeUntil = 0, wifiRetries = 0, wifiRetrying = false;
async function checkWifi() {
  try { state.wifi = await api("/api/wifi"); } catch { return; }
  if (!state.wifi.available) return;
  if (state.wifi.online) {
    if (wifiOffline && state.wifiOpen && !$("#wifi-msg")?.textContent) {   // came back by itself while the popup was up
      $("#wifi-body").innerHTML = `<p style="font-size:1.2rem">✅ Back online.</p>`;
      setTimeout(() => { if (state.wifiOpen) closeModal(); }, 3000);
    }
    wifiOffline = wifiRetries = 0;
    return;
  }
  wifiOffline++;
  if (state.wifi.ssid) return;                         // on Wi-Fi, the internet itself is down: no password to fix
  let nothingNearby = false;
  if (wifiOffline % 2 === 0 && !wifiRetrying) {        // ~every minute
    wifiRetrying = true;
    try {
      const r = await api("/api/wifi/retry", { method: "POST" });
      state.wifi = r;
      if (r.online || r.ssid) { wifiOffline = wifiRetries = 0; render(); return; }
      wifiRetries++;
      nothingNearby = r.saved_in_range === false;
    } catch {} finally { wifiRetrying = false; }
  }
  const nightOn = !$("#night").hidden;
  if ((wifiRetries >= 4 || nothingNearby) && $("#modal").hidden && !nightOn && Date.now() > wifiSnoozeUntil) {
    stopSlideshow();
    wifiSetup(true);
  }
}

// ---------- full-screen weather (tap the Weather card) ----------
// Like a phone weather app: now, the next 24 hours, and 10 days with a
// low-to-high bar. Uses the forecast the Pi already downloads every 10 minutes.
function weatherFull() {
  const w = state.weather;
  if (!w) return;
  const c = w.current, today = w.daily[0], cw = wx(c.code, c.is_day);
  const lo = Math.min(...w.daily.map((d) => d.lo)), hi = Math.max(...w.daily.map((d) => d.hi)), span = Math.max(1, hi - lo);
  const hours = w.hourly.slice(0, 25).map((h, i) => `
    <div class="wf-hour">
      <small>${i === 0 ? "Now" : fmtShortTime(new Date(h.time))}</small>
      ${wxIcon(wx(h.code, h.is_day).kind)}
      <span class="wf-pop">${h.precip >= 10 ? h.precip + "%" : ""}</span>
      <b>${h.temp}°</b>
    </div>`).join("");
  const days = w.daily.map((d, i) => {
    const date = new Date(d.date + "T12:00");
    const name = i === 0 ? "Today" : date.toLocaleDateString(LOCALE, { weekday: "short" });
    const left = ((d.lo - lo) / span) * 100, width = ((d.hi - d.lo) / span) * 100;
    return `<div class="wf-day">
      <span class="wf-dname">${name}</span>
      <span class="wf-dico">${wxIcon(wx(d.code).kind)}<span class="wf-pop">${d.precip >= 10 ? d.precip + "%" : ""}</span></span>
      <span class="wf-lo">${d.lo}°</span>
      <span class="wf-bar"><i style="left:${left}%;width:${Math.max(width, 3)}%"></i></span>
      <span class="wf-hi">${d.hi}°</span>
    </div>`;
  }).join("");
  const t = (iso) => fmtTime(new Date(iso));
  openModal(`
    <div class="wf">
      <button class="icon-btn wf-close" data-action="close" aria-label="Close">${icon("x")}</button>
      <div class="wf-cols">
      <div class="wf-left">
      <div class="wf-now">
        ${wxIcon(cw.kind, "wx wf-big-ico")}
        <div class="wf-temp">${c.temp}°</div>
        <div class="wf-label">${cw.label}</div>
        <div class="muted">H: ${today.hi}°  L: ${today.lo}° · Feels like ${c.feels}°</div>
        <div class="muted wf-sun">Sunrise ${t(today.sunrise)} · Sunset ${t(today.sunset)}</div>
      </div>
        <section class="wf-card"><h3>Next 24 hours</h3><div class="wf-hours">${hours}</div></section>
      </div>
        <section class="wf-card"><h3>10-day forecast</h3>${days}</section>
      </div>
    </div>`);
  $("#modal").classList.add("full");
  document.documentElement.classList.add("modal-full");   // no page scrollbar behind it
  state.weatherOpen = true;
}

// ---------- rendering: home cards ----------
function weatherCard() {
  const w = state.weather;
  if (!w) return `<section class="card"><div class="card-h"><h2>Weather</h2></div><div class="empty">Loading…</div></section>`;
  const c = w.current, d = w.daily[0], cw = wx(c.code, c.is_day);
  const hours = [2, 5, 8].map((i) => w.hourly[i]).filter(Boolean);
  return `
  <section class="card tappable" data-action="weather-open">
    <div class="card-h"><h2>Weather</h2>${wxIcon(cw.kind, "wx w-ico")}</div>
    <div class="w-now"><div class="w-temp">${c.temp}°F</div></div>
    <div class="w-desc muted">${cw.label} · High ${d.hi}° / Low ${d.lo}°${d.precip >= 20 ? ` · ${d.precip}% rain` : ""}</div>
    <div class="w-hours">${hours.map((h) => `
      <div><small>${fmtShortTime(new Date(h.time))}</small><b>${wxIcon(wx(h.code, h.is_day).kind)} ${h.temp}°</b></div>`).join("")}
    </div>
  </section>`;
}

function scheduleCard(day = new Date(), evs = eventsOnDay(day), max = 5) {
  const now = new Date();
  const isToday = isoDay(day) === isoDay(now);
  const title = isToday ? "Today's Schedule" : day.toLocaleDateString(LOCALE, { weekday: "long", month: "short", day: "numeric" });
  const rows = evs.slice(0, max).map((e) => `
    <div class="ev ${!e.all_day && evEnd(e) < now ? "past" : ""}">
      <div class="ev-bar" style="background:${esc(e.color)}"></div>
      <div class="ev-main">
        <div class="ev-title">${esc(evTimeText(e))} · ${esc(e.title)}</div>
        <div class="ev-sub">${esc(e.calendar)}</div>
      </div>
    </div>`).join("");
  const more = evs.length > max ? `<div class="more">+${evs.length - max} more</div>` : "";
  return `
  <section class="card schedule">
    <div class="card-h"><h2>${esc(title)}</h2>${icon("calgrid", "blue")}</div>
    ${rows || `<div class="empty">Nothing scheduled${isToday ? " today" : ""}</div>`}${more}
  </section>`;
}

function checkRow(it) {
  return `<button class="check ${it.done ? "done" : ""}" data-action="toggle" data-id="${it.id}" data-done="${it.done ? 1 : 0}">
      <span class="box">${it.done ? icon("check") : ""}</span><span class="txt">${esc(it.text)}</span></button>`;
}

function todoCard() {
  const items = state.lists.todo;
  const open = items.filter((i) => !i.done);
  const doneToday = items.filter((i) => i.done && (i.done_at || "").startsWith(isoDay(new Date())));
  const shown = [...open.slice(0, 6), ...doneToday.slice(0, Math.max(0, 6 - open.length))];
  const more = open.length > 6 ? `<div class="more">+${open.length - 6} more</div>` : "";
  return `
  <section class="card">
    <div class="card-h"><h2>To-do List</h2><span class="green">${icon("checks")}</span></div>
    ${shown.map(checkRow).join("") || `<div class="empty">All done!</div>`}${more}
    ${addForm("todo", "Add a to-do…")}
  </section>`;
}

function addForm(list, placeholder) {
  return `<form class="add-row" data-form="add" data-list="${list}">
      <input name="text" placeholder="${placeholder}" maxlength="200" autocomplete="off" enterkeyhint="done">
      <button class="btn" aria-label="Add">${icon("plus")}</button></form>`;
}

const recipeById = (id) => state.recipes.find((r) => r.id === id);
const sharingOn = () => state.households.length > 1;
// Recipe photo URL; other houses' photos ("@rachel/IMG_1.jpg") come through our server.
const photoSrc = (name, thumb) => {
  const m = /^@([a-z0-9]+)\/(.+)$/.exec(name);
  const base = m ? `/shared-photos/${m[1]}/${encodeURIComponent(m[2])}` : `/recipe-photos/${encodeURIComponent(name)}`;
  return thumb ? `${base}?thumb=1` : base;
};
const ownerRecipes = () => state.recipeOwner === "All" ? state.recipes : state.recipes.filter((r) => r.owner === state.recipeOwner);
const fmtMins = (m) => (m >= 60 ? `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}` : `${m} min`);
function recipeMeta(r, withPage = true) {
  const parts = [];
  if (r.serves) parts.push(`Serves ${r.serves}`);
  if (r.prep_min) parts.push(`Prep ${fmtMins(r.prep_min)}`);
  if (r.cook_min) parts.push(`Cook ${fmtMins(r.cook_min)}`);
  if (withPage && r.page) parts.push(`pg ${r.page}`);
  return parts.join(" · ");
}
const sideNames = (m) => (m.sides || []).map((id) => recipeById(id)?.title).filter(Boolean);

function mealMeta(m) {
  const r = m.recipe_id && recipeById(m.recipe_id);
  if (r) return recipeMeta(r, false);
  const parts = [];
  if (m.prep_min) parts.push(`Prep: ${m.prep_min} min`);
  if (m.cook_min) parts.push(`Cook: ${m.cook_min} min`);
  return parts.join(" · ");
}

function dinnerCard() {
  const day = isoDay(new Date());
  const m = state.meals[day];
  const r = m?.recipe_id && recipeById(m.recipe_id);
  const hasRecipe = r || m?.recipe || m?.url;
  const sides = m ? sideNames(m) : [];
  const body = m
    ? `<div class="dinner-name">${esc(m.name)}</div>
       ${sides.length ? `<div class="dinner-sides">with ${esc(sides.join(", "))}</div>` : ""}
       <div class="dinner-meta muted">${esc(mealMeta(m))}</div>
       <div class="btns">
         ${r ? `<button class="btn" data-action="show-recipe" data-id="${esc(r.id)}">View recipe</button>`
             : hasRecipe ? `<button class="btn" data-action="recipe" data-day="${day}">View recipe</button>` : ""}
         <button class="btn" data-action="edit-meal" data-day="${day}" aria-label="Edit">${icon("edit")}${hasRecipe ? "" : " Edit"}</button>
       </div>`
    : `<div class="empty">Nothing planned yet</div>
       <div class="btns"><button class="btn" data-action="edit-meal" data-day="${day}">${icon("plus")} Plan dinner</button></div>`;
  return `
  <section class="card dinner">
    <div class="card-h"><h2>Dinner Tonight</h2><span class="amber">${icon("meals")}</span></div>
    ${body}
  </section>`;
}

function upcomingCard() {
  const tomorrow = addDays(startOfDay(new Date()), 1);
  const end = addDays(tomorrow, 7);
  const evs = state.events.filter((e) => evStart(e) >= tomorrow && evStart(e) < end);
  const rows = evs.slice(0, 8).map((e) => `
    <div class="up-row">
      <div class="l"><span class="dot" style="background:${esc(e.color)}"></span>
        <span>${esc(dayLabel(evStart(e)))} · ${esc(e.title)}</span></div>
      <div class="r">${e.all_day ? "" : esc(fmtTime(evStart(e)))}</div>
    </div>`).join("");
  return `
  <section class="card span2 upcoming">
    <div class="card-h"><h2>Upcoming Events</h2><span class="muted" style="font-size:.9rem">Next 7 days</span></div>
    ${rows || `<div class="empty">Nothing in the next week</div>`}
    ${evs.length > 8 ? `<div class="more">+${evs.length - 8} more — see Calendar</div>` : ""}
  </section>`;
}

// Small "Dinner Tonight" for the calendar home: tap it to open the recipe (or plan one).
function dinnerMini() {
  const day = isoDay(new Date()), m = state.meals[day];
  const r = m?.recipe_id && recipeById(m.recipe_id);
  const tap = r ? `data-action="show-recipe" data-id="${esc(r.id)}"`
    : m && (m.recipe || m.url) ? `data-action="recipe" data-day="${day}"` : `data-action="edit-meal" data-day="${day}"`;
  const sides = m ? sideNames(m) : [];
  return `<section class="card dinner-mini tappable" ${tap}>
    <div class="card-h"><h2>Dinner Tonight</h2></div>
    <div class="dm-row"><span class="dm-ico">${icon("meals")}</span>
      <div class="dm-txt"><b>${m ? esc(m.name) : "Plan dinner"}</b>${sides.length ? `<small>with ${esc(sides.join(", "))}</small>` : m ? "" : `<small class="muted">Nothing planned yet</small>`}</div></div>
  </section>`;
}

// ---------- Training (More → Training): BJJ / workout days + miles, weekly goals ----------
// Each day you log BJJ / workout / miles per person; the calendar fills with marks
// ("don't break the chain") and Home shows progress bars toward weekly goals.
// Weeks run Sunday-Saturday, the same as a row of the calendar. The streak
// counts WEEKS with every goal met, so rest days never break anything.
const FX = { bjj: { ico: "belt", label: "BJJ" }, workout: { ico: "dumbbell", label: "Workout" }, run: { ico: "run", label: "Run" } };
// The Pi has no emoji font, so these are drawn icons (same on every device).
const fxPeople = () => { try { return JSON.parse(state.settings.fitness_people || "[]"); } catch { return []; } };
const fxOn = () => state.settings.fitness_enabled === "1" && fxPeople().length > 0;
const fxGet = (day, person, kind) => state.activity[`${day}|${person}|${kind}`] || 0;
const fmtMi = (n) => String(Math.round(n * 10) / 10);
const fxSunday = (d = new Date()) => addDays(startOfDay(d), -d.getDay());

function fxWeek(p, sunday) {
  const t = { bjj: 0, workout: 0, run: 0 };
  for (let i = 0; i < 7; i++) { const k = isoDay(addDays(sunday, i)); for (const kind in t) t[kind] += fxGet(k, p.name, kind); }
  return t;
}
const fxMet = (p, t) => t.bjj >= (p.bjj || 0) && t.workout >= (p.workout || 0) && t.run >= (p.miles || 0) - 1e-9;
function fxStreak(p) {                                   // weeks in a row with every goal met
  let sun = fxSunday(), n = fxMet(p, fxWeek(p, sun)) ? 1 : 0;   // this week counts once it's done
  for (let i = 0; i < 104; i++) { sun = addDays(sun, -7); if (fxMet(p, fxWeek(p, sun))) n++; else break; }
  return n;
}

// Marks inside a calendar day cell.
function fxMarks(k) {
  if (!fxOn()) return "";
  const out = [];
  for (const p of fxPeople()) for (const kind of ["bjj", "workout", "run"]) {
    const a = fxGet(k, p.name, kind);
    if (a) out.push(`<span class="fx" style="--c:${esc(p.color)}" title="${esc(p.name)}: ${FX[kind].label}">${icon(FX[kind].ico)}${kind === "run" ? `<small>${fmtMi(a)}</small>` : ""}</span>`);
  }
  return out.length ? `<span class="fx-row">${out.join("")}</span>` : "";
}

// "This Week" card. `day` = the day the Log button fills in (the picked calendar day).
function fitnessCard(day = new Date()) {
  const k = isoDay(day), today = isoDay(new Date());
  const lbl = k === today ? "Log today" : "Log " + day.toLocaleDateString(LOCALE, { weekday: "short", month: "short", day: "numeric" });
  const bar = (ico, have, goal, mi) => (!goal && !have) ? "" : `<div class="fx-bar ${goal && have >= goal - 1e-9 ? "done" : ""}">
      <span class="fx-i">${ico}</span><span class="fx-track"><i style="width:${goal ? Math.min(100, have / goal * 100) : 100}%"></i></span>
      <span class="fx-n">${mi ? fmtMi(have) : have}/${goal}${mi ? " mi" : ""}</span></div>`;
  const rows = fxPeople().map((p) => {
    const t = fxWeek(p, fxSunday()), st = fxStreak(p);
    return `<div class="fx-person" style="--c:${esc(p.color)}">
      <div class="fx-name"><b>${esc(p.name)}</b>${st ? `<span class="fx-streak">${icon("flame")} ${st} week${st > 1 ? "s" : ""}</span>` : ""}</div>
      ${bar(icon("belt"), t.bjj, p.bjj || 0)}${bar(icon("dumbbell"), t.workout, p.workout || 0)}${bar(icon("run"), t.run, p.miles || 0, true)}</div>`;
  }).join("");
  return `<section class="card fitness">
    <div class="card-h"><h2>This Week</h2><button class="btn" data-action="fx-log" data-day="${k}">${icon("plus")} ${esc(lbl)}</button></div>
    <div class="fx-people">${rows}</div></section>`;
}

// Log popup for one day: big toggles + miles stepper per person. Saves on every tap.
function fitnessLog(k) {
  state.fxDay = k;
  const d = new Date(k + "T00:00");
  const people = fxPeople().map((p) => {
    const mi = fxGet(k, p.name, "run"), n = esc(p.name);
    return `<div class="fx-log-p" style="--c:${esc(p.color)}"><div class="fx-log-name">${n}</div>
      <div class="fx-log-row">
        ${["bjj", "workout"].map((kind) => { const on = fxGet(k, p.name, kind);
          return `<button class="fx-tog ${on ? "on" : ""}" data-action="fx-tog" data-person="${n}" data-kind="${kind}">${icon(FX[kind].ico)} ${FX[kind].label}${on ? " ✓" : ""}</button>`; }).join("")}
        <div class="fx-miles ${mi ? "on" : ""}">
          <button class="fx-step" data-action="fx-mi" data-person="${n}" data-step="-0.5" aria-label="Less">−</button>
          <label>${icon("run")} <input type="text" inputmode="decimal" data-fx-miles="${n}" value="${mi ? fmtMi(mi) : ""}" placeholder="0"> mi</label>
          <button class="fx-step" data-action="fx-mi" data-person="${n}" data-step="0.5" aria-label="More">+</button>
        </div>
      </div></div>`;
  }).join("");
  const html = `<div class="fx-log-h">
      <button class="icon-btn" data-action="fx-day" data-step="-1" aria-label="Day before">${icon("left")}</button>
      <h3>${esc(d.toLocaleDateString(LOCALE, { weekday: "long", month: "short", day: "numeric" }))}</h3>
      <button class="icon-btn" data-action="fx-day" data-step="1" aria-label="Next day" ${k >= isoDay(new Date()) ? "disabled" : ""}>${icon("right")}</button>
    </div>${people}
    <div class="actions"><button class="btn primary" data-action="close">Done</button></div>`;
  if (state.fxOpen && !$("#modal").hidden) $("#modal .sheet").innerHTML = html; else openModal(html);
  state.fxOpen = true;
}
function fxSet(person, kind, amount) {
  const day = state.fxDay, key = `${day}|${person}|${kind}`;
  amount = Math.max(0, Math.min(100, Math.round(amount * 100) / 100));
  if (amount > 0) state.activity[key] = amount; else delete state.activity[key];
  fitnessLog(day); render();                              // show it right away, then save
  act(() => api("/api/activity", { method: "PUT", body: { day, person, kind, amount } }));
}

// More → Training: on/off + weekly goals per person.
function trainingCard() {
  const rows = fxPeople().map((p, i) => `<div class="fx-goal">
      <input type="color" name="color" value="${esc(p.color)}" aria-label="Color">
      <input type="text" name="name" value="${esc(p.name)}" maxlength="20" placeholder="Name">
      <label title="BJJ days">${icon("belt")} <input type="text" inputmode="numeric" name="bjj" value="${p.bjj || 0}"></label>
      <label title="Workouts">${icon("dumbbell")} <input type="text" inputmode="numeric" name="workout" value="${p.workout || 0}"></label>
      <label title="Miles">${icon("run")} <input type="text" inputmode="decimal" name="miles" value="${p.miles || 0}"> mi</label>
      <button type="button" class="icon-btn" data-action="fx-person-del" data-i="${i}" aria-label="Remove">${icon("x")}</button>
    </div>`).join("");
  return `<section class="card">
    <div class="card-h"><h2>Training</h2></div>
    <div class="muted" style="font-size:.9rem;margin-bottom:.4rem">Log BJJ, workouts and miles every day. Each one puts a mark on the calendar,
      and Home shows this week's progress toward everyone's weekly goals (weeks run Sunday to Saturday). The flame counts weeks in a row with every goal met.</div>
    <div class="set-row"><span>Enabled</span>${setSwitch("fitness_enabled")}</div>
  </section>
  <section class="card">
    <div class="card-h"><h2>Weekly goals</h2></div>
    <form data-form="fx-goals">${rows || `<div class="empty">Nobody yet</div>`}
      <div class="actions-row"><button type="button" class="btn" data-action="fx-person-add">${icon("plus")} Person</button>
        <button class="btn primary">Save goals</button></div>
    </form>
  </section>`;
}
function fxCollect(f) {
  return [...f.querySelectorAll(".fx-goal")].map((r) => {
    const v = (n) => r.querySelector(`[name=${n}]`).value.trim();
    const int = (n) => Math.max(0, Math.min(14, parseInt(v(n), 10) || 0));
    return { name: v("name"), color: v("color"), bjj: int("bjj"), workout: int("workout"), miles: Math.max(0, Math.min(200, parseFloat(v("miles")) || 0)) };
  });
}
const fxSave = (people) => act(() => api("/api/settings", { method: "PUT", body: { fitness_people: JSON.stringify(people) } }));

// Calendar home (Look → Home screen → Big calendar): month grid + the picked
// day's schedule + tonight's dinner. Weather lives in the header instead.
function homeCalView() {
  const m = state.calMonth, key = monthKey(m);
  if (state.monthEvents.key !== key) loadMonth().then(() => { if (state.tab === "home") render(); });
  const evList = state.monthEvents.key === key ? state.monthEvents.events : state.events;
  const todayKey = isoDay(new Date());
  const sel = state.calSelected || todayKey;
  const days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
  const weeks = Math.ceil((m.getDay() + days) / 7);         // 4-6 rows, only what this month needs
  const selDate = new Date(sel + "T00:00");
  const selEvs = sel === todayKey ? eventsOnDay(selDate) : eventsOnDay(selDate, evList);
  const away = sel !== todayKey || monthKey(new Date()) !== key;
  return `<div class="home-cal">
    <section class="card month-card hc-month">
      <div class="month-nav">
        <button class="icon-btn" data-action="month-prev" aria-label="Previous month">${icon("left")}</button>
        <h3>${esc(m.toLocaleDateString(LOCALE, { month: "long", year: "numeric" }))}</h3>
        <button class="icon-btn" data-action="month-next" aria-label="Next month">${icon("right")}</button>
        ${away ? `<button class="btn" data-action="month-today">Today</button>` : ""}
      </div>
      <div class="month">${monthCells(m, evList, sel, weeks * 7)}</div>
    </section>
    <div class="hc-side">${scheduleCard(selDate, selEvs, 7)}${fxOn() ? fitnessCard(selDate) : ""}${dinnerMini()}</div>
  </div>`;
}

function homeView() {
  if (state.settings.home_layout === "calendar") return homeCalView();
  return `<div class="grid home">
    ${weatherCard()}${scheduleCard()}${todoCard()}${dinnerCard()}${fxOn() ? fitnessCard() : ""}${upcomingCard()}
  </div>`;
}

// ---------- rendering: other tabs ----------
// One day's events as a card (used by Week view and the Month "selected day" panel).
function dayCard(d, evs) {
  const w = state.weather?.daily?.find((x) => x.date === isoDay(d));
  const diff = Math.round((startOfDay(d) - startOfDay(new Date())) / 86400000);
  const label = dayLabel(d) + (diff >= 2 && diff < 7 ? " · " + d.toLocaleDateString(LOCALE, { month: "short", day: "numeric" }) : "");
  const wtxt = w ? ` <span class="muted" style="text-transform:none;letter-spacing:0">${wxIcon(wx(w.code).kind)} ${w.hi}°/${w.lo}°</span>` : "";
  return `<section class="card"><div class="day-h">${esc(label)}${wtxt}</div>
    ${evs.map((e) => `
      <div class="ev"><div class="ev-bar" style="background:${esc(e.color)}"></div>
        <div class="ev-main"><div class="ev-title">${esc(e.title)}</div>
        <div class="ev-sub">${esc(evTimeText(e))}${e.all_day ? "" : " – " + esc(fmtTime(evEnd(e)))} · ${esc(e.calendar)}${e.location ? " · " + esc(e.location) : ""}</div></div></div>`).join("")
    || `<div class="empty">No events</div>`}</section>`;
}

function weekView() {
  const today = startOfDay(new Date());
  let out = "";
  for (let i = 0; i < 7; i++) { const d = addDays(today, i); out += dayCard(d, eventsOnDay(d)); }
  return out;
}

function monthView() {
  const m = state.calMonth, key = monthKey(m);
  if (state.monthEvents.key !== key) {
    loadMonth().then(() => { if (state.tab === "calendar") render(); });
  }
  const evList = state.monthEvents.key === key ? state.monthEvents.events : [];
  const todayKey = isoDay(new Date());
  const sel = state.calSelected || (monthKey(new Date()) === key ? todayKey : isoDay(m));
  const selDate = new Date(sel + "T00:00");
  return `<div class="cal-split">
    <section class="card month-card">
      <div class="month-nav">
        <button class="icon-btn" data-action="month-prev" aria-label="Previous month">${icon("left")}</button>
        <h3>${esc(m.toLocaleDateString(LOCALE, { month: "long", year: "numeric" }))}</h3>
        <button class="icon-btn" data-action="month-next" aria-label="Next month">${icon("right")}</button>
        <span class="spacer"></span>
        <button class="btn" data-action="month-today">Today</button>
      </div>
      <div class="month">${monthCells(m, evList, sel)}</div>
    </section>
    ${dayCard(selDate, eventsOnDay(selDate, evList))}</div>`;
}

// Day-name row + one button per day (count = 42 for 6 weeks), with event chips.
function monthCells(m, evList, sel, count = 42) {
  const todayKey = isoDay(new Date());
  const start = gridStart(m);
  let cells = "";
  for (let i = 0; i < count; i++) {
    const d = addDays(start, i), k = isoDay(d), evs = eventsOnDay(d, evList);
    const cls = [d.getMonth() !== m.getMonth() && "out", k === todayKey && "today", k === sel && "sel"].filter(Boolean).join(" ");
    cells += `<button class="mday ${cls}" data-action="pick-day" data-day="${k}">
      <span class="num">${d.getDate()}</span>
      ${evs.slice(0, 3).map((e) => `<span class="chip ${e.all_day ? "allday" : ""}" style="--c:${esc(e.color)}"><i></i><span class="t">${esc(e.title)}</span></span>`).join("")}
      ${evs.length > 3 ? `<span class="chip more-chip">+${evs.length - 3}</span>` : ""}
      ${fxMarks(k)}
    </button>`;
  }
  const dows = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((x) => `<div class="dow">${x}</div>`).join("");
  return dows + cells;
}

function calendarView() {
  const legend = state.calendars.map((c) =>
    `<span><i style="background:${esc(c.color)}"></i>${esc(c.name)}${c.ok ? "" : ' <small class="muted">(offline)</small>'}</span>`).join("");
  const mode = state.calMode;
  const canAdd = state.calendars.some((c) => c.writable);
  return `<div class="page-h"><h2>Calendar</h2>
      ${canAdd ? `<button class="btn primary" data-action="event-new">${icon("plus")} Add event</button>` : ""}
      <div class="seg">
        <button class="${mode === "month" ? "on" : ""}" data-action="cal-mode" data-mode="month">Month</button>
        <button class="${mode === "week" ? "on" : ""}" data-action="cal-mode" data-mode="week">Week</button>
      </div></div>
    <div class="legend">${legend}</div>
    ${mode === "month" ? monthView() : weekView()}`;
}

function listsView() {
  const notesOn = state.settings.notes_enabled === "1";
  if (state.listTab === "notes" && !notesOn) state.listTab = "todo";
  const name = state.listTab;
  const items = state.lists[name] || [];
  const anyDone = items.some((i) => i.done);
  return `
  <div class="page-h"><h2>Lists</h2>
    <div class="seg">
      <button class="${name === "todo" ? "on" : ""}" data-action="list-tab" data-list="todo">To-do</button>
      <button class="${name === "grocery" ? "on" : ""}" data-action="list-tab" data-list="grocery">Groceries</button>
      ${notesOn ? `<button class="${name === "notes" ? "on" : ""}" data-action="list-tab" data-list="notes">Notes</button>` : ""}
    </div></div>
  ${name === "notes" ? notesCard() : `<section class="card">
    ${addForm(name, name === "todo" ? "Add a to-do…" : "Add groceries…")}
    <div style="margin-top:.6rem">
      ${items.map((it) => `<div class="item-row">${checkRow(it)}
        <button class="icon-btn" data-action="delete-item" data-id="${it.id}" aria-label="Delete">${icon("x")}</button></div>`).join("")
      || `<div class="empty">Nothing here yet</div>`}
    </div>
    ${anyDone ? `<button class="btn danger wide" style="margin-top:.6rem" data-action="clear-done" data-list="${name}">${icon("trash")} Clear completed</button>` : ""}
  </section>`}`;
}

// ---------- notes (Lists → Notes): free text, e.g. Christmas lists ----------
function notesCard() {
  const ago = (t) => new Date(t.replace(" ", "T")).toLocaleDateString(LOCALE, { month: "short", day: "numeric" });
  return `<section class="card">
    <button class="btn primary wide" data-action="note-new">${icon("plus")} New note</button>
    ${state.notes.length ? `<div class="notes-grid">${state.notes.map((n) => `
      <button class="note" data-action="note-open" data-id="${n.id}">
        <b>${esc(n.title || "Untitled")}</b>
        <span class="note-prev">${esc(n.body.slice(0, 300))}</span>
        <small>${esc(ago(n.updated_at))}</small>
      </button>`).join("")}</div>`
    : `<div class="empty" style="margin-top:.6rem">No notes yet. Good for gift lists, ideas, phone numbers, anything that isn't a to-do.</div>`}
  </section>`;
}

function noteEditor(n) {
  openModal(`<form data-form="note" data-id="${n ? n.id : ""}" class="note-form">
    <input name="title" placeholder="Title (like Christmas list)" maxlength="200" autocomplete="off" value="${esc(n?.title || "")}">
    <textarea name="body" rows="12" maxlength="20000" placeholder="Write anything…">${esc(n?.body || "")}</textarea>
    <div class="actions">
      ${n ? `<button type="button" class="btn danger" data-action="note-delete" data-id="${n.id}">${icon("trash")} Delete</button>` : ""}
      <span class="spacer"></span>
      <button type="button" class="btn" data-action="close">Cancel</button>
      <button class="btn primary">Save</button>
    </div></form>`);
}

// Meals tab = Plan (dinner per day + grocery builder) | Recipes (her recipe box).
function mealsView() {
  const mode = state.mealsMode;
  const seg = `<div class="seg">
      <button class="${mode === "plan" ? "on" : ""}" data-action="meals-mode" data-mode="plan">Plan</button>
      <button class="${mode === "recipes" ? "on" : ""}" data-action="meals-mode" data-mode="recipes">Recipes</button></div>`;
  if (mode === "recipes") {
    const r = state.recipeOpen && recipeById(state.recipeOpen);
    return r ? recipeDetail(r) : recipeList(seg);
  }
  return planView(seg);
}

function planView(seg) {
  const today = startOfDay(new Date());
  let rows = "";
  for (let i = 0; i < 14; i++) {
    const d = addDays(today, i), key = isoDay(d), m = state.meals[key];
    const sides = m ? sideNames(m) : [];
    rows += `<button class="meal-row ${i === 0 ? "today" : ""}" data-action="edit-meal" data-day="${key}">
      <span class="d">${esc(i < 2 ? dayLabel(d) : d.toLocaleDateString(LOCALE, { weekday: "short", month: "short", day: "numeric" }))}</span>
      <span class="n ${m ? "" : "muted"}">${m ? esc(m.name) : "—"}${sides.length ? `<small class="sides">+ ${esc(sides.join(", "))}</small>` : ""}</span>
      <span class="m">${m ? esc(mealMeta(m)) : ""}</span></button>`;
  }
  return `<div class="page-h"><h2>Dinner plan</h2>${seg}</div>
    <button class="btn primary wide" data-action="grocery-builder">${icon("lists")} Make grocery list for the week</button>
    <section class="card">${rows}</section>`;
}

function recipeResults() {
  const q = state.recipeQuery.trim().toLowerCase();
  const list = ownerRecipes().filter((r) =>
    (state.recipeSection === "All" || r.section === state.recipeSection) &&
    (!q || r.title.toLowerCase().includes(q) || r.ingredients.some((i) => i.item.toLowerCase().includes(q))));
  if (!list.length) return `<div class="empty">${ownerRecipes().length ? "No recipes match" : "No recipes yet"}</div>`;
  const showOwner = sharingOn() && state.recipeOwner === "All";
  return list.map((r) => `
    <button class="recipe-row" data-action="open-recipe" data-id="${esc(r.id)}">
      <span class="rt">${esc(r.title)}${r.check?.length ? ' <i class="flag" title="Needs a quick check"></i>' : ""}</span>
      <small>${esc([showOwner ? r.owner : "", r.section, recipeMeta(r)].filter(Boolean).join(" · "))}</small>
    </button>`).join("");
}

function recipeList(seg) {
  const mineList = ownerRecipes();
  const used = state.sections.filter((s) => mineList.some((r) => r.section === s));
  const owners = sharingOn() ? `<div class="seg owner-tabs">${["All", ...state.households].map((h) =>
    `<button class="${state.recipeOwner === h ? "on" : ""}" data-action="recipe-owner" data-owner="${esc(h)}">${esc(h)}</button>`).join("")}</div>` : "";
  const chips = ["All", ...used].map((s) =>
    `<button class="chip-btn ${state.recipeSection === s ? "on" : ""}" data-action="recipe-section" data-section="${esc(s)}">${esc(s)}</button>`).join("");
  return `<div class="page-h"><h2>Recipes</h2>${seg}</div>
    ${owners}
    <input class="search" type="search" placeholder="Search recipes or ingredients…" data-recipe-search value="${esc(state.recipeQuery)}" autocomplete="off">
    <div class="chips">${chips}</div>
    <section class="card" id="recipe-results">${recipeResults()}</section>
    ${KIOSK ? "" : `<button class="btn wide" data-action="new-recipe">${icon("plus")} Add a recipe${sharingOn() ? ` to ${esc(state.me)}'s` : ""}</button>`}
    ${photosCard()}`;
}

const ingText = (i) => `${[i.qty, i.unit, i.item].filter(Boolean).join(" ")}${i.note ? `, ${i.note}` : ""}${i.optional ? " (optional)" : ""}`;

function recipeDetail(r) {
  const pairs = (r.pairs_with || []).map(recipeById).filter(Boolean);
  return `<div class="page-h">
      <button class="btn" data-action="close-recipe">${icon("left")} Recipes</button>
      ${KIOSK || r.mine === false ? "" : `<button class="btn" data-action="edit-recipe" data-id="${esc(r.id)}">${icon("edit")} Edit</button>`}
    </div>
    <section class="card recipe-card">
      <h2 class="recipe-title">${esc(r.title)}</h2>
      <div class="muted">${esc([r.section, recipeMeta(r)].filter(Boolean).join(" · "))}</div>
      ${r.mine === false ? `<div class="muted" style="margin-top:.3rem">From <b>${esc(r.owner)}</b>'s recipes (only they can edit it)</div>` : ""}
      ${r.check?.length ? `<div class="check-box"><b>Please double-check:</b><ul>${r.check.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>
        ${KIOSK ? "" : `<button class="btn" data-action="recipe-ok" data-id="${esc(r.id)}">${icon("check")} Looks right</button>`}</div>` : ""}
      <div class="recipe-cols">
        <div><h3>Ingredients</h3><ul class="ing">${r.ingredients.map((i) => `<li>${esc(ingText(i))}</li>`).join("")}</ul></div>
        <div><h3>Directions</h3><ol class="steps">${r.steps.map((st) => `<li>${esc(st)}</li>`).join("")}</ol></div>
      </div>
      ${r.notes ? `<div class="recipe-notes"><b>Notes:</b> ${esc(r.notes)}</div>` : ""}
      ${pairs.length ? `<div class="pairs"><span class="muted">Goes with:</span> ${pairs.map((p) =>
        `<button class="chip-btn" data-action="open-recipe" data-id="${esc(p.id)}">${esc(p.title)}</button>`).join("")}</div>` : ""}
      ${(r.photos || (r.photo ? [r.photo] : [])).map((p, i, all) =>
        `<button class="btn" style="margin-top:.8rem" data-action="view-photo" data-name="${esc(p)}">View original${all.length > 1 ? ` page ${i + 1}` : " page"}</button>`).join(" ")}
    </section>`;
}

function recipeEditor(r) {
  r = r || { title: "", section: "Dinner", ingredients: [], steps: [], notes: "" };
  const opts = state.sections.map((s) => `<option ${s === r.section ? "selected" : ""}>${esc(s)}</option>`).join("");
  openModal(`
    <h3>${r.id ? "Edit recipe" : "New recipe"}</h3>
    <form data-form="recipe" data-id="${esc(r.id || "")}">
      <div class="field"><label>Name</label><input name="title" required maxlength="100" value="${esc(r.title)}"></div>
      <div class="row2">
        <div class="field"><label>Type</label><select name="section">${opts}</select></div>
        <div class="field"><label>Serves</label><input name="serves" maxlength="20" value="${esc(r.serves)}"></div>
      </div>
      <div class="row2">
        <div class="field"><label>Prep (min)</label><input name="prep_min" type="number" inputmode="numeric" min="0" value="${esc(r.prep_min)}"></div>
        <div class="field"><label>Cook (min)</label><input name="cook_min" type="number" inputmode="numeric" min="0" value="${esc(r.cook_min)}"></div>
      </div>
      <div class="field"><label>Ingredients — one per line, like "2 cups chicken broth"</label>
        <textarea name="ingredients_text" rows="8">${esc(r.ingredients.map(ingText).join("\n"))}</textarea></div>
      <div class="field"><label>Directions — one step per line</label>
        <textarea name="steps_text" rows="8">${esc(r.steps.join("\n"))}</textarea></div>
      <div class="field"><label>Notes</label><textarea name="notes" rows="2">${esc(r.notes)}</textarea></div>
      <input type="hidden" name="page" value="${esc(r.page ?? "")}">
      <div class="actions">
        ${r.id ? `<button type="button" class="btn danger" data-action="delete-recipe" data-id="${esc(r.id)}">Delete</button>` : ""}
        <span class="spacer"></span>
        <button type="button" class="btn" data-action="close">Cancel</button>
        <button class="btn primary">Save</button>
      </div>
    </form>`);
}

// ---------- grocery builder ----------
async function groceryBuilder() {
  openModal(`<h3>Grocery list</h3><div class="empty">Adding up this week's recipes…</div>`);
  try {
    const d = await api(`/api/groceries/preview?start=${isoDay(new Date())}&days=7`);
    state.groceryDraft = d.items.map((i) => ({ ...i, pick: !i.pantry && !i.on_list && !i.optional }));
    renderGroceryModal(d.planned);
  } catch (e) { closeModal(); toast(e.message); }
}

function renderGroceryModal(planned) {
  const items = state.groceryDraft;
  if (!planned) {
    openModal(`<h3>Grocery list</h3>
      <p class="muted">None of the next 7 days use a recipe from the recipe box yet. Tap a day in the plan, pick a recipe, then try again.</p>
      <div class="actions"><button class="btn primary" data-action="close">OK</button></div>`);
    return;
  }
  const row = (i, idx) => `<label class="g-row"><input type="checkbox" data-g="${idx}" ${i.pick ? "checked" : ""}>
      <span><b>${esc(i.text)}</b>${i.optional ? ' <span class="muted">(optional)</span>' : ""}<small>${esc(i.for.join(", "))}</small></span></label>`;
  const need = items.map((i, idx) => [i, idx]).filter(([i]) => !i.pantry && !i.on_list);
  const pantry = items.map((i, idx) => [i, idx]).filter(([i]) => i.pantry && !i.on_list);
  const onList = items.filter((i) => i.on_list);
  openModal(`
    <h3>Grocery list · next 7 days</h3>
    <div class="muted" style="font-size:.9rem;margin-bottom:.6rem">From ${planned} planned recipe${planned === 1 ? "" : "s"}. Untick anything you already have.</div>
    <div class="g-list">${need.map(([i, idx]) => row(i, idx)).join("") || '<div class="empty">Nothing new needed</div>'}</div>
    ${pantry.length ? `<details class="g-pantry"><summary>Pantry staples (${pantry.length}) — tick any you're out of</summary>
      <div class="g-list">${pantry.map(([i, idx]) => row(i, idx)).join("")}</div></details>` : ""}
    ${onList.length ? `<div class="muted" style="font-size:.85rem;margin-top:.6rem">Already on your list: ${esc(onList.map((i) => i.text.split(" – ")[0]).join(", "))}</div>` : ""}
    <div class="actions"><button class="btn" data-action="close">Cancel</button>
      <button class="btn primary" id="g-add" data-action="grocery-add"></button></div>`);
  updateGroceryCount();
}
function updateGroceryCount() {
  const n = state.groceryDraft.filter((i) => i.pick).length;
  const b = $("#g-add");
  if (b) { b.textContent = n ? `Add ${n} to Groceries` : "Nothing selected"; b.disabled = !n; }
}

// ---------- meal picker (tap a day in the plan) ----------
function mealEditor(day) {
  const m = state.meals[day] || {};
  state.mealDraft = { day, recipe_id: m.recipe_id || null, sides: new Set(m.sides || []), custom: m.recipe_id ? "" : (m.name || ""), q: "", existed: !!m.name };
  renderMealModal();
}

function mealPickResults() {
  const q = state.mealDraft.q.trim().toLowerCase();
  const order = (r) => (r.section === "Dinner" ? 0 : r.section === "Soup" ? 1 : 2);
  const list = state.recipes.filter((r) => !q || r.title.toLowerCase().includes(q)).sort((a, b) => order(a) - order(b) || a.title.localeCompare(b.title));
  return list.map((r) => `<button class="pick-item" data-action="meal-pick" data-id="${esc(r.id)}">${esc(r.title)}<small>${esc([r.mine === false ? r.owner : "", r.section].filter(Boolean).join(" · "))}</small></button>`).join("")
    || '<div class="empty">No recipes match</div>';
}

function renderMealModal() {
  const dr = state.mealDraft;
  const r = dr.recipe_id && recipeById(dr.recipe_id);
  const label = dayLabel(new Date(dr.day + "T12:00"));
  const body = r ? `
      <div class="picked"><div><b>${esc(r.title)}</b><small>${esc(recipeMeta(r, false))}</small></div>
        <button class="btn" data-action="meal-unpick">Change</button></div>
      ${(r.pairs_with || []).length ? `<div class="field" style="margin-top:.8rem"><label>Add sides?</label>
        ${r.pairs_with.map(recipeById).filter(Boolean).map((p) => `<label class="side-opt"><input type="checkbox" data-side="${esc(p.id)}" ${dr.sides.has(p.id) ? "checked" : ""}> ${esc(p.title)}</label>`).join("")}</div>` : ""}`
    : `
      <input class="search" type="search" placeholder="Search recipes…" data-meal-search value="${esc(dr.q)}" autocomplete="off">
      <div class="pick-list" id="meal-pick-list">${mealPickResults()}</div>
      <div class="field" style="margin-top:.8rem"><label>…or type something else</label>
        <input data-meal-custom maxlength="100" placeholder="Leftovers, eating out…" value="${esc(dr.custom)}"></div>`;
  openModal(`
    <h3>Dinner · ${esc(label)}</h3>
    ${body}
    <div class="actions">
      ${dr.existed ? `<button class="btn danger" data-action="clear-meal" data-day="${dr.day}">Clear</button>` : ""}
      <span class="spacer"></span>
      <button class="btn" data-action="close">Cancel</button>
      <button class="btn primary" data-action="meal-save">Save</button>
    </div>`);
}

// Recipe-book photos: upload from phones, browse thumbnails, tap to view/delete.
function photosCard() {
  // Newest first (names start with the upload date); follows the house tab above.
  const file = (p) => p.name.replace(/^@[a-z0-9]+\//, "");
  const all = state.photos.filter((p) => state.recipeOwner === "All" || p.owner === state.recipeOwner)
    .sort((a, b) => file(b).localeCompare(file(a)));
  const shown = state.showAllPhotos ? all : all.slice(0, 24);
  const showOwner = sharingOn() && state.recipeOwner === "All";
  const whose = sharingOn() && state.recipeOwner !== "All" ? `${esc(state.recipeOwner)}'s recipe book photos` : "Recipe book photos";
  return `<section class="card">
    <div class="card-h"><h2>${whose}</h2><span class="muted" style="font-size:.9rem">${all.length} uploaded</span></div>
    ${KIOSK ? "" : `
      <div class="muted" style="font-size:.9rem;margin-bottom:.7rem">${state.reader.enabled
        ? "Snap a recipe (or screenshot a website) and upload it. It's added to the recipe box by itself in about a minute. If a recipe has several pages, pick them all at once."
        : "Snap each recipe page (one recipe per photo, flat, good light) and upload them here. You can pick lots at once."}</div>
      <label class="btn primary wide">${icon("plus")} Upload photos${sharingOn() ? ` to ${esc(state.me)}'s` : ""}
        <input type="file" accept="image/*" multiple hidden data-upload></label>`}
    ${state.uploadMsg ? `<div class="upload-msg">${esc(state.uploadMsg)}</div>` : ""}
    ${readJobs()}
    ${all.length ? `<div class="thumbs">${shown.map((p) => `
      <button class="thumb" data-action="view-photo" data-name="${esc(p.name)}" aria-label="View photo">
        <img src="${esc(photoSrc(p.name, true))}" loading="lazy" alt="">${showOwner ? `<span class="thumb-owner">${esc(p.owner)}</span>` : ""}</button>`).join("")}</div>` : ""}
    ${all.length > 24 && !state.showAllPhotos ? `<button class="btn wide" style="margin-top:.6rem" data-action="all-photos">Show all ${all.length}</button>` : ""}
  </section>`;
}

// Status of "reading photos into recipes" (only recent ones; the server forgets after a restart).
function readJobs() {
  const fresh = state.reader.jobs.filter((j) => j.status === "reading" || Date.now() / 1000 - j.started < 6 * 3600);
  return fresh.map((j) => {
    const n = j.photos.length, what = `${n} photo${n === 1 ? "" : "s"}`;
    if (j.status === "reading") return `<div class="read-job">Reading ${what}… (about a minute)</div>`;
    const added = j.recipes.map((r) => `<button class="chip-btn" data-action="open-recipe" data-id="${esc(r.id)}">${esc(r.title)}</button>`).join("");
    return `<div class="read-job ${j.status}">${added ? `Added: ${added}` : ""}${j.message ? `<div class="muted">${esc(j.message)}</div>` : ""}</div>`;
  }).join("");
}

async function readPhotos(names) {
  for (let i = 0; i < names.length; i += 10) {   // the server takes up to 10 photos per read
    try { await api("/api/recipe-reads", { method: "POST", body: { photos: names.slice(i, i + 10) } }); }
    catch (e) { console.warn("read", e); state.uploadMsg = "Uploaded, but couldn't start reading: " + e.message; }
  }
  await loadPhotos();
  render();
}

async function uploadPhotos(files) {
  const list = [...files];
  let ok = 0, failed = 0;
  const names = [];
  for (let i = 0; i < list.length; i++) {
    state.uploadMsg = `Uploading ${i + 1} of ${list.length}…`;
    render();
    const fd = new FormData();
    fd.append("file", list[i]);
    try {
      const res = await fetch("/api/recipe-photos", { method: "POST", body: fd });
      if (!res.ok) throw new Error((await res.json()).detail || res.status);
      names.push((await res.json()).name);
      ok++;
    } catch (e) { failed++; console.warn("upload", list[i].name, e); }
  }
  state.uploadMsg = `Uploaded ${ok} photo${ok === 1 ? "" : "s"}` + (failed ? ` · ${failed} failed (try those again)` : " ✓");
  await loadPhotos();
  render();
  if (state.reader.enabled && names.length) readPhotos(names);
  setTimeout(() => { state.uploadMsg = ""; render(); }, 8000);
}

function photoViewer(name) {
  openModal(`
    <img class="photo-full" src="${esc(photoSrc(name))}" alt="Recipe photo">
    <div class="actions">
      ${KIOSK || name.startsWith("@") ? "" : `<button class="btn danger" data-action="delete-photo" data-name="${esc(name)}">${icon("trash")} Delete</button>`}
      ${!KIOSK && !name.startsWith("@") && state.reader.enabled ? `<button class="btn" data-action="read-photo" data-name="${esc(name)}">Make recipe from this</button>` : ""}
      <span class="spacer"></span>
      <button class="btn primary" data-action="close">Close</button>
    </div>`);
}

// ---------- More tab: slideshow photos + app icon ----------
function slideshowCard() {
  const s = state.settings, on = s.slideshow_enabled === "1", n = state.slides.length;
  const all = state.slides.slice().reverse(); // newest first
  const opt = (vals, cur, unit) => vals.map((v) => `<option value="${v}" ${String(v) === cur ? "selected" : ""}>${v} ${unit}</option>`).join("");
  return `<section class="card">
    <div class="card-h"><h2>Slideshow</h2><span class="muted" style="font-size:.9rem">${n} photo${n === 1 ? "" : "s"}</span></div>
    <div class="muted" style="font-size:.9rem;margin-bottom:.4rem">When nobody has touched the wall screen for a while, it shows these photos. Tap the screen to go back.</div>
    <div class="set-row"><span>On</span><button class="switch ${on ? "on" : ""}" data-action="slideshow-toggle" aria-label="Slideshow"></button></div>
    <div class="set-row"><span>Start after</span><select data-setting="slideshow_idle_min">${opt([2, 5, 10, 15, 30, 60], s.slideshow_idle_min, "min")}</select></div>
    <div class="set-row"><span>Each photo</span><select data-setting="slideshow_secs">${opt([5, 8, 15, 30, 60], s.slideshow_secs, "sec")}</select></div>
    <div class="set-row"><span>Show weather</span>${setSwitch("slideshow_weather")}</div>
    <div class="set-row"><span>Fill the screen<br><small class="muted">2–3 tall photos side by side</small></span>${setSwitch("slideshow_collage")}</div>
    ${KIOSK && on && n ? `<button class="btn primary wide" style="margin-top:.5rem" data-action="slideshow-start">${icon("image")} Start slideshow now</button>` : ""}
    ${KIOSK ? "" : `<label class="btn primary wide" style="margin-top:.5rem">${icon("plus")} Add photos
      <input type="file" accept="image/*" multiple hidden data-slide-upload></label>`}
    ${state.slideMsg ? `<div class="upload-msg">${esc(state.slideMsg)}</div>` : ""}
    ${n ? `<div class="thumbs slides-grid">${all.map((name) => `
      <button class="thumb" data-action="view-slide" data-name="${esc(name)}" aria-label="View photo">
        <img src="/slides/${esc(name)}?thumb=1" loading="lazy" alt=""></button>`).join("")}</div>` : ""}
  </section>`;
}

function iconCard() {
  if (KIOSK) return "";
  return `<section class="card">
    <div class="card-h"><h2>App icon</h2></div>
    <div class="icon-row">
      <img class="icon-preview" src="/app-icon-180.png?v=${state.iconV}" alt="Current app icon">
      <div class="muted" style="font-size:.9rem">The picture on your phone's home screen. After changing it, delete the old
        home-screen icon and add it again (Share → <b>Add to Home Screen</b>).</div>
    </div>
    <div class="actions-row">
      <label class="btn primary">Choose a photo<input type="file" accept="image/*" hidden data-icon-upload></label>
      ${state.icon ? `<button class="btn" data-action="icon-reset">Use the plain icon</button>` : ""}
    </div>
  </section>`;
}

async function uploadSlides(files) {
  const list = [...files];
  let ok = 0, failed = 0;
  for (let i = 0; i < list.length; i++) {
    state.slideMsg = `Uploading ${i + 1} of ${list.length}…`;
    render();
    const fd = new FormData();
    fd.append("file", list[i]);
    try {
      const res = await fetch("/api/slides", { method: "POST", body: fd });
      if (!res.ok) throw new Error((await res.json()).detail || res.status);
      ok++;
    } catch (e) { failed++; console.warn("slide upload", list[i].name, e); }
  }
  state.slideMsg = `Added ${ok} photo${ok === 1 ? "" : "s"}` + (failed ? ` · ${failed} failed (try those again)` : " ✓");
  await loadSlides();
  render();
  setTimeout(() => { state.slideMsg = ""; render(); }, 6000);
}

function slideViewer(name) {
  openModal(`
    <img class="photo-full" src="/slides/${esc(name)}" alt="Slideshow photo">
    <div class="actions">
      ${KIOSK ? "" : `<button class="btn danger" data-action="delete-slide" data-name="${esc(name)}">${icon("trash")} Remove</button>`}
      <span class="spacer"></span>
      <button class="btn primary" data-action="close">Close</button>
    </div>`);
}

// Icon cropper: drag to move, slider to zoom, inside a square frame. The browser
// cuts out the square and uploads just that.
let crop = null;
function iconCropper(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    openModal(`
      <h3>Frame your icon</h3>
      <div class="muted" style="margin-bottom:.7rem">Drag the photo to move it. Use the slider to zoom.</div>
      <div class="crop-box" id="crop-box"><img id="crop-img" src="${url}" alt="" draggable="false"></div>
      <input type="range" id="crop-zoom" min="1" max="4" step="0.01" value="1" style="width:100%;margin-top:.8rem">
      <div class="actions">
        <button class="btn" data-action="close">Cancel</button>
        <button class="btn primary" data-action="icon-save">Save icon</button>
      </div>`);
    const box = $("#crop-box"), V = box.clientWidth;
    crop = { img, url, V, base: V / Math.min(img.naturalWidth, img.naturalHeight), zoom: 1, x: 0, y: 0 };
    crop.x = (V - img.naturalWidth * crop.base) / 2;   // start centered
    crop.y = (V - img.naturalHeight * crop.base) / 2;
    drawCrop();
    let drag = null;
    box.addEventListener("pointerdown", (e) => { drag = { px: e.clientX, py: e.clientY, x: crop.x, y: crop.y }; box.setPointerCapture(e.pointerId); });
    box.addEventListener("pointermove", (e) => { if (!drag) return; crop.x = drag.x + e.clientX - drag.px; crop.y = drag.y + e.clientY - drag.py; drawCrop(); });
    box.addEventListener("pointerup", () => { drag = null; });
    $("#crop-zoom").addEventListener("input", (e) => {
      const old = crop.base * crop.zoom, c = crop.V / 2;      // zoom around the middle of the frame
      crop.zoom = +e.target.value;
      const k = crop.base * crop.zoom / old;
      crop.x = c - (c - crop.x) * k; crop.y = c - (c - crop.y) * k;
      drawCrop();
    });
  };
  img.onerror = () => toast("Couldn't open that photo. Try a JPEG or a screenshot of it.");
  img.src = url;
}
function drawCrop() {
  const s = crop.base * crop.zoom, w = crop.img.naturalWidth * s, h = crop.img.naturalHeight * s;
  crop.x = Math.min(0, Math.max(crop.V - w, crop.x));     // never show empty space in the frame
  crop.y = Math.min(0, Math.max(crop.V - h, crop.y));
  const el = $("#crop-img");
  el.style.width = w + "px"; el.style.height = h + "px";
  el.style.transform = `translate(${crop.x}px, ${crop.y}px)`;
}
async function saveIcon() {
  const s = crop.base * crop.zoom, c = document.createElement("canvas");
  c.width = c.height = 512;
  c.getContext("2d").drawImage(crop.img, -crop.x / s, -crop.y / s, crop.V / s, crop.V / s, 0, 0, 512, 512);
  const blob = await new Promise((r) => c.toBlob(r, "image/png"));
  const fd = new FormData();
  fd.append("file", blob, "icon.png");
  const res = await fetch("/api/app-icon", { method: "POST", body: fd });
  if (!res.ok) throw new Error("Couldn't save the icon");
  URL.revokeObjectURL(crop.url);
  crop = null;
  closeModal();
  await loadSlides();
  toast("Icon saved. Now re-add it to your home screen.");
}

// More tab = a menu; each item opens its own page (state.morePage).
const MORE_ITEMS = [
  { id: "whiteboard", title: "Whiteboard", sub: "Draw or write notes", ico: "edit" },
  { id: "slideshow", title: "Slideshow", sub: "Photos when the screen is idle", ico: "image" },
  { id: "icon", title: "App icon", sub: "Picture on your phone's home screen", ico: "phone", phoneOnly: true },
  { id: "look", title: "Look", sub: "Light or dark, home screen layout, notes", ico: "image" },
  { id: "training", title: "Training", sub: "BJJ, workouts, miles: weekly goals", ico: "dumbbell" },
  { id: "night", title: "Night mode", sub: "Screen off overnight", ico: "moon" },
  { id: "pantry", title: "Pantry staples", sub: "Left off the grocery list", ico: "meals", phoneOnly: true },
  { id: "calendars", title: "Calendars", sub: "Which calendars are connected", ico: "calendar" },
  { id: "phone", title: "Use it from your phone", sub: "The address to save", ico: "home" },
  { id: "wifi", title: "Wi-Fi", sub: "Connect to a different network", ico: "home", kioskOnly: true },
];
const moreHidden = (m) => (KIOSK && m.phoneOnly) || (m.kioskOnly && !(KIOSK && state.wifi?.available));

function settingsView() {
  const page = MORE_ITEMS.find((m) => m.id === state.morePage && !moreHidden(m));
  if (!page) {
    return `<div class="page-h"><h2>More</h2></div>
    <section class="card more-menu">${MORE_ITEMS.filter((m) => !moreHidden(m)).map((m) => `
      <button class="more-item" data-action="more-open" data-page="${m.id}">
        <span class="more-ico">${icon(m.ico)}</span>
        <span class="more-txt"><b>${esc(m.title)}</b><small class="muted">${esc(m.sub)}</small></span>
        ${icon("right", "more-chev")}
      </button>`).join("")}
    </section>`;
  }
  const body = {
    whiteboard: whiteboardCard, slideshow: slideshowCard, icon: iconCard, night: nightCard, look: lookCard, training: trainingCard,
    pantry: pantryCard, calendars: calendarsCard, phone: phoneCard, wifi: wifiCard,
  }[page.id]();
  return `<div class="page-h"><button class="btn" data-action="more-back">${icon("left")} More</button></div>${body}`;
}

// A switch or segmented buttons that write one setting (data-action="set").
const setSwitch = (key) => `<button class="switch ${state.settings[key] === "1" ? "on" : ""}" data-action="set" data-key="${key}" data-val="${state.settings[key] === "1" ? "0" : "1"}" aria-label="${key}"></button>`;
const setSeg = (key, opts) => `<div class="seg">${opts.map(([v, l]) =>
  `<button class="${state.settings[key] === v ? "on" : ""}" data-action="set" data-key="${key}" data-val="${v}">${l}</button>`).join("")}</div>`;

function lookCard() {
  return `<section class="card">
    <div class="card-h"><h2>Look</h2></div>
    <div class="muted" style="font-size:.9rem;margin-bottom:.4rem">Changes the wall screen and everyone's phones.</div>
    <div class="set-row"><span>Colors</span>${setSeg("theme", [["dark", "Dark"], ["light", "Light"]])}</div>
    <div class="set-row"><span>Home screen</span>${setSeg("home_layout", [["classic", "Cards"], ["calendar", "Big calendar"]])}</div>
    <div class="set-row"><span>Notes page in Lists</span>${setSwitch("notes_enabled")}</div>
  </section>`;
}

function nightCard() {
  const s = state.settings, on = s.night_enabled === "1";
  return `<section class="card">
    <div class="card-h"><h2>Night mode</h2></div>
    <div class="muted" style="font-size:.9rem;margin-bottom:.4rem">The wall screen goes black overnight. Tap it to wake for 2 minutes.</div>
    <div class="set-row"><span>Enabled</span><button class="switch ${on ? "on" : ""}" data-action="night-toggle" aria-label="Night mode"></button></div>
    <div class="set-row"><span>Screen off at</span><input type="time" data-setting="night_start" value="${esc(s.night_start)}"></div>
    <div class="set-row"><span>Screen on at</span><input type="time" data-setting="night_end" value="${esc(s.night_end)}"></div>
  </section>`;
}
function pantryCard() {
  return `<section class="card">
    <div class="card-h"><h2>Pantry staples</h2></div>
    <div class="muted" style="font-size:.9rem;margin-bottom:.5rem">Things you always have. The grocery list leaves these unticked. One per line.</div>
    <textarea data-pantry rows="10" style="width:100%">${esc(state.pantry.join("\n"))}</textarea>
    <button class="btn" style="margin-top:.5rem" data-action="save-pantry">Save pantry staples</button>
  </section>`;
}
function calendarsCard() {
  const g = state.google;
  const cals = state.calendars.map((c) => `
    <div class="set-row"><span class="legend"><span><i style="background:${esc(c.color)}"></i>${esc(c.name)}</span></span>
      <span class="${c.live ? "green" : c.ok ? "muted" : "danger-text"}">${c.live ? (c.writable ? "Live · can add" : "Live")
        : c.ok ? "Slow link" : esc(c.error || "Not loaded")}</span></div>`).join("");
  const accts = g.accounts.map((a) => `<div class="set-row"><span>${esc(a)}</span>
      ${KIOSK ? `<span class="green">Connected</span>` : `<button class="btn" data-action="google-disconnect" data-email="${esc(a)}">Disconnect</button>`}</div>`).join("");
  const google = KIOSK
    ? `${accts || `<div class="empty">No accounts connected yet</div>`}
       <div class="muted" style="font-size:.9rem;margin-top:.5rem">Connect accounts from a computer: More → Calendars.</div>`
    : `${accts}
       <div class="muted" style="font-size:.9rem;margin:.6rem 0">Connect each Google account whose calendars are shown here.
         Then they update within a minute and you can add events from the dashboard. Takes about 5 minutes, best on a computer.</div>
       <button class="btn primary" data-action="google-connect">${icon("plus")} Connect a Google account</button>`;
  return `<section class="card">
    <div class="card-h"><h2>Calendars</h2></div>
    ${cals || `<div class="empty">No calendars configured</div>`}
    <div class="muted" style="font-size:.85rem;margin-top:.5rem">Which calendars are shown is set in the <code>.env</code> file on the Pi.</div>
  </section>
  <section class="card">
    <div class="card-h"><h2>Google accounts</h2></div>
    ${google}
  </section>`;
}
function phoneCard() {
  const h = esc(state.hostname), full = state.tsname ? esc(state.tsname) : "";
  return `<section class="card">
    <div class="card-h"><h2>Use it from your phone</h2></div>
    <div style="line-height:1.6">
    <span class="muted" style="font-size:.9rem">Works at home <b>and</b> away while the Tailscale app is on. Open it in Safari → Share →
    <b>Add to Home Screen</b>. One icon is all you need.</span>
    ${full ? `<div style="margin-top:.6rem"><b>Everyone</b> (anyone this dashboard was shared with):<br>
      <code style="font-size:1.05rem;word-break:break-all">http://${full}:8000</code></div>` : ""}
    <div style="margin-top:.6rem">${full ? `Shortcut that only works on the <b>owner's</b> Tailscale account:<br>` : ""}
      <code style="font-size:1.05rem">http://${h}:8000</code></div>
    <div class="muted" style="font-size:.85rem;margin-top:.6rem">If Tailscale is off, at home only: <code>http://${h}.local:8000</code></div></div>
    <div class="muted" style="font-size:.85rem;margin-top:.5rem">You're connected to <code>${esc(location.host)}</code></div>
  </section>`;
}

const VIEWS = { home: homeView, calendar: calendarView, lists: listsView, meals: mealsView, settings: settingsView };

// Light/dark colors and the compact header (calendar home) follow the settings.
function applyLook() {
  const s = state.settings, light = s.theme === "light", cal = s.home_layout === "calendar";
  document.documentElement.classList.toggle("theme-light", light);
  $("header.top").classList.toggle("compact", cal);
  $('meta[name="theme-color"]').content = light ? "#efebe4" : "#111827";
  const el = $("#top-wx"), w = state.weather;
  el.hidden = !(cal && w);
  if (el.hidden) return;
  const c = w.current;
  el.innerHTML = `<span class="tw-now">${wxIcon(wx(c.code, c.is_day).kind, "wx tw-ico")}${c.temp}°</span>` +
    w.daily.slice(1, 4).map((d) => `<span class="tw-day"><small>${esc(new Date(d.date + "T00:00").toLocaleDateString(LOCALE, { weekday: "short" }))}</small>
      <b>${d.hi}°</b>${wxIcon(wx(d.code).kind)}</span>`).join("");
}

let renderPending = false;
function render() {
  applyLook();
  // Don't wipe out something the user is typing; render once they finish.
  const a = document.activeElement;
  if (a && $("#view").contains(a) && (a.tagName === "INPUT" || a.tagName === "TEXTAREA") && a.value) {
    renderPending = true;
    return;
  }
  renderPending = false;
  $("#view").innerHTML = VIEWS[state.tab]();
  const slot = $("#wb-slot");
  if (slot) slot.appendChild(wb.canvas);   // the whiteboard canvas survives re-renders
  document.querySelectorAll(".tabs button").forEach((b) => b.classList.toggle("on", b.dataset.tab === state.tab));
}

// ---------- modals ----------
function openModal(html) {
  const m = $("#modal");
  m.innerHTML = `<div class="sheet">${html}</div>`;
  m.hidden = false;
}
function closeModal() {
  $("#modal").hidden = true; $("#modal").innerHTML = ""; $("#modal").classList.remove("full");
  document.documentElement.classList.remove("modal-full");
  state.weatherOpen = false;
  state.fxOpen = false;
  if (state.wifiOpen) { state.wifiOpen = false; wifiSnoozeUntil = Date.now() + 10 * 60000; }   // "Not now": ask again in 10 min
  if (renderPending) render();
}

function recipeView(day) {
  const m = state.meals[day];
  if (!m) return;
  openModal(`
    <h3>${esc(m.name)}</h3>
    <div class="muted" style="margin-bottom:.8rem">${esc(mealMeta(m))}</div>
    ${m.recipe ? `<div class="recipe">${esc(m.recipe)}</div>` : ""}
    ${m.url ? (KIOSK
      ? `<p class="muted">Recipe link saved — open it on your phone.</p>`
      : `<p><a class="btn" href="${esc(m.url)}" target="_blank" rel="noopener">Open recipe ↗</a></p>`) : ""}
    <div class="actions"><button class="btn primary" data-action="close">Close</button></div>`);
}

// ---------- actions ----------
async function act(fn) {
  try { await fn(); await pollRev(); } catch (e) { toast(e.message || "Something went wrong"); }
}

document.addEventListener("click", (ev) => {
  const tabBtn = ev.target.closest(".tabs button");
  if (tabBtn) { state.tab = tabBtn.dataset.tab; state.morePage = null; render(); window.scrollTo(0, 0); return; }

  if (ev.target.id === "modal") { closeModal(); return; }

  const el = ev.target.closest("[data-action]");
  if (!el) return;
  const { action, id, day, list } = el.dataset;
  switch (action) {
    case "toggle": {
      // Flip it on screen immediately (feels instant), then tell the server.
      const done = el.dataset.done !== "1";
      for (const l of Object.values(state.lists)) for (const it of l) if (it.id == id) it.done = done ? 1 : 0, it.done_at = done ? isoDay(new Date()) : null;
      render();
      act(() => api(`/api/items/${id}`, { method: "PATCH", body: { done } }));
      break;
    }
    case "delete-item": act(() => api(`/api/items/${id}`, { method: "DELETE" })); break;
    case "clear-done": act(() => api(`/api/lists/${list}/clear-done`, { method: "POST" })); break;
    case "list-tab": state.listTab = list; render(); break;
    case "cal-mode": state.calMode = el.dataset.mode; render(); break;
    case "pick-day": {
      state.calSelected = day;
      const d = new Date(day + "T00:00");
      if (d.getMonth() !== state.calMonth.getMonth()) state.calMonth = new Date(d.getFullYear(), d.getMonth(), 1);
      render();
      break;
    }
    case "month-prev": case "month-next": {
      const m = state.calMonth;
      state.calMonth = new Date(m.getFullYear(), m.getMonth() + (action === "month-next" ? 1 : -1), 1);
      state.calSelected = null;
      render();
      break;
    }
    case "month-today": {
      const n = new Date();
      state.calMonth = new Date(n.getFullYear(), n.getMonth(), 1);
      state.calSelected = null;
      render();
      break;
    }
    case "edit-meal": mealEditor(day); break;
    case "meals-mode": state.mealsMode = el.dataset.mode; state.recipeOpen = null; render(); window.scrollTo(0, 0); break;
    case "recipe-section": state.recipeSection = el.dataset.section; render(); break;
    case "recipe-owner": state.recipeOwner = el.dataset.owner; state.recipeSection = "All"; render(); break;
    case "open-recipe": state.recipeOpen = el.dataset.id; render(); window.scrollTo(0, 0); break;
    case "show-recipe": state.tab = "meals"; state.mealsMode = "recipes"; state.recipeOpen = el.dataset.id; render(); window.scrollTo(0, 0); break;
    case "close-recipe": state.recipeOpen = null; render(); break;
    case "edit-recipe": recipeEditor(recipeById(el.dataset.id)); break;
    case "new-recipe": recipeEditor(null); break;
    case "recipe-ok": act(() => api(`/api/recipes/${el.dataset.id}/checked`, { method: "POST" })); break;
    case "delete-recipe":
      if (confirm("Delete this recipe?")) { closeModal(); state.recipeOpen = null; act(() => api(`/api/recipes/${el.dataset.id}`, { method: "DELETE" })); }
      break;
    case "meal-pick": state.mealDraft.recipe_id = el.dataset.id; state.mealDraft.sides = new Set(); renderMealModal(); break;
    case "meal-unpick": state.mealDraft.recipe_id = null; renderMealModal(); break;
    case "meal-save": {
      const dr = state.mealDraft, r = dr.recipe_id && recipeById(dr.recipe_id);
      const body = r ? { name: r.title, recipe_id: r.id, sides: [...dr.sides] } : { name: dr.custom.trim(), recipe_id: null, sides: [] };
      if (!body.name) { toast("Pick a recipe or type something"); break; }
      act(async () => { await api(`/api/meals/${dr.day}`, { method: "PUT", body }); closeModal(); });
      break;
    }
    case "grocery-builder": groceryBuilder(); break;
    case "grocery-add": {
      const items = state.groceryDraft.filter((i) => i.pick).map((i) => i.text);
      act(async () => {
        const res = await api("/api/lists/grocery/bulk", { method: "POST", body: { items } });
        closeModal();
        state.tab = "lists"; state.listTab = "grocery";
        toast(`Added ${res.added} item${res.added === 1 ? "" : "s"} to Groceries`);
        render(); window.scrollTo(0, 0);
      });
      break;
    }
    case "save-pantry": {
      const items = $("[data-pantry]").value.split("\n").map((x) => x.trim()).filter(Boolean);
      act(async () => { await api("/api/pantry", { method: "PUT", body: { items } }); toast("Pantry staples saved"); });
      break;
    }
    case "recipe": recipeView(day); break;
    case "clear-meal": closeModal(); act(() => api(`/api/meals/${day}`, { method: "DELETE" })); break;
    case "close": closeModal(); break;
    case "view-photo": photoViewer(el.dataset.name); break;
    case "read-photo": closeModal(); readPhotos([el.dataset.name]); break;
    case "all-photos": state.showAllPhotos = true; render(); break;
    case "delete-photo":
      if (confirm("Delete this photo?")) { closeModal(); act(() => api(`/api/recipe-photos/${el.dataset.name}`, { method: "DELETE" })); }
      break;
    case "goto": state.tab = el.dataset.tabTarget; render(); break;
    case "weather-open": weatherFull(); break;
    case "event-new": eventEditor(state.calMode === "month" ? state.calSelected : null); break;
    case "ev-cal":
      state.eventDraft.cal = +el.dataset.cal;
      document.querySelectorAll(".ev-cal").forEach((b) => b.classList.toggle("on", b === el));
      break;
    case "ev-allday":
      state.eventDraft.allDay = !state.eventDraft.allDay;
      el.classList.toggle("on", state.eventDraft.allDay);
      document.querySelectorAll(".ev-time").forEach((r) => { r.hidden = state.eventDraft.allDay; });
      break;
    case "google-connect": googleConnect(); break;
    case "copy-script": {
      const ta = $("#script-code");
      ta.select(); ta.setSelectionRange(0, ta.value.length);
      let ok = false;
      try { ok = document.execCommand("copy"); } catch {}   // works on plain http, unlike navigator.clipboard
      el.textContent = ok ? "Copied ✓" : "Select all + copy it";
      break;
    }
    case "google-disconnect":
      if (confirm(`Disconnect ${el.dataset.email}? Its calendars go back to the slow links.`)) {
        act(async () => { await api(`/api/google/${encodeURIComponent(el.dataset.email)}`, { method: "DELETE" }); await loadEvents(); });
      }
      break;
    case "wifi-open": wifiSetup(false); break;
    case "wifi-rescan": wifiList(); break;
    case "wifi-pick": wifiPick(el.dataset.ssid, el.dataset.secure === "1"); break;
    case "more-open": state.morePage = el.dataset.page; render(); window.scrollTo(0, 0); break;
    case "more-back": state.morePage = null; render(); window.scrollTo(0, 0); break;
    case "wb-color": wb.color = el.dataset.c; wb.erase = false; render(); break;
    case "wb-erase": wb.erase = !wb.erase; render(); break;
    case "wb-clear":
      if (confirm("Clear the whole whiteboard?")) {
        clearTimeout(wb.saveTimer); wb.dirty = false;
        wb.ctx.globalCompositeOperation = "source-over";
        wb.ctx.clearRect(0, 0, WB_W, WB_H);
        act(async () => { wb.v = (await api("/api/whiteboard", { method: "DELETE" })).v; });
      }
      break;
    case "slideshow-start":
      startSlideshow();
      break;
    case "slideshow-toggle":
      act(() => api("/api/settings", { method: "PUT", body: { slideshow_enabled: state.settings.slideshow_enabled === "1" ? "0" : "1" } }));
      break;
    case "view-slide": slideViewer(el.dataset.name); break;
    case "delete-slide":
      if (confirm("Remove this photo from the slideshow?")) { closeModal(); act(() => api(`/api/slides/${el.dataset.name}`, { method: "DELETE" })); }
      break;
    case "icon-save": act(saveIcon); break;
    case "icon-reset":
      if (confirm("Go back to the plain icon?")) act(() => api("/api/app-icon", { method: "DELETE" }));
      break;
    case "set":
      act(() => api("/api/settings", { method: "PUT", body: { [el.dataset.key]: el.dataset.val } }));
      break;
    case "fx-log": fitnessLog(day); break;
    case "fx-day": fitnessLog(isoDay(addDays(new Date(state.fxDay + "T00:00"), +el.dataset.step))); break;
    case "fx-tog": fxSet(el.dataset.person, el.dataset.kind, fxGet(state.fxDay, el.dataset.person, el.dataset.kind) ? 0 : 1); break;
    case "fx-mi": fxSet(el.dataset.person, "run", fxGet(state.fxDay, el.dataset.person, "run") + +el.dataset.step); break;
    case "fx-person-add": {
      const f = el.closest("form"), people = fxCollect(f), colors = ["#5b9cf5", "#f06595", "#51cf66", "#fcc419", "#9775fa", "#ff922b"];
      people.push({ name: `Person ${people.length + 1}`, color: colors[people.length % colors.length], bjj: 3, workout: 3, miles: 3 });
      fxSave(people);
      break;
    }
    case "fx-person-del": {
      const people = fxCollect(el.closest("form"));
      if (confirm(`Remove ${people[+el.dataset.i].name} from Training? (Their logged days stay saved.)`)) { people.splice(+el.dataset.i, 1); fxSave(people); }
      break;
    }
    case "note-new": noteEditor(null); break;
    case "note-open": noteEditor(state.notes.find((n) => n.id == id)); break;
    case "note-delete":
      if (confirm("Delete this note?")) act(async () => { await api(`/api/notes/${id}`, { method: "DELETE" }); closeModal(); });
      break;
    case "night-toggle":
      act(() => api("/api/settings", { method: "PUT", body: { night_enabled: state.settings.night_enabled === "1" ? "0" : "1" } }));
      break;
  }
});

document.addEventListener("submit", (ev) => {
  const f = ev.target;
  ev.preventDefault();
  if (f.dataset.form === "add") {
    const input = f.elements.text;
    const text = input.value.trim();
    if (!text) return;
    input.value = "";
    act(() => api(`/api/lists/${f.dataset.list}`, { method: "POST", body: { text } }));
  } else if (f.dataset.form === "recipe") {
    const fd = Object.fromEntries(new FormData(f));
    const num = (v) => (v === "" || v == null ? null : Number(v));
    const body = { ...fd, page: num(fd.page), prep_min: num(fd.prep_min), cook_min: num(fd.cook_min), serves: fd.serves || null };
    const id = f.dataset.id;
    act(async () => {
      const r = await api(id ? `/api/recipes/${id}` : "/api/recipes", { method: id ? "PUT" : "POST", body });
      state.recipeOpen = r.id; state.mealsMode = "recipes"; closeModal();
    });
  } else if (f.dataset.form === "note") {
    const body = { title: f.elements.title.value, body: f.elements.body.value };
    const id = f.dataset.id;
    if (!id && !body.title.trim() && !body.body.trim()) { closeModal(); return; }
    act(async () => { await api(id ? `/api/notes/${id}` : "/api/notes", { method: id ? "PUT" : "POST", body }); closeModal(); });
  } else if (f.dataset.form === "fx-goals") {
    const people = fxCollect(f);
    if (people.some((p) => !p.name)) { toast("Every person needs a name"); return; }
    fxSave(people).then(() => toast("Goals saved ✓"));
  } else if (f.dataset.form === "event") {
    saveEvent(f);
  } else if (f.dataset.form === "wifi") {
    wifiConnect(f);
  } else if (f.dataset.form === "gconnect") {
    const url = f.elements.url.value.trim();
    if (!url) return;
    const btn = f.querySelector("button.primary");
    btn.disabled = true; btn.textContent = "Checking…";
    api("/api/google/connect", { method: "POST", body: { url, token: f.dataset.token } })
      .then(async ({ email }) => { closeModal(); toast(`Connected ${email} ✓`); await Promise.all([loadGoogle(), loadEvents()]); render(); })
      .catch((e) => { btn.disabled = false; btn.textContent = "Finish"; toast(e.message); });
  } else if (f.dataset.form === "meal") {
    const fd = Object.fromEntries(new FormData(f));
    const num = (v) => (v === "" ? null : Number(v));
    const body = { name: fd.name.trim(), prep_min: num(fd.prep_min), cook_min: num(fd.cook_min), url: fd.url.trim() || null, recipe: fd.recipe.trim() || null };
    act(async () => { await api(`/api/meals/${f.dataset.day}`, { method: "PUT", body }); closeModal(); });
  }
});

document.addEventListener("change", (ev) => {
  if (ev.target.matches("[data-upload]") && ev.target.files.length) { uploadPhotos(ev.target.files); return; }
  if (ev.target.matches("[data-slide-upload]") && ev.target.files.length) { uploadSlides(ev.target.files); return; }
  if (ev.target.matches("[data-icon-upload]") && ev.target.files.length) { iconCropper(ev.target.files[0]); ev.target.value = ""; return; }
  if (ev.target.matches("[data-fx-miles]")) {
    fxSet(ev.target.dataset.fxMiles, "run", parseFloat(ev.target.value) || 0);
    return;
  }
  if (ev.target.matches("[data-side]")) {
    const sides = state.mealDraft.sides, id = ev.target.dataset.side;
    ev.target.checked ? sides.add(id) : sides.delete(id);
    return;
  }
  if (ev.target.matches("[data-ev-start]")) {
    const end = ev.target.form.querySelector("[data-ev-end]");
    end.value = String(Math.min(+ev.target.value + 60, 23 * 60 + 45));
    return;
  }
  if (ev.target.matches("[data-ev-end]")) return;
  if (ev.target.matches("[data-g]")) { state.groceryDraft[+ev.target.dataset.g].pick = ev.target.checked; updateGroceryCount(); return; }
  const key = ev.target.dataset.setting;
  if (key && ev.target.value) act(() => api("/api/settings", { method: "PUT", body: { [key]: ev.target.value } }));
});

// Live search: update only the results, so the text box keeps focus while typing.
document.addEventListener("input", (ev) => {
  const t = ev.target;
  if (t.matches("[data-recipe-search]")) { state.recipeQuery = t.value; $("#recipe-results").innerHTML = recipeResults(); }
  else if (t.matches("[data-meal-search]")) { state.mealDraft.q = t.value; $("#meal-pick-list").innerHTML = mealPickResults(); }
  else if (t.matches("[data-meal-custom]")) { state.mealDraft.custom = t.value; }
});

document.addEventListener("focusout", () => setTimeout(() => { if (renderPending && !$("#modal").innerHTML) render(); }, 0));

// ---------- kiosk-only behaviour ----------
function inNightWindow() {
  const s = state.settings;
  if (s.night_enabled !== "1" || !s.night_start || !s.night_end) return false;
  const now = new Date(), mins = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = s.night_start.split(":").map(Number), [eh, em] = s.night_end.split(":").map(Number);
  const a = sh * 60 + sm, b = eh * 60 + em;
  return a <= b ? mins >= a && mins < b : mins >= a || mins < b; // window may cross midnight
}

function updateNight() {
  if (!KIOSK) return;
  $("#night").hidden = !(inNightWindow() && Date.now() > state.nightWokenUntil);
}

let lastTouch = Date.now();
if (KIOSK) {
  document.body.classList.add("kiosk", "hide-cursor");
  // Show the mouse pointer while the mouse moves; hide it after 5 s still.
  let cursorTimer;
  document.addEventListener("pointermove", (ev) => {
    if (ev.pointerType !== "mouse") return;
    document.body.classList.remove("hide-cursor");
    clearTimeout(cursorTimer);
    cursorTimer = setTimeout(() => document.body.classList.add("hide-cursor"), 5000);
  });
  ["pointerdown", "keydown"].forEach((t) => document.addEventListener(t, () => { lastTouch = Date.now(); }, true));
  $("#night").addEventListener("pointerdown", () => { state.nightWokenUntil = Date.now() + 120000; updateNight(); });
  // Drift back to Home after 2 minutes without a touch.
  setInterval(() => {
    const cooking = state.tab === "meals" && state.recipeOpen;
    if (state.weatherOpen && Date.now() - lastTouch > 120000) closeModal();
    else if (!$("#modal").hidden && !state.wifiOpen && Date.now() - lastTouch > 180000) closeModal();   // a popup left open on the wall
    if (!cooking && Date.now() - lastTouch > 120000 && $("#modal").hidden) {
      const n = new Date(), thisMonth = new Date(n.getFullYear(), n.getMonth(), 1);
      if (state.tab !== "home" || state.calSelected || state.calMonth.getTime() !== thisMonth.getTime()) {
        state.tab = "home"; state.calSelected = null; state.calMonth = thisMonth; render();
      }
    }
  }, 10000);
  // Reload the page once a night (picks up code updates, clears any leaks).
  setInterval(() => { const n = new Date(); if (n.getHours() === 3 && n.getMinutes() === 30) location.reload(); }, 60000);
}

// ---------- whiteboard (More tab) ----------
// One shared drawing per household. The canvas element lives outside render()
// (it's moved into #wb-slot after each render) so syncing never wipes a stroke.
// Saved as a PNG a moment after drawing stops; other screens pick it up via rev.
const WB_W = 1600, WB_H = 900;
const WB_COLORS = ["#f3f6fb", "#f5c04a", "#f06595", "#5b9cf5", "#7ee0a5", "#ff7b7b"];
const wb = { canvas: null, ctx: null, v: null, color: WB_COLORS[0], erase: false, drawing: false, dirty: false, saveTimer: null, last: null };

function wbInit() {
  const c = document.createElement("canvas");
  c.width = WB_W; c.height = WB_H; c.className = "wb-canvas";
  wb.canvas = c; wb.ctx = c.getContext("2d");
  c.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    c.setPointerCapture(e.pointerId);
    wb.drawing = true; wb.last = wbPt(e); wbDot(wb.last);
  });
  c.addEventListener("pointermove", (e) => {
    if (!wb.drawing) return;
    for (const ce of (e.getCoalescedEvents?.() || [e])) { const p = wbPt(ce); wbLine(wb.last, p); wb.last = p; }
  });
  const end = () => {
    if (!wb.drawing) return;
    wb.drawing = false; wb.dirty = true;
    clearTimeout(wb.saveTimer); wb.saveTimer = setTimeout(wbSave, 1500);
  };
  c.addEventListener("pointerup", end);
  c.addEventListener("pointercancel", end);
}
function wbPt(e) {
  const r = wb.canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) * WB_W / r.width, y: (e.clientY - r.top) * WB_H / r.height };
}
function wbPen() {
  const x = wb.ctx;
  x.globalCompositeOperation = wb.erase ? "destination-out" : "source-over";
  x.strokeStyle = x.fillStyle = wb.color;
  x.lineWidth = wb.erase ? 40 : 6;
  x.lineCap = x.lineJoin = "round";
  return x;
}
function wbLine(a, b) { const x = wbPen(); x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.stroke(); }
function wbDot(p) { const x = wbPen(); x.beginPath(); x.arc(p.x, p.y, x.lineWidth / 2, 0, Math.PI * 2); x.fill(); }
async function wbSave() {
  if (wb.drawing) { wb.saveTimer = setTimeout(wbSave, 1500); return; }
  wb.dirty = false;                       // drawing again during the upload sets it back and saves again
  const blob = await new Promise((r) => wb.canvas.toBlob(r, "image/png"));
  const fd = new FormData();
  fd.append("file", blob, "whiteboard.png");
  try {
    const res = await fetch("/api/whiteboard", { method: "PUT", body: fd });
    if (!res.ok) throw new Error(res.status);
    wb.v = (await res.json()).v;
  } catch { wb.dirty = true; toast("Couldn't save the whiteboard"); }
}
async function loadWhiteboard() {
  try {
    const { v } = await api("/api/whiteboard");
    if (v === wb.v || wb.drawing || wb.dirty) return;   // never overwrite a drawing in progress
    wb.v = v;
    wb.ctx.globalCompositeOperation = "source-over";
    if (!v) { wb.ctx.clearRect(0, 0, WB_W, WB_H); return; }
    const img = new Image();
    img.onload = () => {
      if (wb.drawing || wb.dirty) return;
      wb.ctx.globalCompositeOperation = "source-over";
      wb.ctx.clearRect(0, 0, WB_W, WB_H);
      wb.ctx.drawImage(img, 0, 0, WB_W, WB_H);
    };
    img.src = `/whiteboard.png?v=${v}`;
  } catch {}
}
function whiteboardCard() {
  return `<section class="card">
    <div class="card-h"><h2>Whiteboard</h2></div>
    <div class="wb-tools">
      ${WB_COLORS.map((c) => `<button class="wb-color ${!wb.erase && wb.color === c ? "on" : ""}" style="background:${c}" data-action="wb-color" data-c="${c}" aria-label="Pen color"></button>`).join("")}
      <button class="btn ${wb.erase ? "on" : ""}" data-action="wb-erase">Eraser</button>
      <span class="spacer"></span>
      <button class="btn danger" data-action="wb-clear">${icon("trash")} Clear</button>
    </div>
    <div id="wb-slot" class="wb-slot"></div>
  </section>`;
}
wbInit();

// ---------- on-screen keyboard (wall screen, finger taps only) ----------
// The desktop's own keyboard gets hidden behind the fullscreen kiosk window,
// so the page draws its own. It only appears when a text box is tapped with a
// finger, so a mouse (or a phone, which has its own keyboard) never sees it.
const KB_ROWS = [
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
  ["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"],
  ["a", "s", "d", "f", "g", "h", "j", "k", "l", "'"],
  ["shift", "z", "x", "c", "v", "b", "n", "m", "-", "back"],
  ["hide", "sym", ",", "space", ".", "enter"],
];
const KB_SYM = [   // every other key on a US keyboard (Wi-Fi passwords!)
  ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"],
  ["!", "@", "#", "$", "%", "^", "&", "*", "(", ")"],
  ["~", "`", "_", "=", "+", "[", "]", "{", "}", '"'],
  ["\\", "|", ";", ":", "/", "?", "<", ">", "back"],
  ["hide", "abc", ",", "space", ".", "enter"],
];
const kb = { el: null, target: null, shift: false, sym: false, lastPointer: "mouse" };
const kbTypes = new Set(["text", "search", "url", "number", ""]);

function kbBuild() {
  kb.el = document.createElement("div");
  kb.el.id = "kb";
  kb.el.hidden = true;
  document.body.appendChild(kb.el);
  // pointerdown + preventDefault: pressing a key must not take focus away from the text box
  kb.el.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    const k = ev.target.closest("[data-k]");
    if (k) kbPress(k.dataset.k);
  });
}
function kbDraw() {
  const label = { shift: "⇧", back: "⌫", hide: "⌄", space: " ", enter: "Enter", sym: "#+=", abc: "ABC" };
  kb.el.innerHTML = (kb.sym ? KB_SYM : KB_ROWS).map((row) => `<div class="kb-row">${row.map((k) => {
    const txt = label[k] ?? (kb.shift ? k.toUpperCase() : k);
    return `<button class="kb-key kb-${k.length > 1 ? k : "ch"} ${k === "shift" && kb.shift ? "on" : ""}" data-k="${esc(k)}">${esc(txt)}</button>`;
  }).join("")}</div>`).join("");
}
function kbShow(input) {
  kb.target = input;
  kb.shift = !input.value;                                  // capitalize the first letter
  kb.sym = false;
  kbDraw();
  kb.el.hidden = false;
  document.body.classList.add("kb-open");
  setTimeout(() => input.scrollIntoView({ block: "center", behavior: "smooth" }), 50);
}
function kbHide() {
  if (!kb.el || kb.el.hidden) return;
  kb.el.hidden = true;
  kb.target = null;
  document.body.classList.remove("kb-open");
}
function kbPress(k) {
  const t = kb.target;
  if (!t) return;
  if (k === "hide") { t.blur(); kbHide(); return; }
  if (k === "shift") { kb.shift = !kb.shift; kbDraw(); return; }
  if (k === "sym" || k === "abc") { kb.sym = k === "sym"; kb.shift = false; kbDraw(); return; }
  if (k === "enter") {
    if (t.tagName === "TEXTAREA") k = "\n";
    else { const f = t.form; t.blur(); kbHide(); if (f) f.requestSubmit(); return; }
  }
  const s = t.selectionStart ?? t.value.length, e = t.selectionEnd ?? s;
  if (k === "back") {
    if (s === e && s > 0) t.setRangeText("", s - 1, s, "end"); else t.setRangeText("", s, e, "end");
  } else {
    const ch = k === "space" ? " " : (kb.shift ? k.toUpperCase() : k);
    t.setRangeText(ch, s, e, "end");
    if (kb.shift) { kb.shift = false; kbDraw(); }
  }
  t.dispatchEvent(new Event("input", { bubbles: true }));   // live search etc. see the change
}

if (KIOSK) {
  kbBuild();
  document.addEventListener("pointerdown", (ev) => { if (!kb.el.contains(ev.target)) kb.lastPointer = ev.pointerType; }, true);
  document.addEventListener("focusin", (ev) => {
    const t = ev.target;
    const typeable = t.tagName === "TEXTAREA" || (t.tagName === "INPUT" && kbTypes.has(t.getAttribute("type") || ""));
    if (typeable && kb.lastPointer === "touch") kbShow(t); else if (!typeable) kbHide();
  });
  document.addEventListener("focusout", () => setTimeout(() => {
    const a = document.activeElement;
    if (!a || (a.tagName !== "INPUT" && a.tagName !== "TEXTAREA")) kbHide();
  }, 100));
}

// ---------- slideshow (wall screen only) ----------
// After N minutes with no touch, cross-fade through the household's photos
// (shuffled). A tap anywhere goes back to Home. Night mode wins over it.
const show = { on: false, order: [], layer: 0, next: 0, aspect: {} };   // aspect: photo name -> width/height

function slideshowWanted() {
  const s = state.settings;
  return KIOSK && s.slideshow_enabled === "1" && state.slides.length > 0
    && Date.now() - lastTouch > (+s.slideshow_idle_min || 10) * 60000
    && $("#modal").hidden && $("#night").hidden
    && !(kb.el && !kb.el.hidden)
    && !(state.tab === "meals" && state.recipeOpen);     // don't cover a recipe someone is cooking from
}

// show.order = the photos still waiting in this loop (shuffled). Every photo is
// taken off it exactly once per loop, whether it's shown alone or beside others.
function newLoop() {
  show.order = state.slides.slice();
  for (let i = show.order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [show.order[i], show.order[j]] = [show.order[j], show.order[i]]; }
}
function popSlide() {
  if (!show.order.length) newLoop();
  return show.order.pop();
}
const loadImg = (name) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.onerror = () => res(null); i.src = `/slides/${name}`; });

// One photo, or (with "Fill the screen" on) 2-3 tall photos side by side.
// Only fades in once every photo is fully loaded.
async function nextSlide() {
  if (show.busy) return;
  show.busy = true;
  try {
    const collage = state.settings.slideshow_collage === "1";
    const first = popSlide();
    if (!state.slides.includes(first)) return;            // deleted meanwhile; try again next tick
    const img = await loadImg(first);
    if (!img || !show.on) return;
    const pics = [{ img, name: first, a: img.naturalWidth / img.naturalHeight }];
    if (collage && pics[0].a < 1.1) {                     // tall or square: put more photos beside it
      const screen = innerWidth / innerHeight, tried = new Set([first]);
      let sum = pics[0].a;
      // Partners come only from photos still waiting in this loop (no repeats):
      // a tall one if possible, else one wide one so a lone tall photo still fills
      // the screen. Loop used up? Borrow from the start of the next loop.
      const pick = (tall) => show.order.slice().reverse()
        .find((n) => !tried.has(n) && show.aspect[n] > 0 && (!tall || show.aspect[n] < 1.1));
      while (pics.length < 3 && sum < screen * 0.8) {
        if (!show.order.length && pics.length === 1 && state.slides.length > 1) newLoop();
        const n = pick(true) || (pics.length === 1 ? pick(false) : null);
        if (!n) break;
        tried.add(n);
        const im = await loadImg(n);
        if (!im) continue;
        const i = show.order.indexOf(n);
        if (i >= 0) show.order.splice(i, 1);              // shown now, so not again this round
        const a = im.naturalWidth / im.naturalHeight;
        pics.push({ img: im, name: n, a }); sum += a;
        if (a >= 1.1) break;                              // a wide partner fills the rest
      }
    }
    if (!show.on) return;
    const layers = document.querySelectorAll("#slideshow .slide");
    show.layer ^= 1;
    const el = layers[show.layer];
    if (pics.length > 1)
      el.innerHTML = `<div class="collage">${pics.map((p) => `<img src="${p.img.src}" style="--a:${p.a.toFixed(3)}" alt="">`).join("")}</div>`;
    else if (collage && pics[0].a >= 1.1)                 // wide photo fills the whole screen
      el.innerHTML = `<img class="cover" src="${img.src}" alt="">`;
    else
      el.innerHTML = `<div class="slide-bg" style="background-image:url('/slides/${first}?thumb=1')"></div><img src="${img.src}" alt="">`;
    el.classList.add("on");
    layers[show.layer ^ 1].classList.remove("on");
  } finally { show.busy = false; }
}

function slideInfo() {
  const now = new Date();
  $("#slide-clock").textContent = fmtTime(now);
  const w = state.weather, wEl = $("#slide-wx");
  const wHtml = state.settings.slideshow_weather === "1" && w
    ? `${wxIcon(wx(w.current.code, w.current.is_day).kind)} ${w.current.temp}° <span>· ${esc(wx(w.current.code, w.current.is_day).label)} · H ${w.daily[0].hi}° L ${w.daily[0].lo}°${w.daily[0].precip >= 20 ? ` · ${w.daily[0].precip}% rain` : ""}</span>`
    : "";
  if (wEl.dataset.v !== wHtml) { wEl.innerHTML = wHtml; wEl.dataset.v = wHtml; }   // only touch the DOM when it changes
  const soon = state.events.find((e) => !e.all_day && evEnd(e) > now && evStart(e) - now < 24 * 3600000);
  $("#slide-next").innerHTML = soon
    ? `<i style="background:${esc(soon.color)}"></i>${esc(soon.title)} · ${esc(dayLabel(evStart(soon)))} ${esc(fmtShortTime(evStart(soon)))}`
    : "";
}

function stopSlideshow() {
  show.on = false;
  $("#slideshow").hidden = true;
  document.documentElement.classList.remove("slideshow-on");
  document.querySelectorAll("#slideshow .slide").forEach((l) => { l.classList.remove("on"); l.innerHTML = ""; });
}

function startSlideshow() {                               // idle timer, or the "Start now" button
  if (show.on || !state.slides.length) return;
  show.on = true; show.order = []; show.next = 0;
  state.tab = "home"; state.recipeOpen = null; render(); // so a tap lands on Home
  $("#slideshow").hidden = false;
  document.documentElement.classList.add("slideshow-on");  // hides the page's scrollbar
  tickSlideshow();                                        // first photo right away
}

function tickSlideshow() {                                // called every second
  if (!KIOSK) return;
  if (!show.on && slideshowWanted()) startSlideshow();
  if (!show.on) return;
  if (!$("#night").hidden || state.settings.slideshow_enabled !== "1" || !state.slides.length) { stopSlideshow(); return; }
  slideInfo();
  if (Date.now() >= show.next) { show.next = Date.now() + (+state.settings.slideshow_secs || 8) * 1000; nextSlide(); }
}

$("#slideshow").addEventListener("click", (ev) => { ev.stopPropagation(); stopSlideshow(); });

// ---------- start ----------
document.querySelectorAll(".tabs button").forEach((b) => {
  const t = b.dataset.tab;
  const label = t === "settings" ? "More" : t[0].toUpperCase() + t.slice(1); // last tab = less-used stuff
  b.innerHTML = `${icon(t === "settings" ? "more" : t)}<span>${label}</span>`;
});

(async function start() {
  // Deep links: /#calendar, /#meals/recipes, /#recipe/<id>, /#pick/<YYYY-MM-DD>, /#grocery
  const [h, arg] = decodeURIComponent(location.hash.slice(1)).split("/");
  if (VIEWS[h]) state.tab = h;
  if (h === "more") { state.tab = "settings"; state.morePage = arg || null; }
  if (h === "meals" && arg === "recipes") state.mealsMode = "recipes";
  if (h === "recipe") { state.tab = "meals"; state.mealsMode = "recipes"; state.recipeOpen = arg; }
  renderClock();
  setInterval(() => { renderClock(); updateNight(); tickSlideshow(); }, 1000);
  render();
  await Promise.all([pollRev(), loadWeather(), loadEvents()]);
  render();
  if (h === "pick" && arg) mealEditor(arg);
  if (h === "grocery") groceryBuilder();
  if (h === "weather") weatherFull();
  if (h === "wifi" && KIOSK) { state.wifi = await api("/api/wifi").catch(() => ({})); if (state.wifi.available) wifiSetup(false); }
  setInterval(pollRev, 4000);
  if (KIOSK) { setTimeout(checkWifi, 20000); setInterval(checkWifi, 30000); }
  setInterval(async () => { await loadWeather(); render(); }, 10 * 60 * 1000);
  setInterval(async () => { await Promise.all([loadEvents(), loadMonth()]); render(); }, 60 * 1000);
  // At midnight "today" changes — redraw everything.
  let lastDay = isoDay(new Date());
  setInterval(() => { const d = isoDay(new Date()); if (d !== lastDay) { lastDay = d; loadMeals().then(render); } }, 30000);
})();
