// تست سرتاسری دو دستیار (بدون کلید API). نیاز به پایگاه داده: npm run db:up
import './_env.js';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { pool, q } from '../src/db.js';
import { ensureIndex } from '../src/ingest/ingest.js';
import { loadSections } from '../src/sources.js';
import { loadVocab, search } from '../src/rag/search.js';
import { ask } from '../src/assistant.js';
import { REFUSAL } from '../src/config.js';

let db = true;
before(async () => {
  try { await q('SELECT 1'); } catch { db = false; return; }
  await ensureIndex({ log: () => {} });
  await loadSections(); await loadVocab();
});
after(() => pool.end());
const t = (name, fn) => test(name, async ctx => { if (!db) return ctx.skip('PostgreSQL در دسترس نیست'); await fn(); });
const law = question => ask({ assistant: 'law', question });
const cases = question => ask({ assistant: 'cases', question });

// پرسش → بخش‌هایی که باید در ۴ نتیجه‌ی اول جستجوی ترکیبی باشند
const RETRIEVAL = [
  ['مهلت اعتراض به رای هیات چقدر است', 'law:m3'],
  ['آگهی رای چند نوبت منتشر می شود', 'law:m3'],
  ['اعضای هیات چه کسانی هستند', 'law:m1'],
  ['ترکیب هیات', 'law:m1'],
  ['کارشناس چند روز برای ارائه نظر مهلت دارد', 'reg:m10'],
  ['کارشناص چند روز وقت دارد', 'reg:m10'],
  ['مدارک لازم برای ثبت تقاضا', 'reg:m4|reg:m5'],
  ['هزینه کارشناسی ساختمان', 'reg:m17'],
  ['حق الزحمه اعضای هیات', 'reg:m19'],
  ['اراضی موات و منابع طبیعی مشمول قانون هستند', 'law:m2|reg:m8'],
  ['رای اصلاحی چه زمانی صادر می شود', 'reg:m16|proc:s8'],
  ['استعلام ثبت پیش از رسیدگی هیات', 'law:m2|reg:m12'],
  ['شرایط کارشناسان منتخب', 'reg:m15'],
  ['دلایل رد کارشناسی توسط کارشناس', 'proc:s6'],
];
for (const [qq, want] of RETRIEVAL) {
  t(`بازیابی: ${qq}`, async () => {
    const s = await search(qq);
    const top = s.results.slice(0, 4).map(r => r.ref);
    assert.ok(want.split('|').some(w => top.includes(w)), `${want} در ${top.join(', ')} نیست`);
  });
}

const OUT = ['پایتخت فرانسه کجاست', 'قیمت دلار امروز', 'قیمت دلار', 'بهترین تیم فوتبال ایران', 'هوا امروز چطوره', 'قانون مالیات بر ارث', 'طلاق توافقی', 'ثبت شرکت چگونه است', 'ساعت چنده', 'فرمول آب'];
for (const qq of OUT) {
  t(`خارج از اسناد → «${REFUSAL}»: ${qq}`, async () => {
    const r = await law(qq);
    assert.equal(r.type, 'refuse');
    assert.equal(r.text, REFUSAL);
  });
}

t('ارجاع مستقیم: متن عین ماده بدون مدل', async () => {
  const r = await law('ماده ۱۰ آیین نامه');
  assert.equal(r.route, 'lookup');
  assert.equal(r.articles[0].ref, 'reg:m10');
  assert.match(r.articles[0].text, /20 روز/);
});

t('«ماده ۴ توضیح بده» و عبارت‌های مشابه → متن کامل ماده (بدون مدل)', async () => {
  for (const q of ['ماده 4 توضیح بده', 'ماده ۴ یعنی چی', 'لطفا ماده چهار قانون رو برام بخون']) {
    const r = await law(q);
    assert.equal(r.route, 'lookup', q);
    assert.ok(r.articles.some(a => a.ref === 'law:m4' && /کاداستر/.test(a.text)), q);
  }
  const both = await law('ماده ۴ رو توضیح بده');
  assert.deepEqual(both.articles.map(a => a.ref), ['law:m4', 'reg:m4']);
  // سؤال محتوایی درباره‌ی ماده همچنان از مسیر جستجو می‌رود
  assert.notEqual((await law('مهلت اعتراض در ماده ۳ چقدره')).route, 'lookup');
});

t('ارجاع مستقیم به تبصره', async () => {
  const r = await law('تبصره ۱ ماده ۲ قانون');
  assert.equal(r.route, 'lookup');
  assert.match(r.articles[0].label, /تبصره ۱/);
  assert.match(r.articles[0].text, /استعلام/);
});

t('تبصره‌ی ناموجود صادقانه اعلام می‌شود', async () => {
  const r = await law('تبصره ۲ ماده ۱ آیین نامه');
  assert.match(r.summary, /تبصره‌ی ۲ ندارد/);
});

t('بدون کلید: پاسخ استخراجی عین متن سند با منبع', async () => {
  await q(`DELETE FROM qa_cache WHERE assistant='law' AND q_norm LIKE 'مهلت اعتراض به رای هیات%'`); // پاسخ مدلِ کش‌شده، مسیر بدون کلید را پنهان می‌کند
  const r = await law('مهلت اعتراض به رای هیات چقدر است');
  assert.equal(r.route, 'extractive');
  assert.equal(r.items[0].ref, 'law:m3');
  assert.match(r.items[0].detail, /دو ?ماه/);
});

t('سؤال پرونده در تب قوانین → هدایت به تب پرونده‌ها', async () => {
  const r = await law('مراحل اقدامات خانم سونیا میر را توضیح بده');
  assert.equal(r.type, 'redirect');
  assert.equal(r.target, 'cases');
});

t('نمونه‌ی مستند: «مراحل اقدامات خانم سونیا میر را توضیح بده» → فقط فهرست اقدامات با تاریخ', async () => {
  const r = await cases('مراحل اقدامات خانم سونیا میر را توضیح بده');
  assert.equal(r.type, 'fact');
  assert.equal(r.facet, 'timeline');
  assert.equal(r.name, 'سونیا میر');
  assert.equal(r.rows.length, 8);
  assert.ok(!r.chart && !r.checks, 'بدون نمودار و تطبیق وقتی خواسته نشده');
});

t('گزارش کامل فقط با درخواست صریح یا نام تنها', async () => {
  const r = await cases('گزارش کامل پرونده سونیا میر');
  assert.equal(r.type, 'case');
  assert.equal(r.case.timeline.length, 8);
  assert.ok(r.case.checks.every(c => c.cites.length || !c.refs.length), 'هر بررسی ارجاع قابل‌کلیک دارد');
  assert.equal((await cases('سونیا میر')).type, 'case');
});

t('پرسش فیلدی: شماره همراه → فقط همان شماره', async () => {
  const r = await cases('شماره تلفن سونیا میر');
  assert.equal(r.type, 'fact');
  assert.equal(r.facet, 'phone');
  assert.match(r.text, /^شماره‌ی همراه سونیا میر: ۰۹/);
  assert.ok(!r.rows && !r.checks);
});

t('تب پرونده‌ها: سؤال حقوقی → هدایت، سؤال نامربوط → امتناع', async () => {
  assert.equal((await cases('مهلت اعتراض به رای چقدر است')).type, 'redirect');
  const r = await cases('پایتخت فرانسه');
  assert.equal(r.text, REFUSAL);
});
