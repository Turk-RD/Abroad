// Demo mode: everything is kept in this browser. Same methods as store-cloud.js.
import { km } from "./places.js";

const KEY = "gone-abroad-demo-v2", ME = "me";
const uid = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
const ago = (n) => new Date(Date.now() - n * 864e5).toISOString();
const day = (n) => ago(n).slice(0, 10);

function trip(userId, days, country, countryName, region, regionName, cities) {
  const row = (kind, ref, name, extra = {}) => ({ userId, kind, ref, country, name, source: "location", at: ago(days), lng: null, lat: null, ...extra });
  return [row("country", country, countryName), row("region", `${country}/${region}`, regionName),
    ...cities.map(([id, name, lng, lat]) => row("city", `${country}/${id}`, name, { lng, lat }))];
}

const seed = () => ({
  me: { id: ME, handle: "you", name: "You" },
  people: {
    s1: { id: "s1", handle: "sample_maya", name: "Maya (sample)" },
    s2: { id: "s2", handle: "sample_theo", name: "Theo (sample)" },
  },
  friends: ["s1", "s2"], incoming: [], outgoing: [],
  unlocks: [
    ...trip("s1", 150, "620", "Portugal", "lisbon", "Lisbon", [[2267057, "Lisbon", -9.133, 38.717]]),
    ...trip("s1", 90, "392", "Japan", "kyoto", "Kyōto", [[1857910, "Kyoto", 135.754, 35.021]]),
    ...trip("s1", 24, "504", "Morocco", "marrakeshtensiftelhaouz", "Marrakesh-Tensift-El Haouz", [[2542997, "Marrakesh", -8, 31.634]]),
    ...trip("s1", 200, "840", "United States", "colorado", "Colorado", [[5419384, "Denver", -104.985, 39.739]]),
    ...trip("s2", 60, "352", "Iceland", "reykjavik", "Reykjavík", [[3413829, "Reykjavík", -21.895, 64.135]]),
    ...trip("s2", 220, "032", "Argentina", "ciudaddebuenosaires", "Ciudad de Buenos Aires", [[3435910, "Buenos Aires", -58.377, -34.613]]),
    ...trip("s2", 300, "840", "United States", "newyork", "New York", [[5128581, "New York City", -74.006, 40.714]]),
  ],
  finds: [],
  gemCounts: { s1: 4, s2: 2 },
  drops: [{ id: "d1", userId: "s1", country: "620", city: "Lisbon", lat: 38.7191, lng: -9.1328, found: false,
    clue: "Higher than the castle, with a chapel and a lot of sunsets.", name: "Senhora do Monte viewpoint", note: "Come an hour before sunset and bring something to drink. You can see the bridge from here." }],
  posts: [
    { id: "p1", userId: "s1", place: "504", spot: "Marrakesh", title: "Three nights in Marrakesh", from: day(24), to: day(21), photo: null, at: ago(20), likes: ["s2"],
      body: "Got lost in the souk twice, on purpose the second time. The orange juice stalls on the main square are worth the stop.",
      comments: [{ id: "c1", userId: "s2", body: "Going in spring, send me the place you stayed.", at: ago(19) }] },
    { id: "p2", userId: "s2", place: "352", spot: "Reykjavík", title: "Ring road, clockwise", from: day(60), to: day(51), photo: null, at: ago(50), likes: [], comments: [],
      body: "Nine days was enough, but only just. Book the east side first because it fills up." },
  ],
});

export class DemoStore {
  demo = true;

  async start() {
    try { this.db = JSON.parse(localStorage.getItem(KEY)); } catch { /* storage is blocked or damaged */ }
    this.db ??= seed();
    return true;
  }
  #save(change) {
    const before = structuredClone(this.db);
    change(this.db);
    try { localStorage.setItem(KEY, JSON.stringify(this.db)); }
    catch {
      this.db = before;
      throw new Error("This browser has no room left for the demo. Try a post without a photo.");
    }
  }
  async load() {
    const d = structuredClone(this.db);
    d.drops = d.drops.map((g) => (g.found || g.userId === ME ? g
      : { ...g, name: null, note: null, lat: +g.lat.toFixed(2), lng: +g.lng.toFixed(2) }));
    d.gemCounts[ME] = d.finds.length + d.drops.filter((g) => g.found).length;
    return d;
  }

  async unlock(rows) {
    this.#save((d) => rows.forEach((r) => {
      d.unlocks = d.unlocks.filter((u) => u.userId !== ME || u.kind !== r.kind || u.ref !== r.ref);
      d.unlocks.push({ lng: null, lat: null, ...r, userId: ME, at: new Date().toISOString() });
    }));
  }
  async lock(rows) {
    this.#save((d) => { d.unlocks = d.unlocks.filter((u) => u.userId !== ME || !rows.some((r) => r.kind === u.kind && r.ref === u.ref)); });
  }

  async findGem(id) { this.#save((d) => { if (!d.finds.some((f) => f.gem === id)) d.finds.push({ gem: id, at: new Date().toISOString() }); }); }
  async dropGem(g) { this.#save((d) => d.drops.push({ ...g, id: uid(), userId: ME, found: false })); }
  async openDrop(id, lng, lat) {
    const g = this.db.drops.find((x) => x.id === id);
    if (!g || km([lng, lat], [g.lng, g.lat]) > 0.15) return false;
    this.#save((d) => { d.drops.find((x) => x.id === id).found = true; });
    return true;
  }
  async deleteDrop(id) { this.#save((d) => { d.drops = d.drops.filter((g) => g.id !== id); }); }

  async addPost({ photo, ...post }) {
    const url = photo && await new Promise((ok, no) => {
      const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(photo);
    });
    this.#save((d) => d.posts.unshift({ ...post, id: uid(), userId: ME, photo: url || null, at: new Date().toISOString(), likes: [], comments: [] }));
  }
  async deletePost(post) { this.#save((d) => { d.posts = d.posts.filter((p) => p.id !== post.id); }); }
  async setLike(post, on) {
    this.#save((d) => { const p = d.posts.find((x) => x.id === post.id); p.likes = p.likes.filter((x) => x !== ME); if (on) p.likes.push(ME); });
  }
  async addComment(post, body) {
    this.#save((d) => d.posts.find((x) => x.id === post.id).comments.push({ id: uid(), userId: ME, body, at: new Date().toISOString() }));
  }
  async deleteComment(id) { this.#save((d) => d.posts.forEach((p) => { p.comments = p.comments.filter((c) => c.id !== id); })); }

  async addFriend() { throw new Error("Demo mode can't reach other people. README.md shows how to turn on real accounts."); }
  async acceptFriend() {}
  async removeFriend(id) {
    this.#save((d) => {
      d.friends = d.friends.filter((x) => x !== id);
      d.unlocks = d.unlocks.filter((v) => v.userId !== id);
      d.posts = d.posts.filter((p) => p.userId !== id);
      d.drops = d.drops.filter((g) => g.userId !== id);
    });
  }
  async rename(name) { this.#save((d) => { d.me.name = name; }); }
  async deleteAccount() { try { localStorage.removeItem(KEY); } catch { /* nothing stored */ } this.db = seed(); }
}
