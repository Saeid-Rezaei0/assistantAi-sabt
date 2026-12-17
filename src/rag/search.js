// چهار روش جستجو روی PostgreSQL:
//  ۱) معنایی (semantic): شباهت کسینوسی بردارها با pgvector (ایندکس HNSW)
//  ۲) کلمه‌ای (keyword): BM25 روی واژه‌های نرمال و ریشه‌یابی‌شده (جدول chunk_terms)
//  ۳) فازی (fuzzy): شباهت سه‌حرفی pg_trgm برای غلط تایپی و خطای تشخیص گفتار
//  ۴) ترکیبی (hybrid): ادغام رتبه‌ها با RRF + تقویت ارجاع مستقیم به ماده/تبصره
import { q, toVec } from '../db.js';
import { config, hasAI } from '../config.js';
import { norm, terms, STOP, parseNumberWord, toFaDigits } from '../normalize.js';
import { embedQuery } from '../llm.js';
import { getSection } from '../sources.js';

export const METHODS = ['hybrid', 'semantic', 'keyword', 'fuzzy'];
const K1 = 1.2, B = 0.75, RRF_K = 60;

export async function searchSemantic(vec, k = 12) {
  const r = await q(`SELECT id, ref, parent, 1 - (embedding <=> $1::vector) AS score FROM chunks
                     WHERE embedding IS NOT NULL ORDER BY embedding <=> $1::vector LIMIT $2`, [toVec(vec), k]);
  return r.rows.map(x => ({ ...x, score: Number(x.score) }));
}

// weights: وزن هر واژه (واژه‌ی خود سؤال ۱، واژه‌ی هم‌معنای افزوده ۰٫۵)
export async function searchKeyword(tokens, k = 12, phrases = [], weights = null) {
  if (!tokens.length) return [];
  const w = weights || tokens.map(() => 1);
  const r = await q(`
    WITH qt AS (SELECT term, max(w) AS w FROM unnest($1::text[], $5::float8[]) AS u(term, w) GROUP BY term),
    st AS (SELECT count(*)::float AS n, GREATEST(avg(len), 1)::float AS avgdl FROM chunks),
    df AS (SELECT ct.term, count(*)::float AS df FROM chunk_terms ct JOIN qt USING (term) GROUP BY ct.term)
    SELECT c.id, c.ref, c.parent,
      sum(qt.w * ln(1 + (st.n - df.df + 0.5) / (df.df + 0.5)) * (ct.tf * ($3::float8 + 1)) / (ct.tf + $3::float8 * (1 - $4::float8 + $4::float8 * c.len / st.avgdl))) AS score,
      array_agg(ct.term) AS matched
    FROM chunk_terms ct JOIN df USING (term) JOIN qt USING (term) JOIN chunks c ON c.id = ct.chunk_id CROSS JOIN st
    GROUP BY c.id, c.ref, c.parent ORDER BY score DESC LIMIT $2`, [tokens, 80, K1, B, w]);
  const hits = r.rows.map(x => ({ ...x, score: Number(x.score) }));
  // عبارت‌های دوکلمه‌ای («ثبت نام»، «حق الزحمه»، «دفتر املاک») در فارسی با فاصله نوشته می‌شوند؛ تطبیق عینی عبارت امتیاز اضافه دارد
  if (phrases.length) {
    const ph = await q(`SELECT c.id, count(*)::int AS n FROM chunks c, unnest($1::text[]) p WHERE c.norm LIKE '%' || p || '%' GROUP BY c.id`, [phrases]);
    const byId = new Map(hits.map(h => [h.id, h]));
    for (const row of ph.rows) { const h = byId.get(row.id); if (h) h.score += 1.5 * row.n; }
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, k);
}

export function phrasesOf(question) {
  const w = norm(question).split(' ');
  const out = [];
  for (let i = 0; i < w.length - 1; i++) if (!STOP.has(w[i]) && !STOP.has(w[i + 1]) && w[i].length > 1 && w[i + 1].length > 1) out.push(w[i] + ' ' + w[i + 1]);
  return out;
}

export async function searchFuzzy(words, k = 12) {
  const ws = words.filter(w => w.length >= 3);
  if (!ws.length) return [];
  if (!vocab) await loadVocab();
  // وزن هر واژه = IDF آن (واژه‌ی ناشناخته/کمیاب مهم‌تر از واژه‌ی پرتکرار)
  const idf = ws.map(w => { const df = vocab.df.get(terms(w)[0] ?? w) || 0; return Math.log(1 + (vocab.n - df + 0.5) / (df + 0.5)); });
  const r = await q(`
    SELECT c.id, c.ref, c.parent, sum(x.ws * x.w) AS score, array_agg(x.t) FILTER (WHERE x.ws >= 0.75) AS matched, json_object_agg(x.t, x.ws) AS sims
    FROM chunks c, LATERAL (SELECT u.t, u.w, word_similarity(u.t, c.norm) AS ws FROM unnest($1::text[], $3::float8[]) AS u(t, w)) x
    WHERE x.ws >= 0.6 GROUP BY c.id, c.ref, c.parent ORDER BY score DESC, c.id LIMIT $2`, [ws, k, idf]);
  return r.rows.map(x => ({ ...x, matched: x.matched || [], score: Number(x.score) }));
}

// بسامد سندی واژه‌ها (برای انتخاب واژه‌های کمیاب/ناشناخته در جستجوی فازی)
let vocab = null;
export async function loadVocab() {
  const r = await q('SELECT term, count(*)::int AS df FROM chunk_terms GROUP BY term');
  const n = (await q('SELECT count(*)::int AS n FROM chunks')).rows[0].n;
  vocab = { df: new Map(r.rows.map(x => [x.term, x.df])), n: Math.max(n, 1) };
  return vocab.df.size;
}
const dfRatio = w => (vocab.df.get(terms(w)[0] ?? w) || 0) / vocab.n;

// ارجاع مستقیم: «ماده ۱۰ آیین نامه»، «تبصره ۲ ماده ۸ قانون»، «ماده سوم»
const NUM = '(\\d+|[\\p{L}]+(?: و [\\p{L}]+)?)';
export function detectRefs(question) {
  const t = norm(question);
  const out = [];
  const docHint = /(ایین ?نامه|ایین نامه|اییننامه)/.test(t) ? 'reg' : /قانون/.test(t) ? 'law' : /مراحل اجرایی/.test(t) ? 'proc' : null;
  const re = new RegExp(`ماده(?:ی| ی)? ${NUM}`, 'gu');
  for (const m of t.matchAll(re)) {
    const n = parseNumberWord(m[1]) ?? parseNumberWord(m[1].split(' ')[0]);
    if (!n) continue;
    // تبصره‌ی نزدیک همین ماده
    const near = t.slice(Math.max(0, m.index - 20), m.index + m[0].length + 20);
    const nm = near.match(new RegExp(`تبصره(?:ی| ی)? ${NUM}`, 'u'));
    const note = nm ? parseNumberWord(nm[1]) ?? 1 : (/تبصره/.test(near) ? 1 : null);
    const docs = docHint ? [docHint] : ['law', 'reg'];
    for (const d of docs) if (getSection(`${d}:m${n}`)) out.push({ doc: d, article: n, note, ref: `${d}:m${n}`, noteRef: note ? `${d}:m${n}:n${note}` : null });
  }
  return out;
}

// گسترش پرسش با واژه‌نامه‌ی کوچک حوزه (واژه‌ی محاوره‌ای/مفهومی → واژه‌ی متن سند). فقط برای جستجوی کلمه‌ای؛
// در «پوشش» سؤال حساب نمی‌شود تا دروازه‌ی ارتباط را سست نکند. جستجوی معنایی این فاصله را خودش پر می‌کند.
const THESAURUS = [
  ['اعضا عضو ترکیب', 'حضور قاضی رئیس'],
  ['هزینه پول مبلغ تعرفه دستمزد', 'هزینه دستمزد الزحمه ریال درصد'],
  ['مهلت فرصت وقت', 'مهلت مدت ظرف'],
  ['شکایت', 'اعتراض دادخواست'],
  ['مدرک مدارک', 'مدارک مستندات مصدق اسکن'],
  ['ثبت‌نام درخواست تقاضا', 'تقاضا درخواست متقاضی تقاضانامه درگاه'],
  ['وقف وقفی اوقاف', 'موقوفه اوقاف متولی وقفنامه'],
  ['دفترخانه محضر', 'دفاتر دفترخانه اسناد رسمی'],
  ['روزنامه اطلاعیه', 'آگهی'],
  ['شامل مشمول', 'شمول مشمول'],
  ['دولتی', 'دولتی ملی موات'],
  ['وظیفه وظایف تکلیف', 'مکلف موظف'],
];
const EXPAND = new Map();
for (const [from, to] of THESAURUS) { const add = terms(to); for (const f of terms(from)) EXPAND.set(f, [...new Set([...(EXPAND.get(f) || []), ...add])]); }
function expand(tokens) {
  const extra = [...new Set(tokens.flatMap(t => EXPAND.get(t) || []))].filter(t => !tokens.includes(t));
  return { terms: [...tokens, ...extra], weights: [...tokens.map(() => 1), ...extra.map(() => 0.5)] };
}

// جستجوی کامل با یک روش یا ترکیبی؛ خروجی: بخش‌های والد مرتب‌شده + سیگنال‌های ارتباط سؤال با اسناد
export async function search(question, { mode = 'hybrid', k = config.rag.topK, vec = null } = {}) {
  const tokens = [...new Set(terms(question))];
  if (!vocab) await loadVocab();
  const allWords = [...new Set(norm(question).split(' ').filter(w => w && !STOP.has(w)))];
  // در حالت ترکیبی، فازی فقط برای واژه‌های ناشناخته (احتمالاً غلط‌املایی/خطای گفتار) به کار می‌رود؛ واژه‌ی شناخته را جستجوی کلمه‌ای دقیق‌تر پیدا می‌کند
  const words = mode === 'fuzzy' ? allWords : allWords.filter(w => dfRatio(w) === 0);
  const refs = detectRefs(question);
  const useSem = (mode === 'hybrid' || mode === 'semantic') && hasAI();
  const semAvailable = useSem && (await q('SELECT 1 FROM chunks WHERE embedding IS NOT NULL LIMIT 1')).rowCount > 0;

  let embedUsage = null;
  if (semAvailable && !vec) { const e = await embedQuery(norm(question)); vec = e.vec; embedUsage = e.cached ? 'cache' : 'api'; }

  const ex = expand(tokens);
  const [sem, kw, fz] = await Promise.all([
    semAvailable ? searchSemantic(vec, 14) : [],
    mode === 'hybrid' || mode === 'keyword' ? searchKeyword(ex.terms, 14, phrasesOf(question), ex.weights) : [],
    mode === 'hybrid' || mode === 'fuzzy' ? searchFuzzy(words, 14) : [],
  ]);

  // RRF با وزن پویا: اگر بیشتر واژه‌های سؤال در اسناد نباشند (غلط تایپی/گفتاری)، وزن فازی بیشتر و وزن کلمه‌ای کمتر می‌شود
  const known = tokens.length ? tokens.filter(t => vocab.df.has(t)).length / tokens.length : 1;
  const W = { semantic: 1.0, keyword: 0.4 + 0.6 * known, fuzzy: mode === 'fuzzy' ? 1 : 0.4 + 0.6 * (1 - known) };
  const lists = { semantic: sem, keyword: kw, fuzzy: fz };
  const byChunk = new Map();
  for (const [method, list] of Object.entries(lists)) {
    list.forEach((hit, i) => {
      const e = byChunk.get(hit.id) || { id: hit.id, ref: hit.ref, parent: hit.parent, score: 0, methods: {} };
      e.score += W[method] / (RRF_K + i + 1);
      e.methods[method] = { rank: i + 1, score: +hit.score.toFixed(4) };
      byChunk.set(hit.id, e);
    });
  }
  // تقویت ارجاع مستقیم (کاربر خودش ماده را نام برده است)
  for (const r of refs) {
    for (const e of byChunk.values()) if (e.parent === r.ref) e.score += (r.noteRef && e.ref.startsWith(r.noteRef) ? 3 : 1.5) / RRF_K;
    if (![...byChunk.values()].some(e => e.parent === r.ref)) {
      const c = (await q('SELECT id, ref, parent FROM chunks WHERE parent=$1 ORDER BY id LIMIT 1', [r.ref])).rows[0];
      if (c) byChunk.set(c.id, { ...c, score: 2 / RRF_K, methods: { reference: { rank: 1, score: 1 } } });
    }
  }

  // تجمیع روی والد (ماده/بخش): بهترین تکه + سهم کمی از دومی و سومی (ماده‌ی پرتکه نباید فقط به‌خاطر تعداد بالا بیاید)
  const parents = new Map();
  const SHARE = [1, 0.3, 0.15];
  for (const e of [...byChunk.values()].sort((a, b) => b.score - a.score)) {
    const sec = getSection(e.parent);
    const weight = sec?.meta ? 0.5 : 1;  // بخش «سؤالات/موارد درخواستی» دانش نیست؛ وزن کمتر
    const p = parents.get(e.parent) || { ref: e.parent, label: sec?.label || e.parent, score: 0, chunks: [], methods: new Set(), meta: !!sec?.meta };
    p.score += (SHARE[p.chunks.length] ?? 0) * e.score * weight;
    p.chunks.push(e.ref);
    Object.keys(e.methods).forEach(m => p.methods.add(m));
    parents.set(e.parent, p);
  }
  const ranked = [...parents.values()].sort((a, b) => b.score - a.score).slice(0, k)
    .map(p => ({ ...p, methods: [...p.methods], score: +p.score.toFixed(5) }));

  // سیگنال‌ها: بیشترین شباهت معنایی و «پوشش» واژه‌های سؤال در نتایج برتر.
  // پوشش با وزن IDF: واژه‌ی کمیاب/ناشناخته («دلار»، «فوتبال») وزن زیاد دارد و واژه‌ی عام («قیمت»، «آب») وزن کم؛
  // واژه‌ای پوشش‌یافته است که عیناً، با هم‌معنا یا با تطبیق فازی قوی (غلط تایپی) در بخش‌های برتر پیدا شود.
  const top = new Set(ranked.slice(0, 3).flatMap(p => p.chunks));
  const kwMatched = new Set(kw.filter(h => top.has(h.ref)).flatMap(h => h.matched));
  const fuzzyBest = new Map();
  // واژه‌ی کوتاه (≤۴ حرف) با سه‌حرفی‌ها به واژه‌های بی‌ربط می‌چسبد («دلار»≈«دلایل») → اعتبار فازی فقط برای ≥۵ حرف و شباهت ≥۰٫۷
  for (const h of fz) if (top.has(h.ref)) for (const [w, ws] of Object.entries(h.sims || {})) { if (w.length < 5 || ws < 0.7) continue; const t = terms(w)[0] ?? w; fuzzyBest.set(t, Math.max(fuzzyBest.get(t) || 0, ws)); }
  const idfMax = Math.log(1 + (vocab.n + 0.5) / 0.5);
  const idfOf = t => { const df = vocab.df.get(t) || 0; return df ? Math.log(1 + (vocab.n - df + 0.5) / (df + 0.5)) : idfMax; };
  const credit = t => kwMatched.has(t) || (EXPAND.get(t) || []).some(x => kwMatched.has(x)) ? 1 : fuzzyBest.get(t) || 0;
  const wsum = tokens.reduce((a, t) => a + idfOf(t), 0);
  const evidence = tokens.reduce((a, t) => a + (vocab.df.has(t) ? idfOf(t) * credit(t) : 0), 0); // وزن واژه‌های شناخته‌ی تطبیق‌یافته
  const coverage = wsum ? tokens.reduce((a, t) => a + idfOf(t) * credit(t), 0) / wsum : 0;
  const maxSim = sem.length ? sem[0].score : null;

  return {
    results: ranked, tokens, refs, vec, embedUsage,
    signals: { maxSim, coverage: +coverage.toFixed(2), evidence: +evidence.toFixed(1), keywordHits: kw.length, semantic: semAvailable, mode },
    raw: { semantic: sem.slice(0, 5).map(h => [h.ref, +h.score.toFixed(3)]), keyword: kw.slice(0, 5).map(h => [h.ref, +h.score.toFixed(2)]), fuzzy: fz.slice(0, 5).map(h => [h.ref, +h.score.toFixed(2)]) },
  };
}

// ساخت متن زمینه با بودجه‌ی نویسه (کنترل توکن): ماده‌ی کوتاه کامل، ماده‌ی بلند فقط بخش‌های یافت‌شده
const FULL_TEXT = 2700;
export async function buildContext(results, budget = config.rag.contextChars) {
  const out = [];
  let used = 0;
  // «فهرست سؤالات» دانش نیست و فقط وقتی فرستاده می‌شود که منبع دیگری نباشد؛ مگر خودش حکم داشته باشد (مثل سقف ۶ ماه در بند ۳-۲)
  const useful = p => !p.meta || /(باید|حداکثر|ظرف)/.test(getSection(p.ref)?.text || '');
  const pool = results.some(useful) ? results.filter(useful) : results;
  for (const p of pool) {
    const sec = getSection(p.ref);
    if (!sec) continue;
    let text = sec.text;
    if (text.length > FULL_TEXT) { // ماده‌ی معمولی همیشه کامل می‌رود تا تبصره‌ی لازم جا نماند
      const rows = (await q('SELECT ref, kind, text FROM chunks WHERE parent=$1 ORDER BY id', [p.ref])).rows;
      const hit = new Set(p.chunks);
      const parts = [];
      // متن اصلی ماده برای زمینه (اگر خودش پیدا نشده بود، خلاصه‌ی ابتدایی)
      const body = rows.filter(r => r.kind === 'body' || r.kind === 'preamble' || r.kind === 'section');
      const bodyHit = body.some(r => hit.has(r.ref));
      if (!bodyHit && body[0] && !hit.has(body[0].ref)) parts.push(body[0].text.slice(0, 320) + (body[0].text.length > 320 ? '…' : ''));
      let lastIdx = -2;
      rows.forEach((r, i) => {
        if (!hit.has(r.ref)) return;
        if (lastIdx >= 0 && i !== lastIdx + 1) parts.push('…');
        parts.push(unitPrefix(r.ref) + r.text);
        lastIdx = i;
      });
      text = `${sec.label}:\n${parts.join('\n')}`;
    }
    if (used && used + text.length > budget) {
      if (out.length >= 2) break;
      text = text.slice(0, Math.max(400, budget - used)) + '…';
    }
    out.push({ ref: p.ref, label: sec.label, text: plainMoney(text) });
    used += text.length;
    if (used >= budget) break;
  }
  // شناسنامه‌ی دو سند (تاریخ تصویب، تعداد ماده و تبصره): کوتاه است و همیشه می‌رود تا تاریخ قانون و آیین‌نامه با هم اشتباه نشود
  for (const ref of ['law:end', 'reg:end']) { const s = getSection(ref); if (s && !out.some(o => o.ref === ref)) out.push({ ref, label: s.label, text: s.text }); }
  return out;
}

// مبلغ در متن سند به شکل «-/000/300 ریال» نوشته شده است؛ برای مدل به شکل «300000 ریال»
export const plainMoney = t => t.replace(/-\/000\/(\d+)/g, (_, n) => n + '000');

function unitPrefix(ref) {
  const m = ref.match(/:(n|b|i)(\d+)/);
  if (!m) return '';
  return m[1] === 'n' ? `تبصره ${toFaDigits(m[2])}ـ ` : m[1] === 'b' ? `بند ${['الف', 'ب', 'پ', 'ت', 'ث', 'ج', 'چ'][m[2] - 1] || m[2]}ـ ` : `${toFaDigits(m[2])}ـ `;
}
