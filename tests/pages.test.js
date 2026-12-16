// نگهبان صفحه‌ها: هر شناسه‌ای (id) که اسکریپت یک صفحه به آن دست می‌زند باید در HTML همان صفحه باشد،
// فایل‌های CSS/JS ارجاع‌شده وجود داشته باشند و چیدمان تمام‌صفحه‌ی گفتگو به صفحه‌های دیگر نشت نکند.
// (اگر کسی دکمه یا فیلدی را از HTML حذف کند، این تست پیش از خراب شدن صفحه خطا می‌دهد.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const read = f => fs.readFileSync(path.join(PUB, f), 'utf8');
const PAGES = { 'index.html': ['app.js'], 'login.html': ['login.js'], 'admin.html': ['admin.js'] };

const htmlIds = html => new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m => m[1]));
// شناسه‌هایی که اسکریپت به‌طور قطعی به آن‌ها نیاز دارد: $('x') و getElementById('x'). شناسه‌های اختیاری با if/?. بررسی می‌شوند.
function requiredIds(js) {
  const out = new Set();
  for (const m of js.matchAll(/(?:\$|getElementById)\('([\w-]+)'\)(\??)/g)) {
    const before = js.slice(Math.max(0, m.index - 40), m.index);
    const optional = m[2] === '?' || /const \w+ = $/.test(before) && /\bif \(\w+\)/.test(js.slice(m.index, m.index + 200));
    if (!optional) out.add(m[1]);
  }
  return out;
}

for (const [page, scripts] of Object.entries(PAGES)) {
  test(`صفحه‌ی ${page}: همه‌ی شناسه‌های لازمِ اسکریپت‌ها در HTML هست`, () => {
    const ids = htmlIds(read(page));
    for (const s of scripts) {
      const missing = [...requiredIds(read(s))].filter(id => !ids.has(id));
      assert.deepEqual(missing, [], `${s} به این شناسه‌ها نیاز دارد ولی در ${page} نیستند: ${missing.join(', ')}`);
    }
  });

  test(`صفحه‌ی ${page}: فایل‌های CSS و JS ارجاع‌شده وجود دارند`, () => {
    const html = read(page);
    for (const m of html.matchAll(/(?:href|src)="([\w./-]+\.(?:css|js|svg))(?:\?[^"]*)?"/g)) {
      assert.ok(fs.existsSync(path.join(PUB, m[1])), `${page} → ${m[1]} پیدا نشد`);
    }
  });
}

test('چیدمان تمام‌صفحه‌ی گفتگو فقط روی body.app است (به صفحه‌های دیگر نشت نمی‌کند)', () => {
  const css = read('app.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const bodyRule = css.match(/(?:^|\})\s*body\s*\{([^}]*)\}/)?.[1] || '';
  const decls = bodyRule.replace(/\s/g, '').split(';');
  for (const p of ['overflow:hidden', 'display:flex', 'height:100dvh', 'height:100%']) assert.ok(!decls.includes(p), `قاعده‌ی سراسری body نباید ${p} داشته باشد`);
  assert.ok(!/(?:^|\})\s*main\s*\{/.test(css), 'قاعده‌ی سراسری main نباید وجود داشته باشد؛ از body.app>main استفاده کنید');
  assert.match(read('index.html'), /<body class="app[" ]/);
  assert.doesNotMatch(read('admin.html'), /<body class="app/);
});

test('صفحه‌ی ورود سبک خودش را دارد و app.css را بازنویسی نمی‌کند', () => {
  assert.match(read('login.html'), /href="login\.css/);
  assert.match(read('app.css'), /\.adm\{/);       // استایل صفحه‌ی مدیریت سر جایش است
  assert.match(read('app.css'), /\.composer\{/);  // استایل صفحه‌ی دستیار سر جایش است
});
