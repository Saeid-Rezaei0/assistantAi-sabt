// تحلیل یک پرونده: ترتیب زمانی اقدامات، فاصله‌ها، و تطبیق با قانون/آیین‌نامه/مراحل اجرایی.
// کاملاً قطعی است (بدون هوش مصنوعی): هر حکم، ارجاع دقیق به ماده‌ی مبنا دارد.
import { STEPS, isDecision, stepKey } from './steps.js';
import { daysBetween, addMonths, fmtFa, today } from '../dates.js';
import { toFaDigits } from '../normalize.js';

const fa = n => toFaDigits(String(n));
const d = e => fmtFa(e?.date);
const S = k => STEPS[k]?.short || k;

export const RULES = {
  expertDays: 20,       // ماده ۱۰ آیین‌نامه
  decisionMonths: 6,    // بند ۳-۲ مراحل اجرایی
  fastDays: 30,         // بند ۳-۶ مراحل اجرایی
};

export function analyzeCase(c, ref = today()) {
  const events = c.events.map((e, i) => ({ ...e, i }));
  const dated = events.filter(e => e.date).sort((a, b) => a.date.ts - b.date.ts || STEPS[a.step].phase - STEPS[b.step].phase);
  const undated = events.filter(e => !e.date);
  const timeline = [...dated, ...undated];

  const first = k => dated.find(e => e.step === k) || undated.find(e => e.step === k) || null;
  const has = k => events.some(e => e.step === k);
  const approve = first('approve');
  const decisions = timeline.filter(e => isDecision(e.step));
  const firstDecision = decisions.find(e => e.date) || null;
  // مدت رسیدگی از تأیید تا اولین تصمیمِ پس از تأیید سنجیده می‌شود (تصمیمی که پیش از تأیید ثبت شده، خودش مغایرت است)
  const decAfter = approve?.date ? decisions.find(e => e.date && e.date.ts >= approve.date.ts) || null : firstDecision;
  const lastDecision = [...decisions].reverse().find(e => e.date) || null;
  const positive = decisions.find(e => STEPS[e.step].decision === 'positive') || null;

  let prev = null;
  for (const [i, e] of timeline.entries()) {
    e.order = i + 1;
    e.label = STEPS[e.step].label;
    e.gapDays = e.date && prev?.date ? daysBetween(prev.date, e.date) : null;
    e.fromApprove = e.date && approve?.date ? daysBetween(approve.date, e.date) : null;
    if (e.date) prev = e;
  }

  // ---------- مرحله‌ی فعلی ----------
  const stage = stageOf(c, { has, decisions, lastDecision, positive });

  // ---------- بررسی‌ها ----------
  const checks = [];
  const add = (id, title, status, detail, refs) => checks.push({ id, title, status, detail, refs });

  // ۱) تأیید پرونده
  if (!events.length) {
    if (/انتظار/.test(c.status)) add('approve', 'تأیید و ثبت تقاضا', 'info', `پرونده هنوز تأیید نشده است (${fa(daysBetween(c.formed, ref) ?? 0)} روز از تشکیل). طبق ماده ۵ آیین‌نامه، دبیرخانه درخواست‌ها را به ترتیب تاریخ وصول بررسی و پس از ممیزی و تطبیق مدارک، تقاضا را ثبت و شماره‌ی پیگیری را اعلام می‌کند.`, ['reg:m5']);
    else if (/نقص/.test(c.status)) add('approve', 'تأیید و ثبت تقاضا', 'info', `برای پرونده «اعلام نقص» ثبت شده است. طبق ماده ۵ آیین‌نامه، نقص یا مغایرت مدارک در دو نوبت به فاصله‌ی ۲۰ روز به متقاضی اعلام می‌شود و متقاضی باید ظرف ۳۰ روز رفع نقص کند؛ وگرنه تقاضا با نظر هیأت رد می‌شود.`, ['reg:m5', 'proc@تایید یا رد پرونده']);
    else add('approve', 'تأیید و ثبت تقاضا', 'warn', 'هیچ اقدامی برای این پرونده ثبت نشده است.', ['reg:m5']);
  } else if (!approve) {
    add('approve', 'تأیید و ثبت تقاضا', 'fail', 'مرحله‌ی «تطبیق مدارک و تأیید پرونده» ثبت نشده، اما اقدامات بعدی انجام شده است.', ['reg:m5', 'reg:m6']);
  } else {
    const before = dated.filter(e => approve.date && e.date.ts < approve.date.ts);
    if (before.length) add('approve', 'تأیید و ثبت تقاضا', 'fail', `${before.map(e => `«${S(e.step)}» (${d(e)})`).join('، ')} پیش از تأیید پرونده (${d(approve)}) ثبت شده است.`, ['reg:m5', 'reg:m6']);
    else add('approve', 'تأیید و ثبت تقاضا', 'ok', `پرونده در ${d(approve)}${c.formed ? `، ${fa(daysBetween(c.formed, approve.date))} روز پس از تشکیل،` : ''} تأیید شده و اولین اقدام ثبت‌شده است.`, ['reg:m5', 'reg:m6']);
  }

  // ۲) ترتیب منطقی مراحل
  const strict = [['expertOrder', 'expertNotice'], ['expertNotice', 'expertReport'], ['expertOrder', 'expertReport'], ['vote', 'voteNotice']];
  const soft = [['regInquiry', 'authInquiry', 'طبق بند ۲-۱ مراحل اجرایی، استعلام از مراجع پس از استعلام ثبتی انجام می‌شود'], ['expertNotice', 'regInquiry', 'طبق مراحل اجرایی، استعلام ثبت پس از کارشناسی انجام می‌شود']];
  const issues = [];
  let strictBad = false;
  for (const [a, b] of strict) {
    const ea = first(a), eb = first(b);
    if (ea?.date && eb?.date && eb.date.ts < ea.date.ts) { strictBad = true; issues.push(`«${S(b)}» (${d(eb)}) پیش از «${S(a)}» (${d(ea)}) ثبت شده است`); }
  }
  for (const [a, b, why] of soft) {
    const ea = first(a), eb = first(b);
    if (ea?.date && eb?.date && eb.date.ts < ea.date.ts) issues.push(`«${S(b)}» (${d(eb)}) پیش از «${S(a)}» (${d(ea)}) انجام شده؛ ${why}`);
  }
  if (firstDecision) {
    const after = dated.filter(e => ['expertOrder', 'expertNotice', 'expertReport', 'regInquiry', 'authInquiry'].includes(e.step) && e.date.ts > firstDecision.date.ts);
    if (after.length) issues.push(`${after.map(e => `«${S(e.step)}» (${d(e)})`).join('، ')} پس از «${S(firstDecision.step)}» (${d(firstDecision)}) ثبت شده است`);
  }
  if (events.length > 1) add('order', 'ترتیب منطقی مراحل', strictBad ? 'fail' : issues.length ? 'warn' : 'ok',
    issues.length ? issues.join('. ') + '.' : 'ترتیب زمانی اقدامات با مسیر «مراحل طی پرونده» در سند مراحل اجرایی سازگار است.', ['proc@مراحل طی پرونده', 'proc@تکمیل اطلاعات']);

  // ۳) مهلت ۲۰ روزه‌ی کارشناسی (ماده ۱۰ آیین‌نامه)
  const order = first('expertOrder'), notice = first('expertNotice'), report = first('expertReport');
  const expertRefs = ['reg:m10', 'proc@کارشناسی'];
  let awaitingExpert = null;
  if (notice || order) {
    const laterSteps = e => ['regInquiry', 'authInquiry'].includes(e.step) || isDecision(e.step);
    if (notice && !notice.date) {
      add('expert', `مهلت ${fa(RULES.expertDays)} روزه‌ی کارشناس`, 'warn', 'تاریخ «ابلاغ کارشناسی» در پرونده ثبت نشده است؛ رعایت مهلت ۲۰ روزه‌ی ماده ۱۰ آیین‌نامه قابل سنجش نیست.', expertRefs);
    } else if (notice && report?.date) {
      const days = daysBetween(notice.date, report.date);
      add('expert', `مهلت ${fa(RULES.expertDays)} روزه‌ی کارشناس`, days <= RULES.expertDays ? 'ok' : 'fail',
        `صورتجلسه‌ی کارشناسی ${fa(days)} روز پس از ابلاغ کارشناسی (${d(notice)}) تنظیم شده است${days > RULES.expertDays ? `؛ ${fa(days - RULES.expertDays)} روز بیش از مهلت ۲۰ روزه‌ی ماده ۱۰ آیین‌نامه` : ' که در مهلت ۲۰ روزه‌ی ماده ۱۰ آیین‌نامه است'}.`, expertRefs);
    } else if (notice) {
      const next = dated.find(e => laterSteps(e) && e.date.ts >= notice.date.ts);
      if (next) {
        const days = daysBetween(notice.date, next.date);
        add('expert', `مهلت ${fa(RULES.expertDays)} روزه‌ی کارشناس`, 'warn',
          `صورتجلسه‌ی کارشناسی در پرونده ثبت نشده، پس رعایت مهلت ۲۰ روزه‌ی ماده ۱۰ آیین‌نامه قابل احراز نیست. اولین اقدام بعدی («${S(next.step)}») ${fa(days)} روز پس از ابلاغ کارشناسی انجام شده است${days > RULES.expertDays ? ` (${fa(days - RULES.expertDays)} روز بیشتر از مهلت ۲۰ روزه)` : ''}.`, expertRefs);
      } else if (!decisions.length) {
        const days = daysBetween(notice.date, ref);
        awaitingExpert = { since: notice.date, days, from: 'expertNotice' };
        add('expert', `مهلت ${fa(RULES.expertDays)} روزه‌ی کارشناس`, days > RULES.expertDays ? 'fail' : 'info',
          days > RULES.expertDays
            ? `پرونده ${fa(days)} روز است معطل نظر کارشناسی است (ابلاغ: ${d(notice)})؛ ${fa(days - RULES.expertDays)} روز بیش از مهلت ۲۰ روزه‌ی ماده ۱۰ آیین‌نامه. طبق تبصره ۴ ماده ۱۰، موضوع باید در هیأت مطرح و در صورت لزوم کارشناس دیگری تعیین شود.`
            : `کارشناس در ${d(notice)} ابلاغ شده؛ ${fa(RULES.expertDays - days)} روز از مهلت ۲۰ روزه باقی است.`, ['reg:m10', 'proc@کارشناسی']);
      }
    } else if (order) {
      const next = dated.find(e => laterSteps(e) && order.date && e.date.ts >= order.date.ts);
      if (next) add('expert', 'ابلاغ کارشناسی', next.step === 'reject' ? 'info' : 'warn', `قرار کارشناسی (${d(order)}) صادر شده اما «ابلاغ کارشناسی» ثبت نشده و پرونده به مرحله‌ی «${S(next.step)}» رسیده است.`, expertRefs);
      else if (!decisions.length && order.date) {
        const days = daysBetween(order.date, ref);
        awaitingExpert = { since: order.date, days, from: 'expertOrder' };
        add('expert', 'ابلاغ کارشناسی', days > RULES.expertDays ? 'warn' : 'info', `قرار کارشناسی در ${d(order)} صادر شده و هنوز به کارشناس ابلاغ نشده است (${fa(days)} روز). پرونده معطل نظر کارشناسی است.`, ['reg:m8', 'reg:m10']);
      }
    }
  } else if (positive) {
    add('expert', 'نظر کارشناس', 'info', 'رأی بدون جلب نظر کارشناس صادر شده است؛ طبق بند ۲-۲ مراحل اجرایی در این پرونده‌ها الزام به اخذ نظر کارشناس نیست (هرچند ممکن است باشد).', ['proc@تکمیل اطلاعات', 'reg:m8']);
  }

  // ۴) استعلام وضعیت ثبتی پیش از رسیدگی (تبصره ۱ ماده ۲ قانون)
  const regInq = first('regInquiry');
  if (positive) {
    if (!regInq) add('regInquiry', 'استعلام وضعیت ثبتی پیش از رأی', 'fail', `«${S(positive.step)}» (${d(positive)}) بدون ثبت «استعلام وضعیت ثبتی» صادر شده است. طبق تبصره ۱ ماده ۲ قانون، دبیر هیأت مکلف است قبل از رسیدگی هیأت، جریان ثبتی ملک را از اداره ثبت استعلام کند (ماده ۱۲ آیین‌نامه نیز ارائه‌ی پرونده به هیأت را پس از استعلام وضعیت ثبتی مقرر کرده است).`, ['law:m2', 'reg:m12', 'reg:m6']);
    else if (regInq.date && positive.date && regInq.date.ts > positive.date.ts) add('regInquiry', 'استعلام وضعیت ثبتی پیش از رأی', 'fail', `استعلام وضعیت ثبتی (${d(regInq)}) پس از رأی هیأت (${d(positive)}) ثبت شده است؛ طبق تبصره ۱ ماده ۲ قانون باید پیش از رسیدگی انجام شود.`, ['law:m2', 'reg:m12']);
    else add('regInquiry', 'استعلام وضعیت ثبتی پیش از رأی', 'ok', `استعلام وضعیت ثبتی در ${d(regInq)}، پیش از رأی هیأت انجام شده است (تبصره ۱ ماده ۲ قانون).`, ['law:m2', 'reg:m12']);
  }

  // ۵) استعلام از مراجع (مواد ۸ تا ۱۱ قانون؛ بند ۲-۳ مراحل اجرایی)
  const authInq = first('authInquiry');
  if (positive) {
    if (!authInq) add('authInquiry', 'استعلام از مراجع ذی‌ربط', 'info', 'استعلام از مراجع ثبت نشده است. طبق بند ۲-۳ مراحل اجرایی، اگر نقشه‌بردار تأیید کند پلاک در محدوده‌ی اراضی ملی، رودخانه و مانند آن نیست، گاهی استعلام الزامی نیست؛ اما برای اراضی کشاورزی و باغ (ماده ۸ قانون)، موقوفات (ماده ۹) و اراضی نهادهای عمومی غیردولتی (ماده ۱۰) استعلام لازم است.', ['proc@تکمیل اطلاعات', 'law:m8', 'law:m9', 'law:m10']);
    else if (authInq.date && positive.date && authInq.date.ts > positive.date.ts) add('authInquiry', 'استعلام از مراجع ذی‌ربط', 'warn', `استعلام از مراجع (${d(authInq)}) پس از رأی هیأت (${d(positive)}) ثبت شده است.`, ['law:m8', 'law:m11']);
    else add('authInquiry', 'استعلام از مراجع ذی‌ربط', 'ok', `استعلام از مراجع در ${d(authInq)}، پیش از رأی انجام شده است.`, ['law:m8', 'law:m11']);
  }

  // ۶) تعیین تکلیف حداکثر ظرف ۶ ماه از تأیید (بند ۳-۲ مراحل اجرایی)
  let overdue = null;
  if (approve?.date) {
    const deadline = addMonths(approve.date, RULES.decisionMonths);
    if (decAfter) {
      const days = daysBetween(approve.date, decAfter.date);
      const late = decAfter.date.ts > deadline.ts;
      if (late) overdue = { days, decided: true, lateDays: daysBetween(deadline, decAfter.date) };
      add('sixMonths', 'تعیین تکلیف ظرف ۶ ماه', late ? 'fail' : 'ok',
        `«${S(decAfter.step)}» ${fa(days)} روز پس از تأیید پرونده صادر شده است${late ? `؛ ${fa(daysBetween(deadline, decAfter.date))} روز بیش از سقف ۶ ماه (مهلت تا ${fmtFa(deadline)})` : ' که در سقف ۶ ماه است'}.`, ['proc@سوالاتی']);
    } else if (firstDecision) {
      add('sixMonths', 'تعیین تکلیف ظرف ۶ ماه', 'warn', `تنها تصمیم ثبت‌شده («${S(firstDecision.step)}» در ${d(firstDecision)}) پیش از تأیید پرونده (${d(approve)}) است؛ مدت رسیدگی و رعایت سقف ۶ ماه قابل سنجش نیست.`, ['proc@سوالاتی']);
    } else if (!has('archive')) {
      const days = daysBetween(approve.date, ref);
      if (ref.ts > deadline.ts) {
        overdue = { days, decided: false, lateDays: daysBetween(deadline, ref) };
        add('sixMonths', 'تعیین تکلیف ظرف ۶ ماه', 'fail', `${fa(days)} روز از تأیید پرونده (${d(approve)}) گذشته و هنوز رأی صادر نشده است؛ ${fa(daysBetween(deadline, ref))} روز تأخیر نسبت به سقف ۶ ماه (مهلت تا ${fmtFa(deadline)}).`, ['proc@سوالاتی']);
      } else add('sixMonths', 'تعیین تکلیف ظرف ۶ ماه', 'info', `${fa(days)} روز از تأیید گذشته؛ ${fa(daysBetween(ref, deadline))} روز تا پایان مهلت ۶ ماهه (${fmtFa(deadline)}) باقی است.`, ['proc@سوالاتی']);
    }
  }

  // ۷) رأی در کمتر از یک ماه (بند ۳-۶ مراحل اجرایی)
  let fast = null;
  if (approve?.date && decAfter) {
    const days = daysBetween(approve.date, decAfter.date);
    if (days < RULES.fastDays) {
      fast = { days, step: decAfter.step };
      add('fast', 'رأی در کمتر از یک ماه', 'info', `«${S(decAfter.step)}» فقط ${fa(days)} روز پس از تأیید پرونده صادر شده است (فهرست بند ۳-۶ مراحل اجرایی).`, ['proc@سوالاتی']);
    }
  }

  // ۸) اقدامات مشابه یا متناقض (بند ۳-۵ مراحل اجرایی)
  let duplicate = null;
  if (decisions.length > 1) {
    const kinds = new Set(decisions.map(e => STEPS[e.step].decision));
    const contradictory = kinds.has('positive') && (kinds.has('negative') || kinds.has('reject'));
    duplicate = { steps: decisions.map(e => e.step), contradictory };
    add('duplicate', 'اقدامات مشابه یا متناقض', contradictory ? 'fail' : 'warn',
      `برای این پرونده ${fa(decisions.length)} تصمیم ثبت شده است: ${decisions.map(e => `«${S(e.step)}» (${d(e)})`).join('، ')}${contradictory ? '؛ رأی مثبت و رأی منفی/رد درخواست با هم در تعارض‌اند' : ''}.`, ['proc@سوالاتی', 'reg:m16']);
  }

  // ۹) ابلاغ رأی (ماده ۱۳ آیین‌نامه، ماده ۳ قانون)
  const vNotice = first('voteNotice');
  if (vNotice && !positive && !decisions.some(e => e.step === 'decision')) add('voteNotice', 'ابلاغ رأی', 'fail', `«ابلاغ رأی» (${d(vNotice)}) بدون ثبت رأی هیأت در پرونده آمده است.`, ['reg:m13']);
  else if (positive && vNotice?.date && positive.date) {
    const days = daysBetween(positive.date, vNotice.date);
    if (days >= 0) add('voteNotice', 'ابلاغ رأی', 'ok', `رأی ${days === 0 ? 'در همان روز' : fa(days) + ' روز بعد'} ابلاغ شده است (${d(vNotice)}). طبق ماده ۱۳ آیین‌نامه، دبیر هیأت آراء را در بانک اطلاعات ثبت و برای اجرا به واحد ثبتی ارسال می‌کند.`, ['reg:m13', 'law:m3']);
    else add('voteNotice', 'ابلاغ رأی', 'fail', `ابلاغ رأی (${d(vNotice)}) ${fa(-days)} روز پیش از صدور رأی (${d(positive)}) ثبت شده است.`, ['reg:m13']);
  } else if (positive && !vNotice) add('voteNotice', 'ابلاغ رأی', 'warn', 'رأی هیأت صادر شده اما ابلاغ آن ثبت نشده است.', ['reg:m13', 'law:m3']);

  // ۱۰) کیفیت داده
  const dq = [];
  if (undated.length) dq.push(`${undated.map(e => `«${S(e.step)}»`).join('، ')} بدون تاریخ ثبت شده است`);
  const lastDated = dated[dated.length - 1];
  if (c.lastAction && lastDated && !sameStep(c.lastAction, lastDated)) dq.push(`ستون «آخرین اقدام» («${c.lastAction}») با آخرین اقدام بر اساس تاریخ («${S(lastDated.step)}» در ${d(lastDated)}) یکی نیست`);
  if (dq.length) add('data', 'کیفیت داده‌های ثبت‌شده', undated.length ? 'warn' : 'info', dq.join('. ') + '.', []);

  // ۱۱) گام بعدی طبق مقررات
  const next = nextStep(stage, { notice, awaitingExpert });
  if (next) add('next', 'گام بعدی طبق مقررات', 'info', next.text, next.refs);

  const counts = { ok: 0, warn: 0, fail: 0, info: 0 };
  for (const ch of checks) counts[ch.status]++;
  const scored = counts.ok + counts.warn + counts.fail;
  const score = scored ? Math.round((counts.ok + counts.warn * 0.5) / scored * 100) : null;

  return {
    fileNo: c.fileNo, name: c.name, nationalId: c.nationalId, phone: c.phone,
    formed: c.formed, status: c.status, lastAction: c.lastAction, lastActionDate: c.lastActionDate,
    stage,
    timeline: timeline.map(e => ({ order: e.order, step: e.step, label: e.label, action: e.action, date: e.date, gapDays: e.gapDays, fromApprove: e.fromApprove })),
    durations: {
      formedToApprove: c.formed && approve?.date ? daysBetween(c.formed, approve.date) : null,
      approveToDecision: approve?.date && decAfter ? daysBetween(approve.date, decAfter.date) : null,
      sinceApprove: approve?.date && (decAfter || !firstDecision) ? daysBetween(approve.date, decAfter ? lastDecision.date : ref) : null,
      total: c.formed && lastDated ? daysBetween(c.formed, lastDated.date) : null,
    },
    flags: { awaitingExpert, overdue, fast, duplicate, decided: !!firstDecision, outcome: lastDecision ? STEPS[lastDecision.step].decision : null, firstDecision: firstDecision?.step || null },
    checks, counts, score,
    marks: {
      sixMonths: approve?.date ? addMonths(approve.date, RULES.decisionMonths) : null,
      expertWindow: notice?.date ? { from: notice.date.ts, to: notice.date.ts + RULES.expertDays * 86400e3 } : null,
    },
    reference: ref,
  };
}

const sameStep = (text, e) => stepKey(text) === e.step;

export const STAGE_LABEL = {
  awaiting: 'در انتظار تأیید', deficiency: 'اعلام نقص', approved: 'تأیید شده — در انتظار قرار کارشناسی',
  expert: 'در مرحله‌ی کارشناسی', inquiry: 'در مرحله‌ی استعلام', decidedPositive: 'رأی مثبت صادر شده', notified: 'رأی صادر و ابلاغ شده',
  decidedNegative: 'رأی منفی', rejected: 'رد درخواست', decided: 'دارای تصمیم هیأت', archived: 'بایگانی راکد',
};

function stageOf(c, { has, decisions, lastDecision, positive }) {
  if (has('archive')) return 'archived';
  if (!c.events.length) return /نقص/.test(c.status) ? 'deficiency' : 'awaiting';
  if (decisions.length) {
    const o = lastDecision ? STEPS[lastDecision.step].decision : STEPS[decisions[0].step].decision;
    if (o === 'positive' || (positive && o === 'other')) return has('voteNotice') ? 'notified' : 'decidedPositive';
    if (o === 'negative') return 'decidedNegative';
    if (o === 'reject') return 'rejected';
    return 'decided';
  }
  if (has('regInquiry') || has('authInquiry')) return 'inquiry';
  if (has('expertOrder') || has('expertNotice') || has('expertReport')) return 'expert';
  return 'approved';
}

function nextStep(stage, { awaitingExpert }) {
  switch (stage) {
    case 'awaiting': return { text: 'بررسی و ممیزی مدارک توسط دبیرخانه، تطبیق مدارک اسکن‌شده با تصاویر مصدق، ثبت تقاضا و اعلام شماره‌ی پیگیری (ماده ۵ آیین‌نامه).', refs: ['reg:m5'] };
    case 'deficiency': return { text: 'رفع نقص توسط متقاضی ظرف ۳۰ روز؛ در غیر این صورت تقاضا با نظر هیأت رد می‌شود (ماده ۵ آیین‌نامه).', refs: ['reg:m5'] };
    case 'approved': return { text: 'صدور قرار کارشناسی یا طرح پرونده در هیأت پس از استعلام وضعیت ثبتی (مواد ۶ و ۸ آیین‌نامه).', refs: ['reg:m6', 'reg:m8'] };
    case 'expert': return { text: awaitingExpert ? 'ارائه‌ی گزارش کارشناسی ظرف ۲۰ روز از ابلاغ؛ در صورت تأخیر، طرح موضوع در هیأت و تعیین کارشناس دیگر (ماده ۱۰ و تبصره ۴ آن).' : 'تکمیل کارشناسی و سپس استعلام وضعیت ثبتی (ماده ۱۲ آیین‌نامه).', refs: ['reg:m10', 'reg:m12'] };
    case 'inquiry': return { text: 'پس از وصول پاسخ استعلام‌ها، طرح پرونده در هیأت؛ عدم ارسال پاسخ مراجع مانع رسیدگی هیأت نیست (ماده ۱۱ قانون، ماده ۱۲ آیین‌نامه).', refs: ['law:m11', 'reg:m12'] };
    case 'decidedPositive': case 'notified': return { text: 'انتشار آگهی رأی در دو نوبت به فاصله‌ی ۱۵ روز؛ مهلت اعتراض دو ماه از انتشار آگهی (در روستاها از تاریخ الصاق) و تقدیم دادخواست ظرف یک ماه از اعتراض؛ در نبود اعتراض، صدور سند مالکیت (ماده ۳ قانون، مواد ۱۳ و ۱۴ آیین‌نامه).', refs: ['law:m3', 'reg:m13', 'reg:m14'] };
    case 'decidedNegative': case 'rejected': return { text: 'رسیدگی با رأی منفی/رد درخواست پایان یافته است (طبق «طرح در هیات» در مراحل اجرایی: رأی منفی ← اتمام).', refs: ['proc@طرح در هیات', 'reg:m8'] };
    default: return null;
  }
}
