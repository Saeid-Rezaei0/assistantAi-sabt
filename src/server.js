// سرور HTTP: صفحه‌ی دستیار، API پرسش و پاسخ، متن کامل منابع، آمار مصرف، ورود و مدیریت کاربران
import path from 'node:path';
import { authRouter, adminRouter, currentUser, seedAdmin, hasUsers, canVoice } from './auth.js';
import express from 'express';
import { config, hasAI, ROOT } from './config.js';
import { pool, q } from './db.js';
import { ensureIndex } from './ingest/ingest.js';
import { seedPlans } from './cases/planner.js';
import { warmLawCards } from './rag/answer.js';
import { loadSections, getSection, allSections } from './sources.js';
import { loadVocab } from './rag/search.js';
import { loadCases, overview, getCase } from './cases/store.js';
import { ask } from './assistant.js';
import { tokensToday, reqCtx } from './llm.js';
import { METHODS } from './rag/search.js';
import { STEPS, STANDARD_FLOW } from './cases/steps.js';
import { citation } from './sources.js';
import { voiceRouter, voiceApiOn, installedVoices, voiceToday, VOICES, VOICE_LABELS, getDefaultVoice, setDefaultVoice } from './voice.js';

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', config.trustProxy);
app.use(express.json({ limit: '16kb' }));

// هدرهای امنیتی (همه‌ی منابع از خود سرور؛ بدون CDN)
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; media-src 'self' blob:; font-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'microphone=(self), camera=(), geolocation=()',
  });
  next();
});

// ورود: شماره همراه + کد ملی → کد پیامکی یا رمز مدیر (src/auth.js). فایل نمونه اطلاعات شخصی دارد، پس ورود پیش‌فرض اجباری است.
app.use('/api/auth', authLimit, authRouter);
app.use('/api/admin', adminRouter);
const PUBLIC = new Set(['/login.html', '/login.js', '/login.css', '/app.css', '/favicon.svg']);
app.use(async (req, res, next) => {
  if (!config.auth.enabled || PUBLIC.has(req.path) || req.path.startsWith('/font/')) return next();
  try { if (await currentUser(req)) return next(); } catch (e) { return next(e); }
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'ورود لازم است' });
  return res.redirect('/login.html');
});
app.get('/admin.html', async (req, res, next) => {
  if (config.auth.enabled && (await currentUser(req))?.role !== 'admin') return res.redirect('/');
  next();
});
// تعیین صدای پیش‌فرض برای همه (فقط مدیر؛ adminRouter پیش از این مسیر نقش را بررسی کرده است)
app.put('/api/admin/voice', async (req, res) => {
  if (config.auth.enabled && (await currentUser(req))?.role !== 'admin') return res.status(403).json({ error: 'دسترسی ندارید' });
  try { await setDefaultVoice(String(req.body?.voice || '')); } catch (e) { return res.status(400).json({ error: e.message }); }
  console.log('[voice] default voice set to', req.body.voice);
  res.json({ ok: true, voice: req.body.voice });
});
app.use('/api/voice', voiceRouter); // گفتار به متن و متن به گفتار (فقط برای کاربر واردشده)
// محدودیت نرخ مسیرهای ورود (جدا از شمارش تلاش ناموفق)
function authLimit(req, res, next) {
  const k = 'a:' + req.ip, now = Date.now();
  const h = (hits.get(k) || []).filter(t => now - t < 60e3);
  if (h.length >= 20) return res.status(429).json({ error: 'تعداد درخواست‌ها زیاد است؛ یک دقیقه صبر کنید.' });
  h.push(now); hits.set(k, h); next();
}

// محدودیت نرخ ساده برای API پرسش
const hits = new Map();
const fa = n => String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
async function rateLimit(req, res, next) {
  if (config.auth.enabled && (await currentUser(req).catch(() => null))?.role === 'admin') return next(); // مدیر محدودیت نرخ ندارد
  const k = req.ip, now = Date.now();
  const h = (hits.get(k) || []).filter(t => now - t < 60e3);
  if (h.length >= 40) return res.status(429).json({ error: 'تعداد درخواست‌ها زیاد است؛ یک دقیقه صبر کنید.' });
  h.push(now); hits.set(k, h); next();
}

app.post('/api/ask', rateLimit, async (req, res) => {
  const { assistant, question, prev, subject, mode } = req.body || {};
  if (!['law', 'cases'].includes(assistant)) return res.status(400).json({ error: 'دستیار نامعتبر' });
  if (typeof question !== 'string' || !question.trim()) return res.status(400).json({ error: 'سؤال خالی است' });
  try {
    const u = await currentUser(req), ctx = { admin: !config.auth.enabled || u?.role === 'admin', overLimit: false };
    const r = await reqCtx.run(ctx, () => ask({ assistant, question, prev: typeof prev === 'string' ? prev.slice(0, 300) : '', subject: typeof subject === 'string' ? subject.slice(0, 80) : '', mode: METHODS.includes(mode) ? mode : 'hybrid', userId: u?.id ?? null }));
    // مدیر: سقف روزانه مانع نمی‌شود؛ فقط یک پیام هشدار همراه پاسخ می‌آید
    if (ctx.admin && config.dailyTokenLimit > 0) {
      const used = await tokensToday(), pct = Math.round(used / config.dailyTokenLimit * 100);
      if (ctx.overLimit || pct >= 100) r.notice = `سقف مصرف روزانه‌ی توکن پر شده است (مصرف امروز ${fa(used.toLocaleString('en'))} از ${fa(config.dailyTokenLimit.toLocaleString('en'))} توکن)؛ کاربران عادی تا فردا پاسخ هوشمند نمی‌گیرند. برای مدیر محدودیتی اعمال نمی‌شود.`;
      else if (pct >= 80) r.notice = `${fa(pct)}٪ از سقف مصرف روزانه‌ی توکن مصرف شده است.`;
    }
    if (process.env.NODE_ENV === 'production') delete r.debug;
    res.json(r);
  } catch (e) {
    console.error('[ask]', e);
    res.status(500).json({ error: 'خطای داخلی در پردازش سؤال' });
  }
});

// متن کامل یک ماده/بخش (برای کلیک روی ارجاع‌ها؛ بدون هزینه)
app.get('/api/source/:ref', (req, res) => {
  const s = getSection(req.params.ref);
  if (!s) return res.status(404).json({ error: 'یافت نشد' });
  res.json({ ref: s.ref, label: s.label, text: s.text, doc: s.doc });
});

app.get('/api/case/:fileNo', (req, res) => {
  const a = getCase(String(req.params.fileNo).replace(/\D/g, ''));
  if (!a) return res.status(404).json({ error: 'یافت نشد' });
  res.json({ ...a, checks: a.checks.map(c => ({ ...c, cites: c.refs.map(citation).filter(Boolean) })) });
});

app.get('/api/overview', (req, res) => res.json(overview()));

app.get('/api/meta', async (req, res) => {
  const idx = (await q(`SELECT count(*)::int AS chunks, count(embedding)::int AS vectors FROM chunks`)).rows[0];
  const docs = (await q('SELECT key, title, file FROM documents ORDER BY key')).rows;
  const u = await currentUser(req);
  res.json({
    ai: hasAI(), auth: config.auth.enabled, user: u ? { name: u.name, role: u.role, phone: u.phone.slice(0, 4) + '•••' + u.phone.slice(-4) } : null, model: config.ai.answerModel, embedModel: config.ai.embedModel, index: idx, docs, methods: METHODS,
    cases: loadCases().cases.length, sections: allSections().length,
    voice: { allowed: canVoice(u), api: voiceApiOn(), stt: config.voice.sttModel, voice: await getDefaultVoice(), canPick: !config.auth.enabled || u?.role === 'admin', voices: installedVoices().map(v => ({ id: v, label: VOICE_LABELS[v] })) },
    steps: Object.fromEntries(Object.entries(STEPS).map(([k, v]) => [k, { label: v.label, short: v.short, phase: v.phase }])), flow: STANDARD_FLOW,
  });
});

app.get('/api/stats', async (req, res) => {
  const t = (await q(`SELECT kind, count(*)::int AS calls, COALESCE(sum(total_tokens),0)::int AS tokens FROM usage_log WHERE at >= date_trunc('day', now()) GROUP BY kind`)).rows;
  const routes = (await q(`SELECT route, count(*)::int AS n FROM question_log WHERE at >= date_trunc('day', now()) GROUP BY route`)).rows;
  const cache = (await q(`SELECT count(*)::int AS entries, COALESCE(sum(hits),0)::int AS hits FROM qa_cache`)).rows[0];
  res.json({ today: await tokensToday(), limit: config.dailyTokenLimit, byKind: t, routes, cache, voice: await voiceToday() });
});

// فونت‌ها کش طولانی؛ بقیه هر بار با ETag بررسی می‌شوند تا نسخه‌ی جدید رابط فوراً دیده شود
app.use(express.static(path.join(ROOT, 'public'), {
  index: 'index.html',
  setHeaders: (res, p) => res.set('Cache-Control', /[\\/]font[\\/]/.test(p) ? 'public, max-age=2592000, immutable' : 'no-cache'),
}));

// ---------- راه‌اندازی ----------
async function start() {
  let tries = 0;
  for (;;) {
    try { await q('SELECT 1'); break; } catch (e) {
      if (++tries > 30) throw e;
      console.log('[db] waiting for PostgreSQL…', e.code || e.message);
      await new Promise(r => setTimeout(r, 2000));
    }
  }
  const idx = await ensureIndex();
  await loadSections(); await loadVocab();
  const cs = loadCases();
  await seedPlans(); // کارت‌های پرونده‌ها: طرح آماده، بدون توکن
  warmLawCards().then(r => console.log(`[cards] کارت‌های قوانین: ${r.ready}/6 در کش آماده (${r.warmed} مورد تازه ساخته شد)`)).catch(() => {}); // کارت‌های قوانین: فقط اگر در کش نباشند یک‌بار ساخته می‌شوند
  await seedAdmin();
  if (config.auth.enabled && !(await hasUsers())) console.warn('[auth] هیچ کاربری تعریف نشده: ADMIN_PHONE و ADMIN_NATIONAL_ID (و در صورت تمایل ADMIN_PASSWORD) را در .env بگذارید.');
  console.log(`[auth] ${config.auth.enabled ? 'ورود فعال' : 'ورود خاموش (AUTH=off)'} | پیامک: ${config.auth.smsDev ? 'آزمایشی (کد در لاگ)' : config.auth.faraz.apiKey ? 'فراز اس‌ام‌اس' : 'تنظیم نشده'}`);
  console.log(`[index] ${idx.chunks} chunks, ${idx.vectors} vectors | cases: ${cs.cases.length} | AI: ${hasAI() ? config.ai.answerModel + ' @ ' + config.ai.baseUrl : 'off (set OPENAI_API_KEY)'}`);
  console.log(`[voice] ${voiceApiOn() ? `STT: ${config.voice.sttModel} · TTS: ${installedVoices().length ? 'سخنگو هوش مصنوعی (ChatGPT gpt-audio، marin)' : '⚠️ OPENAI_API_KEY تنظیم نیست'}` : 'مرورگر (رایگان)'}`);
  // بررسی رایگان در شروع: مدل‌های تنظیم‌شده روی این کلید وجود دارند؟ (مدل ناموجود قبلاً بی‌صدا باعث «نفهمیدن سؤال» می‌شد)
  if (hasAI() && !config.ai.baseUrl.includes('avalai')) fetch(`${config.ai.baseUrl}/models`, { headers: { Authorization: `Bearer ${config.ai.apiKey}` }, signal: AbortSignal.timeout(10000) })
    .then(r => r.json()).then(j => {
      const ids = new Set((j.data || []).map(m => m.id)); if (!ids.size) return;
      const want = { ANSWER_MODEL: config.ai.answerModel, CASES_MODEL: config.ai.casesModel, PLANNER_MODEL: config.ai.plannerModel, STT_MODEL: config.voice.sttModel };
      const bad = Object.entries(want).filter(([, m]) => !ids.has(m));
      if (bad.length) console.error('[models] ⚠️ این مدل‌ها روی کلید API موجود نیستند و کار نمی‌کنند: ' + bad.map(([k, m]) => `${k}=${m}`).join('، '));
      else console.log('[models] همه‌ی مدل‌های تنظیم‌شده در دسترس‌اند ✓');
    }).catch(() => {});
  app.listen(config.port, () => console.log(`[server] http://localhost:${config.port}`));
}
start().catch(e => { console.error('[startup]', e); process.exit(1); });
process.on('SIGTERM', () => pool.end().finally(() => process.exit(0)));
