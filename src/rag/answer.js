// دستیار ۱ (قوانین و مقررات): پاسخ فقط از سه سند قانون، آیین‌نامه و مراحل اجرایی.
// ترتیب ارزان به گران: کش دقیق ← ارجاع مستقیم به ماده (بدون مدل) ← جستجو ← دروازه‌ی ارتباط (رد بدون مدل) ← کش معنایی ← مدل
import { config, hasAI, REFUSAL } from '../config.js';
import { q, toVec } from '../db.js';
import { norm, terms, numbersIn, toFaDigits, parseNumberWord } from '../normalize.js';
import { chatJSON } from '../llm.js';
import { search, buildContext, detectRefs } from './search.js';
import { getSection } from '../sources.js';
import { corpusVersion } from '../ingest/ingest.js';

const PROMPT_V = 'p3';

const SYSTEM = `تو «دستیار قوانین» برای «قانون تعیین تکلیف وضعیت ثبتی اراضی و ساختمان‌های فاقد سند رسمی»، آیین‌نامه‌ی اجرایی آن و سند «مراحل اجرایی» هستی.
قواعد سخت:
- فقط از متن «منابع» استفاده کن؛ هیچ دانسته، حدس یا قانون دیگری اضافه نکن.
- اگر منابع پاسخ سؤال را دارند، answerable=true است؛ حتی اگر واژه‌ها فرق کنند (مثلاً «رأی» و «آراء»، «مهلت» و «ظرف ... ماه»، «هیئت» و «هیأت») یا سؤال محاوره‌ای و با گفتار نوشته شده باشد.
- فقط اگر هیچ بخشی از منابع به سؤال پاسخ نمی‌دهد یا سؤال به این اسناد ربطی ندارد: answerable=false و بقیه‌ی فیلدها خالی.
- عددها، مهلت‌ها، مبالغ، شماره‌ی مواد و نام مراجع را دقیقاً مطابق منابع بنویس.
- ref هر item شناسه‌ی منبعی است که آن مطلب از آن آمده.
قالب:
- summary: پاسخ مستقیم و رسمی در ۱ تا ۳ جمله (برای خواندن صوتی هم استفاده می‌شود).
- kind: steps برای مراحل ترتیبی/فرایند؛ tree برای دسته‌بندی دارای زیرشاخه (sub)؛ list برای چند شرط/نکته؛ text اگر summary کافی است (items خالی).
- حداکثر ۷ item؛ title حداکثر ۶ واژه؛ detail حداکثر ۳۰ واژه؛ sub فقط در tree (حداکثر ۵).`;

function schemaFor(refs) {
  return {
    name: 'law_answer', strict: true,
    schema: {
      type: 'object', additionalProperties: false,
      required: ['answerable', 'summary', 'kind', 'title', 'items'],
      properties: {
        answerable: { type: 'boolean' },
        summary: { type: 'string' },
        kind: { type: 'string', enum: ['text', 'steps', 'list', 'tree'] },
        title: { type: 'string' },
        items: {
          type: 'array',
          items: {
            type: 'object', additionalProperties: false, required: ['title', 'detail', 'ref', 'sub'],
            properties: { title: { type: 'string' }, detail: { type: 'string' }, ref: { type: 'string', enum: [...refs, ''] }, sub: { type: 'array', items: { type: 'string' } } },
          },
        },
      },
    },
  };
}

const refuse = (extra = {}) => ({ type: 'refuse', text: REFUSAL, spoken: REFUSAL, ...extra });
const srcList = results => results.slice(0, 6).map(r => ({ ref: r.ref, label: r.label, methods: r.methods, score: r.score }));

// ---------- کش ----------
async function cacheVersion() { return `${await corpusVersion()}|${PROMPT_V}|${config.ai.answerModel}`; }
async function cacheGet(key) {
  const r = await q('UPDATE qa_cache SET hits = hits + 1 WHERE assistant=$1 AND version=$2 AND q_norm=$3 RETURNING answer', ['law', await cacheVersion(), key]);
  return r.rows[0]?.answer || null;
}
async function cacheGetSemantic(vec) {
  const r = await q(`SELECT id, answer, 1 - (q_embedding <=> $1::vector) AS sim FROM qa_cache
                     WHERE assistant='law' AND version=$2 AND q_embedding IS NOT NULL ORDER BY q_embedding <=> $1::vector LIMIT 1`, [toVec(vec), await cacheVersion()]);
  const hit = r.rows[0];
  if (hit && Number(hit.sim) >= config.rag.semanticCacheSim) { await q('UPDATE qa_cache SET hits = hits + 1 WHERE id=$1', [hit.id]); return { answer: hit.answer, sim: Number(hit.sim) }; }
  return null;
}
async function cachePut(key, vec, answer) {
  await q(`INSERT INTO qa_cache(assistant, version, q_norm, q_embedding, answer) VALUES ('law', $1, $2, $3, $4)
           ON CONFLICT (assistant, version, q_norm) DO UPDATE SET answer=EXCLUDED.answer`, [await cacheVersion(), key, vec ? toVec(vec) : null, answer]).catch(() => {});
}

// ---------- ارجاع مستقیم: «ماده ۳ قانون»، «تبصره ۲ ماده ۱ قانون» → متن عین سند، بدون مدل ----------
const LOOKUP_FILLER = new Set(['متن', 'ماده', 'تبصره', 'قانون', 'ایین', 'نامه', 'اییننامه', 'تعیین', 'تکلیف', 'را', 'بگو', 'بیاور', 'بخوان', 'نشان', 'بده', 'چیست', 'چی', 'چیه', 'چه', 'میگه', 'میگوید', 'می', 'گوید', 'کامل', 'درباره', 'مربوط', 'به', 'در', 'از', 'و', 'ی', 'اجرایی', 'لطفا', 'بنویس', 'نمایش', 'مفاد', 'محتوای', 'محتوا',
  // «ماده ۴ را توضیح بده / شرح بده / یعنی چه / منظورش چیه / برام بخون» → همان متن کامل ماده
  'توضیح', 'توضیحش', 'شرح', 'تشریح', 'تفسیر', 'بیان', 'کن', 'کنید', 'بدید', 'بدهید', 'بفرمایید', 'رو', 'رواز', 'برام', 'برامون', 'برای', 'من', 'ما',
  'منظور', 'منظورش', 'مفهوم', 'مفهومش', 'معنی', 'معنای', 'معنیش', 'یعنی', 'میگن', 'میشه', 'میشود', 'شه', 'هست', 'است', 'چیه', 'چیست', 'چیا', 'چیو',
  'درمورد', 'مورد', 'راجع', 'راجب', 'راجبه', 'بخون', 'بخونید', 'بیار', 'بیارید', 'نشون', 'بنویسید', 'بگید', 'بگویید', 'کاملش', 'کامل', 'دقیق', 'متنش', 'سلام',
  'ممنون', 'مرسی', 'خب', 'حالا', 'میخوام', 'میخواهم', 'خواهم', 'ببینم', 'بدونم', 'بدانم', 'اطلاعات', 'ش', 'اش']);
async function directLookup(question) {
  const refs = detectRefs(question);
  if (!refs.length) return null;
  const rest = norm(question).split(' ').filter(w => w && !LOOKUP_FILLER.has(w) && !/^\d+$/.test(w) && !parseNumberWord(w) && !/^(اول|دوم|سوم|چهارم|پنجم|ششم|هفتم|هشتم|نهم|دهم|یکم|یازدهم|دوازدهم|سیزدهم|چهاردهم|پانزدهم|شانزدهم|هفدهم|هجدهم|نوزدهم|بیستم)$/.test(w));
  if (rest.length > 0) return null; // سؤال چیزی بیش از «متن ماده» می‌خواهد → مسیر عادی با تقویت همان ماده
  const articles = [], missing = [];
  for (const r of refs) {
    const sec = getSection(r.ref);
    if (!sec) continue;
    if (r.noteRef) {
      const rows = (await q(`SELECT text FROM chunks WHERE ref = $1 OR ref LIKE $1 || '#%' ORDER BY id`, [r.noteRef])).rows;
      if (rows.length) { articles.push({ ref: r.ref, label: `تبصره ${toFaDigits(r.note)} ${sec.label}`, text: joinWindows(rows.map(x => x.text)) }); continue; }
      missing.push(`${sec.label} تبصره‌ی ${toFaDigits(r.note)} ندارد`);
    }
    articles.push({ ref: r.ref, label: sec.label, text: sec.text });
  }
  if (!articles.length) return null;
  const head = articles.length > 1 ? `این شماره ماده در هر دو سند وجود دارد:` : `متن ${articles[0].label}:`;
  return {
    type: 'rag', kind: 'article', answerable: true, route: 'lookup',
    summary: missing.length ? `${missing.join('؛ ')}. ${head}` : head,
    articles, sources: articles.map(a => ({ ref: a.ref, label: a.label, methods: ['reference'] })),
    text: articles.map(a => `${a.label}:\n${a.text}`).join('\n\n'),
    spoken: articles.map(a => `${a.label}. ${a.text}`).join(' ').slice(0, 700),
  };
}
// پنجره‌های هم‌پوشان را بدون تکرار جمله به هم می‌چسباند
function joinWindows(parts) {
  let out = parts[0] || '';
  for (const p of parts.slice(1)) { const first = p.split(/(?<=[.؛])\s+/)[0]; out += ' ' + (out.endsWith(first) ? p.slice(first.length).trim() : p); }
  return out;
}

// ---------- پیگیری سؤال قبلی («مهلتش چقدره؟») ----------
function isFollowUp(question, prev) {
  if (!prev) return false;
  const t = norm(question);
  return terms(question).length <= 3 && (/^(و|اگر|پس|حالا|اون|آن|این|در این صورت|بعدش|بعد)\b/.test(t) || /(ش|اش|ان|اون|آن|این)( |$)/.test(t) || terms(question).length <= 2);
}

// ---------- ورودی اصلی ----------
export async function answerLaw(question, { prev = '', mode = 'hybrid' } = {}) {
  const followUp = isFollowUp(question, prev);
  const retrievalQ = followUp ? `${prev} ${question}` : question;
  const key = norm(followUp ? `${prev} || ${question}` : question) + (mode !== 'hybrid' ? ` |m:${mode}` : '');

  // ارجاع مستقیم پیش از کش: متن عین سند همیشه بر پاسخ قبلی مدل مقدم است
  const lookup = await directLookup(question);
  if (lookup) return lookup;

  const cached = await cacheGet(key);
  if (cached) return { ...cached, route: 'cache', cached: true };

  const s = await search(retrievalQ, { mode });
  const { signals } = s;
  // دروازه‌ی ارتباط: سؤال بی‌ربط بدون فراخوانی مدل رد می‌شود
  const semOk = signals.maxSim != null && signals.maxSim >= config.rag.minVectorSim;
  const lexOk = signals.coverage >= 0.5;
  const inScope = s.refs.length > 0 || (signals.semantic ? (semOk && (signals.coverage >= 0.25 || signals.maxSim >= config.rag.minVectorSim + 0.1)) || (lexOk && signals.maxSim >= config.rag.minVectorSim - 0.08) : lexOk);
  const debug = { signals, raw: s.raw };
  if (!s.results.length || !inScope) return refuse({ route: 'gate', debug });

  if (s.vec) { const sc = await cacheGetSemantic(s.vec); if (sc) return { ...sc.answer, route: 'semantic-cache', cached: true, cacheSim: +sc.sim.toFixed(3) }; }

  const context = await buildContext(s.results);
  const sources = srcList(s.results);

  if (!hasAI()) return extractive(s.results, context, sources, debug);

  const refs = context.map(c => c.ref);
  const user = `منابع:\n${context.map(c => `[${c.ref}] ${c.label}\n${c.text}`).join('\n\n')}\n\n${followUp ? `سؤال قبلی کاربر: ${prev}\n` : ''}سؤال: ${question}`;
  let res;
  try {
    res = await chatJSON({ model: config.ai.answerModel, system: SYSTEM, user, schema: schemaFor(refs), maxTokens: config.ai.maxAnswerTokens, kind: 'law-answer' });
  } catch (e) {
    if (e.status === 429) return { type: 'error', text: e.message, spoken: e.message };
    console.error('[law] AI failed, extractive fallback:', e.message);
    return { ...(await extractive(s.results, context, sources, debug)), aiError: e.message };
  }
  const d = res.data;
  if (!d || !d.answerable || !d.summary?.trim()) {
    // ردِ مدل کش نمی‌شود: یک داوری اشتباه نباید برای همیشه (و برای سؤال‌های مشابه در کش معنایی) تکرار شود
    return { ...refuse({ route: 'ai', usage: res.usage }), debug };
  }

  const items = (d.items || []).slice(0, 8).map(it => ({ ...it, ref: refs.includes(it.ref) ? it.ref : '', refLabel: getSection(it.ref)?.label || '', sub: d.kind === 'tree' ? (it.sub || []).slice(0, 6) : [] }));
  const usedRefs = [...new Set(items.map(i => i.ref).filter(Boolean))];
  // بررسی صحت عددها: هر عدد در پاسخ باید در منابع یا خود سؤال وجود داشته باشد
  const allowed = new Set([...numbersIn(context.map(c => c.label + ' ' + c.text).join(' ')), ...numbersIn(question), ...numbersIn(prev)]);
  const answerNums = numbersIn([d.summary, d.title, ...items.flatMap(i => [i.title, i.detail, ...i.sub])].join(' '));
  const ungrounded = [...answerNums].filter(n => n > 2 && !allowed.has(n));

  const out = {
    type: 'rag', answerable: true, route: 'ai', kind: d.kind, title: d.title, summary: d.summary.trim(), items,
    sources: sources.map(x => ({ ...x, cited: usedRefs.includes(x.ref) })),
    text: [d.summary, ...items.map(i => `• ${i.title}: ${i.detail}${i.sub.length ? ' (' + i.sub.join('، ') + ')' : ''}`)].join('\n'),
    spoken: d.summary.trim(),
    grounding: { ok: !ungrounded.length, ungrounded },
    usage: res.usage,
  };
  await cachePut(key, s.vec, { ...out, usage: undefined });
  return { ...out, debug };
}

// پاسخ بدون مدل: بخش‌های مرتبط عیناً از اسناد
// برای هر ماده، همان تکه‌هایی نشان داده می‌شود که با سؤال تطبیق یافته‌اند (نه ابتدای ماده)
async function extractive(results, context, sources, debug) {
  const top = results.filter(r => !r.meta).slice(0, 3);
  const ids = top.flatMap(r => r.chunks.slice(0, 2));
  const rows = (await q('SELECT id, ref, text FROM chunks WHERE ref = ANY($1) ORDER BY id', [ids])).rows;
  const items = top.map(r => {
    const want = new Set(r.chunks.slice(0, 2));
    const parts = rows.filter(x => want.has(x.ref)).map(x => x.text); // به ترتیب متن سند
    let detail = joinWindows(parts);
    if (detail.length > 600) detail = detail.slice(0, 600) + '…';
    return { title: r.label, detail, ref: r.ref, refLabel: r.label, sub: [] };
  });
  return {
    type: 'rag', answerable: true, route: 'extractive', kind: 'list', title: 'متن‌های مرتبط از اسناد',
    summary: 'مرتبط‌ترین بخش‌های قانون، آیین‌نامه و مراحل اجرایی با سؤال شما (حالت بدون هوش مصنوعی؛ متن عین سند):',
    items, sources, text: items.map(i => `${i.title}: ${i.detail}`).join('\n'), spoken: items[0] ? `مرتبط‌ترین بخش: ${items[0].title}.` : '', debug,
  };
}
