import { APP_NAME, SUPABASE_URL, SUPABASE_KEY } from "./config.js";
import { loadPlaces, places, gems, byId, placeName, continentOf, colourOf, CONTINENTS, regionWord, openCountry, loaded, whereIs, km } from "./places.js";
import { Globe } from "./globe.js";
import { DemoStore } from "./store-demo.js";
import { CloudStore } from "./store-cloud.js";
import { stamp, gemArt, icon } from "./art.js";
import { h, toast, action, date, dates, shrink } from "./ui.js";

const $ = (id) => document.getElementById(id);
const panel = $("panel"), tabs = $("tabs"), viewing = $("viewing");
const store = SUPABASE_URL && SUPABASE_KEY ? new CloudStore() : new DemoStore();
const wide = matchMedia("(min-width: 860px)");
const TABS = { globe: "Globe", gems: "Gems", trips: "Trips", friends: "Friends", passport: "Passport" };
const HOME = { tab: "globe", person: null, picked: null, news: null, composing: null, dropping: null };

let data = null;           // everything the signed-in person can see
let ui = { ...HOME };      // what's on screen
let auth = "in";           // which signed-out form is showing
let globe, watch = null, hunt = null, lastSpot = "", here = null;

/* Reading the data ------------------------------------------------------ */

const owned = new Map();
function unlocks(userId) {
  if (!owned.has(userId)) {
    const sets = { country: new Map(), region: new Map(), city: new Map() };
    data.unlocks.forEach((u) => { if (u.userId === userId) sets[u.kind].set(u.ref, u); });
    owned.set(userId, sets);
  }
  return owned.get(userId);
}
const mine = () => unlocks(data.me.id);
const has = (kind, ref, id = data.me.id) => unlocks(id)[kind].get(ref);
const who = (id) => (id === data.me.id ? data.me : data.people[id] ?? { name: "Someone", handle: "" });
const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const tally = (id) => {
  const u = unlocks(id), n = { countries: u.country.size, states: u.region.size, cities: u.city.size, gems: data.gemCounts[id] ?? 0 };
  return { ...n, total: n.countries + n.states + n.cities + n.gems };
};

// Built-in gems and the ones friends left, in one shape. A friend's gem stays
// vague (about 1 km) until you've found it.
function allGems() {
  const found = new Map(data.finds.map((f) => [f.gem, f.at]));
  return [
    ...gems.map((g) => ({ ...g, found: found.has(g.id) })),
    ...data.drops.map((g) => ({ ...g, story: g.note, r: 150, by: g.userId, mine: g.userId === data.me.id, vague: !g.found && g.userId !== data.me.id })),
  ];
}
const gemById = (id) => allGems().find((g) => g.id === id);
const open = (g) => g.found || g.mine;

async function pull() { data = await store.load(); owned.clear(); }
async function refresh() {
  await pull();
  if (ui.person && !data.friends.includes(ui.person)) ui.person = null;
  render();
}
function show(changes) { Object.assign(ui, changes); render(); }

function paint() {
  viewing.hidden = !data || !ui.person;
  if (!data) return globe.set({ countries: new Map(), regions: new Set(), cities: [], gems: [] });
  const id = ui.person ?? data.me.id, u = unlocks(id);
  globe.set({ countries: u.country, regions: new Set(u.region.keys()), cities: [...u.city.values()].filter((c) => c.lat !== null), gems: allGems().map((g) => ({ ...g, found: open(g) })) });
  globe.select(ui.picked);
  if (ui.person) viewing.replaceChildren(h("span", {}, `${who(ui.person).name}'s globe`),
    h("button", { type: "button", onclick: () => show({ person: null, picked: null }) }, "Back to mine"));
}

/* Location -------------------------------------------------------------- */

const geoProblem = (e) => (e.code === 1
  ? "Location is blocked for this app. Allow it in your settings, then try again."
  : "Your location couldn't be found. Move somewhere with a clearer signal and try again.");
const locate = () => new Promise((ok, no) => {
  if (!navigator.geolocation) return no(new Error("This browser can't share your location. You can still add places by hand."));
  navigator.geolocation.getCurrentPosition(ok, (e) => no(new Error(geoProblem(e))), { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
});

let checking = false;
async function arrive({ coords }, quiet) {
  if (checking) return;
  checking = true;
  try {
    const { latitude: lat, longitude: lng, accuracy } = coords;
    here = { lat, lng, accuracy };
    if (accuracy > 10000) {
      if (quiet) return;
      throw new Error("Your location is too rough to tell which city you're in. Turn on precise location and try again.");
    }
    const spot = await whereIs(lng, lat);
    if (!spot) {
      if (quiet) return;
      throw new Error("You seem to be at sea. Check in once you're on land.");
    }
    const { country, region, city } = spot;
    const key = `${country} ${region?.ref} ${city?.ref}`;
    const rows = [
      { kind: "country", ref: country, name: placeName(country) },
      region && { kind: "region", ref: region.ref, name: region.name },
      city && { kind: "city", ref: city.ref, name: city.name, lng: city.lng, lat: city.lat },
    ].filter(Boolean).map((r) => ({ ...r, country, source: "location" }));
    const save = rows.filter((r) => has(r.kind, r.ref)?.source !== "location");
    const fresh = rows.filter((r) => !has(r.kind, r.ref));
    if (save.length) await store.unlock(save);
    const found = await searchGems(lng, lat, accuracy);
    if (quiet && key === lastSpot && !found.length) return;
    lastSpot = key;
    if (save.length || found.length) await pull();
    if (fresh.length || found.length) return celebrate(country, fresh, found);
    if (quiet) return;
    const last = rows.at(-1);
    show({ tab: "globe", person: null, news: null, picked: last });
    aim(last);
    toast(`You're in ${last.name}. It's already on your globe.`);
  } finally { checking = false; }
}

// Opens every hidden gem within reach of this spot.
async function searchGems(lng, lat, accuracy) {
  const got = [];
  if (accuracy > 200) return got;
  for (const g of allGems()) {
    if (open(g)) continue;
    const d = km([lng, lat], [g.lng, g.lat]) * 1000;
    if (g.by) { if (d < 1200 && await store.openDrop(g.id, lng, lat)) got.push(g.id); }
    else if (d <= g.r) { await store.findGem(g.id); got.push(g.id); }
  }
  return got;
}

const busy = () => ui.composing || ui.dropping;
function celebrate(country, rows, found) {
  const names = [...found.map((id) => gemById(id)?.name), ...rows.map((r) => r.name).reverse()].filter(Boolean);
  if (busy()) { paint(); return toast(`${names[0]} unlocked.`); }
  stopHunt();
  show({ tab: "globe", person: null, picked: null, news: { country, rows, found } });
  const top = rows[0];
  if (top?.kind === "country") globe.toCountry(country);
  else if (top?.kind === "region") globe.toRegion(country, top.ref);
  else if (found.length) { const g = gemById(found[0]); globe.toPoint(g.lng, g.lat, 3); }
  else if (top) globe.toPoint(top.lng, top.lat, 60);
  if (top && top.kind !== "city") globe.flood({ kind: top.kind, country, ref: top.ref });
  try { navigator.vibrate?.(30); } catch { /* not on this phone */ }
}

function setTracking(on) {
  if (watch !== null) { navigator.geolocation.clearWatch(watch); watch = null; }
  if (on && navigator.geolocation) {
    watch = navigator.geolocation.watchPosition(
      (p) => data && arrive(p, true).catch((e) => toast(e.message, true)),
      (e) => { if (e.code === 1) { setTracking(false); render(true); toast(geoProblem(e), true); } },
      { enableHighAccuracy: true, maximumAge: 30000 });
  }
  try { localStorage.setItem("gone-abroad-tracking", watch !== null ? "on" : "off"); } catch { /* only a convenience */ }
}

function stopHunt() { if (hunt !== null) navigator.geolocation.clearWatch(hunt); hunt = null; }
function startHunt() {
  if (hunt !== null || !navigator.geolocation) return;
  hunt = navigator.geolocation.watchPosition((p) => {
    here = { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy };
    if (ui.picked?.kind !== "gem") return;
    const g = gemById(ui.picked.gem);
    const old = panel.querySelector(".hunt");
    if (g && old) old.replaceWith(huntMeter(g));
    if (g && !open(g) && km([here.lng, here.lat], [g.lng, g.lat]) < (g.vague ? 1.2 : g.r / 1000)) arrive(p, true).catch(() => {});
  }, (e) => {
    // GPS drops out for a moment all the time. Only stop if permission is gone.
    if (e.code === 1) { stopHunt(); render(true); toast(geoProblem(e), true); }
  }, { enableHighAccuracy: true, maximumAge: 5000 });
  render(true);
}

/* Moving around --------------------------------------------------------- */

function aim(p) {
  if (p.kind === "country") globe.toCountry(p.country);
  if (p.kind === "region") globe.toRegion(p.country, p.ref);
  if (p.kind === "city") { const c = loaded(p.country)?.byRef.get(p.ref) ?? has("city", p.ref); if (c) globe.toPoint(c.lng, c.lat, 60); }
  if (p.kind === "gem") { const g = gemById(p.gem); if (g) globe.toPoint(g.lng, g.lat, 6); }
}
async function go(picked, move = true) {
  if (ui.picked?.gem !== picked.gem) stopHunt();
  show({ tab: "globe", picked, news: null });
  if (move) aim(picked);
  if (loaded(picked.country)) return;
  try { await openCountry(picked.country); }
  catch (e) { return toast(e.message, true); }
  if (ui.picked === picked) { render(); if (move && picked.kind !== "country") aim(picked); }
}

/* Pieces ---------------------------------------------------------------- */

const face = (id) => {
  const p = who(id), colours = Object.values(CONTINENTS), n = [...p.handle].reduce((a, c) => a * 3 + c.charCodeAt(0), 0);
  return h("span", { class: "face", "aria-hidden": "true", style: `--c:${colours[n % colours.length]}` }, [...p.name][0]?.toUpperCase() ?? "?");
};
const field = (label, input, hint) => h("label", { class: "field" }, h("span", {}, label), input, hint && h("small", {}, hint));
const countryOptions = (chosen) => [h("option", { value: "" }, "Choose a country"), ...places.map((p) => h("option", { value: p.id, selected: p.id === chosen }, p.name))];
const counters = (t) => h("dl", { class: "counters" }, [[t.countries, "country", "countries"], [t.states, "state", "states"], [t.cities, "city", "cities"], [t.gems, "gem", "gems"]]
  .map(([n, one, many]) => h("div", {}, h("dt", {}, n === 1 ? one : many), h("dd", {}, String(n)))));
const plain = (text) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// A long list with a search box. Rows open a place; the button adds it by hand.
function finder(kind, country, all, placeholder) {
  const list = h("ul", { class: "rows" });
  const draw = (q = "") => {
    const hit = all.filter((x) => plain(x.name).includes(plain(q)));
    const got = hit.filter((x) => has(kind, x.ref)), rest = hit.filter((x) => !has(kind, x.ref));
    list.replaceChildren(...[...got, ...rest].slice(0, 40).map((x) => {
      const u = has(kind, x.ref);
      return h("li", {}, h("button", { type: "button", class: "open", onclick: () => go({ kind, country, ref: x.ref }) },
          h("i", { class: u ? "dot" : "dot locked", style: `--c:${colourOf(country)}` }), x.name),
        u ? h("small", {}, u.source === "manual" ? "by hand" : date(u.at)) : h("button", { type: "button", "aria-label": `Add ${x.name}`, onclick: addByHand(kind, country, x) }, "Add"));
    }), hit.length > 40 && h("li", {}, h("small", {}, `${hit.length - 40} more. Type a name to find one.`)), !hit.length && h("li", {}, h("small", {}, "Nothing by that name.")));
  };
  draw();
  return [all.length > 8 && h("input", { type: "search", placeholder, "aria-label": placeholder, autocomplete: "off", oninput: (e) => draw(e.target.value) }), list];
}

// Adding a city also adds its state and country.
const addByHand = (kind, country, item) => action(async () => {
  const region = kind === "city" && item.region ? loaded(country)?.byRef.get(item.region) : null;
  const rows = [
    { kind: "country", ref: country, name: placeName(country) },
    region && { kind: "region", ref: region.ref, name: region.name },
    kind !== "country" && { kind, ref: item.ref, name: item.name, lng: kind === "city" ? item.lng : null, lat: kind === "city" ? item.lat : null },
  ].filter(Boolean).filter((r) => !has(r.kind, r.ref)).map((r) => ({ ...r, country, source: "manual" }));
  await store.unlock(rows);
  await pull();
  celebrate(country, rows, []);
});

const removePlace = (p, name) => action(async () => {
  const u = mine(), rows = [{ kind: p.kind, ref: p.kind === "country" ? p.country : p.ref }];
  if (p.kind === "country") for (const kind of ["region", "city"]) u[kind].forEach((x) => { if (x.country === p.country) rows.push({ kind, ref: x.ref }); });
  if (p.kind === "region") u.city.forEach((x) => { if (loaded(p.country)?.byRef.get(x.ref)?.region === p.ref) rows.push({ kind: "city", ref: x.ref }); });
  if (!confirm(rows.length > 1 ? `Remove ${name} and ${count(rows.length - 1, "place")} inside it?` : `Remove ${name} from your globe?`)) return;
  await store.lock(rows); lastSpot = ""; await refresh(); toast(`${name} removed.`);
});

/* Globe tab ------------------------------------------------------------- */

function globeScreen() {
  if (ui.news) return newsCard(ui.news);
  if (ui.picked) return ui.picked.kind === "gem" ? gemCard(gemById(ui.picked.gem)) : placeCard(ui.picked);
  if (ui.person) {
    const theirs = unlocks(ui.person), both = [...theirs.country.keys()].filter((c) => has("country", c)).length;
    return [counters(tally(ui.person)), h("p", {}, both ? `You've both been to ${count(both, "country", "countries")}.` : "No countries in common yet.")];
  }
  const t = tally(data.me.id);
  return [
    t.total ? counters(t) : h("div", {}, h("h1", {}, "Your globe is waiting"), h("p", {}, "Check in where you are to color in your first country, state and city.")),
    h("button", { class: "main wide", type: "button", onclick: action(async () => arrive(await locate(), false)) }, "Check in here"),
    h("label", { class: "switch" }, h("span", {}, h("b", {}, "Unlock as I travel"), h("small", {}, "While the app is open")),
      h("input", { type: "checkbox", role: "switch", checked: watch !== null, onchange: (e) => setTracking(e.currentTarget.checked) })),
  ];
}

function newsCard({ country, rows, found }) {
  const gem = found.length ? gemById(found[0]) : null;
  // "Kyoto" the prefecture and Kyoto the city read as one place.
  rows = rows.filter((r, i) => !rows.slice(i + 1).some((x) => plain(x.name) === plain(r.name)));
  const best = rows[0], u = best && has(best.kind, best.ref);
  const rest = rows.slice(1);
  return [
    gem ? h("div", { class: "reveal" }, gemArt(true, 84), h("div", {}, h("h1", {}, gem.name), h("p", {}, gem.story), gem.by && h("small", {}, `Left by ${who(gem.by).name}`)))
      : h("div", { class: "reveal" }, stamp(country, best.name, u ?? best, "slam"), h("div", {}, h("h1", {}, `${best.name} unlocked`),
          rest.length > 0 && h("p", {}, `Along with ${rest.map((r) => r.name).join(" and ")}.`))),
    gem && rows.length > 0 && h("p", {}, `Also unlocked: ${rows.map((r) => r.name).join(", ")}.`),
    found.length > 1 && h("p", {}, `And ${count(found.length - 1, "more gem")} nearby.`),
    h("div", { class: "row" },
      h("button", { class: "main", type: "button", onclick: () => show({ tab: "trips", news: null, composing: { place: country, spot: rows.at(-1)?.kind === "city" ? rows.at(-1).name : gem?.city ?? "" } }) }, "Write about it"),
      h("button", { type: "button", onclick: () => show({ news: null }) }, "Done")),
  ];
}

const back = (label, fn) => h("button", { class: "quiet back", type: "button", onclick: fn }, label);
const upTo = (country) => back(placeName(country), () => go({ kind: "country", country }));

function placeCard(p) {
  const inner = loaded(p.country), item = p.kind === "country" ? { name: placeName(p.country), ref: p.country } : inner?.byRef.get(p.ref) ?? has(p.kind, p.ref);
  if (!item) return [h("p", {}, "Loading…")];
  const u = has(p.kind, item.ref), word = regionWord(p.country), regions = inner?.regions ?? [];
  const friends = data.friends.filter((f) => has(p.kind, item.ref, f));
  const parent = p.kind === "city" && regions.find((r) => r.ref === item.region);
  const cities = (inner?.cities ?? []).filter((c) => p.kind === "country" || c.region === p.ref);
  const near = p.kind === "country" ? allGems().filter((g) => g.country === p.country)
    : p.kind === "city" ? allGems().filter((g) => km([g.lng, g.lat], [item.lng, item.lat]) < 25) : [];
  const listing = p.kind === "city" ? null
    : p.kind === "region" || !regions.length ? [h("h2", {}, "Cities"), finder("city", p.country, cities, "Find a city")]
    : [h("h2", {}, `${word[0].toUpperCase()}${word.slice(1)}s`, h("small", {}, `${regions.filter((r) => has("region", r.ref)).length} of ${regions.length}`)),
      finder("region", p.country, regions, `Find a ${word}`)];
  return [
    h("div", { class: "crumbs" }, p.kind === "country" ? back("Close", () => show({ picked: null }))
      : parent ? back(parent.name, () => go({ kind: "region", country: p.country, ref: parent.ref })) : upTo(p.country)),
    h("div", { class: "title" }, h("div", {}, h("h1", {}, item.name),
      h("p", {}, u ? (u.source === "manual" ? "You added this by hand." : `You checked in on ${date(u.at)}.`)
        : p.kind === "country" ? `Not unlocked yet. ${continentOf(p.country)}.` : `Not unlocked yet. ${placeName(p.country)}.`)),
      u && stamp(p.country, item.name, u)),
    friends.length > 0 && h("p", {}, `Been here: ${friends.map((f) => who(f).name).join(", ")}`),
    h("div", { class: "row" },
      !u && h("button", { class: "main", type: "button", onclick: addByHand(p.kind, p.country, item) }, "I've been here"),
      u && h("button", { class: "main", type: "button", onclick: () => show({ tab: "trips", composing: { place: p.country, spot: p.kind === "country" ? "" : item.name } }) }, "Write about a trip"),
      u && h("button", { type: "button", onclick: removePlace(p, item.name) }, "Remove")),
    near.length > 0 && h("details", { class: "city" }, h("summary", {}, h("b", {}, "Hidden gems"), h("small", {}, `${near.filter(open).length} of ${near.length} found`)), near.map(gemRow)),
    inner ? listing : h("p", {}, "Loading places…"),
  ];
}

/* Gems ------------------------------------------------------------------ */

const gemRow = (g) => h("button", { class: "gem", type: "button", onclick: () => go({ kind: "gem", gem: g.id, country: g.country }) },
  gemArt(open(g)), h("span", {}, h("b", {}, open(g) ? g.name : g.clue),
    h("small", {}, g.mine ? `Left by you in ${g.city}` : g.by ? `${g.city}, left by ${who(g.by).name}` : g.city)));

const WINDS = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
function heading(from, to) {
  const r = Math.PI / 180, dl = (to.lng - from.lng) * r, a = from.lat * r, b = to.lat * r;
  return (Math.atan2(Math.sin(dl) * Math.cos(b), Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(dl)) / r + 360) % 360;
}
const MILES = ["US", "GB", "LR", "MM"].includes(new Intl.Locale(navigator.language || "en-US").maximize().region);
const far = (d) => (MILES ? (d < 0.3 ? `${Math.max(100, Math.round(d * 32.81) * 100)} ft` : d < 16 ? `${(d / 1.609).toFixed(1)} mi` : `${Math.round(d / 1.609).toLocaleString()} mi`)
  : d < 1 ? `${Math.max(50, Math.round(d * 20) * 50)} m` : d < 10 ? `${d.toFixed(1)} km` : `${Math.round(d).toLocaleString()} km`);

function huntMeter(g) {
  if (hunt === null) return h("div", { class: "hunt" }, h("button", { class: "main wide", type: "button", onclick: startHunt }, "Start hunting"));
  if (!here) return h("div", { class: "hunt" }, h("p", {}, "Finding you…"));
  const d = km([here.lng, here.lat], [g.lng, g.lat]), close = g.vague ? 1 : 0.3;
  const heat = Math.max(0, Math.min(1, 1 - Math.log10(Math.max(d, 0.1) / 0.1) / 3));
  const feel = d < close ? "Burning hot" : d < 1.5 ? "Hot" : d < 5 ? "Warm" : d < 30 ? "Cool" : "Cold";
  const deg = heading(here, g);
  return h("div", { class: "hunt", style: `--heat:${Math.round(heat * 100)}%` },
    h("div", { class: "needle", "aria-hidden": "true", style: `--deg:${deg}deg` }),
    h("div", {}, h("h2", {}, feel), h("p", {}, d < close ? "You're close. Put the phone down a little and look for the clue." : `${far(d)} away. Head ${WINDS[Math.round(deg / 45) % 8]}.`)));
}

function gemCard(g) {
  if (!g) return [h("p", {}, "That gem is gone."), h("button", { type: "button", onclick: () => show({ picked: null }) }, "Close")];
  const done = open(g);
  return [
    h("div", { class: "crumbs" }, back("Close", () => { stopHunt(); show({ picked: null, tab: "gems" }); })),
    h("div", { class: "reveal" }, gemArt(done, 72), h("div", {}, h("h1", {}, done ? g.name : `A secret in ${g.city}`),
      h("p", {}, done ? g.story || g.clue : g.clue), g.by && !g.mine && h("small", {}, `Left by ${who(g.by).name}`))),
    !done && huntMeter(g),
    !done && h("p", { class: "note" }, g.vague ? "The map marks the area, not the spot. Get within about 500 feet (150 m) and it opens." : "It opens by itself when you get there."),
    g.mine && h("button", { type: "button", onclick: action(async () => {
      if (!confirm(`Delete "${g.name}"? Your friends won't be able to find it any more.`)) return;
      await store.deleteDrop(g.id); ui.picked = null; ui.tab = "gems"; await refresh(); toast("Gem deleted.");
    }) }, "Delete this gem"),
  ];
}

function gemsScreen() {
  if (ui.dropping) return dropScreen();
  const all = allGems(), mineOrFriends = all.filter((g) => g.by), got = all.filter((g) => !g.by && g.found);
  const cities = new Map();
  all.filter((g) => !g.by && !g.found).forEach((g) => { if (!cities.has(g.city)) cities.set(g.city, []); cities.get(g.city).push(g); });
  const order = [...cities.entries()].map(([city, list]) => ({ city, list, d: here ? km([here.lng, here.lat], [list[0].lng, list[0].lat]) : 0 }))
    .sort((a, b) => a.d - b.d || a.city.localeCompare(b.city));
  return [
    h("div", { class: "head" }, h("h1", {}, "Hidden gems"), h("button", { class: "main", type: "button", onclick: action(async () => {
      const { coords } = await locate();
      if (coords.accuracy > 100) throw new Error("Your location isn't exact enough to leave a gem here. Turn on precise location, or step outside and try again.");
      const spot = await whereIs(coords.longitude, coords.latitude);
      if (!spot) throw new Error("You seem to be at sea. Leave a gem once you're on land.");
      here = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy };
      show({ dropping: { lat: coords.latitude, lng: coords.longitude, country: spot.country, city: spot.city?.name ?? spot.region?.name ?? placeName(spot.country) } });
    }) }, "Leave one here")),
    h("p", {}, "You get a clue and a direction. Go there and the secret opens."),
    mineOrFriends.length > 0 && [h("h2", {}, "From you and your friends"), mineOrFriends.map(gemRow)],
    got.length > 0 && [h("h2", {}, "Found", h("small", {}, `${got.length} of ${gems.length}`)), got.map(gemRow)],
    h("h2", {}, here ? "Nearest cities first" : "By city", !here && h("button", { class: "quiet", type: "button", onclick: action(async () => {
      const { coords } = await locate(); here = { lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }; render();
    }) }, "Sort by distance")),
    order.map(({ city, list, d }) => h("details", { class: "city" }, h("summary", {}, h("b", {}, city), h("small", {}, `${count(list.length, "gem")}${here ? `, ${far(d)}` : ""}`)), list.map(gemRow))),
  ];
}

function dropScreen() {
  const { city, country, lat, lng } = ui.dropping;
  return [
    h("h1", {}, "Leave a gem"),
    h("p", {}, `Right where you're standing, in ${city}. Friends see only the clue until they get here.`),
    h("form", { onsubmit: action(async (f) => {
      await store.dropGem({ country, city, lat, lng, name: f.name.trim(), clue: f.clue.trim(), note: f.note.trim() });
      ui.dropping = null; await refresh(); toast("Gem left. Friends can start looking.");
    }) },
    field("Clue", h("input", { name: "clue", required: true, maxlength: 200, pattern: ".*\\S.*", autocomplete: "off" }), "Give them a reason to look, not the answer."),
    field("What it is", h("input", { name: "name", required: true, maxlength: 80, pattern: ".*\\S.*", autocomplete: "off" }), "Hidden until they find it."),
    field("Secret note", h("textarea", { name: "note", rows: 3, maxlength: 500 })),
    h("p", { class: "warn" }, "Anyone who finds it learns this exact spot. Don't leave one at home, or somewhere private or unsafe."),
    h("div", { class: "row" }, h("button", { class: "main", type: "submit" }, "Leave gem"), h("button", { type: "button", onclick: () => show({ dropping: null }) }, "Cancel"))),
  ];
}

/* Trips ----------------------------------------------------------------- */

function composeScreen() {
  return [
    h("h1", {}, "New trip"),
    h("form", { onsubmit: action(async (f) => {
      if (f.from && f.to && f.to < f.from) throw new Error("The trip ends before it starts. Check the dates.");
      const photo = f.photo?.size ? await shrink(f.photo, store.demo ? 900 : 1600) : null;
      await store.addPost({ title: f.title.trim(), body: f.body.trim(), place: f.place, spot: f.spot.trim() || null, from: f.from || null, to: f.to || null, photo });
      ui.composing = null; await refresh(); toast("Trip posted.");
    }) },
    field("Title", h("input", { name: "title", required: true, maxlength: 80, pattern: ".*\\S.*", autocomplete: "off" })),
    field("Country", h("select", { name: "place", required: true }, countryOptions(ui.composing.place))),
    field("City or area", h("input", { name: "spot", maxlength: 80, value: ui.composing.spot ?? "", autocomplete: "off" })),
    h("div", { class: "pair" }, field("From", h("input", { type: "date", name: "from" })), field("To", h("input", { type: "date", name: "to" }))),
    field("What happened", h("textarea", { name: "body", rows: 5, maxlength: 2000 })),
    field("Photo", h("input", { type: "file", name: "photo", accept: "image/*" }), "Hidden location data is removed from the photo."),
    h("div", { class: "row" }, h("button", { class: "main", type: "submit" }, "Post trip"), h("button", { type: "button", onclick: () => show({ composing: null }) }, "Cancel")),
    h("p", { class: "note" }, "Only your friends can see your trips.")),
  ];
}

function tripsScreen() {
  if (ui.composing) return composeScreen();
  return [
    h("div", { class: "head" }, h("h1", {}, "Trips"), h("button", { class: "main", type: "button", onclick: () => show({ composing: { place: "" } }) }, "New trip")),
    data.posts.length ? data.posts.map(postCard) : h("p", {}, "No trips yet. Post your first one, or add friends to see theirs."),
  ];
}

function postCard(p) {
  const me = data.me.id, liked = p.likes.includes(me), place = placeName(p.place);
  return h("article", { class: "post", style: `--c:${colourOf(p.place)}` },
    p.photo ? h("img", { src: p.photo, alt: `Photo from ${p.title}`, loading: "lazy" })
      : h("div", { class: "cover" }, stamp(p.place, p.spot || place, { source: "location", at: p.to || p.from || p.at })),
    h("div", { class: "post-in" },
      h("header", {}, face(p.userId), h("div", {}, h("b", {}, who(p.userId).name), h("small", {}, dates(p.from, p.to) || date(p.at)))),
      h("h2", {}, p.title),
      h("button", { class: "place", type: "button", onclick: () => { ui.person = null; go({ kind: "country", country: p.place }); } }, p.spot ? `${p.spot}, ${place}` : place),
      p.body && h("p", { class: "body" }, p.body),
      h("div", { class: "row" },
        h("button", { type: "button", "aria-pressed": String(liked), onclick: action(async () => { await store.setLike(p, !liked); await refresh(); }) }, `${liked ? "Liked" : "Like"}${p.likes.length ? ` (${p.likes.length})` : ""}`),
        p.userId === me && h("button", { class: "quiet", type: "button", onclick: action(async () => {
          if (!confirm(`Delete "${p.title}"? This can't be undone.`)) return;
          await store.deletePost(p); await refresh(); toast("Trip deleted.");
        }) }, "Delete")),
      p.comments.length > 0 && h("ul", { class: "comments" }, p.comments.map((c) => h("li", {}, h("b", {}, who(c.userId).name), " ", c.body,
        (c.userId === me || p.userId === me) && h("button", { class: "quiet", type: "button", "aria-label": `Delete comment by ${who(c.userId).name}`,
          onclick: action(async () => { await store.deleteComment(c.id); await refresh(); }) }, "Delete")))),
      h("form", { class: "inline", onsubmit: action(async (f) => { if (!f.body.trim()) return; await store.addComment(p, f.body.trim()); await refresh(); }) },
        h("input", { name: "body", "aria-label": `Comment on ${p.title}`, placeholder: "Add a comment", maxlength: 500, required: true, autocomplete: "off" }),
        h("button", { type: "submit" }, "Send"))));
}

/* Friends --------------------------------------------------------------- */

function friendsScreen() {
  const board = [data.me.id, ...data.friends].map((id) => ({ id, t: tally(id) })).sort((a, b) => b.t.total - a.t.total);
  const unlink = (id, ask, done) => action(async () => { if (ask && !confirm(ask)) return; await store.removeFriend(id); await refresh(); toast(done); });
  const person = (id, ...buttons) => h("div", { class: "person" }, face(id), h("div", {}, h("b", {}, who(id).name), h("small", {}, `@${who(id).handle}`)), ...buttons);
  return [
    h("h1", {}, "Friends"),
    store.demo ? h("p", { class: "note" }, "These two are samples. Adding real friends needs accounts turned on, which README.md explains.")
      : h("form", { class: "inline", onsubmit: action(async (f, form) => {
        const handle = f.handle.trim().replace(/^@/, "").toLowerCase();
        if (!handle) return;
        await store.addFriend(handle); form.reset(); await refresh(); toast(`Request sent to @${handle}.`);
      }) }, h("input", { name: "handle", "aria-label": "Friend's username", placeholder: "Friend's username", required: true, autocapitalize: "none", autocomplete: "off", spellcheck: "false" }),
      h("button", { class: "main", type: "submit" }, "Add")),
    data.incoming.length > 0 && [h("h2", {}, "Wants to be friends"), data.incoming.map((id) => person(id,
      h("button", { class: "main", type: "button", onclick: action(async () => { await store.acceptFriend(id); await refresh(); toast(`You and ${who(id).name} are friends.`); }) }, "Accept"),
      h("button", { type: "button", onclick: unlink(id, null, "Request declined.") }, "Decline")))],
    h("h2", {}, "Who's unlocked the most"),
    h("ol", { class: "board" }, board.map(({ id, t }, i) => h("li", { class: id === data.me.id ? "me" : null }, h("span", { class: "rank" }, String(i + 1)), face(id),
      h("div", {}, h("b", {}, id === data.me.id ? "You" : who(id).name), h("small", {}, `${count(t.countries, "country", "countries")}, ${count(t.cities, "city", "cities")}, ${count(t.gems, "gem")}`)),
      id !== data.me.id && h("div", { class: "acts" },
        h("button", { type: "button", onclick: () => { show({ ...HOME, person: id }); globe.whole(); } }, "See globe"),
        h("button", { class: "quiet", type: "button", "aria-label": `Remove ${who(id).name}`, onclick: unlink(id, `Remove ${who(id).name}? You'll stop seeing each other's globes, trips and gems.`, "Friend removed.") }, "Remove"))))),
    data.outgoing.length > 0 && [h("h2", {}, "Waiting for a reply"), data.outgoing.map((id) => person(id, h("button", { type: "button", onclick: unlink(id, null, "Request cancelled.") }, "Cancel")))],
  ];
}

/* Passport -------------------------------------------------------------- */

const share = action(async () => {
  const t = tally(data.me.id);
  await document.fonts.load("800 40px Gabarito");
  const blob = await globe.poster(data.me.name === "You" ? "My globe" : `${data.me.name}'s globe`, APP_NAME, [[t.countries, t.countries === 1 ? "country" : "countries"], [t.states, t.states === 1 ? "state" : "states"], [t.cities, t.cities === 1 ? "city" : "cities"], [t.gems, t.gems === 1 ? "gem" : "gems"]]);
  const file = new File([blob], "my-globe.png", { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); } catch (e) { if (e.name !== "AbortError") throw new Error("Sharing didn't open. Try again."); }
    return;
  }
  const a = h("a", { href: URL.createObjectURL(blob), download: file.name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  toast("Picture saved.");
});

function passportScreen() {
  const u = mine(), t = tally(data.me.id);
  const stamps = [...u.country.values()].sort((a, b) => b.at.localeCompare(a.at));
  const results = h("ul", { class: "rows" });
  const search = (q) => results.replaceChildren(...(q.trim() ? places.filter((p) => plain(p.name).includes(plain(q.trim()))).slice(0, 8) : []).map((p) =>
    h("li", {}, h("button", { type: "button", class: "open", onclick: () => { ui.person = null; go({ kind: "country", country: p.id }); } }, h("i", { class: has("country", p.id) ? "dot" : "dot locked", style: `--c:${colourOf(p.id)}` }), p.name))));
  return [
    h("div", { class: "head" }, h("div", {}, h("h1", {}, data.me.name === "You" ? "Your passport" : data.me.name), !store.demo && h("small", {}, `@${data.me.handle}`)),
      h("button", { class: "main", type: "button", onclick: share }, "Share globe")),
    counters(t),
    h("div", { class: "page" }, stamps.length ? stamps.map((s) => h("button", { type: "button", "aria-label": s.name, onclick: () => { ui.person = null; go({ kind: "country", country: s.ref }); } }, stamp(s.country, s.name, s)))
      : h("p", {}, "Your first stamp goes here. Check in, or find a country below that you've already been to.")),
    h("h2", {}, "Been somewhere already?"),
    h("input", { type: "search", placeholder: "Find a country", "aria-label": "Find a country", autocomplete: "off", oninput: (e) => search(e.target.value) }), results,
    h("h2", {}, "By continent"),
    Object.entries(CONTINENTS).map(([name, c]) => {
      const all = places.filter((p) => p.continent === name), n = all.filter((p) => u.country.has(p.id)).length;
      return h("div", { class: "continent", style: `--c:${c};--w:${(n / all.length) * 100}%` }, h("span", {}, name), h("small", {}, `${n} of ${all.length}`));
    }),
    h("h2", {}, "Account"),
    store.demo && h("p", { class: "note" }, "Demo mode: everything is saved in this browser only."),
    h("form", { class: "inline", onsubmit: action(async (f) => { if (!f.name.trim()) return; await store.rename(f.name.trim()); await refresh(); toast("Name saved."); }) },
      h("input", { name: "name", "aria-label": "Your name", value: data.me.name, maxlength: 40, required: true }), h("button", { type: "submit" }, "Save name")),
    h("div", { class: "row" },
      !store.demo && h("button", { type: "button", onclick: action(async () => { await store.signOut(); leave(); }) }, "Sign out"),
      h("button", { class: "danger", type: "button", onclick: action(async () => {
        if (!confirm(store.demo ? "Clear the demo and start again?" : "Delete your account, globe, trips, photos and gems? This can't be undone.")) return;
        await store.deleteAccount(); lastSpot = "";
        if (store.demo) { ui = { ...HOME }; await refresh(); globe.whole(); toast("Demo cleared."); } else { leave(); toast("Account deleted."); }
      }) }, store.demo ? "Clear demo" : "Delete account")),
  ];
}

/* Signing in ------------------------------------------------------------ */

function leave() {
  setTracking(false); stopHunt(); owned.clear();
  data = here = null; lastSpot = ""; ui = { ...HOME }; auth = "in";
  render(); globe.whole();
}
async function enter() { auth = "in"; await refresh(); resumeTracking(); }

function authScreen() {
  const email = field("Email", h("input", { type: "email", name: "email", required: true, autocomplete: "email" }));
  const pass = (kind, label = "Password") => field(label, h("input", { type: "password", name: "password", required: true, minlength: 8, autocomplete: kind }), kind === "new-password" && "At least 8 characters.");
  const link = (to, text) => h("button", { class: "quiet", type: "button", onclick: () => { auth = to; render(); } }, text);
  const intro = [h("h1", {}, APP_NAME), h("p", {}, "The world starts blank. Go there and it fills in.")];
  if (auth === "up") return [intro, h("form", { onsubmit: action(async (f) => {
      if (await store.signUp({ ...f, handle: f.handle.toLowerCase(), name: f.name.trim() })) return enter();
      auth = "in"; render(); toast("Check your email and follow the link to finish.");
    }) },
    field("Your name", h("input", { name: "name", required: true, maxlength: 40, pattern: ".*\\S.*", autocomplete: "name" })),
    field("Username", h("input", { name: "handle", required: true, pattern: "[A-Za-z0-9_]{3,20}", autocapitalize: "none", autocomplete: "username" }), "3 to 20 letters, numbers or underscores. Friends use it to find you."),
    email, pass("new-password"), h("button", { class: "main wide", type: "submit" }, "Create account")), link("in", "I have an account")];
  if (auth === "forgot") return [intro, h("form", { onsubmit: action(async (f) => {
      await store.sendReset(f.email); auth = "in"; render(); toast("If that email has an account, a reset link is on its way.");
    }) }, email, h("button", { class: "main wide", type: "submit" }, "Send reset link")), link("in", "Back to sign in")];
  if (auth === "new") return [intro, h("form", { onsubmit: action(async (f) => { await store.setPassword(f.password); await enter(); toast("Password saved."); }) },
    pass("new-password", "New password"), h("button", { class: "main wide", type: "submit" }, "Save password"))];
  return [intro, h("form", { onsubmit: action(async (f) => { await store.signIn(f); await enter(); }) },
    email, pass("current-password"), h("button", { class: "main wide", type: "submit" }, "Sign in")),
    h("div", { class: "row" }, link("up", "Create an account"), link("forgot", "Forgot password"))];
}

/* Drawing the page ------------------------------------------------------ */

const SCREENS = { globe: globeScreen, gems: gemsScreen, trips: tripsScreen, friends: friendsScreen, passport: passportScreen };
let shown = "";

// quiet: for updates the person didn't ask for. Those never redraw a form
// they might be typing in.
function render(quiet = false) {
  paint();
  const typing = panel.contains(document.activeElement) && document.activeElement.matches("input:not([type=checkbox]),textarea,select");
  if (quiet && (typing || busy())) return;
  const signedIn = data && auth !== "new", screen = signedIn ? ui.tab : "auth";
  const p = ui.picked, key = `${screen}/${p?.kind}/${p?.ref ?? p?.gem ?? p?.country}/${!!ui.composing}${!!ui.dropping}/${!!ui.news}/${auth}`;
  const top = key === shown ? panel.scrollTop : 0;
  const opened = key === shown ? [...panel.querySelectorAll("details[open] summary b")].map((b) => b.textContent) : [];
  tabs.hidden = !signedIn;
  document.body.dataset.screen = screen;
  panel.replaceChildren(...(signedIn ? SCREENS[ui.tab]() : authScreen()).flat(9).filter(Boolean));
  panel.querySelectorAll("details").forEach((d) => { d.open = opened.includes(d.querySelector("summary b").textContent); });
  if (signedIn) tabs.replaceChildren(...Object.entries(TABS).map(([id, label]) =>
    h("button", { type: "button", "aria-current": id === ui.tab ? "page" : null, onclick: () => {
      const again = id === ui.tab;
      if (id !== "globe" || again) stopHunt();
      show({ tab: id, news: null, picked: again ? null : ui.picked });
      if (again && id === "globe") globe.whole();
    } }, icon(id), h("span", {}, label), id === "friends" && data.incoming.length > 0 && h("i", { class: "badge", "aria-label": count(data.incoming.length, "request") }, String(data.incoming.length)))));
  panel.scrollTop = top;
  if (shown && key !== shown) panel.focus({ preventScroll: true });
  shown = key;
  fit();
}

function fit() {
  if (wide.matches) return globe.setInset({ right: panel.offsetWidth + 24 });
  if (data && ui.tab !== "globe") return;
  globe.setInset({ bottom: innerHeight - panel.getBoundingClientRect().top, top: 24 });
}

// The sky behind the globe follows the time of day where you are.
function sky() {
  const n = new Date().getHours();
  document.body.dataset.sky = n < 5 || n >= 21 ? "night" : n < 9 ? "dawn" : n < 17 ? "day" : "dusk";
}

function resumeTracking() {
  let on = false;
  try { on = localStorage.getItem("gone-abroad-tracking") === "on"; } catch { /* off by default */ }
  if (on) { setTracking(true); render(true); }
}

async function main() {
  document.title = APP_NAME;
  sky(); setInterval(sky, 600000);
  try {
    await Promise.all([loadPlaces(), document.fonts.load("700 13px Gabarito").catch(() => {})]);
    globe = new Globe($("globe"), (hit) => {
      if (!data || busy()) return;
      if (hit) go(hit, hit.kind !== "city"); else if (ui.tab === "globe") { stopHunt(); show({ picked: null }); }
    });
    $("tools").addEventListener("click", (e) => {
      const z = e.target.closest("button")?.dataset.zoom;
      if (z === "all") globe.whole(); else if (z) globe.zoom(z === "in" ? 2 : 0.5);
    });
    addEventListener("resize", fit);
    const signedIn = await store.start(() => { auth = "new"; render(); });
    if (signedIn) { await pull(); render(); } else render();
    // Open on the last place unlocked, seen from far enough away to be a globe.
    const last = data && [...mine().country.values()].sort((a, b) => b.at.localeCompare(a.at))[0];
    const [lng, lat] = last ? byId.get(last.ref).center : [-new Date().getTimezoneOffset() / 4, 24];
    globe.view = { lng, lat: Math.max(-35, Math.min(35, lat)), R: globe.base };
    globe.settle();
    if (signedIn) resumeTracking();
    // Pick up friends' news when the person comes back to the app.
    document.addEventListener("visibilitychange", async () => {
      if (document.hidden || !data || store.demo) return;
      try { await pull(); render(true); } catch { /* offline: keep what's on screen */ }
    });
    if ("serviceWorker" in navigator && window.isSecureContext) navigator.serviceWorker.register(new URL("../sw.js", import.meta.url)).catch(() => {});
  } catch (e) {
    document.body.dataset.screen = "auth";
    panel.replaceChildren(h("h1", {}, `${APP_NAME} couldn't start`), h("p", {}, e.message), h("button", { class: "main", type: "button", onclick: () => location.reload() }, "Reload"));
  }
}
main();
