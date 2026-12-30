// Everything drawn as SVG: passport stamps, gems and tab icons.
import { inkOf } from "./places.js";
import { date } from "./ui.js";

const NS = "http://www.w3.org/2000/svg";
export function svg(tag, props = {}, ...children) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(props)) el.setAttribute(k, v);
  el.append(...children.flat().filter(Boolean));
  return el;
}

const seedOf = (text) => [...text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const ring = (n, r, inner) => Array.from({ length: n * 2 }, (_, i) => {
  const a = (Math.PI * i) / n, d = i % 2 ? inner : r;
  return `${(80 + d * Math.sin(a)).toFixed(1)},${(60 - d * Math.cos(a) * 0.98).toFixed(1)}`;
}).join(" ");
const FRAMES = [
  { w: 128, part: (o) => svg("rect", { x: 5 + o, y: 17 + o, width: 150 - 2 * o, height: 86 - 2 * o, rx: 9 - o / 2 }) },
  { w: 84, part: (o) => svg("circle", { cx: 80, cy: 60, r: 54 - o }) },
  { w: 112, part: (o) => svg("ellipse", { cx: 80, cy: 60, rx: 75 - o, ry: 48 - o }) },
  { w: 108, part: (o) => svg("polygon", { points: `${32 + o * 0.6},${15 + o} ${128 - o * 0.6},${15 + o} ${156 - o * 1.2},60 ${128 - o * 0.6},${105 - o} ${32 + o * 0.6},${105 - o} ${4 + o * 1.2},60` }) },
  { w: 80, part: (o) => svg("polygon", { points: ring(18, 57 - o, 53 - o) }) },
];

function lines(name, width) {
  const words = name.split(" ");
  let best = [name], score = name.length;
  for (let i = 1; i < words.length; i++) {
    const pair = [words.slice(0, i).join(" "), words.slice(i).join(" ")], longest = Math.max(...pair.map((p) => p.length));
    if (longest < score) { score = longest; best = pair; }
  }
  if (name.length * 11 < width) best = [name];
  return { rows: best, size: Math.min(best.length > 1 ? 19 : 25, width / (Math.max(...best.map((b) => b.length)) * 0.56)) };
}

// A country's stamp always has the same shape and tilt. Dashed: added by hand.
export function stamp(country, name, { source, at }, extra = "") {
  const seed = seedOf(country + name), f = FRAMES[seed % FRAMES.length], by = source === "manual";
  const { rows, size } = lines(name, f.w), ink = inkOf(country), y = 60 - (rows.length - 1) * size * 0.5;
  const text = (t, yy, s, weight) => { const e = svg("text", { x: 80, y: yy, "font-size": s, "font-weight": weight, "text-anchor": "middle", "dominant-baseline": "central", fill: ink, stroke: "none" }); e.textContent = t; return e; };
  return svg("svg", { viewBox: "0 0 160 120", class: `stamp ${extra}`, role: "img", "aria-label": `${name}, ${by ? "added by hand" : date(at)}`, style: `--tilt:${((seed >> 4) % 15) - 7}deg` },
    svg("g", { fill: "none", stroke: ink, "stroke-width": 3, "stroke-linejoin": "round", ...(by ? { "stroke-dasharray": "7 5" } : {}) }, f.part(0)),
    !by && svg("g", { fill: "none", stroke: ink, "stroke-width": 1.2 }, f.part(6)),
    text(by ? "been here" : "arrived", 32, 11, 600),
    rows.map((r, i) => text(r, y + i * size, size.toFixed(1), 850)),
    text(by ? "by hand" : date(at), 89, 11, 600));
}

export function gemArt(found, size = 44) {
  const line = { stroke: "#24163F", "stroke-width": 2, "stroke-linejoin": "round" };
  return svg("svg", { viewBox: "0 0 48 48", width: size, height: size, "aria-hidden": "true" },
    svg("path", { d: "M14 7h20l10 13-20 23L4 20z", fill: found ? "#FFE27A" : "#DDD6F0", ...line }),
    svg("path", { d: "M14 7l10 13L34 7M4 20h40M24 20v23", fill: "none", ...line, "stroke-width": 1.5, ...(found ? {} : { stroke: "#9C8FC0" }) }));
}

const ICONS = {
  globe: "M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  gems: "M7 4h10l4 6-9 10L3 10zM3 10h18M7 4l5 6 5-6M12 10v10",
  trips: "M4 6h16v13H4zM4 15l5-5 4 4 3-3 4 4M16 9.5v.01",
  friends: "M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20c0-4 3-6 6.500-6s6.500 2 6.500 6M16 4.500a3.500 3.500 0 010 6.500M18 14.500c2.200.8 3.500 2.700 3.500 5.500",
  passport: "M5 3h14v18H5zM12 7a3.500 3.500 0 100 7 3.500 3.500 0 000-7zM9 17.500h6",
};
export const icon = (name) => svg("svg", { viewBox: "0 0 24 24", width: 25, height: 25, fill: "none", stroke: "currentColor", "stroke-width": 1.9, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" },
  svg("path", { d: ICONS[name] }));
