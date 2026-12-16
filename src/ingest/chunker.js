// تکه‌بندی ساختاری اسناد حقوقی.
// «والد» = یک ماده‌ی کامل (برای ارسال به مدل و نمایش)، «فرزند» = واحدهای کوچک (متن ماده، بند، تبصره) برای جستجوی دقیق.
// مزیت: جستجو روی واحد کوچک دقیق است و مدل همیشه زمینه‌ی کامل حقوقی همان ماده را می‌بیند.
import fs from 'node:fs';
import path from 'node:path';
import mammoth from 'mammoth';
import { fixChars, toEnDigits, toFaDigits, norm } from '../normalize.js';

export const DOCS = {
  law: { title: 'قانون تعیین تکلیف وضعیت ثبتی اراضی و ساختمان‌های فاقد سند رسمی', short: 'قانون', match: /قانون(?!.*آیین)(?!.*مراحل)(?!.*نمونه)/ },
  reg: { title: 'آیین‌نامه اجرایی قانون تعیین تکلیف', short: 'آیین‌نامه', match: /آیین|آئین|ایین/ },
  proc: { title: 'مراحل اجرایی تجربی قانون تعیین تکلیف', short: 'مراحل اجرایی', match: /مراحل/ },
};

// تشخیص نوع فایل از نام آن (پیشوند ۱/۲/۳ یا کلیدواژه)
export function docKeyOf(fileName) {
  const n = fixChars(fileName);
  if (/^\s*1\s*-/.test(n)) return 'law';
  if (/^\s*2\s*-/.test(n)) return 'reg';
  if (/^\s*3\s*-/.test(n)) return 'proc';
  if (DOCS.reg.match.test(n)) return 'reg';
  if (DOCS.proc.match.test(n)) return 'proc';
  if (DOCS.law.match.test(n)) return 'law';
  return null;
}

export async function readDocx(file) {
  const { value } = await mammoth.extractRawText({ path: file });
  return value.split(/\n/).map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

const DASH = '[ـ\\-–—:]';
const RE_ARTICLE = new RegExp(`^ماده\\s*([0-9۰-۹]+)\\s*${DASH}\\s*`);
const RE_NOTE = new RegExp(`^تبصره\\s*([0-9۰-۹]*)\\s*${DASH}\\s*`);
const RE_BAND = new RegExp(`^(الف|ب|پ|ت|ث|ج|چ|ح|د)\\s*${DASH}\\s*`);
const RE_ITEM = /^([0-9۰-۹]{1,2})\s*[-ـ]\s*/;
const BAND_ORDER = ['الف', 'ب', 'پ', 'ت', 'ث', 'ج', 'چ', 'ح', 'د'];

const fa = n => toFaDigits(String(n));

// ---------- قانون و آیین‌نامه: ساختار ماده/بند/تبصره ----------
export function chunkLegal(docKey, paras) {
  const doc = DOCS[docKey];
  const articles = [];
  const head = [], tail = [];
  let cur = null, lastUnit = null;

  for (const raw of paras) {
    // «ـ» (کشیده) در این اسناد جداکننده‌ی شماره‌ی ماده است؛ پس اینجا حذف نمی‌شود
    const p = String(raw).replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/(\p{L})\u0640+(?=\p{L})/gu, '$1');
    let m;
    if ((m = p.match(RE_ARTICLE))) {
      cur = { n: Number(toEnDigits(m[1])), body: [p.slice(m[0].length)], units: [] };
      articles.push(cur); lastUnit = null; continue;
    }
    if (!cur) { head.push(p); continue; }
    // پاراگراف پایانی تصویب («قانون فوق مشتمل بر…»، «این آیین نامه در … ماده»)
    if (/^(قانون فوق مشتمل|این آیین ?نامه در|رئیس مجلس|آیت ?اله|آیت ?الله)/.test(p) || tail.length) { tail.push(p); continue; }
    if ((m = p.match(RE_NOTE))) {
      const k = cur.units.filter(u => u.type === 'note').length + 1;
      lastUnit = { type: 'note', n: m[1] ? Number(toEnDigits(m[1])) : k, numbered: !!m[1], text: [p.slice(m[0].length)] };
      cur.units.push(lastUnit); continue;
    }
    if ((m = p.match(RE_BAND))) {
      lastUnit = { type: 'band', n: BAND_ORDER.indexOf(m[1]) + 1, letter: m[1], text: [p.slice(m[0].length)] };
      cur.units.push(lastUnit); continue;
    }
    if ((m = p.match(RE_ITEM))) {
      // بندهای شماره‌دار: اگر زیر یک بند حرفی باشند جزو همان بندند، وگرنه واحد مستقل
      if (lastUnit && lastUnit.type === 'band') { lastUnit.text.push(p); continue; }
      lastUnit = { type: 'item', n: Number(toEnDigits(m[1])), text: [p.slice(m[0].length)] };
      cur.units.push(lastUnit); continue;
    }
    // ادامه‌ی پاراگراف قبلی (مثلاً بند دوم تبصره ۲ ماده ۱۷ قانون یا بند دوم ماده ۵ آیین‌نامه)
    if (lastUnit) lastUnit.text.push(p); else cur.body.push(p);
  }

  const parents = [], children = [];
  const docLabel = doc.short;
  const title = head[0] || doc.title;

  if (head.length > 1 || docKey === 'reg') {
    const text = head.slice(1).join('\n');
    if (text) {
      parents.push({ ref: `${docKey}:intro`, doc: docKey, label: `مقدمه‌ی ${docLabel}`, text: `${title}\n${text}` });
      children.push(child(docKey, `${docKey}:intro`, `${docKey}:intro:0`, `مقدمه‌ی ${docLabel}`, 'preamble', text, `${title}. `));
    }
  }

  for (const a of articles) {
    const pref = `${docKey}:m${a.n}`;
    const label = `ماده ${fa(a.n)} ${docLabel}`;
    const lines = [`ماده ${fa(a.n)}ـ ${a.body.join('\n')}`];
    for (const u of a.units) lines.push(unitTitle(u) + 'ـ ' + u.text.join('\n'));
    parents.push({ ref: pref, doc: docKey, article: a.n, label, text: lines.join('\n') });

    const bodyText = a.body.join('\n');
    const lead = bodyText.slice(0, 220);
    // متن خود ماده؛ اگر بلند باشد به پنجره‌های جمله‌ای با هم‌پوشانی تقسیم می‌شود
    windows(bodyText).forEach((w, i, all) =>
      children.push(child(docKey, pref, `${pref}:body${all.length > 1 ? '#' + (i + 1) : ''}`, label, 'body', w, `${doc.title} - ${label}: `, a.n)));
    for (const u of a.units) {
      const ut = unitTitle(u);
      const kind = u.type;
      const ctx = kind === 'note' ? `${doc.title} - ${label} - ${ut}: ` : `${doc.title} - ${label} (${lead}…) - ${ut}: `;
      windows(u.text.join('\n')).forEach((w, i, all) =>
        children.push(child(docKey, pref, `${pref}:${kind[0]}${u.n}${all.length > 1 ? '#' + (i + 1) : ''}`, `${ut} ${label}`, kind, w, ctx, a.n)));
    }
  }

  if (tail.length) {
    const text = tail.join('\n');
    parents.push({ ref: `${docKey}:end`, doc: docKey, label: `مشخصات تصویب ${docLabel}`, text });
    children.push(child(docKey, `${docKey}:end`, `${docKey}:end:0`, `مشخصات تصویب ${docLabel}`, 'preamble', text, `${doc.title} - تصویب و تعداد مواد: `));
  }
  return { title, parents, children };
}

function unitTitle(u) {
  if (u.type === 'note') return u.numbered ? `تبصره ${fa(u.n)}` : 'تبصره';
  if (u.type === 'band') return `بند ${u.letter}`;
  return `بند ${fa(u.n)}`;
}

function child(doc, parent, ref, label, kind, text, ctx, article = null) {
  return { doc, parent, ref, label, kind, article, text, searchText: ctx + text };
}

// پنجره‌های جمله‌ای ~۵۰۰ نویسه با یک جمله هم‌پوشانی
export function windows(text, max = 520) {
  if (text.length <= max + 180) return [text];
  const sents = text.split(/(?<=[.؛!؟?])\s+/).filter(Boolean);
  const out = [];
  let cur = [];
  for (const s of sents) {
    if (cur.length && (cur.join(' ').length + s.length) > max) {
      out.push(cur.join(' '));
      // هم‌پوشانی یک جمله؛ فقط اگر پنجره بیش از یک جمله داشت و جمله‌ی آخر کوتاه بود (وگرنه تکرار کامل می‌شود)
      const last = cur[cur.length - 1];
      cur = cur.length > 1 && last.length < max / 2 ? [last] : [];
    }
    cur.push(s);
  }
  if (cur.length) out.push(cur.join(' '));
  // پنجره‌ی آخرِ خیلی کوتاه به قبلی می‌چسبد
  if (out.length > 1 && out[out.length - 1].length < 160) { const last = out.pop(); out[out.length - 1] += ' ' + last; }
  return out;
}

// ---------- سند مراحل اجرایی: بخش‌بندی بر اساس سرفصل‌ها ----------
// سرفصل اصلی: سطرهای کوتاهی که با «:» تمام می‌شوند، یا «۱- …:»، یا الگوهای شناخته‌شده‌ی این سند
const TOP_HINTS = /^(جلسه\s|تکمیل اطلاعات|مراحل طی پرونده|تایید یا رد پرونده|کارشناسی\s*:|\d-\s*دلایل رد|\d-\s*شرایط بعد|\d-\s*طرح در هی|آگهی\s*:|معترض به آگهی|\d-\s*سوالاتی|موارد قانونی)/;
const SUB_HINTS = /^(\d-\d\s*:\s*\S[^:]{0,40}:\s*$|بررسی توسط رئیس|نظرات هیات|پاسخ نیاز به اصلاح|اعلام موافقت مشروط|تعرض های)/;
const META = /^(\d-\s*سوالاتی|موارد قانونی)/;

export function chunkNotes(docKey, paras) {
  const doc = DOCS[docKey];
  const sections = [];
  let sec = null;
  for (const raw of paras) {
    const p = fixChars(raw).trim();
    if (!p) continue;
    const isTop = TOP_HINTS.test(p) || (p.length <= 45 && /:\s*$/.test(p) && !/^\d-\d/.test(p) && !SUB_HINTS.test(p));
    if (isTop || !sec) {
      const title = p.replace(/\s*:\s*$/, '').split(/\s:\s|\s:(?=\S)/)[0].replace(/[:؟?]\s*$/, '').trim();
      sec = { title: title.length > 70 ? title.slice(0, 70) + '…' : title, lines: [p], meta: META.test(p) };
      sections.push(sec);
    } else sec.lines.push(p);
  }

  const parents = [], children = [];
  sections.forEach((s, i) => {
    const pref = `${docKey}:s${i + 1}`;
    const label = `${doc.short} › ${s.title}`;
    const text = s.lines.join('\n');
    parents.push({ ref: pref, doc: docKey, label, text, meta: s.meta });
    // فرزندان: گروه‌بندی سطرها تا ~۵۰۰ نویسه، با شکستن روی زیرسرفصل‌ها
    const groups = [];
    let g = [], sub = '';
    for (const line of s.lines.slice(1)) {
      if (SUB_HINTS.test(line) && g.length) { groups.push({ sub, lines: g }); g = []; }
      if (SUB_HINTS.test(line)) sub = line.replace(/\s*:\s*$/, '');
      if (g.join(' ').length + line.length > 520 && g.length) { groups.push({ sub, lines: g }); g = []; }
      g.push(line);
    }
    if (g.length) groups.push({ sub, lines: g });
    if (!groups.length) groups.push({ sub: '', lines: [s.lines[0]] });
    groups.forEach((gr, k) => {
      const h = s.lines[0].replace(/\s*:\s*$/, '');
      const ctx = `${doc.title} - ${h}${gr.sub ? ' - ' + gr.sub : ''}: `;
      children.push({ ...child(docKey, pref, `${pref}:${k}`, label, s.meta ? 'meta' : 'section', gr.lines.join('\n'), ctx), meta: s.meta });
    });
  });
  return { title: doc.title, parents, children };
}

export async function chunkFile(file) {
  const key = docKeyOf(path.basename(file));
  if (!key) return null;
  const paras = await readDocx(file);
  const out = key === 'proc' ? chunkNotes(key, paras) : chunkLegal(key, paras);
  for (const c of out.children) c.norm = norm(c.searchText);
  return { key, file: path.basename(file), ...out };
}

export async function chunkAll(dir) {
  const files = fs.readdirSync(dir).filter(f => /\.docx$/i.test(f) && !f.startsWith('~'));
  const docs = [];
  for (const f of files) { const d = await chunkFile(path.join(dir, f)); if (d) docs.push(d); }
  return docs;
}
