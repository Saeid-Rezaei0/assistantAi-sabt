// دستیار ۲ (تحلیل پرونده‌ها): اول قواعد محلی بدون هزینه؛ فقط اگر سؤال فهمیده نشد، یک درخواست کوچک به مدل (JSON).
import { config, hasAI, REFUSAL } from '../config.js';
import { norm, toFaDigits } from '../normalize.js';
import { fmtFa } from '../dates.js';
import { chatJSON } from '../llm.js';
import * as store from './store.js';
import { STAGE_LABEL, RULES } from './analyze.js';
import { STEPS } from './steps.js';
import { citation } from '../sources.js';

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
  const r = overviewReply(), o = r.stats;
  if (o.avgApproveToDecision == null) return r;
  const text = `میانگین فاصله‌ی تأیید پرونده تا اولین تصمیم هیأت ${fa(o.avgApproveToDecision)} روز و میانه‌ی آن ${fa(o.medianApproveToDecision)} روز است (بر پایه‌ی ${fa(o.decidedCount)} پرونده‌ی دارای تصمیم از ${fa(o.total)} پرونده).`;
  return { ...r, text, spoken: `میانگین زمان رسیدگی ${o.avgApproveToDecision} روز است.` };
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

// ---------- مدل (فقط وقتی قواعد محلی کافی نبود) ----------
const PLAN_SCHEMA = {
  name: 'case_plan', strict: true,
  schema: {
    type: 'object', additionalProperties: false,
    required: ['intent', 'name', 'file_no', 'step', 'present', 'year', 'order', 'focus'],
    properties: {
      intent: { type: 'string', enum: ['case', 'awaiting', 'overdue', 'fast', 'duplicates', 'violations', 'overview', 'step', 'year', 'ranking', 'legal', 'none'] },
      name: { type: 'string' }, file_no: { type: 'string' },
      step: { type: 'string', enum: ['', ...Object.keys(STEPS).filter(k => k !== 'other')] },
      present: { type: 'boolean' }, year: { type: 'string' },
      order: { type: 'string', enum: ['desc', 'asc'] },
      focus: { type: 'string', enum: ['all', 'timeline', 'compliance', 'phone', 'national_id', 'formed', 'status', 'last_action'] },
    },
  },
};
const PLAN_SYSTEM = `سؤال فارسی درباره‌ی فایل پرونده‌های «قانون تعیین تکلیف» را به JSON تبدیل کن.
intent: case=یک متقاضی/پرونده‌ی مشخص (name یا file_no) | awaiting=معطل کارشناسی | overdue=بیش از ۶ ماه بدون رأی | fast=رأی در کمتر از یک ماه | duplicates=دو تصمیم مشابه/متناقض | violations=مغایرت با مقررات | overview=آمار کلی | step=پرونده‌های دارای/فاقد یک مرحله (present) | year=تشکیل در سال | ranking=طولانی/کوتاه‌ترین مدت (order) | legal=سؤال حقوقی عمومی بدون اشاره به پرونده‌ها | none=نامربوط به پرونده‌ها و قوانین.
step: approve=تطبیق مدارک، letter=نامه دبیر، expertOrder=قرار کارشناسی، expertNotice=ابلاغ کارشناسی، expertReport=صورتجلسه کارشناسی، regInquiry=استعلام ثبت، authInquiry=استعلام مراجع، vote=رأی هیأت، negVote=رأی منفی، reject=رد درخواست، voteNotice=ابلاغ رأی، decision=تصمیم هیأت، archive=بایگانی.
focus برای case: timeline=مراحل/روند، compliance=تطبیق با مقررات، phone، national_id، formed، status، last_action، all. فیلد نامربوط را خالی بگذار.`;

async function planWithAI(text) {
  const { data } = await chatJSON({ model: config.ai.plannerModel, system: PLAN_SYSTEM, user: text, schema: PLAN_SCHEMA, maxTokens: 120, kind: 'case-plan' });
  return data;
}

// ---------- ورودی اصلی ----------
export async function answerCases(question) {
  const text = String(question || '').trim();

  // ۱) شماره پرونده / کد ملی / همراه
  const byNum = store.findByNumbers(text);
  if (byNum.length === 1) return { ...caseReply(byNum[0], focusOf(text)), route: 'local' };
  if (byNum.length > 1) return { ...multiCase(byNum, text), route: 'local' };

  // ۲) نام متقاضی
  const people = store.findByName(text);
  const it = localIntent(text);
  if (people.length && !(it && ['overview', 'average', 'awaiting', 'overdue', 'fast', 'duplicates'].includes(it.intent) && !people[0].exact)) {
    if (people.length === 1) {
      const p = people[0];
      if (p.files.length === 1) return { ...caseReply(p.files[0], focusOf(text)), route: 'local', fuzzy: !p.exact && p.score < 1 && !p.firstOnly };
      return { ...multiCase(p.files, text), route: 'local' };
    }
    return {
      type: 'choose', route: 'local',
      text: `چند متقاضی با این نام پیدا شد؛ کدام منظور شماست؟`, spoken: 'چند متقاضی با این نام پیدا شد. لطفاً یکی را انتخاب کنید.',
      options: people.slice(0, 8).map(p => ({ label: `${p.name}${p.files.length > 1 ? ` (${fa(p.files.length)} پرونده)` : ''}`, q: `مراحل پرونده ${p.name}` })),
    };
  }

  // ۳) تحلیل‌های گروهی با قواعد محلی
  if (it) return { ...execIntent(it, text), route: 'local' };

  // ۴) مدل کوچک برای فهم سؤال
  if (hasAI()) {
    let plan = null;
    try { plan = await planWithAI(text); } catch (e) { if (e.status === 429) return { type: 'error', text: e.message }; }
    if (plan) {
      if (plan.intent === 'case') {
        const found = plan.file_no ? store.findByNumbers(plan.file_no) : [];
        const ps = found.length ? [] : store.findByName(plan.name || '');
        if (found.length === 1) return { ...caseReply(found[0], plan.focus), route: 'ai' };
        if (ps.length === 1 && ps[0].files.length === 1) return { ...caseReply(ps[0].files[0], plan.focus), route: 'ai' };
        if (ps.length === 1) return { ...multiCase(ps[0].files, text), route: 'ai' };
        if (plan.name) return { type: 'text', route: 'ai', text: `متقاضی‌ای با نام «${plan.name}» در فایل پرونده‌ها پیدا نشد.`, spoken: 'این نام در فایل پرونده‌ها پیدا نشد.' };
      }
      if (plan.intent === 'legal') return { type: 'redirect', route: 'ai', target: 'law', q: text, text: 'این سؤال درباره‌ی متن قانون و مقررات است؛ «دستیار قوانین و مقررات» به آن پاسخ می‌دهد.', spoken: 'این سؤال مربوط به دستیار قوانین است.' };
      const r = execIntent({ intent: plan.intent, step: plan.step, present: plan.present, year: Number(plan.year), order: plan.order, re: /./ }, text);
      if (r && !(plan.intent === 'step' && !plan.step) && !(plan.intent === 'year' && !Number(plan.year))) return { ...r, route: 'ai' };
    }
  }
  return null; // تصمیم نهایی (هدایت به دستیار قوانین یا پاسخ «امکان پاسخگویی…») با server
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
