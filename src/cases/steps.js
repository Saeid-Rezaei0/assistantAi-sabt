// تعریف مراحل استاندارد پرونده (بر اساس «مراحل طی پرونده» در سند مراحل اجرایی) و مبنای قانونی هر مرحله.
// ref ها به بخش‌های ایندکس‌شده اشاره می‌کنند؛ «proc@عنوان» یعنی بخشی از سند مراحل اجرایی با آن سرفصل.
import { norm } from '../normalize.js';

export const STEPS = {
  approve:      { label: 'تطبیق مدارک و تأیید پرونده', short: 'تأیید پرونده', phase: 1, refs: ['reg:m5', 'reg:m6', 'proc@تایید یا رد پرونده'] },
  letter:       { label: 'نامه دبیر هیأت به متقاضی', short: 'نامه دبیر', phase: 2, refs: ['reg:m9', 'proc@تایید یا رد پرونده'] },
  expertOrder:  { label: 'قرار کارشناسی', short: 'قرار کارشناسی', phase: 2, refs: ['reg:m8', 'proc@کارشناسی'] },
  expertNotice: { label: 'ابلاغ کارشناسی', short: 'ابلاغ کارشناسی', phase: 3, refs: ['reg:m10', 'proc@کارشناسی'] },
  expertReport: { label: 'صورتجلسه کارشناسی', short: 'صورتجلسه کارشناسی', phase: 4, refs: ['reg:m10', 'reg:m11'] },
  regInquiry:   { label: 'استعلام وضعیت ثبتی از اداره ثبت', short: 'استعلام ثبت', phase: 5, refs: ['law:m2', 'reg:m6', 'reg:m12', 'proc@شرایط بعد از گزارش'] },
  authInquiry:  { label: 'استعلام از مراجع قانونی', short: 'استعلام مراجع', phase: 6, refs: ['law:m8', 'law:m9', 'law:m10', 'law:m11', 'proc@شرایط بعد از گزارش'] },
  vote:         { label: 'رأی هیأت (رأی مثبت)', short: 'رأی هیأت', phase: 7, decision: 'positive', refs: ['law:m1', 'reg:m8', 'proc@طرح در هیات'] },
  negVote:      { label: 'رأی منفی', short: 'رأی منفی', phase: 7, decision: 'negative', refs: ['reg:m8', 'proc@طرح در هیات'] },
  voteNoExpert: { label: 'رأی بدون جلب نظر کارشناس', short: 'رأی بدون کارشناسی', phase: 7, decision: 'positive', refs: ['reg:m8', 'proc@تکمیل اطلاعات'] },
  reject:       { label: 'قرار رد درخواست هیأت', short: 'رد درخواست', phase: 7, decision: 'reject', refs: ['reg:m8', 'reg:m5'] },
  decision:     { label: 'تصمیم هیأت', short: 'تصمیم هیأت', phase: 7, decision: 'other', refs: ['reg:m8', 'reg:m16'] },
  correction:   { label: 'رأی اصلاحی', short: 'رأی اصلاحی', phase: 8, refs: ['reg:m16', 'proc@طرح در هیات'] },
  voteNotice:   { label: 'ابلاغ رأی', short: 'ابلاغ رأی', phase: 9, refs: ['reg:m13', 'law:m3', 'proc@طرح در هیات'] },
  archive:      { label: 'بایگانی راکد', short: 'بایگانی', phase: 10, refs: ['reg:m5'] },
  other:        { label: 'اقدام دیگر', short: 'اقدام دیگر', phase: 0, refs: [] },
};

// ترتیب تطبیق مهم است (مثلاً «ابلاغ رای» پیش از «رای هیات»)
const MATCHERS = [
  ['approve', /تطبیق مدارک|تایید پرونده/],
  ['letter', /نامه دبیر/],
  ['expertOrder', /قرار کارشناس/],
  ['expertNotice', /ابلاغ کارشناس/],
  ['expertReport', /صورت ?جلسه کارشناس|گزارش کارشناس/],
  ['regInquiry', /استعلام وضعیت ثبتی|استعلام ثبت/],
  ['authInquiry', /استعلام از مراجع|استعلام مراجع/],
  ['reject', /قرار رد|رد درخواست/],
  ['voteNotice', /ابلاغ رای/],
  ['negVote', /رای منفی/],
  ['voteNoExpert', /رای بدون جلب/],
  ['correction', /رای اصلاحی/],
  ['vote', /رای هیات|رای مثبت/],
  ['decision', /تصمیم هیات/],
  ['archive', /بایگانی/],
];

export function stepKey(action) {
  const t = norm(action);
  for (const [k, re] of MATCHERS) if (re.test(t)) return k;
  return 'other';
}

export const DECISIONS = ['vote', 'negVote', 'voteNoExpert', 'reject', 'decision'];
export const isDecision = k => DECISIONS.includes(k);

// مسیر استاندارد (برای نمودار درختی/جریانی فرایند)
export const STANDARD_FLOW = ['approve', 'expertOrder', 'letter', 'expertNotice', 'expertReport', 'regInquiry', 'authInquiry', 'vote', 'voteNotice'];
