// فهرست بخش‌های اسناد در حافظه (برای ارجاع‌ها و نمایش متن کامل ماده بدون هزینه)
import { q } from './db.js';
import { norm } from './normalize.js';

let sections = new Map();

export async function loadSections() {
  const rows = (await q('SELECT ref, doc, label, article, text, meta FROM sections')).rows;
  sections = new Map(rows.map(r => [r.ref, r]));
  return sections.size;
}

// «proc@کارشناسی» → اولین بخش سند مراحل اجرایی با این سرفصل
export function resolveRef(ref) {
  if (!ref) return null;
  if (sections.has(ref)) return ref;
  const m = String(ref).match(/^(\w+)@(.+)$/);
  if (m) {
    const want = norm(m[2]);
    for (const s of sections.values()) if (s.doc === m[1] && norm(s.label.split('›').pop()).includes(want)) return s.ref;
  }
  return null;
}

export function getSection(ref) { const r = resolveRef(ref); return r ? sections.get(r) : null; }
export const allSections = () => [...sections.values()];

// برچسب کوتاه برای نمایش در چیپ‌ها
export function refLabel(ref) { return getSection(ref)?.label || ref; }

export function citation(ref) {
  const s = getSection(ref);
  return s ? { ref: s.ref, label: s.label } : null;
}
