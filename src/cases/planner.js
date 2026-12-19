// فهم سؤال با مدل (مثل پروژه‌ی نمونه): مدل فقط می‌گوید «دقیقاً چه چیزی پرسیده شده» (JSON)؛ پاسخ را کد از روی داده می‌سازد.
// - فهرست نام متقاضیان به مدل داده می‌شود تا نام‌های غلط‌شنیده («سونامی»، «سنیامیل») به نام درست برسند.
// - سؤال قبلی و موضوع آن داده می‌شود تا سؤال‌های پیرو («کل چند؟»، «اولین اقدامش؟») فهمیده شوند.
// - طرح سؤال‌های تکراری در پایگاه داده کش می‌شود: سؤال تکراری توکن مصرف نمی‌کند.
import { config, hasAI } from '../config.js';
import { q } from '../db.js';
import { norm, toEnDigits } from '../normalize.js';
import { chatJSON } from '../llm.js';
import { STEPS } from './steps.js';
import { STAGE_LABEL } from './analyze.js';
import { caseNames } from './store.js';

const PLAN_V = 'cp4';
const STEP_KEYS = Object.keys(STEPS).filter(k => k !== 'other');
export const FACETS = ['full', 'count', 'nth', 'step', 'duration', 'dates', 'timeline', 'compliance', 'phone', 'national_id', 'file_no', 'formed', 'status', 'stage', 'next', 'other'];
export const FILTERS = ['all', 'awaiting', 'overdue', 'overdue_open', 'fast', 'duplicates', 'contradictory', 'violations', 'has_step', 'missing_step', 'year', 'stage', 'decided', 'undecided'];
export const FIELDS = ['', 'formed', 'approve', 'first_action', 'last_action', 'decision', 'duration', 'actions', 'stage', 'status'];
export const SORTS = ['', 'date_asc', 'date_desc', 'duration_desc', 'duration_asc', 'actions_desc'];
const INTENTS = ['case', 'list', 'average', 'overview', 'data_qa', 'legal', 'chat', 'unknown'];

const SCHEMA = {
  name: 'case_question', strict: true,
  schema: {
    type: 'object', additionalProperties: false,
    required: ['intent', 'name', 'file_no', 'from_prev', 'facet', 'step', 'step2', 'nth', 'filter', 'stage', 'year', 'field', 'sort', 'limit', 'count_only', 'chart'],
    properties: {
      intent: { type: 'string', enum: INTENTS },
      name: { type: 'string' }, file_no: { type: 'string' }, from_prev: { type: 'boolean' },
      facet: { type: 'string', enum: FACETS },
      step: { type: 'string', enum: ['', ...STEP_KEYS] }, step2: { type: 'string', enum: ['', ...STEP_KEYS] },
      nth: { type: 'integer' },
      filter: { type: 'string', enum: FILTERS },
      stage: { type: 'string', enum: ['', ...Object.keys(STAGE_LABEL)] },
      year: { type: 'integer' },
      field: { type: 'string', enum: FIELDS },
      sort: { type: 'string', enum: SORTS },
      limit: { type: 'integer' },
      count_only: { type: 'boolean' }, chart: { type: 'boolean' },
    },
  },
};

// متن ثابت (برای کش خودکار پیشوند در OpenAI؛ ورودی تکراری ارزان‌تر حساب می‌شود)
let SYSTEM = '';
const system = () => SYSTEM || (SYSTEM = `Parse a Persian question about 44 land-registration case files into JSON. Do NOT answer it; capture exactly what is asked, nothing more. Input may come from speech-to-text with misheard words.
Each case: applicant name, 19-digit file number, national id, phone, formed date, status, dated list of actions.
Applicant names (output name EXACTLY as one of these; map misspelled/misheard names to the closest): ${caseNames().join('، ')}.

intent: case=one applicant/file (name or file_no). If the question contains ANY name, even partial/last name only («احمدی», «آقای نظری»), set name to that applicant and from_prev=false, even if the previous question was about someone else. Only when no name is mentioned and it continues the previous question about that person: from_prev=true, name="" | list=several/all cases (list, count, first/last case, ranking) | average=mean/median processing time | overview=general stats/dashboard | data_qa=other analytic question over all cases | legal=question about the law/regulation text, not case data | chat=greeting/thanks | unknown=unintelligible/unrelated.

facet (case only): count=number of actions | nth=n-th action (nth 1=first, -1=last) | step=one specific action and its date (step) | duration=days between two actions: step=earlier, step2=later (both empty = approval→decision) | dates=dates of all actions | timeline=list of steps | compliance=conformity with law/regulation, violations | phone | national_id | file_no | formed=formation/start date | status | stage=current stage and since when | next=next step | full=full report, or only a name given | other=anything else about this case.

list: filter=all|awaiting(waiting for expert)|overdue(>6 months approval→decision)|overdue_open(>6 months, still undecided)|fast(<1 month)|duplicates|contradictory(both positive and negative/reject)|violations|has_step|missing_step|year|stage|decided|undecided. field=requested column: formed|approve|first_action|last_action|decision|duration|actions|stage|status|"" . sort=date_asc|date_desc|duration_desc|duration_asc|actions_desc|"" . limit=rows requested (first/last/oldest case=1), 0=all. count_only=true only if a count is asked. chart=true only if chart/graph/timeline/dashboard is asked.
step codes: approve=تطبیق مدارک/تأیید پرونده, letter=نامه دبیر, expertOrder=قرار کارشناسی, expertNotice=ابلاغ کارشناسی, expertReport=صورتجلسه/گزارش/نظر کارشناس, regInquiry=استعلام ثبتی, authInquiry=استعلام مراجع, vote=رأی هیأت/مثبت, negVote=رأی منفی, voteNoExpert=رأی بدون کارشناس, reject=رد درخواست, decision=تصمیم هیأت, correction=رأی اصلاحی, voteNotice=ابلاغ رأی, archive=بایگانی.
stage codes: ${Object.keys(STAGE_LABEL).join(', ')}.
Unused fields: "", 0, false. Default filter all.

Examples:
تعداد اقدامات رضا احمدی → case,name=رضا احمدی,facet=count
اولین اقدامش چی بود (prev about سونیا میر) → case,from_prev,facet=nth,nth=1
سونیا میر در چه تاریخی در این مرحله بوده → case,facet=stage
تاریخ شروع احمدی کی هست (prev about سونیا میر) → case,name=رضا احمدی,from_prev=false,facet=formed
برای آقای احمدی چطور (prev: تاریخ تشکیل پرونده سونیا میر) → case,name=رضا احمدی,facet=formed
تمام مراحل سونامی را بگو → case,name=سونیا میر,facet=timeline
کارشناس سونیا میر چند روز بعد از ابلاغ نظر داد → case,facet=duration,step=expertNotice,step2=expertReport
سونیا میر → case,facet=full
کل چند (prev: تعداد پرونده‌ها) → list,count_only,from_prev
تاریخ شروع پرونده‌ها → list,field=formed,sort=date_asc
اولین پرونده کی تشکیل شد → list,field=formed,sort=date_asc,limit=1
چند پرونده رأی منفی دارند → list,filter=has_step,step=negVote,count_only
کدام متقاضی بیشترین اقدام را دارد → list,field=actions,sort=actions_desc,limit=1
مهلت اعتراض به رأی چقدر است → legal`);

// ---------- کش طرح سؤال‌ها ----------
let tableReady = null;
const ensure = () => tableReady || (tableReady = q(`CREATE TABLE IF NOT EXISTS plan_cache (key text PRIMARY KEY, plan jsonb NOT NULL, hits int DEFAULT 0, created_at timestamptz DEFAULT now())`).catch(() => {}));
const keyOf = question => `${PLAN_V}|${config.ai.casesModel}|${norm(toEnDigits(question)).replace(/[؟?!.،,]/g, '').trim()}`;
async function cacheGet(question) {
  await ensure();
  const r = await q('UPDATE plan_cache SET hits = hits + 1 WHERE key=$1 RETURNING plan', [keyOf(question)]).catch(() => ({ rows: [] }));
  return r.rows[0]?.plan || null;
}
async function cachePut(question, plan) {
  await ensure();
  await q('INSERT INTO plan_cache(key, plan) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET plan = EXCLUDED.plan', [keyOf(question), plan]).catch(() => {});
}

// ---------- طرح آماده‌ی سؤال‌های پیش‌فرض (کارت‌های صفحه‌ی اول): بدون هیچ توکنی ----------
const BLANK = { intent: 'case', name: '', file_no: '', from_prev: false, facet: 'full', step: '', step2: '', nth: 0, filter: 'all', stage: '', year: 0, field: '', sort: '', limit: 0, count_only: false, chart: false };
export const PRESET_PLANS = {
  'مراحل اقدامات خانم سونیا میر را توضیح بده': { name: 'سونیا میر', facet: 'timeline', chart: true },
  'اقدامات انجام شده برای سونیا میر را با قانون و آیین نامه تطبیق بده': { name: 'سونیا میر', facet: 'compliance' },
  'آمار کلی پرونده‌ها': { intent: 'overview', chart: true },
  'پرونده‌هایی که معطل نظر کارشناسی هستند': { intent: 'list', filter: 'awaiting' },
  'پرونده‌هایی که بیش از ۶ ماه پس از تأیید رأی نگرفته‌اند': { intent: 'list', filter: 'overdue_open' },
  'پرونده‌های دارای دو اقدام مشابه یا متناقض': { intent: 'list', filter: 'duplicates' },
};
export async function seedPlans() {
  await ensure();
  for (const [question, p] of Object.entries(PRESET_PLANS))
    await q('INSERT INTO plan_cache(key, plan) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET plan = EXCLUDED.plan', [keyOf(question), { ...BLANK, ...p }]).catch(() => {});
}

// ---------- ورودی ----------
export async function planCaseQuestion(question, { prev = '', subject = '' } = {}) {
  if (!hasAI()) return null;
  const hit = await cacheGet(question);
  if (hit) return { ...hit, cached: true, usage: null };
  const ctx = prev ? `سؤال قبلی کاربر: ${prev}${subject ? ` (موضوع: ${subject})` : ''}\n` : '';
  const { data, usage } = await chatJSON({ model: config.ai.casesModel, system: system(), user: `${ctx}سؤال: ${question}`, schema: SCHEMA, maxTokens: 160, kind: 'case-plan' });
  if (!data) return null;
  const plan = sanitize(data);
  // طرح وابسته به سؤال قبلی کش نمی‌شود (همان جمله با سؤال قبلیِ دیگر معنای دیگری دارد)
  if (!plan.from_prev && plan.intent !== 'unknown') await cachePut(question, plan);
  return { ...plan, cached: false, usage };
}

function sanitize(p) {
  const pick = (v, list, def) => (list.includes(v) ? v : def);
  return {
    intent: pick(p.intent, INTENTS, 'unknown'),
    name: String(p.name || '').trim().slice(0, 60), file_no: toEnDigits(String(p.file_no || '')).replace(/\D/g, ''),
    from_prev: !!p.from_prev,
    facet: pick(p.facet, FACETS, 'full'),
    step: pick(p.step, STEP_KEYS, ''), step2: pick(p.step2, STEP_KEYS, ''),
    nth: Number.isInteger(p.nth) ? Math.max(-1, Math.min(30, p.nth)) : 0,
    filter: pick(p.filter, FILTERS, 'all'), stage: pick(p.stage, Object.keys(STAGE_LABEL), ''),
    year: Number.isInteger(p.year) && p.year > 1300 && p.year < 1500 ? p.year : 0,
    field: pick(p.field, FIELDS, ''), sort: pick(p.sort, SORTS, ''),
    limit: Number.isInteger(p.limit) ? Math.max(0, Math.min(50, p.limit)) : 0,
    count_only: !!p.count_only, chart: !!p.chart,
  };
}

export { SCHEMA as PLAN_SCHEMA, system as planSystem };
