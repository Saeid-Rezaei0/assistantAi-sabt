// مسیر اصلی دستیار پرونده‌ها: «فهم سؤال با مدل ← پاسخ دقیق از داده‌ها».
// مدل با fetch جعلی شبیه‌سازی می‌شود (بدون هزینه)؛ این تست درستیِ اجرای طرح روی داده‌ها را می‌سنجد.
process.env.OPENAI_API_KEY = 'sk-test';
process.env.AVALAI_API_KEY = '';
process.env.AI_BASE_URL = '';
process.env.REFERENCE_DATE = '1405/09/24';
process.env.CASES_MODEL = 'test-planner';
process.env.PIPER_BIN = 'tests/__no_piper__';
import test from 'node:test';
import assert from 'node:assert/strict';

const P = o => ({ intent: 'case', name: '', file_no: '', from_prev: false, facet: 'full', step: '', step2: '', nth: 0, filter: 'all', stage: '', year: 0, field: '', sort: '', limit: 0, count_only: false, chart: false, ...o });
let next = null, calls = 0, lastUser = '';
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opt) => {
  if (!String(url).includes('/chat/completions')) return realFetch(url, opt);
  calls++; const body = JSON.parse(opt.body); lastUser = body.messages[1].content;
  const content = body.response_format.json_schema.name === 'data_answer' ? { answer: 'پاسخ آزمایشی', found: true } : next;
  return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }], usage: { prompt_tokens: 900, completion_tokens: 40, total_tokens: 940 } }), { status: 200 });
};
const { answerCases } = await import('../src/cases/router.js');
const { q } = await import('../src/db.js');
const ask = (question, plan, opts) => { next = plan; return answerCases(question, opts); };
test.after(async () => { await q("DELETE FROM plan_cache WHERE key LIKE '%|test-planner|%'"); });

test('نام غلط‌شنیده («سونامی») + مرحله و تاریخ آن', async () => {
  const r = await ask('سونامی در چه تاریخی در این مرحله بوده', P({ name: 'سونیا میر', facet: 'stage' }));
  assert.equal(r.type, 'fact');
  assert.match(r.text, /سونیا میر از ۱۴۰۴\/۰۹\/۳۰ .*رأی صادر و ابلاغ شده/);
  assert.equal(r.subject, 'سونیا میر');
  assert.ok(!r.chart && !r.checks && !r.rows);
});

test('سؤال پیرو با موضوع قبلی («تاریخ اقدامات بده»)', async () => {
  const r = await ask('تاریخ اقدامات بده', P({ from_prev: true, facet: 'dates' }), { prev: 'اولین اقدام سونیا میر', subject: 'سونیا میر' });
  assert.equal(r.rows.length, 8);
  assert.match(lastUser, /سؤال قبلی کاربر: اولین اقدام سونیا میر \(موضوع: سونیا میر\)/);
});

test('«کل چند» پس از «تعداد پرونده‌ها» ← فقط عدد', async () => {
  const r = await ask('کل چند', P({ intent: 'list', count_only: true, from_prev: true }), { prev: 'تعداد پرونده های کل چند تا هست' });
  assert.equal(r.text, 'در فایل ۴۴ پرونده متعلق به ۴۱ متقاضی ثبت شده است.');
});

test('«تاریخ شروع پرونده‌ها» ← جدول نام + تاریخ تشکیل، به ترتیب', async () => {
  const r = await ask('لیست تاریخ شروع پرونده ها رو بده', P({ intent: 'list', field: 'formed', sort: 'date_asc' }));
  assert.equal(r.type, 'cases');
  assert.equal(r.rows.length, 44);
  assert.equal(r.rows[0].v, '۱۴۰۴/۰۱/۰۲');
  assert.deepEqual(r.columns.map(c => c[1]), ['متقاضی', 'شماره پرونده', 'تاریخ تشکیل']);
  assert.ok(!r.chart);
});

test('اولین پرونده (یک خط) و پرونده‌های هم‌تاریخ', async () => {
  assert.match((await ask('اولین پرونده کی تشکیل شد', P({ intent: 'list', field: 'formed', sort: 'date_asc', limit: 1 }))).text, /^اولین \(قدیمی‌ترین\) پرونده: علی اکبر سجادی منش .*۱۴۰۴\/۰۱\/۰۲/);
  assert.match((await ask('آخرین پرونده', P({ intent: 'list', field: 'formed', sort: 'date_desc', limit: 1 }))).text, /اعظم ذباح، امیرمحمد امیدی پور/);
});

test('تعداد با فیلتر و بیشترین اقدام', async () => {
  assert.match((await ask('چند پرونده رای منفی دارند', P({ intent: 'list', filter: 'has_step', step: 'negVote', count_only: true }))).text, /^پرونده‌های دارای «رأی منفی»: [۰-۹]+ پرونده\.$/);
  assert.equal((await ask('پرونده‌های معطل کارشناسی', P({ intent: 'list', filter: 'awaiting' }))).rows.length, 3);
  assert.match((await ask('کدام متقاضی بیشترین اقدام را دارد', P({ intent: 'list', field: 'actions', sort: 'actions_desc', limit: 1 }))).text, /بیشترین تعداد اقدام: .*۹/);
});

test('«رأی هیأت» پرسیده شده ولی تصمیم دیگری ثبت است', async () => {
  const r = await ask('رای هیات رضا احمدی', P({ name: 'رضا احمدی', facet: 'step', step: 'vote' }));
  assert.match(r.items[0].text, /ثبت نشده؛ تصمیم ثبت‌شده: «قرار رد درخواست هیات»/);
});

test('پرسش آزاد درباره‌ی پرونده ← مدل فقط از داده‌ی همان پرونده', async () => {
  const r = await ask('کارشناس پرونده سونیا میر چند روز بعد از ابلاغ نظر داد', P({ name: 'سونیا میر', facet: 'other' }));
  assert.equal(r.text, 'پاسخ آزمایشی');
  assert.match(lastUser, /متقاضی: سونیا میر/);
  assert.equal(r.usage.total_tokens, 1880);
});

test('سؤال تکراری از حافظه (بدون فراخوانی مدل)', async () => {
  const plan = P({ name: 'سونیا میر', facet: 'count' });
  await ask('تعداد اقدامات سونیا میر لطفا', plan);
  const before = calls;
  const r = await ask('تعداد اقدامات سونیا میر لطفا', plan);
  assert.equal(calls, before);
  assert.equal(r.route, 'plan-cache');
  assert.equal(r.text, 'برای سونیا میر ۸ اقدام ثبت شده است.');
});

test('فقط نام یا شماره‌ی پرونده ← گزارش کامل بدون مدل', async () => {
  const before = calls;
  assert.equal((await ask('سونیا میر', null)).type, 'case');
  assert.equal(calls, before);
});

test('نامفهوم کوتاه ← درخواست تکرار، نه «امکان پاسخگویی ندارم»', async () => {
  const r = await ask('چییایی', P({ intent: 'unknown' }));
  assert.match(r.text, /^متوجه نشدم/);
});

test('نامِ داخل سؤال بر موضوع قبلی مقدم است، حتی اگر مدل آن را «پیرو» بداند («تاریخ شروع احمدی» پس از سونیا میر)', async () => {
  const r = await ask('تاریخ شروع احمدی کی هستت؟', P({ from_prev: true, facet: 'formed' }), { prev: 'ابلاغ رای سونیا میر', subject: 'سونیا میر' });
  assert.equal(r.subject, 'رضا احمدی');
  assert.ok(r.items.every(i => /رضا احمدی/.test(i.text)), JSON.stringify(r.items?.map(i => i.text)));
  const r2 = await ask('برای اقای احمدی چطور', P({ name: 'سونیا میر', from_prev: true, facet: 'formed' }), { prev: 'تاریخ شروع سونیا میر', subject: 'سونیا میر' });
  assert.equal(r2.subject, 'رضا احمدی');
});

test('نام مبهم («نظری») ← پرسیدن «کدام؟» با گزینه‌ها؛ بدون نام ← موضوع قبلی', async () => {
  const r = await ask('تعداد اقدامات نظری', P({ facet: 'count' }), { subject: 'سونیا میر' });
  assert.equal(r.type, 'choose');
  assert.deepEqual(r.options.map(o => o.label).sort(), ['حمیدرضا نظری', 'محمدجعفر نظری']);
  const pick = await ask(r.options[0].q, P({ name: r.options[0].label, facet: 'count' }));
  assert.equal(pick.subject, r.options[0].label);
  assert.match((await ask('تعداد اقداماتش', P({ from_prev: true, facet: 'count' }), { subject: 'سونیا میر' })).text, /سونیا میر ۸ اقدام/);
});

test('حدس مدل برای نام مبهم پذیرفته نمی‌شود («نظری» ← مدل: حمیدرضا نظری)', async () => {
  const r = await ask('تعداد اقدامات نظری', P({ name: 'حمیدرضا نظری', facet: 'count' }));
  assert.equal(r.type, 'choose');
  assert.equal(r.options.length, 2);
});

test('سؤال‌های پیش‌فرض صفحه‌ی اول بدون فراخوانی مدل پاسخ می‌گیرند', async () => {
  const { seedPlans, PRESET_PLANS } = await import('../src/cases/planner.js');
  await seedPlans();
  const before = calls;
  for (const question of Object.keys(PRESET_PLANS)) {
    const r = await answerCases(question, {});
    assert.equal(r.route, 'plan-cache', question);
    assert.ok(r.text || r.rows?.length, question);
  }
  assert.equal(calls, before);
});
