// دستیار ۱ (قوانین و مقررات): پاسخ فقط از سه سند قانون، آیین‌نامه و مراحل اجرایی.
// ترتیب ارزان به گران: کش دقیق ← ارجاع مستقیم به ماده (بدون مدل) ← جستجو ← دروازه‌ی ارتباط (رد بدون مدل) ← کش معنایی ← مدل
import { config, hasAI, REFUSAL } from '../config.js';
import { q, toVec } from '../db.js';
import { norm, flat, terms, numbersIn, toEnDigits, toFaDigits, parseNumberWord } from '../normalize.js';
import { chatJSON } from '../llm.js';
import { search, buildContext, detectRefs } from './search.js';
import { getSection } from '../sources.js';
import { corpusVersion } from '../ingest/ingest.js';

const PROMPT_V = 'p4';

const SYSTEM = `تو «دستیار قوانین» برای «قانون تعیین تکلیف وضعیت ثبتی اراضی و ساختمان‌های فاقد سند رسمی»، آیین‌نامه‌ی اجرایی آن و سند «مراحل اجرایی» هستی.
قواعد سخت:
- فقط از متن «منابع» استفاده کن؛ هیچ دانسته، حدس یا قانون دیگری اضافه نکن.
- اگر منابع پاسخ سؤال را دارند، answerable=true است؛ حتی اگر واژه‌ها فرق کنند (مثلاً «رأی» و «آراء»، «مهلت» و «ظرف ... ماه»، «هیئت» و «هیأت») یا سؤال محاوره‌ای و با گفتار نوشته شده باشد.
- فقط اگر هیچ بخشی از منابع به سؤال پاسخ نمی‌دهد یا سؤال به این اسناد ربطی ندارد: answerable=false و بقیه‌ی فیلدها خالی.
- عددها، مهلت‌ها، مبالغ، شماره‌ی مواد و نام مراجع را دقیقاً مطابق منابع بنویس.
- هر حکم را فقط برای همان موردی بگو که متن گفته است. اگر جمله‌ای برای چند مورد چند راه جدا گفته («الف با X و ب با Y و ج با Z»)، راهِ یک مورد را به مورد دیگر نده.
- استثنا، «مگر»، اجازه یا ضمانت اجرایی که در متن نیست نساز.
- هرگز ننویس «قانون در این باره چیزی نگفته» یا «ذکر نشده». اگر منابع حکم موضوع را ندارند: answerable=false.
- اگر فرض سؤال با منابع نمی‌خواند (مثلاً مهلت را اشتباه گفته)، answerable=true است و summary با اصلاح آن شروع می‌شود.
- اگر کاربر وضعیت خودش را شرح داده، بگو کدام ماده یا بند شامل آن می‌شود و شرط آن چیست.
- فقط به همان چیزی که پرسیده شده پاسخ بده. تاریخ و حکم «قانون» را با «آیین‌نامه» اشتباه نگیر.
- اگر «محاسبه‌ی برنامه» داده شده، همان مبلغ نهایی را در summary بیاور.
- ref هر item شناسه‌ی منبعی است که آن مطلب از آن آمده.
قالب:
- evidence: پیش از هر چیز، ۱ تا ۳ نقل کوتاه (حداکثر ۳۰ واژه) که عیناً از منابع کپی شده و مستقیم پاسخ سؤال است، با ref همان منبع. اگر چنین جمله‌ای پیدا نمی‌کنی: answerable=false.
- summary: پاسخ مستقیم و رسمی در ۱ تا ۳ جمله (برای خواندن صوتی هم استفاده می‌شود).
- kind: steps برای مراحل ترتیبی/فرایند؛ tree برای دسته‌بندی دارای زیرشاخه (sub)؛ list برای چند شرط/نکته؛ text اگر summary کافی است (items خالی).
- حداکثر ۷ item؛ title حداکثر ۶ واژه؛ detail حداکثر ۳۰ واژه؛ sub فقط در tree (حداکثر ۵).`;

function schemaFor(refs) {
  return {
    name: 'law_answer', strict: true,
    schema: {
      type: 'object', additionalProperties: false,
      required: ['evidence', 'answerable', 'summary', 'kind', 'title', 'items'],
      properties: {
        evidence: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['ref', 'quote'], properties: { ref: { type: 'string', enum: refs }, quote: { type: 'string' } } } },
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
const srcOf = r => ({ ref: r.ref, label: r.label, methods: r.methods || [], score: r.score ?? 0 });
const srcList = results => results.slice(0, 6).map(srcOf);

// ---------- محاسبه‌ی قطعی دستمزد کارشناسی (ماده ۱۷ آیین‌نامه) ----------
// حساب را برنامه انجام می‌دهد تا مدل جمع و ضرب نکند
const FEE = { b: [[200, 300000], [500, 400000], [1000, 500000]], perMeter: 400, bMax: 9e6, land: 500000, landRate: 0.15, landMax: 4e6 };
export function feeHint(question) {
  const t = norm(question);
  if (!/کارشناس/.test(t) || !/(هزینه|دستمزد|مبلغ|پول|تعرفه|چقدر|چند)/.test(t)) return null;
  const num = re => { const m = t.match(re); return m ? Number(m[1].replace('/', '.')) : null; };
  const ha = num(/(\d+(?:\/\d+)?) ?هکتار/), m2 = num(/(\d+) ?متر/);
  if (ha > 0) {
    const extra = Math.max(0, ha - 1), fee = Math.min(FEE.landMax, Math.round(FEE.land * (1 + FEE.landRate * extra)));
    return { fee, text: `دستمزد کارشناسی زمین کشاورزی ${ha} هکتاری: ${extra ? `500000 ریال برای هکتار اول + ${extra} هکتار مازاد × 15 درصد (هر هکتار 75000 ریال) = ` : ''}${fee} ریال (سقف 4000000 ریال)` };
  }
  if (m2 > 0 && !/(زمین|زراعی|کشاورزی|باغ|نسق)/.test(t)) {
    const step = FEE.b.find(([max]) => m2 <= max);
    if (step) return { fee: step[1], text: `دستمزد کارشناسی ساختمان ${m2} متری: ${step[1]} ریال مقطوع` };
    const fee = Math.min(FEE.bMax, 500000 + (m2 - 1000) * FEE.perMeter);
    return { fee, text: `دستمزد کارشناسی ساختمان ${m2} متری: 500000 ریال تا 1000 متر + ${m2 - 1000} متر مازاد × 400 ریال = ${fee} ریال (سقف 9000000 ریال)` };
  }
  return null;
}

// نقل‌قولی که مدل به‌عنوان مدرک آورده واقعاً در همان منبع هست؟ (با چشم‌پوشی از فاصله و نشانه؛ نقل با «…» تکه‌تکه بررسی می‌شود)
// جا افتادن یک «و» در نقل بلند پذیرفته است (۸۵٪ پنج‌حرفی‌ها)، اما هر عدد نقل باید عیناً در منبع باشد
export function quoteFound(quote, text) {
  const hay = flat(text), nums = numbersIn(text), parts = String(quote).split(/…|\.{3}/).map(flat).filter(x => x.length >= 8);
  if (!parts.length || [...numbersIn(quote)].some(n => !nums.has(n))) return false;
  return parts.every(p => {
    if (hay.includes(p)) return true;
    if (p.length < 40) return false;
    let hit = 0; const n = p.length - 4;
    for (let i = 0; i < n; i++) if (hay.includes(p.slice(i, i + 5))) hit++;
    return hit / n >= 0.85;
  });
}

// شماره‌ی ماده‌ای که مدل در متن پاسخ نوشته باید همان ماده‌ی مدرک باشد؛ «طبق ماده ۱۵ آیین‌نامه،»ی نادرست حذف می‌شود (منبع درست به‌صورت برچسب نمایش داده می‌شود)
export function fixCitations(text, refs, sourceText) {
  const ok = new Set([...refs.map(r => Number(r.match(/:m(\d+)/)?.[1])).filter(Boolean), ...[...norm(sourceText).matchAll(/ماده (\d+)/g)].map(m => Number(m[1]))]);
  return String(text).replace(/(?:(?:طبق|بر ?اساس|مطابق|به موجب|بر طبق)\s+)?(?:(?:تبصره|بند)(?:\s*[۰-۹\d]+)?\s+)?ماده‌?ی?\s*([۰-۹\d]+)(?:\s+(?:قانون|آیین[‌\s]?نامه))?،?\s*/g,
    (all, n) => (ok.has(Number(toEnDigits(n))) ? all : '')).trim();
}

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
  // فقط با نشانه‌ی پیرو («مهلتش؟»، «و اگر…»)؛ سؤال کوتاه مستقل («تصمیم هیأت») پیرو نیست و از کش جواب می‌گیرد
  return terms(question).length <= 4 && (/^(و|اگر|اگه|پس|حالا|اون|آن|این|در این صورت|بعدش|بعد)( |$)/.test(t) || /(?:[^\s]{2,}(ش|اش|شون)|(?<!\S)(اون|آن|این|همین))(?!\S)/.test(t));
}

// ---------- کارت‌های پیش‌فرض صفحه‌ی اول (باید با data-q در index.html یکی باشد) ----------
// پاسخ کامل (با نمودار جریان و منابع) یک‌بار ساخته و کش می‌شود؛ از آن پس هر کاربر بدون هیچ توکنی جواب می‌گیرد.
// فقط وقتی پاسخی در کش نباشد (اولین اجرا یا بعد از تغییر اسناد) ساخته می‌شود.
export const LAW_CARDS = [
  'فرآیند صدور سند در قالب قانون تعیین تکلیف چیست؟',
  'کدام املاک خارج از شمول قانون تعیین تکلیف هستند؟',
  'مهلت ارائه گزارش کارشناس چند روز است؟',
  'اگر به رأی هیأت اعتراض داشته باشم چه باید بکنم؟',
  'در چه صورتی می‌توان درخواست صدور سند در قالب قانون تعیین تکلیف داد؟',
  'هزینه کارشناسی ساختمان ۳۵۰ متری چقدر است؟',
];
export async function warmLawCards() {
  if (!hasAI()) return { warmed: 0, ready: 0 };
  let warmed = 0, ready = 0;
  for (const question of LAW_CARDS) {
    try {
      if (await cacheGet(norm(question))) { ready++; continue; }
      const r = await answerLaw(question);
      if (r?.answerable !== false && r?.type === 'rag' && !r.cached) { warmed++; ready++; }
    } catch (e) { console.error('[warm] ', question, e.message); }
  }
  return { warmed, ready };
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
  // (روی ۵۸ سؤال مربوط و ۱۸ سؤال بی‌ربط تنظیم شده: هیچ سؤال مربوطی اینجا رد نمی‌شود؛ بی‌ربط‌های باقی‌مانده را مدل رد می‌کند)
  const lexOk = signals.coverage >= 0.5;
  const inScope = s.refs.length > 0 || (signals.semantic ? (signals.maxSim >= config.rag.minVectorSim - 0.05 && signals.coverage >= 0.1) || signals.maxSim >= config.rag.minVectorSim + 0.1 || (lexOk && signals.maxSim >= config.rag.minVectorSim - 0.08) : lexOk);
  const debug = { signals, raw: s.raw };
  if (!s.results.length || !inScope) return refuse({ route: 'gate', debug });

  if (s.vec) { const sc = await cacheGetSemantic(s.vec); if (sc) return { ...sc.answer, route: 'semantic-cache', cached: true, cacheSim: +sc.sim.toFixed(3) }; }

  const context = await buildContext(s.results);
  const sources = srcList(s.results);

  if (!hasAI()) return extractive(s.results, context, sources, debug);

  const refs = context.map(c => c.ref);
  const fee = feeHint(question);
  const user = `منابع:\n${context.map(c => `[${c.ref}] ${c.label}\n${c.text}`).join('\n\n')}\n\n${fee ? `محاسبه‌ی برنامه (بر اساس ماده ۱۷ آیین‌نامه): ${fee.text}\n` : ''}${followUp ? `سؤال قبلی کاربر: ${prev}\n` : ''}سؤال: ${question}`;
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
  // مدرک‌ها با متن سند مقایسه می‌شوند؛ اگر هیچ نقلی واقعی نباشد پاسخ پشتوانه ندارد و داده نمی‌شود
  const textOf = new Map(context.map(c => [c.ref, c.text]));
  const evidence = (d.evidence || []).filter(e => textOf.has(e.ref)).map(e => ({ ...e, found: quoteFound(e.quote, textOf.get(e.ref)) }));
  const proven = evidence.filter(e => e.found);
  if (!proven.length) return { ...refuse({ route: 'unproven', usage: res.usage }), debug: { ...debug, evidence, draft: d.summary } };
  const usedRefs = [...new Set([...proven.map(e => e.ref), ...items.map(i => i.ref).filter(Boolean)])];
  const proof = proven.map(e => e.quote).join(' ') + ' ' + question;
  d.summary = fixCitations(d.summary, usedRefs, proof);
  for (const it of items) it.detail = fixCitations(it.detail, usedRefs, proof);
  // بررسی صحت عددها: هر عدد در پاسخ باید در منابع یا خود سؤال وجود داشته باشد
  const allowed = new Set([...numbersIn(context.map(c => c.label + ' ' + c.text).join(' ')), ...numbersIn(question), ...numbersIn(prev), ...(fee ? numbersIn(fee.text) : [])]);
  const known = n => allowed.has(n) || (n >= 1300 && n < 1500 && allowed.has(n % 100)); // «25/4/91» = ۱۳۹۱
  const answerNums = numbersIn([d.summary, d.title, ...items.flatMap(i => [i.title, i.detail, ...i.sub])].join(' '));
  const ungrounded = [...answerNums].filter(n => n > 2 && !known(n));

  const out = {
    type: 'rag', answerable: true, route: 'ai', kind: d.kind, title: d.title, summary: d.summary.trim(), items,
    // منبع‌هایی که پاسخ از آن‌ها آمده اول؛ حتی اگر رتبه‌ی جستجویشان پایین بوده
    sources: [...usedRefs.map(ref => srcOf(s.results.find(r => r.ref === ref) || { ref, label: getSection(ref)?.label || ref })), ...sources.filter(x => !usedRefs.includes(x.ref))].slice(0, Math.max(6, usedRefs.length)).map(x => ({ ...x, cited: usedRefs.includes(x.ref) })),
    evidence: proven.map(({ ref, quote }) => ({ ref, quote })),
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
