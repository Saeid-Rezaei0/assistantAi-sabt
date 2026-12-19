// پاسخ دقیق و کوتاه به همان چیزی که درباره‌ی یک پرونده پرسیده شده (تعداد اقدامات، اولین/آخرین اقدام، یک اقدام خاص، تاریخ‌ها، فاصله‌ها، …)
// گزارش کامل فقط وقتی برمی‌گردد که خود کاربر «گزارش کامل/تحلیل» بخواهد یا فقط نام/شماره‌ی پرونده را بفرستد.
import { norm, toFaDigits, toEnDigits } from '../normalize.js';
import { fmtFa, daysBetween } from '../dates.js';
import { STEPS, DECISIONS } from './steps.js';
import { STAGE_LABEL } from './analyze.js';

const fa = n => toFaDigits(String(n));
const day = n => (n === 0 ? 'همان روز' : `${fa(n)} روز`);
const label = e => e.action || e.label;

// ---------- مراحلی که در سؤال نام برده شده‌اند (به ترتیب آمدن در جمله) ----------
const MENTIONS = [
  [['voteNotice'], /ابلاغ (ی )?رای/g, 'ابلاغ رأی'],
  [['expertNotice'], /ابلاغ (ی )?(به )?کارشناس/g, 'ابلاغ کارشناسی'],
  [['expertOrder'], /قرار (ی )?کارشناس/g, 'قرار کارشناسی'],
  [['expertReport'], /(صورت ?جلسه|گزارش|نظر) (ی )?کارشناس/g, 'صورتجلسه کارشناسی'],
  [['regInquiry'], /استعلام (ی )?(وضعیت )?ثبت|استعلام (از )?(اداره )?ثبت/g, 'استعلام وضعیت ثبتی'],
  [['authInquiry'], /استعلام (از )?مراجع/g, 'استعلام از مراجع'],
  [['reject'], /قرار (ی )?رد|رد (ی )?درخواست/g, 'رد درخواست'],
  [['negVote'], /رای (ی )?منفی/g, 'رأی منفی'],
  [['voteNoExpert'], /رای (ی )?بدون/g, 'رأی بدون جلب نظر کارشناس'],
  [['correction'], /رای (ی )?اصلاحی/g, 'رأی اصلاحی'],
  [['vote', 'voteNoExpert'], /رای (ی )?(هیات|مثبت)/g, 'رأی هیأت'],
  [['decision'], /تصمیم (ی )?هیات/g, 'تصمیم هیأت'],
  [['archive'], /بایگانی/g, 'بایگانی'],
  [['letter'], /نامه (ی )?(دبیر|به متقاضی)/g, 'نامه دبیر هیأت'],
  [['approve'], /تطبیق (ی )?مدارک|تایید (ی )?(پرونده|مدارک)/g, 'تأیید پرونده'],
  // عام
  [DECISIONS, /رای|تصمیم/g, 'رأی/تصمیم هیأت'],
  [['expertOrder', 'expertNotice', 'expertReport'], /کارشناس/g, 'کارشناسی'],
  [['regInquiry', 'authInquiry'], /استعلام/g, 'استعلام'],
  [['approve'], /تایید/g, 'تأیید پرونده'],
];
export function stepMentions(t) {
  const taken = [], out = [];
  for (const [keys, re0, name] of MENTIONS) {
    const re = new RegExp(`(?<!\\S)(?:${re0.source})`, 'g'); // «برای» نباید «رای» حساب شود
    for (const m of t.matchAll(re)) {
      const a = m.index, b = a + m[0].length;
      if (taken.some(([x, y]) => a < y && b > x)) continue;
      taken.push([a, b]); out.push({ keys, name, idx: a });
    }
  }
  return out.sort((x, y) => x.idx - y.idx);
}
const mentionOf = step => { const m = MENTIONS.find(([k]) => k.length <= 2 && k[0] === step); return m ? { keys: m[0], name: m[2] } : null; };

// ---------- اقدام n‌ام ----------
const ORD = { اول: 1, نخست: 1, دوم: 2, سوم: 3, چهارم: 4, پنجم: 5, ششم: 6, هفتم: 7, هشتم: 8, نهم: 9, دهم: 10 };
const ORD_RE = Object.keys(ORD).join('|');
function nthOf(t) {
  const e = toEnDigits(t);
  if (/(اخرین|اخر) (اقدام|مرحله|کار)|(اقدام|مرحله) (ی )?اخر(?!\S)/.test(e)) return -1;
  let m = e.match(new RegExp(`(${ORD_RE})ین (اقدام|مرحله|کار)`)) || e.match(new RegExp(`(?:اقدام|مرحله) (?:ی )?(?:شماره )?(${ORD_RE})(?!\\S)`));
  if (m) return ORD[m[1]];
  if (/نخستین (اقدام|مرحله)/.test(e)) return 1;
  m = e.match(/(?:اقدام|مرحله) (?:ی )?(?:شماره )?(\d{1,2})(?!\d)/);
  return m ? Number(m[1]) : 0;
}

// ---------- تشخیص «چه چیزی» پرسیده شده ----------
const RE = {
  full: /(گزارش (ی )?کامل|تحلیل (ی )?کامل|همه (ی )?(اطلاعات|جزئیات)|کل (ی )?(اطلاعات|پرونده)|جزئیات کامل|تحلیل پرونده|پرونده را تحلیل|تحلیل کن)/,
  chart: /(نمودار|چارت|گراف|خط (ی )?زمانی|لایف ?لاین|تایم ?لاین|life ?line|timeline)/i,
  count: /(تعداد|چند ?تا|چند) (ی )?(کل )?(اقدام|مرحله|کار|عملیات)|(اقدام|مرحله)(ات|ها|های)?.{0,30}(چند ?تا|چندتا|تعداد)|(اقدام|مرحله)(ات|ها|های)?.{0,30}چند(?! (روز|ماه|هفته|سال))/,
  duration: /(چند (روز|ماه|هفته)|چقدر (طول|زمان)|چه مدت|مدت|طول کشید|فاصله|زمان رسیدگی|چند وقت)/,
  phone: /(شماره (ی )?)?(همراه|موبایل|تلفن|تماس)/,
  national_id: /(کد|شماره) ?(ی )?ملی/,
  file_no: /شماره (ی )?پرونده/,
  formed: /(تاریخ|زمان) (ی )?تشکیل|کی تشکیل|چه (زمانی|تاریخی) تشکیل|تشکیل (شد|شده)/,
  stage: /(چه|کدام) مرحله|مرحله (ی )?(فعلی|کنونی|الان)|الان (کجاست|در چه)|به کجا رسیده/,
  status: /وضعیت/,
  next: /(گام|مرحله|قدم|اقدام) (ی )?(بعدی|بعد)|(چه|چی) (باید|کاری)/,
  dates: /تاریخ (ی )?(همه|تمام|کل)|تاریخ (ی )?(اقدامات|مراحل|اقدام ها)|(اقدامات|مراحل).{0,25}تاریخ|تاریخ ها/,
  timeline: /(مراحل|اقدامات|اقدام ها|روند|فرایند|فراین|سیر|تاریخچه|چه اقدامات|کارهایی)/,
};
const COMPLIANCE = t => /(تخلف|مغایرت|رعایت|ایراد|اشکال|غیر ?قانونی|انطباق|منطبق|مطابقت|قانونی بوده)/.test(t) || (/(قانون|ایین ?نامه|مقررات)/.test(t) && /(تطبیق|مطابق|بررسی|مقایسه|چک)/.test(t));

// واژه‌هایی که معنای «چه چیزی» ندارند؛ اگر بعد از حذف نام و این‌ها چیزی بماند و قاعده‌ای نخورد، فهم سؤال با مدل است
const FILLER = new Set('پرونده پرونده ی خانم اقای سرکار جناب اقا اطلاعات مشخصات را رو بده بگو نشان نمایش توضیح بدید بگید بفرمایید لطفا لطفاً درباره ی مورد از در به با برای و هست است چیست چیه کن کنید بیار ببینم میخوام میخواهم میشه ممکنه شخص متقاضی فایل همین این اون ان هستش'.split(' '));
export function leftover(t, name) {
  const nameTok = new Set(norm(name || '').split(' '));
  return t.split(' ').filter(w => w && !nameTok.has(w) && !FILLER.has(w) && !/^\d+$/.test(toEnDigits(w)));
}

export function detectFacet(text) {
  const t = norm(text);
  const chart = RE.chart.test(t);
  const mentions = stepMentions(t);
  const base = { chart, mentions, nth: 0 };
  if (RE.full.test(t)) return { ...base, facet: 'full' };
  if (RE.national_id.test(t)) return { ...base, facet: 'national_id' };
  if (RE.file_no.test(t)) return { ...base, facet: 'file_no' };
  if (RE.phone.test(t)) return { ...base, facet: 'phone' };
  if (RE.formed.test(t)) return { ...base, facet: 'formed' };
  if (COMPLIANCE(t)) return { ...base, facet: 'compliance', count: /(تعداد|چند)/.test(t) };
  if (RE.count.test(t)) return { ...base, facet: 'count' };
  const nth = nthOf(t);
  if (nth) return { ...base, facet: 'nth', nth };
  if (RE.duration.test(t)) return { ...base, facet: 'duration' };
  if (RE.next.test(t)) return { ...base, facet: 'next' };
  if (RE.dates.test(t) && !mentions.length) return { ...base, facet: 'dates' };
  if (mentions.length) return { ...base, facet: 'step' };
  if (RE.stage.test(t)) return { ...base, facet: 'stage' };
  if (RE.status.test(t)) return { ...base, facet: 'status' };
  if (RE.dates.test(t) || RE.timeline.test(t)) return { ...base, facet: 'timeline' };
  if (chart) return { ...base, facet: 'timeline' };
  return { ...base, facet: null };
}

// ---------- پاسخ ----------
const who = a => a.name;
const NO_EVENTS = a => `برای پرونده‌ی ${who(a)} هنوز اقدامی ثبت نشده است (وضعیت: «${a.status}»).`;
const dated = a => a.timeline.filter(e => e.date);
const rowOf = (e, n) => ({ k: `${fa(e.order)}. ${label(e)}`, v: e.date ? fmtFa(e.date) : 'بدون تاریخ', n });
// نسخه‌ی صوتی: تاریخ شمسی به صورت «۴ آبان ۱۴۰۴» خوانده می‌شود
const MONTHS = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
const sayDate = d => (d ? `${d.jd} ${MONTHS[d.jm - 1]} ${d.jy}` : 'بدون تاریخ');

// زیرمجموعه‌ی داده‌ی پرونده که فقط برای رسم نمودار/فهرست تطبیق لازم است
const chartData = a => ({ timeline: a.timeline, marks: a.marks, flags: { decided: a.flags.decided, overdue: a.flags.overdue } });

export function caseFact(a, f) {
  const N = a.timeline.length;
  const out = (text, spoken, extra = {}) => ({ type: 'fact', facet: f.facet, name: a.name, fileNo: a.fileNo, text, spoken: spoken || text, ...extra, ...(f.chart && N ? { chart: true, case: chartData(a) } : {}) });
  switch (f.facet) {
    case 'phone': return out(`شماره‌ی همراه ${who(a)}: ${fa(a.phone)}`);
    case 'national_id': return out(`کد ملی ${who(a)}: ${fa(a.nationalId)}`);
    case 'file_no': return out(`شماره‌ی پرونده‌ی ${who(a)}: ${fa(a.fileNo)}`, `شماره‌ی پرونده‌ی ${who(a)} روی صفحه نمایش داده شد.`);
    case 'formed': return out(`پرونده‌ی ${who(a)} در ${fmtFa(a.formed)} تشکیل شده است.`, `پرونده‌ی ${who(a)} در ${sayDate(a.formed)} تشکیل شده است.`);
    case 'status': return out(`وضعیت پرونده‌ی ${who(a)}: «${a.status}» — مرحله‌ی فعلی: ${STAGE_LABEL[a.stage]}.`);
    case 'stage': {
      // از چه تاریخی در این مرحله است: اقدامی که پرونده را به این مرحله رسانده
      const e = stageEvent(a);
      return out(e ? `پرونده‌ی ${who(a)} از ${fmtFa(e.date)} (پس از «${label(e)}») در مرحله‌ی «${STAGE_LABEL[a.stage]}» است.` : `پرونده‌ی ${who(a)} در مرحله‌ی «${STAGE_LABEL[a.stage]}» است${a.formed ? ` (تشکیل: ${fmtFa(a.formed)})` : ''}.`,
        e ? `پرونده‌ی ${who(a)} از ${sayDate(e.date)} در مرحله‌ی ${STAGE_LABEL[a.stage]} است.` : null);
    }
    case 'next': {
      const n = a.checks.find(c => c.id === 'next');
      return out(n ? `گام بعدی پرونده‌ی ${who(a)}: ${n.detail}` : `برای پرونده‌ی ${who(a)} (${STAGE_LABEL[a.stage]}) گام دیگری در مقررات تعریف نشده است.`);
    }
    case 'count': {
      if (!N) return out(NO_EVENTS(a));
      return out(`برای ${who(a)} ${fa(N)} اقدام ثبت شده است.`, `برای ${who(a)} ${N} اقدام ثبت شده است.`);
    }
    case 'nth': {
      if (!N) return out(NO_EVENTS(a));
      const list = f.nth === -1 ? (dated(a).length ? dated(a) : a.timeline) : a.timeline;
      const e = f.nth === -1 ? list[list.length - 1] : list[f.nth - 1];
      if (!e) return out(`پرونده‌ی ${who(a)} فقط ${fa(N)} اقدام دارد.`);
      const ordName = Object.keys(ORD).find(k => ORD[k] === f.nth && k !== 'نخست');
      const which = f.nth === -1 ? 'آخرین اقدام' : f.nth === 1 ? 'اولین اقدام' : `اقدام ${ordName || fa(f.nth)}`;
      return out(`${which} ${who(a)}: «${label(e)}»${e.date ? ` در ${fmtFa(e.date)}` : ' (بدون تاریخ)'}.`,
        `${which} ${who(a)}، ${label(e)}${e.date ? ` در ${sayDate(e.date)}` : ''} بود.`);
    }
    case 'step': {
      if (!N) return out(NO_EVENTS(a));
      const m = f.mentions[0];
      const hits = a.timeline.filter(e => m.keys.includes(e.step));
      if (!hits.length) {
        // «رأی هیأت» پرسیده شده ولی تصمیم دیگری (رأی منفی، رد درخواست…) ثبت است: همان گفته می‌شود
        const dec = m.keys.some(k => DECISIONS.includes(k)) ? a.timeline.filter(e => DECISIONS.includes(e.step)) : [];
        if (dec.length) return out(`«${m.name}» در پرونده‌ی ${who(a)} ثبت نشده؛ تصمیم ثبت‌شده: ${dec.map(e => `«${label(e)}» در ${e.date ? fmtFa(e.date) : 'بدون تاریخ'}`).join('، ')}.`);
        return out(`«${m.name}» در پرونده‌ی ${who(a)} ثبت نشده است.`);
      }
      if (hits.length === 1) {
        const e = hits[0];
        return out(`«${label(e)}» برای ${who(a)}${e.date ? ` در ${fmtFa(e.date)}` : ' بدون تاریخ'} ثبت شده است (اقدام ${fa(e.order)} از ${fa(N)}).`,
          `${label(e)} برای ${who(a)}${e.date ? ` در ${sayDate(e.date)}` : ' بدون تاریخ'} ثبت شده است.`);
      }
      return out(`برای ${who(a)} ${fa(hits.length)} مورد «${m.name}» ثبت شده است:`, `${hits.length} مورد ${m.name}: ` + hits.map(e => `${label(e)} در ${sayDate(e.date)}`).join('، ') + '.', { rows: hits.map(e => rowOf(e)) });
    }
    case 'duration': {
      const [m1, m2] = f.mentions;
      const firstOf = m => a.timeline.find(e => m.keys.includes(e.step) && e.date);
      if (m1 && m2) {
        const e1 = firstOf(m1), e2 = firstOf(m2);
        if (!e1 || !e2) return out(`«${(!e1 ? m1 : m2).name}» با تاریخ در پرونده‌ی ${who(a)} ثبت نشده است؛ فاصله قابل محاسبه نیست.`);
        const d = Math.abs(daysBetween(e1.date, e2.date));
        return out(`فاصله‌ی «${label(e1)}» (${fmtFa(e1.date)}) تا «${label(e2)}» (${fmtFa(e2.date)}) در پرونده‌ی ${who(a)}: ${day(d)}.`, `فاصله‌ی ${label(e1)} تا ${label(e2)}، ${d === 0 ? 'همان روز بود' : d + ' روز است'}.`);
      }
      if (m1 && !m1.keys.includes('approve')) {
        const e = firstOf(m1), ap = a.timeline.find(x => x.step === 'approve' && x.date);
        if (!e) return out(`«${m1.name}» با تاریخ در پرونده‌ی ${who(a)} ثبت نشده است.`);
        if (!ap) return out(`«${label(e)}» در ${fmtFa(e.date)} ثبت شده، اما تأیید پرونده تاریخ ندارد.`);
        const d = daysBetween(ap.date, e.date);
        return out(`«${label(e)}» ${day(d)} پس از تأیید پرونده‌ی ${who(a)} (${fmtFa(e.date)}) ثبت شده است.`, `${label(e)} ${d === 0 ? 'همان روز تأیید' : d + ' روز پس از تأیید پرونده'} ثبت شده است.`);
      }
      const D = a.durations;
      if (D.approveToDecision != null) return out(`از تأیید تا تصمیم هیأت در پرونده‌ی ${who(a)}: ${day(D.approveToDecision)}.`, `رسیدگی به پرونده‌ی ${who(a)} از تأیید تا تصمیم هیأت ${D.approveToDecision} روز طول کشید.`);
      if (D.sinceApprove != null) return out(`پرونده‌ی ${who(a)} هنوز تصمیمی ندارد؛ ${day(D.sinceApprove)} از تأیید آن گذشته است.`);
      if (D.total != null) return out(`از تشکیل پرونده‌ی ${who(a)} تا آخرین اقدام: ${day(D.total)}.`);
      return out(NO_EVENTS(a));
    }
    case 'dates': {
      if (!N) return out(NO_EVENTS(a));
      return out(`تاریخ اقدامات پرونده‌ی ${who(a)} (${fa(N)} اقدام):`, a.timeline.map(e => `${label(e)}، ${sayDate(e.date)}`).join('. ') + '.', { rows: a.timeline.map(e => rowOf(e)) });
    }
    case 'timeline': {
      if (!N) return out(NO_EVENTS(a));
      const ds = dated(a), first = ds[0], last = ds[ds.length - 1];
      const span = first && last ? daysBetween(first.date, last.date) : null;
      const rows = a.timeline.map(e => rowOf(e, e.gapDays == null ? '' : e.gapDays === 0 ? 'همان روز' : `${fa(e.gapDays)} روز بعد`));
      return out(`پرونده‌ی ${who(a)}: ${fa(N)} اقدام${span != null && first !== last ? `، از ${fmtFa(first.date)} تا ${fmtFa(last.date)} (${day(span)})` : ''}؛ مرحله‌ی فعلی: ${STAGE_LABEL[a.stage]}.`,
        `پرونده‌ی ${who(a)} ${N} اقدام دارد: ` + a.timeline.map(e => label(e)).join('، ') + `. مرحله‌ی فعلی: ${STAGE_LABEL[a.stage]}.`, { rows });
    }
    case 'compliance': {
      const want = new Set();
      for (const m of f.mentions) for (const k of m.keys) want.add({ approve: 'approve', expertOrder: 'expert', expertNotice: 'expert', expertReport: 'expert', regInquiry: 'regInquiry', authInquiry: 'authInquiry', voteNotice: 'voteNotice' }[k] || (DECISIONS.includes(k) ? 'sixMonths' : ''));
      want.delete('');
      let checks = a.checks.filter(c => c.id !== 'next');
      if (want.size) { const sub = checks.filter(c => want.has(c.id)); if (sub.length) checks = sub; }
      const c = { ok: 0, warn: 0, fail: 0 }; for (const x of checks) if (x.status in c) c[x.status]++;
      const fails = checks.filter(x => x.status === 'fail');
      const head = `تطبیق پرونده‌ی ${who(a)} با قانون، آیین‌نامه و مراحل اجرایی: ${fa(c.ok)} منطبق، ${fa(c.warn)} هشدار، ${fa(c.fail)} مغایرت.`;
      if (f.count) return out(fails.length ? `${head} مغایرت‌ها: ${fails.map(x => x.title).join('، ')}.` : head);
      return out(head, `${c.ok} مورد منطبق، ${c.warn} هشدار و ${c.fail} مغایرت.${fails.length ? ' مهم‌ترین مغایرت: ' + fails[0].title + '.' : ''}`, { checks });
    }
    default: return null;
  }
}

function stageEvent(a) {
  const ds = a.timeline.filter(e => e.date);
  const by = keys => [...ds].reverse().find(e => keys.includes(e.step));
  switch (a.stage) {
    case 'notified': return by(['voteNotice']);
    case 'decidedPositive': case 'decidedNegative': case 'rejected': case 'decided': return by(DECISIONS);
    case 'archived': return by(['archive']);
    case 'inquiry': return ds.find(e => ['regInquiry', 'authInquiry'].includes(e.step));
    case 'expert': return ds.find(e => ['expertOrder', 'expertNotice', 'expertReport'].includes(e.step));
    case 'approved': return ds.find(e => e.step === 'approve');
    default: return null;
  }
}

// داده‌ی فشرده‌ی یک پرونده برای پرسش‌های آزاد (مدل فقط از روی همین جواب می‌دهد)
export function caseText(a) {
  const ev = a.timeline.map(e => `${fa(e.order)}) ${e.date ? fmtFa(e.date, true) : 'بدون تاریخ'} — ${label(e)}`).join('\n');
  const D = a.durations;
  const checks = a.checks.map(c => `- ${c.title} [${{ ok: 'منطبق', warn: 'هشدار', fail: 'مغایرت', info: 'توضیح' }[c.status]}]: ${c.detail}`).join('\n');
  return `متقاضی: ${a.name} | شماره پرونده: ${fa(a.fileNo)} | کد ملی: ${fa(a.nationalId)} | همراه: ${fa(a.phone)} | تاریخ تشکیل: ${fmtFa(a.formed)} | وضعیت: ${a.status} | مرحله‌ی فعلی: ${STAGE_LABEL[a.stage]}
اقدامات (${fa(a.timeline.length)}):
${ev || 'هیچ اقدامی ثبت نشده'}
مدت‌ها: تشکیل تا تأیید ${D.formedToApprove ?? '—'} روز؛ تأیید تا تصمیم ${D.approveToDecision ?? '—'} روز؛ تشکیل تا آخرین اقدام ${D.total ?? '—'} روز.
تطبیق با مقررات:
${checks}`;
}

// چند پرونده‌ی یک متقاضی: همان پاسخ کوتاه برای هر پرونده
export function multiFact(list, f) {
  const items = list.map(a => ({ ...caseFact(a, f), title: `پرونده ${fa(a.fileNo)}` }));
  return { type: 'fact', facet: f.facet, text: `${list[0].name} ${fa(list.length)} پرونده دارد:`, spoken: items.map(i => i.spoken).join(' '), items };
}
