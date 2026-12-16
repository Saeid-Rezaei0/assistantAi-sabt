// ارزیابی دقت دستیار ۱ با کلید واقعی: npm run eval   (گزینه‌ها: --mode=semantic|keyword|fuzzy|hybrid  --no-cache)
// برای هر سؤال: آیا منبع درست بازیابی شد؟ آیا پاسخ شامل عبارت‌های لازم است؟ آیا عددی بی‌پشتوانه آمد؟ چند توکن مصرف شد؟
// سؤال‌های خارج از اسناد باید دقیقاً «امکان پاسخگویی به این سوال را ندارم.» بگیرند.
// در پایان توزیع شباهت معنایی (maxSim) دو گروه چاپ می‌شود تا آستانه‌ی RAG_MIN_SIM تنظیم شود.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pool, q } from '../../src/db.js';
import { config, hasAI, REFUSAL } from '../../src/config.js';
import { ensureIndex } from '../../src/ingest/ingest.js';
import { loadSections } from '../../src/sources.js';
import { loadVocab } from '../../src/rag/search.js';
import { answerLaw } from '../../src/rag/answer.js';

const dir = path.dirname(fileURLToPath(import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => a.replace(/^--/, '').split('=')).map(([k, v]) => [k, v ?? true]));
const mode = args.mode || 'hybrid';
const set = JSON.parse(fs.readFileSync(path.join(dir, 'questions.json'), 'utf8'));

if (!hasAI()) console.log('⚠ کلید API تنظیم نشده؛ ارزیابی در حالت بدون مدل (استخراجی) انجام می‌شود.\n');
await ensureIndex(); await loadSections(); await loadVocab();
if (args['no-cache']) await q(`DELETE FROM qa_cache WHERE assistant='law'`);

const text = r => [r.summary, r.title, ...(r.items || []).flatMap(i => [i.title, i.detail, ...(i.sub || [])]), ...(r.articles || []).map(a => a.text)].join(' ');
const rows = [];
let tokens = 0;
for (const it of set) {
  const t0 = Date.now();
  const r = await answerLaw(it.q, { mode });
  const ms = Date.now() - t0;
  const used = r.usage?.total_tokens || 0; tokens += used;
  const sim = r.debug?.signals?.maxSim ?? null, cov = r.debug?.signals?.coverage ?? null;
  let ok, why = '';
  if (it.out) { ok = r.type === 'refuse' && r.text === REFUSAL; if (!ok) why = `پاسخ داد (${r.route})`; }
  else {
    const got = [...(r.sources || []).map(s => s.ref), ...(r.items || []).map(i => i.ref)];
    const refOk = it.refs.some(x => got.includes(x));
    const body = text(r);
    const missing = (it.must || []).filter(m => !new RegExp(m).test(body));
    ok = r.type === 'rag' && refOk && !missing.length && r.grounding?.ok !== false;
    if (r.type !== 'rag') why = `پاسخ نداد (${r.type}/${r.route})`;
    else if (!refOk) why = `منبع درست نیامد: ${got.slice(0, 4).join(',')}`;
    else if (missing.length) why = `نیامد: ${missing.join('، ')}`;
    else if (r.grounding?.ok === false) why = `عدد بی‌پشتوانه: ${r.grounding.ungrounded.join(',')}`;
  }
  rows.push({ q: it.q, out: !!it.out, ok, why, route: r.route, sim, cov, used, ms });
  console.log(`${ok ? '✓' : '✗'} ${it.out ? '[خارج] ' : ''}${it.q}  — ${r.route}${sim != null ? ` sim=${sim.toFixed(3)}` : ''} cov=${cov ?? '-'} ${used ? used + 'tok' : ''} ${ms}ms ${why}`);
}

const inn = rows.filter(r => !r.out), out = rows.filter(r => r.out);
const pct = (a, b) => b ? Math.round(a / b * 100) + '%' : '-';
console.log(`\nدرون اسناد: ${pct(inn.filter(r => r.ok).length, inn.length)} درست | خارج از اسناد: ${pct(out.filter(r => r.ok).length, out.length)} رد درست | توکن کل: ${tokens} (میانگین ${Math.round(tokens / Math.max(1, rows.filter(r => r.used).length))} برای هر فراخوانی)`);
const sims = g => g.map(r => r.sim).filter(x => x != null).sort((a, b) => a - b);
const si = sims(inn), so = sims(out);
if (si.length && so.length) {
  console.log(`maxSim درون اسناد: کمینه ${si[0].toFixed(3)}، میانه ${si[si.length >> 1].toFixed(3)}`);
  console.log(`maxSim خارج اسناد: بیشینه ${so.at(-1).toFixed(3)}، میانه ${so[so.length >> 1].toFixed(3)}`);
  console.log(`آستانه‌ی فعلی RAG_MIN_SIM=${config.rag.minVectorSim}؛ مقدار پیشنهادی بین ${so.at(-1).toFixed(2)} و ${si[0].toFixed(2)} است (اگر هم‌پوشانی دارند، تصمیم با مدل است).`);
}
const out_ = path.join(dir, `report-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.json`);
fs.writeFileSync(out_, JSON.stringify({ mode, model: config.ai.answerModel, rows }, null, 2));
console.log('گزارش: ' + out_);
await pool.end();
