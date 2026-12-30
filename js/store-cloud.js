// Real accounts, using Supabase. The rules for who can see what are enforced
// in the database (supabase/schema.sql), not here.
import { SUPABASE_URL, SUPABASE_KEY } from "./config.js";

const BUCKET = "trip-photos";
const here = () => location.origin + location.pathname;

function check({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

async function everyRow(query) {
  const rows = [], size = 1000;
  for (;;) {
    const page = check(await query().range(rows.length, rows.length + size - 1));
    rows.push(...page);
    if (page.length < size) return rows;
  }
}

export class CloudStore {
  demo = false;

  async start(onRecovery) {
    await new Promise((ok, no) => {
      const s = document.createElement("script");
      s.src = new URL("../vendor/supabase.js", import.meta.url);
      s.onload = ok; s.onerror = () => no(new Error("The sign-in code didn't load. Reload the page."));
      document.head.append(s);
    });
    this.db = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
    this.db.auth.onAuthStateChange((event, session) => {
      this.user = session?.user ?? null;
      if (event === "PASSWORD_RECOVERY") setTimeout(onRecovery);
    });
    const { session } = check(await this.db.auth.getSession());
    this.user = session?.user ?? null;
    return !!this.user;
  }

  async signUp({ email, password, handle, name }) {
    if (!check(await this.db.rpc("handle_available", { wanted: handle }))) throw new Error(`@${handle} is taken. Try another username.`);
    const { session } = check(await this.db.auth.signUp({ email, password, options: { data: { handle, name }, emailRedirectTo: here() } }));
    this.user = session?.user ?? null;
    return !!session; // false: the person has to confirm their email first
  }
  async signIn({ email, password }) { this.user = check(await this.db.auth.signInWithPassword({ email, password })).user; }
  async signOut() { const { error } = await this.db.auth.signOut(); if (error) throw new Error(error.message); this.user = null; }
  async sendReset(email) { check(await this.db.auth.resetPasswordForEmail(email, { redirectTo: here() })); }
  async setPassword(password) { check(await this.db.auth.updateUser({ password })); }

  async load() {
    const db = this.db, me = this.user.id;
    const [links, unlocks, finds, drops, counts, posts] = await Promise.all([
      everyRow(() => db.from("friendships").select("requester,addressee,status").order("created_at").order("requester").order("addressee")),
      everyRow(() => db.from("unlocks").select("user_id,kind,ref,country,name,lng,lat,source,created_at").order("user_id").order("kind").order("ref")),
      everyRow(() => db.from("finds").select("gem,created_at").order("gem")),
      everyRow(() => db.rpc("list_drops").order("id")),
      db.rpc("gem_counts").then(check),
      db.from("posts").select("id,user_id,place,spot,title,body,start_date,end_date,photo_path,created_at,likes(user_id),comments(id,user_id,body,created_at)")
        .order("created_at", { ascending: false }).limit(100).then(check),
    ]);
    const other = (l) => (l.requester === me ? l.addressee : l.requester);
    const ids = new Set([me, ...links.map(other)]);
    posts.forEach((p) => { ids.add(p.user_id); p.comments.forEach((c) => ids.add(c.user_id)); });

    const people = {}, all = [...ids];
    for (let i = 0; i < all.length; i += 100) {
      check(await db.from("profiles").select("id,handle,name").in("id", all.slice(i, i + 100))).forEach((p) => { people[p.id] = p; });
    }
    if (!people[me]) throw new Error("Your profile is missing. Run supabase/schema.sql, then create a new account.");

    const paths = posts.map((p) => p.photo_path).filter(Boolean), photos = {};
    if (paths.length) {
      const { data } = await db.storage.from(BUCKET).createSignedUrls(paths, 3600);
      data?.forEach((d) => { if (d.signedUrl) photos[d.path] = d.signedUrl; });
    }
    return {
      me: people[me], people,
      friends: links.filter((l) => l.status === "accepted").map(other),
      incoming: links.filter((l) => l.status === "pending" && l.addressee === me).map((l) => l.requester),
      outgoing: links.filter((l) => l.status === "pending" && l.requester === me).map((l) => l.addressee),
      unlocks: unlocks.map((u) => ({ userId: u.user_id, kind: u.kind, ref: u.ref, country: u.country, name: u.name, source: u.source, at: u.created_at,
        lng: u.lng === null ? null : +u.lng, lat: u.lat === null ? null : +u.lat })),
      finds: finds.map((f) => ({ gem: f.gem, at: f.created_at })),
      drops: drops.map((g) => ({ id: g.id, userId: g.user_id, country: g.country, city: g.city, clue: g.clue, name: g.name, note: g.note, lat: +g.lat, lng: +g.lng, found: g.found })),
      gemCounts: Object.fromEntries(counts.map((c) => [c.user_id, Number(c.total)])),
      posts: posts.map((p) => ({ id: p.id, userId: p.user_id, place: p.place, spot: p.spot, title: p.title, body: p.body, from: p.start_date, to: p.end_date,
        photo: photos[p.photo_path] ?? null, photoPath: p.photo_path, at: p.created_at, likes: p.likes.map((l) => l.user_id),
        comments: p.comments.map((c) => ({ id: c.id, userId: c.user_id, body: c.body, at: c.created_at })).sort((a, b) => a.at.localeCompare(b.at)) })),
    };
  }

  async unlock(rows) {
    const now = new Date().toISOString();
    check(await this.db.from("unlocks").upsert(rows.map((r) => ({ user_id: this.user.id, kind: r.kind, ref: r.ref, country: r.country, name: r.name,
      lng: r.lng ?? null, lat: r.lat ?? null, source: r.source, created_at: now })), { onConflict: "user_id,kind,ref" }));
  }
  async lock(rows) {
    for (const kind of ["city", "region", "country"]) {
      const refs = rows.filter((r) => r.kind === kind).map((r) => r.ref);
      for (let i = 0; i < refs.length; i += 100) {
        check(await this.db.from("unlocks").delete().eq("user_id", this.user.id).eq("kind", kind).in("ref", refs.slice(i, i + 100)));
      }
    }
  }

  async findGem(gem) {
    const { error } = await this.db.from("finds").insert({ user_id: this.user.id, gem });
    if (error && error.code !== "23505") throw new Error(error.message);
  }
  async dropGem({ country, city, clue, name, note, lat, lng }) {
    check(await this.db.from("drops").insert({ user_id: this.user.id, country, city, clue, name, note, lat, lng }));
  }
  async openDrop(id, lng, lat) { return check(await this.db.rpc("open_drop", { drop: id, my_lat: lat, my_lng: lng })); }
  async deleteDrop(id) { check(await this.db.from("drops").delete().eq("id", id)); }

  async addPost({ title, body, place, spot, from, to, photo }) {
    let photo_path = null;
    if (photo) {
      photo_path = `${this.user.id}/${crypto.randomUUID()}.jpg`;
      check(await this.db.storage.from(BUCKET).upload(photo_path, photo, { contentType: "image/jpeg" }));
    }
    const { error } = await this.db.from("posts").insert({ user_id: this.user.id, title, body, place, spot, start_date: from, end_date: to, photo_path });
    if (error) {
      if (photo_path) await this.db.storage.from(BUCKET).remove([photo_path]);
      throw new Error(error.message);
    }
  }
  async deletePost(post) {
    check(await this.db.from("posts").delete().eq("id", post.id));
    if (post.photoPath) await this.db.storage.from(BUCKET).remove([post.photoPath]);
  }
  async setLike(post, on) {
    const row = { post_id: post.id, user_id: this.user.id };
    if (!on) { check(await this.db.from("likes").delete().match(row)); return; }
    const { error } = await this.db.from("likes").insert(row);
    if (error && error.code !== "23505") throw new Error(error.message);
  }
  async addComment(post, body) { check(await this.db.from("comments").insert({ post_id: post.id, user_id: this.user.id, body })); }
  async deleteComment(id) { check(await this.db.from("comments").delete().eq("id", id)); }

  async addFriend(handle) {
    const person = check(await this.db.from("profiles").select("id").eq("handle", handle).maybeSingle());
    if (!person) throw new Error(`Nobody has the username @${handle}. Check the spelling.`);
    if (person.id === this.user.id) throw new Error("That's your own username.");
    const { error } = await this.db.from("friendships").insert({ requester: this.user.id, addressee: person.id });
    if (error?.code === "23505") throw new Error("You're already friends, or one of you has already sent a request.");
    if (error) throw new Error(error.message);
  }
  async acceptFriend(id) { check(await this.db.from("friendships").update({ status: "accepted" }).eq("requester", id).eq("addressee", this.user.id)); }
  async removeFriend(id) {
    const me = this.user.id;
    check(await this.db.from("friendships").delete().or(`and(requester.eq.${me},addressee.eq.${id}),and(requester.eq.${id},addressee.eq.${me})`));
  }
  async rename(name) { check(await this.db.from("profiles").update({ name }).eq("id", this.user.id)); }
  async deleteAccount() {
    const bucket = this.db.storage.from(BUCKET);
    for (;;) {
      const files = check(await bucket.list(this.user.id, { limit: 100 }));
      if (!files.length) break;
      const gone = check(await bucket.remove(files.map((f) => `${this.user.id}/${f.name}`)));
      if (!gone.length) throw new Error("Your photos couldn't be deleted, so the account was kept. Try again.");
    }
    check(await this.db.rpc("delete_my_account"));
    await this.db.auth.signOut({ scope: "local" });
    this.user = null;
  }
}
