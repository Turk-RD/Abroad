// Small helpers. Text always goes in as text, never as HTML, so nothing a
// person types into a post or a name can run as code.
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.style.cssText = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...children.flat(9).filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

let timer;
export function toast(message, bad = false) {
  const t = document.getElementById("toast");
  t.textContent = message;
  t.className = bad ? "show bad" : "show";
  clearTimeout(timer);
  timer = setTimeout(() => { t.className = ""; }, bad ? 7000 : 3500);
}

// Runs a button or form action once at a time and reports what went wrong.
export const action = (fn) => async (e) => {
  e.preventDefault();
  const el = e.currentTarget;
  const button = el.tagName === "FORM" ? el.querySelector("button[type=submit]") : el;
  if (button.disabled) return;
  button.disabled = true;
  try { await fn(el.tagName === "FORM" ? Object.fromEntries(new FormData(el)) : undefined, el); }
  catch (err) { toast(err.message || "That didn't work. Try again.", true); }
  finally { button.disabled = false; }
};

const fmt = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });
export const date = (iso) => fmt.format(iso.length === 10 ? new Date(`${iso}T12:00`) : new Date(iso));
export const dates = (a, b) => (a && b && a !== b ? fmt.formatRange(new Date(`${a}T12:00`), new Date(`${b}T12:00`)) : a || b ? date(a || b) : "");

// Shrinks a photo. Redrawing it also drops hidden data such as GPS position.
export async function shrink(file, max) {
  let img;
  try { img = await createImageBitmap(file); }
  catch { throw new Error("That file couldn't be read as a photo. Try a JPEG or PNG."); }
  const s = Math.min(1, max / Math.max(img.width, img.height));
  const c = h("canvas");
  c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("That photo couldn't be prepared."))), "image/jpeg", 0.8));
}
