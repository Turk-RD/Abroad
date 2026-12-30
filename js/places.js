import { feature, geoArea, geoContains, geoDistance } from "../vendor/geo.js";

export const CONTINENTS = {
  "Africa": "#FF8B3D",
  "Asia": "#FF5D8F",
  "Europe": "#FFD03B",
  "North America": "#3FD99A",
  "South America": "#FF6A55",
  "Oceania": "#C58CFF",
  "Antarctica": "#DCEBFF",
};
// Darker versions for ink on white: passport stamps and small text.
export const INKS = {
  "Africa": "#B04A00",
  "Asia": "#C21F58",
  "Europe": "#876000",
  "North America": "#0B7549",
  "South America": "#B9301D",
  "Oceania": "#7A3BC2",
  "Antarctica": "#45628F",
};

const getJSON = async (path) => {
  const r = await fetch(new URL(path, import.meta.url));
  if (!r.ok) throw new Error("The map data didn't load. Check your connection and try again.");
  return r.json();
};
const once = (cache, key, make) => {
  if (!cache.has(key)) cache.set(key, make().catch((e) => { cache.delete(key); throw e; }));
  return cache.get(key);
};

export let places = [];
export let gems = [];
export const byId = new Map();
export const world = { small: [], full: [] };

export async function loadPlaces() {
  const [list, secret, small, full] = await Promise.all(
    ["places", "gems", "world-small", "world"].map((n) => getJSON(`../data/${n}.json`)));
  places = list;
  gems = secret;
  places.forEach((p) => byId.set(p.id, p));
  world.small = feature(small, small.objects.countries).features;
  world.full = feature(full, full.objects.countries).features;
}

export const placeName = (id) => byId.get(id)?.name ?? "Unknown place";
export const continentOf = (id) => byId.get(id)?.continent;
export const colourOf = (id) => CONTINENTS[continentOf(id)] ?? "#CCCCCC";
export const inkOf = (id) => INKS[continentOf(id)] ?? "#444444";

const STATES = ["840", "036", "484", "076", "356", "276", "566", "458", "040", "862", "104", "583"];
export const regionWord = (id) => (STATES.includes(id) ? "state" : id === "124" ? "province" : id === "392" ? "prefecture" : "region");

/* States and cities load per country, a pack at a time. ------------------ */

const packs = new Map(), inside = new Map();
export const loaded = (id) => inside.get(id);

export async function openCountry(id) {
  if (inside.has(id)) return inside.get(id);
  const n = byId.get(id)?.pack;
  if (n === undefined) return null;
  const raw = (await once(packs, n, () => getJSON(`../data/packs/${n}.json`)))[id];
  if (inside.has(id)) return inside.get(id);
  // Outlines are stored as steps of 0.001 degrees to keep the files small.
  const ring = (steps) => {
    const out = [];
    let x = 0, y = 0;
    for (let i = 0; i < steps.length; i += 2) { x += steps[i]; y += steps[i + 1]; out.push([x / 1000, y / 1000]); }
    return out;
  };
  const regions = raw.regions.map(([slug, name, center, polygons]) => ({
    ref: `${id}/${slug}`, name, center,
    shape: { type: "Feature", geometry: { type: "MultiPolygon", coordinates: polygons.map((p) => p.map(ring)) } },
  }));
  const cities = raw.cities.map(([cityId, name, lng, lat, size, r]) => ({ ref: `${id}/${cityId}`, name, lng, lat, size, region: regions[r]?.ref ?? null }));
  const data = { id, regions, cities, byRef: new Map([...regions, ...cities].map((x) => [x.ref, x])) };
  inside.set(id, data);
  return data;
}

/* Where am I? ------------------------------------------------------------ */

const borders = new Map();
const outer = (f) => (f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates);
export const km = (a, b) => geoDistance(a, b) * 6371;

// Piers, beaches and small islands can fall just outside a drawn coastline,
// so when nothing contains the point, take the nearest edge within reach.
function hitOrNearest(items, shapeOf, [lng, lat], reach) {
  const hit = items.find((i) => geoContains(shapeOf(i), [lng, lat]));
  if (hit) return hit;
  const kx = 111.3 * Math.cos((lat * Math.PI) / 180);
  let best = reach * reach, found = null;
  for (const i of items) for (const poly of outer(shapeOf(i))) for (const [x, y] of poly[0]) {
    const dy = (y - lat) * 111.3;
    if (dy > reach || dy < -reach) continue;
    const dLng = Math.abs(x - lng), dx = Math.min(dLng, 360 - dLng) * kx, d = dx * dx + dy * dy;
    if (d < best) { best = d; found = i; }
  }
  return found;
}

// A big city claims more ground than a small town: about 3 km around 10,000
// people, 15 km around a million.
const reachOf = (city) => 3 * (Math.max(city.size, 1) / 10) ** 0.35;

export async function whereIs(lng, lat) {
  const point = [lng, lat];
  let country;
  // Vatican City is smaller than the border data's margin of error.
  if (km(point, [12.4534, 41.9029]) < 0.45) country = "336";
  else {
    const shapes = await once(borders, "all", async () => {
      const t = await getJSON("../data/world-detail.json");
      // A few specks in the source are inside out and would match the whole planet.
      return feature(t, t.objects.countries).features.map((f) => ({ type: "Feature", id: f.id, geometry: { type: "MultiPolygon",
        coordinates: outer(f).filter((coordinates) => geoArea({ type: "Polygon", coordinates }) < 6) } }));
    });
    country = hitOrNearest(shapes, (s) => s, point, 20)?.id;
  }
  if (!country) return null;
  const { regions, cities } = await openCountry(country);
  let city = null, best = 1;
  for (const c of cities) {
    if (Math.abs(c.lat - lat) > 0.6) continue;
    const d = km(point, [c.lng, c.lat]) / reachOf(c);
    if (d < best) { best = d; city = c; }
  }
  // Well inside a city, trust the city's own state: rivers and borders run
  // close to downtown in places like New York.
  const own = city && best < 0.4 && regions.find((r) => r.ref === city.region);
  return { country, region: own || hitOrNearest(regions, (r) => r.shape, point, 30), city };
}
