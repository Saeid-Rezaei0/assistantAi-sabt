import './_env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chunkAll } from '../src/ingest/chunker.js';
import { config } from '../src/config.js';

const docs = await chunkAll(config.sourceDir);
const by = Object.fromEntries(docs.map(d => [d.key, d]));
const articles = d => d.parents.filter(p => /:m\d+$/.test(p.ref));

test('هر سه سند متنی خوانده می‌شود', () => {
  assert.deepEqual(Object.keys(by).sort(), ['law', 'proc', 'reg']);
});

test('قانون ۱۸ ماده دارد (مطابق متن ابلاغیه)', () => {
  const m = articles(by.law).map(p => p.ref);
  assert.equal(m.length, 18);
  assert.equal(m[0], 'law:m1');
  assert.equal(m.at(-1), 'law:m18');
});

test('آیین‌نامه ۲۱ ماده و ۱۵ تبصره دارد (مطابق جمله‌ی پایانی خود آیین‌نامه)', () => {
  assert.equal(articles(by.reg).length, 21);
  const notes = new Set(by.reg.children.filter(c => /:n\d+/.test(c.ref)).map(c => c.ref.replace(/#\d+$/, '')));
  assert.equal(notes.size, 15);
});

test('ساختار ماده حفظ می‌شود: تبصره، بند و جزء جداگانه ارجاع‌پذیرند', () => {
  const refs = new Set(by.law.children.map(c => c.ref.replace(/#\d+$/, '')));
  assert.ok(refs.has('law:m2:n1'), 'تبصره ۱ ماده ۲ قانون');
  assert.ok(by.reg.children.some(c => c.ref === 'reg:m1:i3'), 'جزء ۳ ماده ۱ آیین‌نامه (تعریف هیأت)');
  assert.ok(by.reg.children.some(c => c.ref.startsWith('reg:m19:b1')), 'بند الف ماده ۱۹ آیین‌نامه');
  const m10 = by.reg.parents.find(p => p.ref === 'reg:m10');
  assert.match(m10.text, /20 روز/);
});

test('مراحل اجرایی به بخش‌های سرفصل‌دار تقسیم می‌شود و بخش سؤالات «فراداده» است', () => {
  assert.equal(by.proc.parents.length, 12);
  assert.ok(by.proc.parents.some(p => p.meta && /سوالاتی/.test(p.title || p.label)));
});

test('هیچ تکه‌ای خالی یا تکراری نیست و طول تکه‌ها محدود است', () => {
  for (const d of docs) {
    const seen = new Set();
    for (const c of d.children) {
      assert.ok(c.text.trim().length > 0, c.ref);
      assert.ok(!seen.has(c.ref), 'تکراری: ' + c.ref);
      seen.add(c.ref);
      assert.ok(c.text.length < 1400, `${c.ref} بیش از حد بلند است (${c.text.length})`);
    }
  }
});
