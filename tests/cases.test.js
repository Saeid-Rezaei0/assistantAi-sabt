import './_env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as store from '../src/cases/store.js';
import { localIntent, answerCases } from '../src/cases/router.js';

const one = name => { const p = store.findByName(name); assert.equal(p.length, 1, name); assert.equal(p[0].files.length, 1); return p[0].files[0]; };
const check = (a, id) => a.checks.find(c => c.id === id);

test('فایل اکسل: ۴۴ پرونده، ۴۱ متقاضی', () => {
  const o = store.overview();
  assert.equal(o.total, 44);
  assert.equal(o.people, 41);
});

test('سونیا میر: خط زمانی کامل و به ترتیب تاریخ', () => {
  const a = one('سونیا میر');
  assert.deepEqual(a.timeline.map(t => t.step), ['approve', 'letter', 'expertOrder', 'expertNotice', 'regInquiry', 'authInquiry', 'vote', 'voteNotice']);
  assert.equal(a.durations.formedToApprove, 3);
  assert.equal(a.durations.approveToDecision, 56);
  assert.equal(a.stage, 'notified');
  assert.equal(a.timeline.find(t => t.step === 'regInquiry').gapDays, 47);
});

test('سونیا میر: تطبیق با قانون، آیین‌نامه و مراحل اجرایی', () => {
  const a = one('سونیا میر');
  assert.equal(check(a, 'approve').status, 'ok');
  assert.equal(check(a, 'regInquiry').status, 'ok');     // تبصره ۱ ماده ۲ قانون
  assert.deepEqual(check(a, 'regInquiry').refs.slice(0, 1), ['law:m2']);
  assert.equal(check(a, 'sixMonths').status, 'ok');      // ۵۶ روز < ۶ ماه
  assert.equal(check(a, 'voteNotice').status, 'ok');
  // صورتجلسه‌ی کارشناسی ثبت نشده → رعایت مهلت ۲۰ روزه قابل احراز نیست (هشدار، نه مغایرت)
  assert.equal(check(a, 'expert').status, 'warn');
  assert.match(check(a, 'expert').detail, /قابل احراز نیست/);
  assert.equal(a.counts.fail, 0);
});

test('سعید فاضل زاده: رأی بدون استعلام ثبت و پس از سقف ۶ ماه', () => {
  const a = one('سعید فاضل زاده');
  assert.equal(a.durations.approveToDecision, 223);
  assert.equal(check(a, 'regInquiry').status, 'fail');
  assert.equal(check(a, 'sixMonths').status, 'fail');
  assert.equal(a.flags.overdue.lateDays, 43);
});

test('فهرست‌های بخش ۳ مراحل اجرایی', () => {
  assert.equal(store.awaitingExpert().length, 3);  // ۳-۱
  assert.equal(store.overdue().length, 18);        // ۳-۲
  assert.equal(store.duplicates().length, 5);      // ۳-۵
  assert.equal(store.fast().length, 3);            // ۳-۶
  for (const r of store.fast()) assert.ok(r.days >= 0 && r.days < 30);
});

test('تصمیمِ ثبت‌شده پیش از تأیید: مغایرت است و مدت منفی نمی‌سازد', () => {
  const a = one('روح انگیز دالوند');
  assert.equal(check(a, 'approve').status, 'fail');
  assert.equal(check(a, 'sixMonths').status, 'warn');
  assert.equal(a.durations.approveToDecision, null);
  assert.equal(a.durations.sinceApprove, null);
  assert.equal(a.flags.fast, null);
  for (const r of store.overview().durations) assert.ok(r.days >= 0, r.name);
  for (const r of store.awaitingExpert()) assert.ok(r.days > 0);
});

test('یافتن نام: غلط تایپی، حرف عربی، نام کوچک و نام مشترک', () => {
  assert.equal(store.findByName('سونیا مير')[0].name, 'سونیا میر');
  assert.equal(store.findByName('سونیا میرر')[0].name, 'سونیا میر');
  assert.equal(store.findByName('سونیا')[0].name, 'سونیا میر');
  assert.equal(store.findByName('پرونده‌هایی که منتظر کارشناس هستند').length, 0);
});

test('تشخیص نیت بدون مدل', () => {
  const cases = {
    'پرونده‌هایی که منتظر کارشناس هستند': 'awaiting',
    'کدام پرونده ها بیش از ۶ ماه طول کشیده': 'overdue',
    'پرونده هایی که سریع تر از یک ماه رای گرفتند': 'fast',
    'رای های تکراری یا متناقض': 'duplicates',
    'کدام پرونده ها مغایرت دارند': 'violations',
    'آمار کلی پرونده ها': 'overview',
    'رتبه بندی مدت رسیدگی': 'ranking',
    'پرونده هایی که استعلام ثبت ندارند': 'step',
  };
  for (const [q, intent] of Object.entries(cases)) assert.equal(localIntent(q)?.intent, intent, q);
  assert.equal(localIntent('پرونده هایی که استعلام ثبت ندارند').present, false);
});

test('میانگین، تناقض و «هنوز رأی نگرفته» جواب همان سؤال را می‌گیرند', async () => {
  const avg = await answerCases('میانگین زمان رسیدگی چند روز است؟');
  assert.match(avg.text, /میانگین .* ۱۳۴ روز/);
  const both = await answerCases('پرونده هایی که هم رای مثبت دارند هم رد شده اند');
  assert.equal(both.kind, 'duplicates');
  assert.ok(both.rows.every(r => r.contradictory));
  assert.equal(both.rows.length, store.duplicates().filter(r => r.contradictory).length);
  const open = await answerCases('پرونده هایی که بیش از ۶ ماه رای نگرفته اند');
  assert.equal(open.rows.length, 11);
  assert.ok(open.rows.every(r => !r.decided));
  const all = await answerCases('کدام پرونده ها بیش از ۶ ماه طول کشیده');
  assert.equal(all.rows.length, 18);
  assert.match(all.text, /۱۱ پرونده هنوز تصمیمی ندارد و ۷ پرونده/);
});
