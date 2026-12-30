import { geoOrthographic, geoPath, geoContains, geoDistance, geoArea, geoInterpolate } from "../vendor/geo.js";
import { world, places, byId, colourOf, loaded, openCountry } from "./places.js";

const RAD = Math.PI / 180;
const SEA = "#3346C8", LAND = "#6275EC", EDGE = "#8E9DF7", INK = "#24163F", GEM = "#FFE27A";
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function mix(hex, other, t) {
  const a = parseInt(hex.slice(1), 16), b = parseInt(other.slice(1), 16);
  const c = (s) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return `rgb(${c(16)},${c(8)},${c(0)})`;
}

// The circle on the sphere that holds a shape: used to skip what's out of view.
function cap(shape, center) {
  const polys = shape.geometry.type === "Polygon" ? [shape.geometry.coordinates] : shape.geometry.coordinates;
  let reach = 0, main = 0, size = -1;
  for (const p of polys) {
    let r = 0;
    for (const pt of p[0]) r = Math.max(r, geoDistance(center, pt));
    reach = Math.max(reach, r);
    const a = polys.length > 1 ? geoArea({ type: "Polygon", coordinates: p }) : 1;
    if (a > size && a < 6) { size = a; main = r; }
  }
  return { shape, center, reach, main };
}

export class Globe {
  constructor(canvas, onPick) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onPick = onPick;
    this.marks = { countries: new Map(), regions: new Set(), cities: [], gems: [] };
    this.selected = null;
    this.inset = { bottom: 0, right: 0, top: 0 };
    this.view = { lng: -30, lat: 22, R: 0 };
    this.projection = geoOrthographic().clipAngle(90).precision(0.5);
    this.items = world.full.map((f) => ({ id: f.id, ...cap(f, byId.get(f.id)?.center ?? [0, 0]) }));
    this.sizes = new Map();
    this.items.forEach((i) => this.sizes.set(i.id, Math.max(i.main, this.sizes.get(i.id) ?? 0)));
    this.small = new Set(world.small.map((f) => f.id));
    this.inner = new Map();
    this.bind();
    new ResizeObserver(() => this.resize()).observe(canvas);
    this.resize();
  }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.w = r.width; this.h = r.height;
    this.dpr = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(r.width * this.dpr);
    this.canvas.height = Math.round(r.height * this.dpr);
    this.view.R = this.view.R ? this.limit(this.view.R) : this.base;
    this.draw();
  }
  setInset(inset) {
    const whole = this.view.R <= this.base * 1.02;
    this.inset = { bottom: 0, right: 0, top: 0, ...inset };
    if (!this.w) return;
    this.view.R = whole ? this.base : this.limit(this.view.R);
    this.draw();
  }

  get area() {
    const { bottom, right, top } = this.inset;
    return { w: this.w - right, h: Math.max(120, this.h - bottom - top) };
  }
  get base() { const { w, h } = this.area; return Math.min(w * 0.46, h * 0.45); }
  get centre() { const { w, h } = this.area; return [w / 2, this.inset.top + h / 2]; }
  get detailed() { return this.view.R > this.base * 1.5; }
  limit(R) { return clamp(R, this.base, 60000); }

  set(marks) { this.marks = marks; this.draw(); }
  select(target) { this.selected = target; this.draw(); }

  /* Moving --------------------------------------------------------------- */

  stop() { cancelAnimationFrame(this.raf); this.raf = 0; clearTimeout(this.rest); }

  go(to, ms = 1100) {
    this.stop();
    to.R = this.limit(to.R);
    if (calm.matches || !ms) { this.view = to; this.settle(); return; }
    const from = { ...this.view }, t0 = performance.now();
    const along = geoInterpolate([from.lng, from.lat], [to.lng, to.lat]);
    const far = geoDistance([from.lng, from.lat], [to.lng, to.lat]);
    // Pull back in the middle of long trips, the way a plane climbs and lands.
    const cruise = Math.min(from.R, to.R, Math.max(this.base, (this.base * 1.1) / Math.max(far, 0.0001)));
    const dip = Math.log(Math.min(from.R, to.R) / cruise);
    const step = (t) => {
      const p = clamp((t - t0) / ms, 0, 1), e = p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
      const [lng, lat] = along(e);
      const R = Math.exp(Math.log(from.R) + Math.log(to.R / from.R) * e - dip * Math.sin(Math.PI * e));
      this.view = { lng, lat, R: Math.max(this.base, R) };
      if (p < 1) { this.draw(); this.raf = requestAnimationFrame(step); } else { this.view = { ...to }; this.settle(); }
    };
    this.raf = requestAnimationFrame(step);
  }
  settle() {
    this.raf = 0;
    this.draw();
    clearTimeout(this.rest);
    this.rest = setTimeout(() => this.fetchInside(), 120);
  }
  // Once the globe is still, load states and cities for whatever is under it.
  async fetchInside() {
    if (!this.detailed) return;
    const here = [this.view.lng, this.view.lat];
    const ids = new Set(this.items.filter((i) => geoDistance(i.center, here) < i.reach + 0.02 && geoContains(i.shape, here)).map((i) => i.id));
    if (this.selected) ids.add(this.selected.country);
    for (const id of ids) {
      if (loaded(id)) continue;
      try { await openCountry(id); this.draw(); } catch { /* offline: the country still draws */ }
    }
  }

  whole(ms) { this.go({ lng: this.view.lng, lat: clamp(this.view.lat, -35, 35), R: this.base }, ms); }
  toPoint(lng, lat, kmAcross, ms) {
    const { w, h } = this.area;
    this.go({ lng, lat: clamp(lat, -85, 85), R: (Math.min(w, h) * 0.5) / (kmAcross / 6371) }, ms);
  }
  toCountry(id, ms) {
    const p = byId.get(id);
    if (p) this.toShape(p.center, this.sizes.get(id) ?? 0.01, ms);
  }
  toRegion(country, ref, ms) {
    const r = this.insideOf(country)?.regions.find((x) => x.ref === ref);
    if (r) this.toShape(r.center, r.main, ms); else this.toCountry(country, ms);
  }
  toShape(center, size, ms) {
    const { w, h } = this.area;
    this.go({ lng: center[0], lat: clamp(center[1], -85, 85), R: (Math.min(w, h) * 0.42) / Math.sin(clamp(size, 0.008, 1.1)) }, ms);
  }
  zoom(f) { this.go({ ...this.view, R: this.view.R * f }, 260); }

  insideOf(id) {
    const data = loaded(id);
    if (!data) return null;
    if (!this.inner.has(id)) this.inner.set(id, { ...data, regions: data.regions.map((r) => ({ ...r, ...cap(r.shape, r.center) })) });
    return this.inner.get(id);
  }

  // Colour floods across a place the moment it's unlocked.
  flood(target) {
    if (calm.matches) return;
    const t0 = performance.now() + 700;
    this.flooding = { ...target, p: 0 };
    const step = (t) => {
      const p = clamp((t - t0) / 1200, 0, 1);
      this.flooding = p < 1 ? { ...target, p: 1 - (1 - p) ** 2 } : null;
      if (!this.raf) this.draw();
      if (p < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  /* Drawing -------------------------------------------------------------- */

  draw() {
    if (!this.w) return;
    const { ctx, dpr } = this;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    this.paint(ctx, this.w, this.h, this.centre, this.view, this.detailed);
  }

  paint(ctx, w, h, [cx, cy], view, detailed) {
    const { marks, selected, flooding } = this, { lng, lat, R } = view, here = [lng, lat];
    const proj = this.projection.translate([cx, cy]).scale(R).rotate([-lng, -lat]).clipExtent([[-60, -60], [w + 60, h + 60]]);
    const path = geoPath(proj, ctx);
    const corner = Math.hypot(Math.max(cx, w - cx), Math.max(cy, h - cy));
    const horizon = Math.asin(Math.min(1, corner / R));
    const near = (c, reach) => geoDistance(c, here) < horizon + reach + 0.01;
    const shown = (pt) => geoDistance(pt, here) < Math.min(horizon + 0.02, 1.5);
    const shape = (s, fill) => { ctx.beginPath(); path(s); if (fill) { ctx.fillStyle = fill; ctx.fill(); } };

    // Air and sea
    if (R < corner * 1.3) {
      const air = ctx.createRadialGradient(cx, cy, R * 0.98, cx, cy, R * 1.13);
      air.addColorStop(0, "rgba(255,255,255,.55)"); air.addColorStop(1, "rgba(255,255,255,0)");
      ctx.fillStyle = air; ctx.beginPath(); ctx.arc(cx, cy, R * 1.13, 0, 7); ctx.fill();
    }
    ctx.fillStyle = SEA; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill();

    ctx.lineJoin = "round";
    ctx.strokeStyle = EDGE; ctx.lineWidth = detailed ? 1 : 0.6;
    const tint = (id) => (marks.countries.has(id) ? mix(colourOf(id), "#FFFFFF", detailed ? 0.55 : 0) : LAND);
    const spread = (item, colour) => {
      const from = proj(item.center);
      ctx.save(); shape(item.shape); ctx.clip();
      ctx.beginPath(); ctx.arc(from[0], from[1], flooding.p * Math.max(30, item.reach * R * 1.6), 0, 7);
      ctx.fillStyle = colour; ctx.fill(); ctx.restore();
    };

    if (!detailed) {
      for (const f of world.small) {
        const wet = flooding?.kind === "country" && flooding.country === f.id;
        shape(f, wet ? LAND : tint(f.id));
        if (wet) spread(this.items.find((i) => i.id === f.id), tint(f.id));
        ctx.stroke();
      }
    } else {
      for (const i of this.items) {
        if (!near(i.center, i.reach)) continue;
        const wet = flooding?.kind === "country" && flooding.country === i.id;
        const inner = this.insideOf(i.id);
        if (inner?.regions.length && !wet) {
          const base = tint(i.id), full = colourOf(i.id);
          for (const r of inner.regions) {
            if (!near(r.center, r.reach)) continue;
            const pour = flooding?.kind === "region" && flooding.ref === r.ref;
            shape(r.shape, marks.regions.has(r.ref) && !pour ? full : base);
            if (pour) spread(r, full);
            ctx.stroke();
          }
        } else {
          shape(i.shape, wet ? LAND : tint(i.id));
          if (wet) spread(i, tint(i.id));
          ctx.stroke();
        }
      }
    }
    const big = (id) => (this.sizes.get(id) ?? 0) * R > Math.max(w, h);
    if (selected?.kind === "region" || (selected?.kind === "country" && !big(selected.country))) {
      const target = selected.kind === "region"
        ? this.insideOf(selected.country)?.regions.filter((r) => r.ref === selected.ref)
        : this.items.filter((i) => i.id === selected.country);
      ctx.strokeStyle = "#fff"; ctx.lineWidth = 2;
      target?.forEach((i) => { shape(i.shape); ctx.stroke(); });
    }

    // Shade the far edge so it reads as a ball.
    if (R < corner * 1.1) {
      const shade = ctx.createRadialGradient(cx - R * 0.12, cy - R * 0.14, R * 0.72, cx, cy, R);
      shade.addColorStop(0, "rgba(20,10,60,0)"); shade.addColorStop(1, "rgba(20,10,60,.34)");
      ctx.fillStyle = shade; ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.fill();
    }

    const dot = ([x, y], r, fill, stroke, line = 1.5) => {
      ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = fill; ctx.fill();
      ctx.lineWidth = line; ctx.strokeStyle = stroke; ctx.stroke();
    };
    // Countries too small to see still get a dot, so no island goes missing.
    for (const p of places) {
      const on = marks.countries.has(p.id), sel = selected?.kind === "country" && selected.country === p.id;
      const tiny = (this.sizes.get(p.id) ?? 0) * R < 5 || (!detailed && !this.small.has(p.id));
      if (!tiny || (!on && !sel && !detailed) || !shown(p.center)) continue;
      dot(proj(p.center), on ? 4.5 : 3.5, on ? colourOf(p.id) : LAND, sel ? "#fff" : on ? INK : EDGE, sel ? 3 : 1.2);
    }

    const taken = [];
    const label = (text, x, y, size, weight, align = "center") => {
      ctx.font = `${weight} ${size}px Gabarito, sans-serif`;
      const tw = ctx.measureText(text).width, left = align === "center" ? x - tw / 2 : x;
      const box = [left - 3, y - size * 0.7, left + tw + 3, y + size * 0.7];
      if (taken.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])) return false;
      taken.push(box);
      ctx.textAlign = "left"; ctx.textBaseline = "middle";
      ctx.lineWidth = 4; ctx.strokeStyle = "rgba(36,22,63,.72)"; ctx.strokeText(text, left, y);
      ctx.fillStyle = "#fff"; ctx.fillText(text, left, y);
      return true;
    };

    // Hidden gems: a question mark until found
    if (R > this.base * 9) {
      for (const g of marks.gems) {
        if (!shown([g.lng, g.lat])) continue;
        const [x, y] = proj([g.lng, g.lat]), s = selected?.gem === g.id ? 15 : 11;
        ctx.beginPath(); ctx.moveTo(x, y - s); ctx.lineTo(x + s * 0.85, y); ctx.lineTo(x, y + s); ctx.lineTo(x - s * 0.85, y); ctx.closePath();
        ctx.fillStyle = g.found ? GEM : INK; ctx.fill();
        ctx.lineWidth = 2; ctx.strokeStyle = g.found ? INK : GEM; ctx.stroke();
        if (!g.found) { ctx.font = "800 12px Gabarito, sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillStyle = GEM; ctx.fillText("?", x, y + 1); }
        taken.push([x - s, y - s, x + s, y + s]);
      }
    }

    // Cities: mine first, then the biggest ones in view as places left to go
    const mine = new Set(marks.cities.map((c) => c.ref));
    for (const c of marks.cities) {
      if (!shown([c.lng, c.lat])) continue;
      const [x, y] = proj([c.lng, c.lat]);
      dot([x, y], detailed ? 5 : 2.2, "#fff", INK, detailed ? 2 : 1);
      if (detailed) label(c.name, x + 10, y, 15, 700, "left");
    }
    if (detailed) {
      let left = 16;
      for (const i of this.items) {
        if (left <= 0) break;
        const inner = near(i.center, i.reach) && this.insideOf(i.id);
        if (!inner) continue;
        for (const c of inner.cities) {
          if (left <= 0) break;
          if (mine.has(c.ref) || !shown([c.lng, c.lat])) continue;
          const [x, y] = proj([c.lng, c.lat]);
          if (x < 0 || y < 0 || x > w || y > h) continue;
          if (label(c.name, x + 8, y, 13, 500, "left")) { dot([x, y], 3, SEA, "#fff", 1.5); left--; }
        }
      }
      for (const [id] of marks.countries) {
        const p = byId.get(id), size = (this.sizes.get(id) ?? 0) * R;
        if (p && size > 70 && size < Math.max(w, h) && shown(p.center)) { const [x, y] = proj(p.center); label(p.name, x, y, 17, 800); }
      }
    }
  }

  // A picture to share: the globe, the numbers and the app's name.
  poster(name, app, counts) {
    const c = document.createElement("canvas"), W = 1080, H = 1920;
    c.width = W; c.height = H;
    const ctx = c.getContext("2d"), g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, "#1B1240"); g.addColorStop(1, "#5A3FB8");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const keep = this.selected; this.selected = null;
    this.paint(ctx, W, H, [W / 2, 800], { lng: this.view.lng, lat: clamp(this.view.lat, -35, 35), R: 455 }, false);
    this.selected = keep;
    ctx.textBaseline = "alphabetic"; ctx.textAlign = "center"; ctx.fillStyle = "#fff";
    let size = 84;
    do ctx.font = `800 ${size -= 4}px Gabarito, sans-serif`; while (ctx.measureText(name).width > W - 120 && size > 36);
    ctx.fillText(name, W / 2, 210);
    counts.forEach(([n, word], i) => {
      const x = W * ((i + 0.5) / counts.length);
      ctx.font = "800 104px Gabarito, sans-serif"; ctx.fillText(n, x, 1500);
      ctx.font = "500 40px Gabarito, sans-serif"; ctx.fillText(word, x, 1560);
    });
    ctx.font = "700 44px Gabarito, sans-serif"; ctx.fillStyle = GEM; ctx.fillText(app, W / 2, 1780);
    return new Promise((ok) => c.toBlob(ok, "image/png"));
  }

  /* Touch ---------------------------------------------------------------- */

  pick(x, y) {
    const [cx, cy] = this.centre, { lng, lat, R } = this.view, here = [lng, lat];
    const proj = this.projection.translate([cx, cy]).scale(R).rotate([-lng, -lat]);
    const off = (pt) => { if (geoDistance(pt, here) > 1.5) return Infinity; const p = proj(pt); return p ? Math.hypot(p[0] - x, p[1] - y) : Infinity; };
    if (R > this.base * 9) {
      const g = this.marks.gems.map((m) => [off([m.lng, m.lat]), m]).sort((a, b) => a[0] - b[0])[0];
      if (g && g[0] < 22) return { kind: "gem", gem: g[1].id, country: g[1].country };
    }
    if (Math.hypot(x - cx, y - cy) > R) return null;
    const at = proj.invert([x, y]);
    if (!at || at.some(Number.isNaN)) return null;
    let best = 20, tiny = null;
    for (const p of places) {
      if ((this.sizes.get(p.id) ?? 0) * R > 9 || (!this.detailed && !this.marks.countries.has(p.id))) continue;
      const d = off(p.center);
      if (d < best) { best = d; tiny = p.id; }
    }
    if (tiny) return { kind: "country", country: tiny };
    const country = this.items.find((i) => geoDistance(i.center, at) <= i.reach + 0.01 && geoContains(i.shape, at))?.id;
    const inner = this.detailed && country && this.insideOf(country);
    if (inner) {
      let city = null, d0 = 18;
      for (const c of inner.cities) {
        if (Math.abs(c.lat - at[1]) * RAD * R > 20) continue;
        const d = off([c.lng, c.lat]);
        if (d < d0 - 1) { d0 = d; city = c; }
      }
      // Only cities big enough to be drawn at this zoom, or already unlocked.
      if (city && (city.size * R > 400000 || this.marks.cities.some((m) => m.ref === city.ref))) return { kind: "city", country, ref: city.ref };
      const region = inner.regions.find((r) => geoDistance(r.center, at) <= r.reach + 0.01 && geoContains(r.shape, at));
      // Tap the country first, then its states.
      if (region && this.selected?.country === country) return { kind: "region", country, ref: region.ref };
    }
    return country ? { kind: "country", country } : null;
  }

  bind() {
    const c = this.canvas, pts = new Map();
    let moved = 0, vx = 0, vy = 0, last = 0;
    const pos = (e) => { const r = c.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const turn = (dx, dy) => {
      const v = this.view, deg = 1 / (v.R * RAD);
      v.lat = clamp(v.lat + dy * deg, -85, 85);
      v.lng -= (dx * deg) / Math.max(0.25, Math.cos(v.lat * RAD));
      v.lng = ((v.lng + 540) % 360) - 180;
    };
    c.addEventListener("pointerdown", (e) => {
      this.stop();
      c.setPointerCapture(e.pointerId);
      if (!pts.size) { moved = 0; vx = vy = 0; }
      pts.set(e.pointerId, pos(e));
    });
    c.addEventListener("pointermove", (e) => {
      if (!pts.has(e.pointerId)) return;
      const before = [...pts.values()], old = pts.get(e.pointerId), now = pos(e);
      pts.set(e.pointerId, now);
      const dx = now[0] - old[0], dy = now[1] - old[1];
      moved += Math.hypot(dx, dy);
      if (pts.size === 1) {
        turn(dx, dy);
        const dt = Math.max(8, e.timeStamp - last);
        vx = 0.6 * vx + 0.4 * (dx / dt); vy = 0.6 * vy + 0.4 * (dy / dt); last = e.timeStamp;
      } else {
        const gap = (p) => Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1]) || 1;
        this.view.R = this.limit((this.view.R * gap([...pts.values()])) / gap(before));
        turn(dx / 2, dy / 2); moved = 99; vx = vy = 0;
      }
      if (!this.queued) { this.queued = true; requestAnimationFrame(() => { this.queued = false; this.draw(); }); }
    });
    const end = (e) => {
      const had = pts.delete(e.pointerId);
      if (!had || pts.size) return;
      if (e.type === "pointerup" && moved < 8) return this.onPick(this.pick(...pos(e)));
      if (calm.matches || e.timeStamp - last > 60 || Math.hypot(vx, vy) < 0.15) return this.settle();
      let t = performance.now();
      const glide = (n) => {
        const dt = Math.min(40, n - t); t = n;
        turn(vx * dt, vy * dt);
        const f = Math.exp(-dt / 280); vx *= f; vy *= f;
        this.draw();
        if (Math.hypot(vx, vy) > 0.02) this.raf = requestAnimationFrame(glide); else this.settle();
      };
      this.raf = requestAnimationFrame(glide);
    };
    c.addEventListener("pointerup", end);
    c.addEventListener("pointercancel", end);
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      this.stop();
      this.view.R = this.limit(this.view.R * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)));
      this.settle();
    }, { passive: false });
  }
}
