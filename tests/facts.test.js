// پاسخ دقیق به همان چیزی که پرسیده شده (بدون گزارش کامل اضافه) — قطعی و بدون مدل
import './_env.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { answerCases } from '../src/cases/router.js';
import { detectFacet, stepMentions } from '../src/cases/query.js';
import { norm } from '../src/normalize.js';
import { sayNumbers } from '../src/voice.js';

const ask = (q, prev) => answerCases(q, { prev });

test('تعداد اقدامات → فقط یک خط عدد', async () => {
  const r = await ask('تعداد اقدامات سونیا میر');
  assert.equal(r.type, 'fact');
  assert.equal(r.text, 'برای سونیا میر ۸ اقدام ثبت شده است.');
  assert.ok(!r.rows && !r.checks && !r.chart);
  const m = await ask('تعداد اقدامات رضا احمدی'); // دو پرونده
  assert.equal(m.items.length, 2);
  assert.deepEqual(m.items.map(i => i.facet), ['count', 'count']);
});

test('اولین / آخرین / اقدام n‌ام', async () => {
  assert.match((await ask('اولین اقدام سونیا میر')).text, /^اولین اقدام سونیا میر: «تطبیق مدارک.*۱۴۰۴\/۰۸\/۰۴/);
  assert.match((await ask('آخرین اقدام سونیا میر چی بود')).text, /^آخرین اقدام سونیا میر: «ابلاغ رای» در ۱۴۰۴\/۰۹\/۳۰/);
  assert.match((await ask('اقدام سوم سونیا میر')).text, /قرار کارشناسی/);
  assert.match((await ask('اقدام ۲۰ سونیا میر')).text, /فقط ۸ اقدام/);
});

test('یک اقدام خاص → فقط همان اقدام', async () => {
  const r = await ask('قرار کارشناسی سونیا میر');
  assert.equal(r.facet, 'step');
  assert.match(r.text, /«قرار کارشناسی» برای سونیا میر در ۱۴۰۴\/۰۸\/۰۴/);
  assert.match((await ask('تاریخ ابلاغ رای سونیا میر')).text, /«ابلاغ رای».*۱۴۰۴\/۰۹\/۳۰/);
  assert.match((await ask('استعلام ثبت رضا احمدی')).items[0].text, /ثبت نشده/);
});

test('تاریخ همه‌ی اقدامات → فهرست تاریخ‌ها، بدون تطبیق و نمودار', async () => {
  const r = await ask('تاریخ همه اقدامات پرونده سونیا میر');
  assert.equal(r.facet, 'dates');
  assert.equal(r.rows.length, 8);
  assert.ok(!r.checks && !r.chart);
});

test('نمودار فقط وقتی خواسته شود', async () => {
  assert.ok((await ask('نمودار اقدامات سونیا میر')).chart);
  assert.ok(!(await ask('اقدامات سونیا میر')).chart);
});

test('تطبیق با قانون → فقط بررسی‌ها («برای» رأی حساب نمی‌شود)', async () => {
  const r = await ask('اقدامات انجام شده برای سونیا میر را با قانون و آیین نامه تطبیق بده');
  assert.equal(r.facet, 'compliance');
  assert.ok(r.checks.length > 3);
  assert.deepEqual(stepMentions(norm('برای سونیا')), []);
});

test('مدت و فاصله', async () => {
  assert.match((await ask('سونیا میر چند روز طول کشید')).text, /۵۶ روز/);
  assert.equal(detectFacet('فاصله ابلاغ کارشناسی تا رای هیات').mentions.length, 2);
});

test('پرسش‌های گروهی کوتاه', async () => {
  assert.match((await ask('تاریخ اولین پرونده ها')).text, /^اولین پرونده در ۱۴۰۴\/۰۱\/۰۲/);
  assert.equal((await ask('تعداد پرونده ها')).text, 'در فایل ۴۴ پرونده متعلق به ۴۱ متقاضی ثبت شده است.');
  assert.equal((await ask('چند پرونده معطل کارشناسی است')).type, 'fact');
  assert.equal((await ask('میانگین زمان رسیدگی')).type, 'fact');
  assert.equal((await ask('پرونده‌هایی که معطل نظر کارشناسی هستند')).type, 'cases');
  assert.ok(!(await ask('آمار کلی پرونده‌ها')).chart);
  assert.ok((await ask('نمودار آمار کلی پرونده‌ها')).chart);
});

test('سؤال پیرو به متقاضیِ سؤال قبلی برمی‌گردد', async () => {
  const prev = 'مراحل اقدامات سونیا میر';
  assert.match((await ask('اولین اقدامش چی بود', prev)).text, /سونیا میر/);
  assert.match((await ask('تاریخ رای هیاتش', prev)).text, /۱۴۰۴\/۰۹\/۳۰/);
  assert.equal((await ask('مهلت کارشناس چند روز است', prev)), null); // سؤال حقوقی پیرو حساب نمی‌شود
});

test('خواندن عدد و تاریخ به فارسی برای صدا', () => {
  assert.equal(sayNumbers('۱۴۰۴/۰۸/۰۴'), 'چهارم آبان هزار و چهارصد و چهار');
  assert.equal(sayNumbers('۳۰۰٬۰۰۰ ریال'), 'سیصد هزار ریال');
  assert.equal(sayNumbers('۲۳ روز'), 'بیست و سه روز');
  // شماره‌های بلند (پرونده، کد ملی، تلفن) خوانده نمی‌شوند
  assert.equal(sayNumbers('پرونده شماره ۱۴۰۴۱۱۴۴۲۵۰۰۱۰۰۰۰۲۵ با رد درخواست پایان یافته'), 'پرونده با رد درخواست پایان یافته');
  assert.equal(sayNumbers('کد ملی ۰۰۱۲۳۴۵۶۷۸ ثبت شده'), 'کد ملی ثبت شده');
});
