// دستیار ۲ (تحلیل پرونده‌ها): اول قواعد محلی بدون هزینه؛ فقط اگر سؤال فهمیده نشد، یک درخواست کوچک به مدل (JSON).
import { config, hasAI, REFUSAL } from '../config.js';
import { norm, toFaDigits } from '../normalize.js';
import { fmtFa } from '../dates.js';
import { chatJSON } from '../llm.js';
import * as store from './store.js';
import { STAGE_LABEL, RULES } from './analyze.js';
import { STEPS } from './steps.js';
import { citation } from '../sources.js';
import { detectFacet, caseFact, multiFact, leftover, caseText } from './query.js';
import { planCaseQuestion } from './planner.js';

const fa = n => toFaDigits(String(n));
const cites = refs => [...new Set(refs)].map(citation).filter(Boolean);

// ---------- گزارش یک پرونده ----------
function caseReply(a, focus = 'all') {
  const fields = {
    phone: `شماره‌ی همراه ثبت‌شده برای ${a.name}: ${fa(a.phone)}`,
    national_id: `شماره‌ی ملی ${a.name}: ${fa(a.nationalId)}`,
    formed: `پرونده‌ی ${a.name} در ${fmtFa(a.formed, true)} تشکیل شده است.`,
    status: `وضعیت پرونده‌ی ${a.name}: «${a.status}»؛ مرحله‌ی فعلی: ${STAGE_LABEL[a.stage]}.`,
    last_action: `آخرین اقدام ثبت‌شده برای ${a.name}: «${a.lastAction || '—'}» در ${fmtFa(a.lastActionDate, true)}.`,
  };
  const n = a.timeline.length;
  const parts = [];
  if (fields[focus]) parts.push(fields[focus]);
  parts.push(`پرونده‌ی ${a.name} (شماره ${fa(a.fileNo)}) در ${fmtFa(a.formed)} تشکیل شده و ${n ? fa(n) + ' اقدام برای آن ثبت شده است' : 'هنوز اقدامی برای آن ثبت نشده است'}؛ مرحله‌ی فعلی: ${STAGE_LABEL[a.stage]}.`);
  if (a.durations.approveToDecision != null) parts.push(`فاصله‌ی تأیید پرونده تا اولین تصمیم هیأت ${fa(a.durations.approveToDecision)} روز بوده است.`);
  const fails = a.checks.filter(c => c.status === 'fail'), warns = a.checks.filter(c => c.status === 'warn');
  if (a.score != null) parts.push(`نتیجه‌ی تطبیق با قانون، آیین‌نامه و مراحل اجرایی: ${fa(a.counts.ok)} مورد منطبق، ${fa(a.counts.warn)} هشدار و ${fa(a.counts.fail)} مغایرت.`);
  if (fails.length) parts.push('مغایرت‌ها: ' + fails.map(c => c.title).join('، ') + '.');
  else if (warns.length) parts.push('هشدارها: ' + warns.map(c => c.title).join('، ') + '.');
  const text = parts.join(' ');
  // نسخه‌ی صوتی کوتاه (بدون شماره‌ی ۱۹ رقمی)
  const spoken = [fields[focus] || '', `پرونده‌ی ${a.name} در مرحله‌ی ${STAGE_LABEL[a.stage]} است.`,
    a.durations.approveToDecision != null ? `از تأیید تا تصمیم هیأت ${a.durations.approveToDecision} روز طول کشیده.` : '',
    a.score != null ? `${a.counts.ok} مورد منطبق، ${a.counts.warn} هشدار و ${a.counts.fail} مغایرت پیدا شد.` : '',
    fails.length ? 'مهم‌ترین مغایرت: ' + fails[0].title + '.' : ''].filter(Boolean).join(' ');
  return { type: 'case', focus, field: fields[focus] || '', text, spoken, case: { ...a, checks: a.checks.map(c => ({ ...c, cites: cites(c.refs) })) } };
}

// ---------- فهرست‌ها ----------
const LISTS = {
  awaiting: () => ({ title: 'پرونده‌های معطل نظر کارشناسی', rule: 'بند ۳-۱ مراحل اجرایی؛ مهلت کارشناس: ۲۰ روز (ماده ۱۰ آیین‌نامه)', refs: ['proc@سوالاتی', 'reg:m10'],
    rows: store.awaitingExpert(), cols: [['name', 'متقاضی'], ['fileNo', 'شماره پرونده'], ['from', 'آخرین مرحله'], ['since', 'از تاریخ'], ['days', 'روز انتظار']], metric: 'days', limit: RULES.expertDays }),
  overdue: ({ undecided } = {}) => ({ title: undecided ? 'پرونده‌هایی که بیش از ۶ ماه از تأییدشان گذشته و هنوز تصمیمی نگرفته‌اند' : 'پرونده‌هایی که در سقف ۶ ماه پس از تأیید تعیین تکلیف نشده‌اند', rule: 'بند ۳-۲ مراحل اجرایی: حداکثر ۶ ماه از تأیید دبیر', refs: ['proc@سوالاتی'],
    rows: store.overdue().filter(r => !undecided || !r.decided), note: rows => { const n = rows.filter(r => r.decided).length; return n ? `${fa(rows.length - n)} پرونده هنوز تصمیمی ندارد و ${fa(n)} پرونده تصمیم گرفته ولی دیرتر از ۶ ماه.` : ''; },
    cols: [['name', 'متقاضی'], ['fileNo', 'شماره پرونده'], ['stage', 'وضعیت'], ['result', 'نتیجه'], ['days', 'روز از تأیید'], ['lateDays', 'روز تأخیر']], metric: 'lateDays' }),
  fast: () => ({ title: 'پرونده‌هایی که در کمتر از یک ماه به رأی رسیده‌اند', rule: 'بند ۳-۶ مراحل اجرایی', refs: ['proc@سوالاتی'],
    rows: store.fast(), cols: [['name', 'متقاضی'], ['fileNo', 'شماره پرونده'], ['decision', 'تصمیم'], ['days', 'روز از تأیید']], metric: 'days', limit: RULES.fastDays }),
  duplicates: ({ contradictory } = {}) => ({ title: contradictory ? 'پرونده‌هایی که هم رأی مثبت و هم رأی منفی/رد درخواست دارند' : 'پرونده‌های دارای دو اقدام مشابه یا متناقض', rule: 'بند ۳-۵ مراحل اجرایی', refs: ['proc@سوالاتی'],
    rows: store.duplicates().filter(r => !contradictory || r.contradictory), cols: [['name', 'متقاضی'], ['fileNo', 'شماره پرونده'], ['decisions', 'تصمیم‌های ثبت‌شده'], ['contradictory', 'متناقض']] }),
  violations: () => ({ title: 'پرونده‌های دارای مغایرت با مقررات', rule: 'تطبیق با قانون، آیین‌نامه و مراحل اجرایی', refs: ['reg:m10', 'law:m2', 'proc@سوالاتی'],
    rows: store.violations(), cols: [['name', 'متقاضی'], ['fileNo', 'شماره پرونده'], ['fails', 'مغایرت'], ['warns', 'هشدار'], ['score', 'امتیاز انطباق'], ['issues', 'موارد مغایرت']], metric: 'fails' }),
};

function listReply(kind, opts = {}) {
  const l = LISTS[kind](opts);
  const n = l.rows.length;
  const names = l.rows.slice(0, 5).map(r => r.name).join('، ');
  const text = n ? `${l.title}: ${fa(n)} پرونده${names ? ` (از جمله ${names}${n > 5 ? ' و …' : ''})` : ''}. ${l.note?.(l.rows) ? l.note(l.rows) + ' ' : ''}مبنا: ${l.rule}.` : `در داده‌ها پرونده‌ای با این شرط پیدا نشد (${l.rule}).`;
  return { type: 'cases', kind, text, spoken: n ? `${n} پرونده پیدا شد. ${names}.` : 'پرونده‌ای با این شرط پیدا نشد.', title: l.title, rule: l.rule, cites: cites(l.refs), columns: l.cols, rows: l.rows, metric: l.metric || null, limit: l.limit || null };
}

function filterReply(title, rows, note = '') {
  const n = rows.length;
  return { type: 'cases', kind: 'filter', title, text: n ? `${title}: ${fa(n)} پرونده. ${note}` : `پرونده‌ای با این شرط پیدا نشد.`, spoken: `${n} پرونده.`,
    columns: [['name', 'متقاضی'], ['fileNo', 'شماره پرونده'], ['formed', 'تاریخ تشکیل'], ['stage', 'مرحله'], ['approveToDecision', 'روز تا تصمیم']], rows, cites: [] };
}

function overviewReply() {
  const o = store.overview();
  const text = `در فایل نمونه ${fa(o.total)} پرونده متعلق به ${fa(o.people)} متقاضی ثبت شده است. ${fa(o.decidedCount)} پرونده تصمیم هیأت دارند و میانگین فاصله‌ی تأیید تا تصمیم ${fa(o.avgApproveToDecision ?? 0)} روز (میانه ${fa(o.medianApproveToDecision ?? 0)} روز) است. ${fa(o.awaitingExpert)} پرونده معطل کارشناسی، ${fa(o.overdue)} پرونده بیش از ۶ ماه، ${fa(o.fast)} پرونده کمتر از یک ماه و ${fa(o.duplicates)} پرونده دارای تصمیم تکراری/متناقض است. محاسبه تا تاریخ ${toFaDigits(o.reference)}.`;
  return { type: 'overview', text, spoken: `${o.total} پرونده بررسی شد. ${o.overdue} پرونده بیش از شش ماه، ${o.awaitingExpert} پرونده معطل کارشناسی و ${o.duplicates} پرونده دارای تصمیم تکراری است.`, stats: o, cites: cites(['proc@سوالاتی']) };
}

// «میانگین زمان رسیدگی چند روز است؟»: عدد پرسیده‌شده اول، سپس همان نمای کلی
function averageReply() {
  const o = store.overview();
  if (o.avgApproveToDecision == null) return { type: 'fact', text: 'هنوز پرونده‌ای تصمیم هیأت ندارد؛ میانگین قابل محاسبه نیست.' };
  const text = `میانگین فاصله‌ی تأیید پرونده تا اولین تصمیم هیأت ${fa(o.avgApproveToDecision)} روز و میانه‌ی آن ${fa(o.medianApproveToDecision)} روز است (بر پایه‌ی ${fa(o.decidedCount)} پرونده‌ی دارای تصمیم از ${fa(o.total)} پرونده).`;
  return { type: 'fact', text, spoken: `میانگین زمان رسیدگی ${o.avgApproveToDecision} روز و میانه‌ی آن ${o.medianApproveToDecision} روز است.` };
}

// ---------- تشخیص نیت با قواعد محلی ----------
const FIELD_RE = [['phone', /(شماره )?(همراه|موبایل|تلفن|تماس)/], ['national_id', /(کد|شماره) ?ملی/], ['formed', /تاریخ تشکیل|کی تشکیل|چه زمانی تشکیل/], ['last_action', /اخرین اقدام/], ['status', /وضعیت/]];
const STEP_RE = [['negVote', /رای (های )?منفی/], ['reject', /رد درخواست|قرار رد|رد شده/], ['voteNotice', /ابلاغ رای/], ['archive', /بایگانی/], ['expertReport', /صورت ?جلسه/], ['authInquiry', /استعلام (از )?مراجع/], ['regInquiry', /استعلام (وضعیت )?ثبت/], ['vote', /رای (مثبت|هیات)|رای صادر|دارای رای/]];

export function localIntent(text) {
  const t = norm(text);
  const neg = /(ندارند|نداره|ندارد|نشده|بدون|فاقد|نگرفته)/.test(t);
  if (/(میانگین|متوسط|معدل|میانه)/.test(t) && /(زمان|مدت|رسیدگی|روز|طول|تصمیم|رای)/.test(t)) return { intent: 'average' };
  if (/هم .*مثبت.* هم .*(رد|منفی)|هم .*(رد|منفی).* هم .*مثبت/.test(t)) return { intent: 'duplicates', contradictory: true };
  if (/(مشابه|تکراری|متناقض|تناقض|دو اقدام|دو رای|دوبار|دو بار|تعارض)/.test(t)) return { intent: 'duplicates' };
  if (/((کمتر|زیر|کم تر|سریع ?تر|زودتر|زود تر) از (1|یک) ?ماه|(کمتر|زیر|کم تر) از (30|سی) روز|ظرف (1|یک) ?ماه|خیلی سریع|سریع به رای)/.test(t)) return { intent: 'fast' };
  if (/(معطل|منتظر|انتظار|بلاتکلیف|مانده|گیر).{0,25}کارشناس|کارشناس.{0,25}(معطل|منتظر|انتظار|تاخیر|نرسیده|نداده)/.test(t)) return { intent: 'awaiting' };
  if (/(6|شش) ?ماه|تاخیر|معوق|بیش از .{0,10}ماه|تعیین تکلیف نشده|رای نگرفته/.test(t) && !/(کمتر|زیر)/.test(t)) return { intent: 'overdue', undecided: /(نگرفته|نشده|نکرده|ندارند|ندارد|بدون (رای|تصمیم)|هنوز|بلاتکلیف|معوق)/.test(t) };
  if (/(طولانی ?ترین|بیشترین (مدت|زمان)|دیرترین)/.test(t)) return { intent: 'ranking', order: 'desc' };
  if (/(کوتاه ?ترین|کمترین (مدت|زمان)|زودترین|سریع ?ترین)/.test(t)) return { intent: 'ranking', order: 'asc' };
  if (/(رتبه ?بندی|مرتب|ترتیب|مقایسه).{0,20}(مدت|زمان|طول)|(مدت|زمان) (رسیدگی|تعیین تکلیف)/.test(t)) return { intent: 'ranking', order: 'desc' };
  if (/(تخلف|مغایرت|غیر ?قانونی|خلاف|ایراد|مشکل ?دار|عدم انطباق|منطبق نیست|رعایت نشده)/.test(t)) return { intent: 'violations' };
  if (/اعلام نقص/.test(t)) return { intent: 'status', re: /نقص/, title: 'پرونده‌های دارای اعلام نقص' };
  if (/(در انتظار تایید|تایید نشده)/.test(t)) return { intent: 'status', re: /انتظار تایید|انتظار تأیید/, title: 'پرونده‌های در انتظار تأیید' };
  for (const [step, re] of STEP_RE) if (re.test(t) && /(پرونده|کدام|چند|لیست|فهرست|تعداد|کسانی|افرادی)/.test(t)) return { intent: 'step', step, present: !neg };
  const y = t.match(/(?:تشکیل|سال).{0,15}(1404|1405|1403)|(1404|1405|1403).{0,15}تشکیل/);
  if (y) return { intent: 'year', year: Number(y[1] || y[2]) };
  if (/(امار|داشبورد|خلاصه|وضعیت کلی|نمای کلی|گزارش کلی|تعداد (کل )?پرونده|چند (تا )?پرونده|همه (ی )?پرونده|کل پرونده|لیست پرونده|فهرست پرونده|تحلیل کلی|نمودار)/.test(t)) return { intent: 'overview' };
  return null;
}

function focusOf(text) {
  const t = norm(text);
  for (const [f, re] of FIELD_RE) if (re.test(t)) return f;
  if (/(تطبیق|مطابق|منطبق|قانونی|ایین ?نامه|مقررات|انطباق|تخلف|مغایرت|رعایت)/.test(t)) return 'compliance';
  if (/(مراحل|اقدامات|روند|فرایند|فرآیند|خط زمانی|زمان|سیر|تاریخچه)/.test(t)) return 'timeline';
  return 'all';
}

function execIntent(it, text) {
  switch (it.intent) {
    case 'awaiting': case 'overdue': case 'fast': case 'duplicates': case 'violations': return listReply(it.intent, it);
    case 'average': return averageReply();
    case 'ranking': return filterReply(it.order === 'asc' ? 'کوتاه‌ترین فاصله‌ی تأیید تا تصمیم هیأت' : 'طولانی‌ترین فاصله‌ی تأیید تا تصمیم هیأت', store.rankingDuration(it.order).slice(0, 10));
    case 'status': return filterReply(it.title, store.byStatus(it.re));
    case 'step': return filterReply(`پرونده‌هایی که «${STEPS[it.step].short}» ${it.present ? 'دارند' : 'ندارند'}`, store.byStep(it.step, it.present));
    case 'year': return filterReply(`پرونده‌های تشکیل‌شده در سال ${fa(it.year)}`, store.byFormedYear(it.year));
    case 'overview': return overviewReply();
    default: return null;
  }
}

// ---------- پاسخ‌های کوتاه گروهی (فقط همان عدد/تاریخی که پرسیده شده) ----------
const fact = (text, spoken, extra = {}) => ({ type: 'fact', text, spoken: spoken || text, ...extra });
const COUNT_Q = /(تعداد|چند ?تا|چندتا|چند(?! (روز|ماه|هفته|سال)))/;
const byFormed = () => store.analyses().filter(a => a.formed).sort((x, y) => x.formed.ts - y.formed.ts);

function groupFact(text, it) {
  const t = norm(text);
  const early = /(اولین|نخستین|قدیمی ?ترین) (ی )?پرونده|پرونده (ی )?(اول|قدیمی ?ترین)(?!\S)/.test(t);
  const late = /(اخرین|جدید ?ترین|تازه ?ترین) (ی )?پرونده|پرونده (ی )?(اخر|جدید ?ترین)(?!\S)/.test(t);
  if (early || late) {
    const list = byFormed(); if (late) list.reverse();
    const top = list[0], same = list.filter(a => fmtFa(a.formed) === fmtFa(top.formed));
    const plural = /پرونده (ها|های)/.test(t);
    const word = early ? 'اولین' : 'آخرین';
    const text2 = same.length > 1
      ? `${word} پرونده‌ها در ${fmtFa(top.formed)} تشکیل شده‌اند: ${same.map(a => a.name).join('، ')}.`
      : `${word} پرونده در ${fmtFa(top.formed)} تشکیل شده است: ${top.name}.`;
    const rows = plural ? list.slice(0, Math.max(5, same.length)).map(a => ({ k: a.name, v: fmtFa(a.formed), n: `پرونده ${fa(a.fileNo)}`, q: `پرونده ${a.fileNo}` })) : null;
    return fact(text2, null, rows ? { rows } : {});
  }
  if (COUNT_Q.test(t) && /اقدام/.test(t) && /(کل|همه|مجموع|تمام|تمامی)/.test(t)) {
    const all = store.analyses(), n = all.reduce((s, a) => s + a.timeline.length, 0);
    return fact(`در مجموع ${fa(n)} اقدام برای ${fa(all.length)} پرونده ثبت شده است.`);
  }
  if (!COUNT_Q.test(t) || /(میانگین|متوسط|مدت|روز)/.test(t)) return null;
  // «چند پرونده معطل کارشناسی است؟» ← فقط تعداد
  if (it && !['overview', 'average', 'ranking'].includes(it.intent)) {
    const r = execIntent(it, text);
    if (r?.rows) return fact(`${r.title}: ${fa(r.rows.length)} پرونده.`, `${r.rows.length} پرونده.`);
  }
  if (/(پرونده|متقاضی)/.test(t) && (!it || it.intent === 'overview')) {
    const o = store.overview();
    return /متقاضی/.test(t) && !/پرونده/.test(t)
      ? fact(`${fa(o.people)} متقاضی در فایل ثبت شده‌اند.`)
      : fact(`در فایل ${fa(o.total)} پرونده متعلق به ${fa(o.people)} متقاضی ثبت شده است.`);
  }
  return null;
}

// ---------- مدل (وقتی قواعد محلی سؤال را نفهمید) ----------
const STEP_KEYS = Object.keys(STEPS).filter(k => k !== 'other');
const FACETS = ['full', 'count', 'nth', 'step', 'duration', 'dates', 'timeline', 'compliance', 'phone', 'national_id', 'file_no', 'formed', 'status', 'stage', 'next'];
const PLAN_SCHEMA = {
  name: 'case_plan', strict: true,
  schema: {
    type: 'object', additionalProperties: false,
    required: ['intent', 'name', 'file_no', 'facet', 'step', 'step2', 'nth', 'chart', 'present', 'year', 'order'],
    properties: {
      intent: { type: 'string', enum: ['case', 'awaiting', 'overdue', 'fast', 'duplicates', 'violations', 'overview', 'average', 'earliest', 'latest', 'count_cases', 'step', 'year', 'ranking', 'legal', 'none'] },
      name: { type: 'string' }, file_no: { type: 'string' },
      facet: { type: 'string', enum: FACETS },
      step: { type: 'string', enum: ['', ...STEP_KEYS] }, step2: { type: 'string', enum: ['', ...STEP_KEYS] },
      nth: { type: 'integer' }, chart: { type: 'boolean' },
      present: { type: 'boolean' }, year: { type: 'string' },
      order: { type: 'string', enum: ['desc', 'asc'] },
    },
  },
};
const PLAN_SYSTEM = `سؤال فارسی درباره‌ی فایل پرونده‌های «قانون تعیین تکلیف» را به JSON تبدیل کن. دقیقاً همان چیزی را که پرسیده شده مشخص کن، نه بیشتر.
intent: case=یک متقاضی/پرونده‌ی مشخص (name یا file_no) | awaiting=معطل کارشناسی | overdue=بیش از ۶ ماه بدون رأی | fast=رأی در کمتر از یک ماه | duplicates=دو تصمیم مشابه/متناقض | violations=مغایرت با مقررات | overview=آمار کلی | average=میانگین مدت رسیدگی | earliest=اولین/قدیمی‌ترین پرونده | latest=آخرین/جدیدترین پرونده | count_cases=تعداد کل پرونده‌ها | step=پرونده‌های دارای/فاقد یک مرحله (present) | year=تشکیل در سال | ranking=طولانی/کوتاه‌ترین مدت (order) | legal=سؤال حقوقی عمومی بدون اشاره به پرونده‌ها | none=نامربوط.
facet (فقط برای case): count=تعداد اقدامات | nth=اقدام n‌ام (nth: ۱=اولین، -۱=آخرین) | step=یک اقدام خاص (step) | duration=مدت/فاصله (بین step و step2، یا از تأیید تا تصمیم) | dates=تاریخ همه‌ی اقدامات | timeline=فهرست مراحل/اقدامات | compliance=تطبیق با قانون و مقررات | phone | national_id | file_no | formed=تاریخ تشکیل | status=وضعیت | stage=مرحله‌ی فعلی | next=گام بعدی | full=فقط وقتی گزارش کامل/تحلیل کامل خواسته شده یا فقط نام آمده.
step/step2: approve=تطبیق مدارک و تأیید، letter=نامه دبیر، expertOrder=قرار کارشناسی، expertNotice=ابلاغ کارشناسی، expertReport=صورتجلسه کارشناسی، regInquiry=استعلام ثبت، authInquiry=استعلام مراجع، vote=رأی هیأت، negVote=رأی منفی، voteNoExpert=رأی بدون کارشناس، reject=رد درخواست، decision=تصمیم هیأت، correction=رأی اصلاحی، voteNotice=ابلاغ رأی، archive=بایگانی.
chart=true فقط اگر نمودار/چارت/خط زمانی خواسته شده. فیلد نامربوط را خالی، ۰ یا false بگذار.`;

async function planWithAI(text) {
  const { data } = await chatJSON({ model: config.ai.plannerModel, system: PLAN_SYSTEM, user: text, schema: PLAN_SCHEMA, maxTokens: 160, kind: 'case-plan' });
  return data;
}
function facetFromPlan(p, text) {
  const local = detectFacet(text);
  const mentions = [p.step, p.step2].filter(Boolean).map(s => ({ keys: [s], name: STEPS[s].short }));
  let facet = FACETS.includes(p.facet) ? p.facet : 'full';
  if (facet === 'step' && !mentions.length) facet = local.mentions.length ? 'step' : 'timeline';
  if (facet === 'nth' && !p.nth) facet = 'timeline';
  return { facet, nth: p.nth || 0, chart: p.chart || local.chart, mentions: mentions.length ? mentions : local.mentions, count: /(تعداد|چند)/.test(norm(text)) };
}

// پاسخ به یک پرونده/متقاضی: فقط همان بخش پرسیده‌شده؛ گزارش کامل فقط با درخواست صریح یا وقتی فقط نام/شماره آمده
async function personAnswer(files, text, f, route) {
  if (!f || f.facet === 'full') return files.length === 1 ? { ...caseReply(files[0], 'all'), route } : { ...multiCase(files, text), route };
  const r = files.length === 1 ? caseFact(files[0], f) : multiFact(files, f);
  return { ...r, route };
}
async function resolveFacet(text, name) {
  const f = detectFacet(text);
  if (f.facet) return { f, ai: false };
  // قاعده‌ای نخورد: اگر جز نام چیزی پرسیده نشده، گزارش کامل؛ وگرنه فهم سؤال با مدل
  if (!leftover(norm(text), name).length || !hasAI()) return { f: { ...f, facet: 'full' }, ai: false };
  try { const p = await planWithAI(text); return { f: facetFromPlan(p, text), ai: true }; }
  catch (e) { if (e.status === 429) throw e; return { f: { ...f, facet: 'full' }, ai: false }; }
}

// سؤال پیرو («اولین اقدامش چی بود؟») به متقاضیِ سؤال قبلی برمی‌گردد
const PRON_STEMS = new Set('اقدام اقدامات اقدامی مراحل مرحله تاریخ رای هیات تصمیم شماره وضعیت پرونده کارشناسی کارشناس استعلام تشکیل ملی همراه موبایل ابلاغ صورتجلسه اولی اخری بعدی فعلی نتیجه روند'.split(' '));
const PRONOUN = t => t.split(' ').some(w => /ش$/.test(w) && PRON_STEMS.has(w.replace(/(ی|ا)?ش$/, '').replace(/ه$/, 'ه'))) ||
  /(?<!\S)(اش|ایشان|ایشون|او|وی)(?!\S)|(این|همین) (پرونده|شخص|متقاضی|فرد|خانم|اقا)/.test(t);
function prevPerson(prev) {
  if (!prev) return null;
  const n = store.findByNumbers(prev);
  if (n.length === 1) return [n[0]];
  const p = store.findByName(prev);
  return p.length === 1 && (p[0].exact || p[0].score === 1) ? p[0].files : null;
}

// ---------- ورودی اصلی ----------
// مسیر محلی بدون مدل (وقتی کلید API نیست یا مدل در دسترس نیست)
export async function answerCasesLocal(question, { prev = '' } = {}) {
  const text = String(question || '').trim();
  const chart = RE_CHART.test(norm(text));
  try {
    // ۱) شماره پرونده / کد ملی / همراه
    const byNum = store.findByNumbers(text);
    if (byNum.length) { const { f, ai } = await resolveFacet(text, byNum[0].name); return personAnswer(byNum, text, f, ai ? 'ai' : 'local'); }

    // ۲) نام متقاضی
    const people = store.findByName(text);
    const it = localIntent(text);
    if (people.length && !(it && ['overview', 'average', 'awaiting', 'overdue', 'fast', 'duplicates'].includes(it.intent) && !people[0].exact)) {
      if (people.length === 1) {
        const p = people[0];
        const { f, ai } = await resolveFacet(text, p.name);
        return { ...(await personAnswer(p.files, text, f, ai ? 'ai' : 'local')), fuzzy: !p.exact && p.score < 1 && !p.firstOnly };
      }
      return {
        type: 'choose', route: 'local',
        text: `چند متقاضی با این نام پیدا شد؛ کدام منظور شماست؟`, spoken: 'چند متقاضی با این نام پیدا شد. لطفاً یکی را انتخاب کنید.',
        options: people.slice(0, 8).map(p => ({ label: `${p.name}${p.files.length > 1 ? ` (${fa(p.files.length)} پرونده)` : ''}`, q: text + ' ' + p.name })),
      };
    }

    // ۳) پاسخ‌های کوتاه گروهی (تعداد، اولین/آخرین پرونده)
    const g = groupFact(text, it);
    if (g) return { ...g, route: 'local' };

    // ۴) سؤال پیرو درباره‌ی همان متقاضیِ سؤال قبلی
    const local = detectFacet(text);
    const pp = prevPerson(prev);
    if (pp && local.facet && local.facet !== 'full' && (PRONOUN(norm(text)) || (!it && ['count', 'nth', 'dates', 'phone', 'national_id', 'file_no', 'formed', 'stage'].includes(local.facet))))
      return { ...(await personAnswer(pp, text, local, 'local')), followUp: pp[0].name };

    // ۵) تحلیل‌های گروهی با قواعد محلی
    if (it) { const r = execIntent(it, text); return r && { ...r, chart, route: 'local' }; }

    // ۶) مدل کوچک برای فهم سؤال
    if (hasAI()) {
      let plan = null;
      try { plan = await planWithAI(text); } catch (e) { if (e.status === 429) return { type: 'error', text: e.message }; }
      if (plan) {
        if (plan.intent === 'case') {
          const found = plan.file_no ? store.findByNumbers(plan.file_no) : [];
          const ps = found.length ? [] : store.findByName(plan.name || '');
          const f = facetFromPlan(plan, text);
          if (found.length) return personAnswer(found, text, f, 'ai');
          if (ps.length === 1) return personAnswer(ps[0].files, text, f, 'ai');
          if (!plan.name && pp) return { ...(await personAnswer(pp, text, f, 'ai')), followUp: pp[0].name };
          if (plan.name) return { type: 'text', route: 'ai', text: `متقاضی‌ای با نام «${plan.name}» در فایل پرونده‌ها پیدا نشد.`, spoken: 'این نام در فایل پرونده‌ها پیدا نشد.' };
        }
        if (plan.intent === 'legal') return { type: 'redirect', route: 'ai', target: 'law', q: text, text: 'این سؤال درباره‌ی متن قانون و مقررات است؛ «دستیار قوانین و مقررات» به آن پاسخ می‌دهد.', spoken: 'این سؤال مربوط به دستیار قوانین است.' };
        if (plan.intent === 'earliest' || plan.intent === 'latest') return { ...groupFact(plan.intent === 'earliest' ? 'اولین پرونده' : 'اخرین پرونده'), route: 'ai' };
        if (plan.intent === 'count_cases') return { ...groupFact('تعداد پرونده'), route: 'ai' };
        const r = execIntent({ intent: plan.intent, step: plan.step, present: plan.present, year: Number(plan.year), order: plan.order, re: /./ }, text);
        if (r && !(plan.intent === 'step' && !plan.step) && !(plan.intent === 'year' && !Number(plan.year))) return { ...r, chart: chart || plan.chart, route: 'ai' };
      }
    }
  } catch (e) { if (e.status === 429) return { type: 'error', text: e.message }; throw e; }
  return null; // تصمیم نهایی (هدایت به دستیار قوانین یا پاسخ «امکان پاسخگویی…») با server
}
const RE_CHART = /(نمودار|چارت|گراف|داشبورد|خط (ی )?زمانی|لایف ?لاین|تایم ?لاین|توزیع)/;

// ======================================================================
// مسیر اصلی: فهم سؤال با مدل (مثل پروژه‌ی نمونه) ← پاسخ دقیق از روی داده‌ها
// ======================================================================
const subjOf = files => files?.[0]?.name || '';
function filesOfName(name) {
  if (!name) return null;
  const ps = store.findByName(name);
  if (!ps.length) return null;
  const exact = ps.find(p => norm(p.name) === norm(name));
  return exact ? exact.files : ps.length === 1 ? ps[0].files : null;
}
const STEP_MENTION = s => ({ keys: s === 'vote' ? ['vote', 'voteNoExpert'] : [s], name: STEPS[s].short });
function factOf(p, text, chart) {
  const local = detectFacet(text);
  const mentions = [p.step, p.step2].filter(Boolean).map(STEP_MENTION);
  let facet = p.facet;
  if (facet === 'step' && !mentions.length) facet = local.mentions.length ? 'step' : 'timeline';
  if (facet === 'nth' && !p.nth) facet = 'timeline';
  return { facet, nth: p.nth, chart, mentions: mentions.length ? mentions : local.mentions, count: p.count_only || /(تعداد|چند)/.test(norm(text)) };
}

// ---------- فهرست‌ها با ستون و ترتیب خواسته‌شده ----------
const first = (a, k) => a.timeline.find(e => e.step === k && e.date);
const lastDated = a => [...a.timeline].reverse().find(e => e.date);
const firstDecision = a => a.timeline.find(e => STEPS[e.step]?.decision && e.date);
const COLS = {
  formed: ['تاریخ تشکیل', a => fmtFa(a.formed), a => a.formed?.ts],
  approve: ['تاریخ تأیید', a => (first(a, 'approve') ? fmtFa(first(a, 'approve').date) : '—'), a => first(a, 'approve')?.date.ts],
  first_action: ['اولین اقدام', a => (a.timeline[0] ? `${a.timeline[0].action || a.timeline[0].label} (${fmtFa(a.timeline[0].date)})` : '—'), a => a.timeline[0]?.date?.ts],
  last_action: ['آخرین اقدام', a => { const e = lastDated(a); return e ? `${e.action || e.label} (${fmtFa(e.date)})` : '—'; }, a => lastDated(a)?.date.ts],
  decision: ['تصمیم هیأت', a => { const e = firstDecision(a); return e ? `${STEPS[e.step].short} (${fmtFa(e.date)})` : 'بدون تصمیم'; }, a => firstDecision(a)?.date.ts],
  duration: ['روز از تأیید تا تصمیم', a => a.durations.approveToDecision ?? '—', a => a.durations.approveToDecision],
  actions: ['تعداد اقدامات', a => a.timeline.length, a => a.timeline.length],
  stage: ['مرحله', a => STAGE_LABEL[a.stage], () => 0],
  status: ['وضعیت', a => a.status, () => 0],
};
const SPECIAL = { awaiting: ['awaiting', {}], overdue: ['overdue', {}], overdue_open: ['overdue', { undecided: true }], fast: ['fast', {}], duplicates: ['duplicates', {}], contradictory: ['duplicates', { contradictory: true }], violations: ['violations', {}] };
const SORT_WORD = { date_asc: 'اولین (قدیمی‌ترین) پرونده', date_desc: 'آخرین (جدیدترین) پرونده', duration_desc: 'طولانی‌ترین رسیدگی', duration_asc: 'کوتاه‌ترین رسیدگی', actions_desc: 'بیشترین تعداد اقدام' };

function listFromPlan(p, chart) {
  const all = store.analyses();
  // فهرست‌های قانونی (مبنای مراحل اجرایی دارند) وقتی ستون/ترتیب خاصی خواسته نشده
  if (SPECIAL[p.filter] && !p.field && !p.sort && !p.limit) {
    const [kind, opts] = SPECIAL[p.filter];
    const r = listReply(kind, opts);
    if (p.count_only) return fact(`${r.title}: ${fa(r.rows.length)} پرونده.`, `${r.rows.length} پرونده.`);
    return { ...r, chart };
  }
  let rows, title;
  if (SPECIAL[p.filter]) { const [kind, opts] = SPECIAL[p.filter]; const l = LISTS[kind](opts); const ids = new Set(l.rows.map(r => r.fileNo)); rows = all.filter(a => ids.has(a.fileNo)); title = l.title; }
  else {
    const has = (a, k) => a.timeline.some(e => (k === 'vote' ? ['vote', 'voteNoExpert'] : [k]).includes(e.step));
    const F = {
      all: [() => true, 'همه‌ی پرونده‌ها'],
      has_step: [a => !p.step || has(a, p.step), p.step ? `پرونده‌های دارای «${STEPS[p.step].short}»` : 'پرونده‌ها'],
      missing_step: [a => !p.step || !has(a, p.step), p.step ? `پرونده‌های بدون «${STEPS[p.step].short}»` : 'پرونده‌ها'],
      year: [a => !p.year || a.formed?.jy === p.year, p.year ? `پرونده‌های تشکیل‌شده در سال ${fa(p.year)}` : 'پرونده‌ها'],
      stage: [a => !p.stage || a.stage === p.stage, p.stage ? `پرونده‌های در مرحله‌ی «${STAGE_LABEL[p.stage]}»` : 'پرونده‌ها'],
      decided: [a => a.flags.decided, 'پرونده‌های دارای تصمیم هیأت'],
      undecided: [a => !a.flags.decided, 'پرونده‌های بدون تصمیم هیأت'],
    }[p.filter] || [() => true, 'همه‌ی پرونده‌ها'];
    rows = all.filter(F[0]); title = F[1];
  }
  if (p.count_only) {
    if (p.filter === 'all') { const o = store.overview(); return fact(`در فایل ${fa(o.total)} پرونده متعلق به ${fa(o.people)} متقاضی ثبت شده است.`, `${o.total} پرونده متعلق به ${o.people} متقاضی.`); }
    return fact(`${title}: ${fa(rows.length)} پرونده.`, `${rows.length} پرونده.`);
  }
  // ستون و ترتیب
  const field = p.field || ({ duration_desc: 'duration', duration_asc: 'duration', actions_desc: 'actions' }[p.sort]) || 'formed';
  const [label, val, key] = COLS[field];
  const sort = p.sort || (['formed', 'approve', 'first_action', 'last_action', 'decision'].includes(field) && p.limit ? 'date_asc' : '');
  if (sort) {
    const k = ['duration_desc', 'duration_asc'].includes(sort) ? COLS.duration[2] : sort === 'actions_desc' ? COLS.actions[2] : key;
    rows = rows.filter(a => k(a) != null);
    const dir = ['date_desc', 'duration_desc', 'actions_desc'].includes(sort) ? -1 : 1;
    rows = [...rows].sort((x, y) => (k(x) - k(y)) * dir);
  } else if (field === 'formed') rows = [...rows].sort((x, y) => (x.formed?.ts ?? 0) - (y.formed?.ts ?? 0));
  if (p.limit === 1 && rows.length) {
    // «اولین پرونده»: همه‌ی پرونده‌های هم‌ارزش (مثلاً دو پرونده‌ی هم‌تاریخ) گفته می‌شوند
    const k = ['duration_desc', 'duration_asc'].includes(sort) ? COLS.duration[1] : sort === 'actions_desc' ? COLS.actions[1] : val;
    const same = rows.filter(a => String(k(a)) === String(k(rows[0])));
    const word = SORT_WORD[sort] || title;
    const v = toFaDigits(String(k(rows[0])));
    return fact(same.length > 1 ? `${word}: ${same.map(a => a.name).join('، ')} (${label}: ${v}).` : `${word}: ${rows[0].name} (پرونده ${fa(rows[0].fileNo)}) — ${label}: ${v}.`, null, { subject: same.length === 1 ? rows[0].name : '' });
  }
  if (p.limit) rows = rows.slice(0, p.limit);
  const out = rows.map(a => ({ name: a.name, fileNo: a.fileNo, v: val(a), stage: STAGE_LABEL[a.stage], days: a.durations.approveToDecision ?? null, n: a.timeline.length }));
  const numeric = ['duration', 'actions'].includes(field);
  const span = field === 'formed' && rows.length > 1 ? ` (از ${fmtFa(rows[0].formed)} تا ${fmtFa(rows[rows.length - 1].formed)})` : '';
  return {
    type: 'cases', kind: 'filter', title: `${title} — ${label}`, text: `${title}: ${fa(rows.length)} پرونده${span}.`, spoken: `${rows.length} پرونده.`,
    columns: [['name', 'متقاضی'], ['fileNo', 'شماره پرونده'], ['v', label]], rows: out, cites: [], chart, metric: numeric && chart ? 'v' : null,
  };
}

// ---------- پرسش آزاد درباره‌ی یک پرونده یا کل داده‌ها: مدل فقط از روی همین داده‌ها جواب می‌دهد ----------
const QA_SCHEMA = { name: 'data_answer', strict: true, schema: { type: 'object', additionalProperties: false, required: ['answer', 'found'], properties: { answer: { type: 'string' }, found: { type: 'boolean' } } } };
const QA_SYSTEM = 'تو دستیار تحلیل پرونده‌ها هستی. فقط و فقط از روی داده‌هایی که داده می‌شود، به همان سؤال کاربر کوتاه و دقیق (یک یا دو جمله) به فارسی جواب بده. چیز اضافه، توضیح کلی، پیشنهاد یا سؤال اضافه ننویس. تاریخ‌ها و عددها را عیناً از داده بنویس و چیزی حدس نزن. اگر پاسخ در داده‌ها نیست found=false و answer را «این اطلاعات در داده‌های پرونده ثبت نشده است.» بگذار.';
async function qaAnswer(data, text, subject) {
  const { data: d, usage } = await chatJSON({ model: config.ai.casesModel, system: QA_SYSTEM, user: `داده‌ها:\n${data}\n\nسؤال: ${text}`, schema: QA_SCHEMA, maxTokens: 220, kind: 'case-qa' });
  const answer = String(d?.answer || '').trim() || 'این اطلاعات در داده‌های پرونده ثبت نشده است.';
  return { type: 'fact', text: answer, spoken: answer, route: 'ai', usage, subject, modelAnswer: true };
}
const tableText = () => 'نام | شماره پرونده (۴ رقم آخر) | تاریخ تشکیل | وضعیت | مرحله | تعداد اقدامات | تاریخ تأیید | تصمیم و تاریخ | روز از تأیید تا تصمیم\n' + store.analyses().map(a => {
  const ap = first(a, 'approve'), dc = firstDecision(a);
  return [a.name, a.fileNo.slice(-4), fmtFa(a.formed), a.status, STAGE_LABEL[a.stage], a.timeline.length, ap ? fmtFa(ap.date) : '—', dc ? `${STEPS[dc.step].short} ${fmtFa(dc.date)}` : '—', a.durations.approveToDecision ?? '—'].join(' | ');
}).join('\n');

async function answerWithPlan(text, p, { subject }) {
  const chart = p.chart || RE_CHART.test(norm(text));
  const meta = { route: p.cached ? 'plan-cache' : 'ai', usage: p.usage || undefined };
  switch (p.intent) {
    case 'case': {
      // ترتیب: شماره‌ی پرونده ← نامی که در خود سؤال آمده (حتی ناقص: «احمدی») ← نام فهمیده‌شده توسط مدل ← موضوع سؤال قبلی.
      // نامِ داخل سؤال همیشه بر موضوع قبلی مقدم است (حتی اگر مدل سؤال را «پیرو» بداند).
      let files = null;
      const byNum = store.findByNumbers(text);
      if (byNum.length) files = byNum;
      if (!files && p.file_no.length >= 4) { const f = store.findByNumbers(p.file_no); if (f.length) files = f; }
      const mentioned = files ? [] : store.findByName(text);
      if (!files && mentioned.length) {
        // نام ناقصی که با چند نفر یکسان جور است («نظری»): حدس مدل پذیرفته نمی‌شود؛ از کاربر پرسیده می‌شود
        const best = mentioned.filter(m => m.score === mentioned[0].score);
        const pick = best.length === 1 ? best[0] : null;
        if (pick) files = pick.files;
        else return {
          type: 'choose', ...meta, text: `چند متقاضی با این نام هست؛ کدام منظور شماست؟`, spoken: 'چند متقاضی با این نام هست. کدام منظور شماست؟',
          options: best.slice(0, 8).map(m => ({ label: m.name + (m.files.length > 1 ? ` (${fa(m.files.length)} پرونده)` : ''), q: `${text} (${m.name})` })),
        };
      }
      if (!files && p.name && !(p.from_prev && subject)) files = filesOfName(p.name);
      if (!files && subject) files = filesOfName(subject) || (store.findByNumbers(subject).length ? store.findByNumbers(subject) : null);
      if (!files && p.name) files = filesOfName(p.name);
      if (!files) return p.name
        ? { type: 'text', text: `متقاضی‌ای با نام «${p.name}» در فایل پرونده‌ها پیدا نشد.`, spoken: 'این نام در فایل پرونده‌ها پیدا نشد.', ...meta }
        : { type: 'text', text: 'نام متقاضی یا شماره‌ی پرونده را هم بگویید.', spoken: 'نام متقاضی یا شماره‌ی پرونده را هم بگویید.', ...meta };
      const f = factOf(p, text, chart);
      if (f.facet === 'other') { const r = await qaAnswer(files.map(caseText).join('\n\n'), text, subjOf(files)); return { ...r, usage: sumUsage(p.usage, r.usage) }; }
      if (f.facet === 'full') return { ...(files.length === 1 ? caseReply(files[0], 'all') : multiCase(files, text)), ...meta, subject: subjOf(files) };
      return { ...(files.length === 1 ? caseFact(files[0], f) : multiFact(files, f)), ...meta, subject: subjOf(files) };
    }
    case 'list': return { ...listFromPlan(p, chart), ...meta };
    case 'average': return { ...averageReply(), ...meta };
    case 'overview': return { ...overviewReply(), chart, ...meta };
    case 'data_qa': { const r = await qaAnswer(tableText(), text, ''); return { ...r, usage: sumUsage(p.usage, r.usage) }; }
    case 'legal': return { type: 'redirect', target: 'law', q: text, text: 'این سؤال درباره‌ی متن قانون و مقررات است؛ «دستیار قوانین و مقررات» به آن پاسخ می‌دهد.', spoken: 'این سؤال مربوط به دستیار قوانین و مقررات است.', ...meta };
    case 'chat': return { type: 'text', text: 'بفرمایید؛ درباره‌ی پرونده‌ها چه می‌خواهید بدانید؟', spoken: 'بفرمایید؛ درباره‌ی پرونده‌ها چه می‌خواهید بدانید؟', ...meta };
    default: return null;
  }
}
const sumUsage = (a, b) => (a || b ? { total_tokens: (a?.total_tokens || 0) + (b?.total_tokens || 0) } : undefined);

// فقط نام یا شماره‌ی پرونده (مثلاً کلیک روی سطر جدول) ← گزارش کامل، بدون مدل
function bareReference(text) {
  const t = norm(text);
  const byNum = store.findByNumbers(text);
  if (byNum.length && !leftover(t, '').filter(w => !/^\d+$/.test(w)).length) return byNum;
  const ps = store.findByName(text);
  if (ps.length === 1 && (ps[0].exact || ps[0].score === 1) && !leftover(t, ps[0].name).length) return ps[0].files;
  return null;
}

export async function answerCases(question, { prev = '', subject = '' } = {}) {
  const text = String(question || '').trim();
  if (!hasAI()) return answerCasesLocal(text, { prev });
  const bare = bareReference(text);
  if (bare) return { ...(bare.length === 1 ? caseReply(bare[0], 'all') : multiCase(bare, text)), route: 'local', subject: subjOf(bare) };
  // موضوع سؤال قبلی: از پاسخ قبلی (سمت کاربر نگه داشته می‌شود) یا از متن سؤال قبلی
  if (!subject && prev) { const n = store.findByNumbers(prev); const ps = n.length ? [] : store.findByName(prev); subject = n[0]?.name || (ps.length === 1 && (ps[0].exact || ps[0].score === 1) ? ps[0].name : ''); }
  let plan = null;
  try { plan = await planCaseQuestion(text, { prev, subject }); }
  catch (e) {
    if (e.status === 429) return { type: 'error', text: e.message };
    console.error('[cases] planner failed, local fallback:', e.message);
    return answerCasesLocal(text, { prev });
  }
  if (!plan) return answerCasesLocal(text, { prev });
  try {
    const r = await answerWithPlan(text, plan, { subject });
    if (r) return r;
  } catch (e) {
    if (e.status === 429) return { type: 'error', text: e.message };
    console.error('[cases] answer failed:', e.message);
    return answerCasesLocal(text, { prev });
  }
  // نامفهوم: جمله‌ی خیلی کوتاه یا بی‌معنی (اغلب خطای گفتار) ← درخواست تکرار؛ بقیه را server بررسی می‌کند (حقوقی یا امتناع)
  if (norm(text).split(' ').length <= 3) return { type: 'text', route: 'ai', usage: plan.usage || undefined, text: 'متوجه نشدم؛ لطفاً سؤال را کامل‌تر بگویید. مثلاً «تعداد اقدامات سونیا میر» یا «تاریخ تشکیل پرونده‌ها».', spoken: 'متوجه نشدم؛ لطفاً سؤال را کامل‌تر بگویید.' };
  return null;
}


function multiCase(list, text) {
  const focus = focusOf(text);
  const reports = list.map(a => caseReply(a, focus));
  return {
    type: 'multi', text: `${fa(list.length)} پرونده پیدا شد: ` + reports.map(r => r.case.name + ' (' + fa(r.case.fileNo) + ')').join('، ') + '.\n' + reports.map(r => r.text).join('\n'),
    spoken: `${list.length} پرونده پیدا شد. ` + reports.map(r => r.spoken).join(' '), items: reports,
  };
}

export { REFUSAL };
