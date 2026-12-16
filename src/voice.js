// گفتار از طریق API: تبدیل گفتار به متن (STT) و خواندن پاسخ با صدای طبیعی (TTS)
// ارزان‌ترین مدل‌ها: gpt-4o-mini-transcribe و gpt-4o-mini-tts. صدای هر جمله کش می‌شود تا پاسخ تکراری هزینه نداشته باشد.
import crypto from 'node:crypto';
import express from 'express';
import { config } from './config.js';
import { q } from './db.js';
import { currentUser } from './auth.js';

const V = config.voice;
export const VOICES = ['marin', 'cedar', 'coral', 'nova', 'sage', 'shimmer', 'alloy', 'ash', 'ballad', 'echo', 'fable', 'onyx', 'verse'];
export const VOICE_LABELS = { marin: 'مارین (زن، طبیعی‌ترین)', cedar: 'سیدار (مرد، طبیعی‌ترین)', coral: 'کورال (زن، گرم)', nova: 'نوا (زن، روشن)', sage: 'سیج (زن، آرام)', shimmer: 'شیمر (زن، نرم)', alloy: 'آلوی (خنثی)', ash: 'اَش (مرد)', ballad: 'بالاد (مرد، نرم)', echo: 'اکو (مرد)', fable: 'فیبل (مرد، روایی)', onyx: 'اونیکس (مرد، بم)', verse: 'ورس (مرد، پرانرژی)' };
export const voiceApiOn = () => V.engine === 'api' && (!!config.ai.apiKey || !!V.baseUrl);
// صدای پیش‌فرض همه‌ی کاربران را مدیر تعیین می‌کند (در جدول meta ذخیره می‌شود؛ «browser» یعنی صدای رایگان مرورگر)
let defVoice = null;
export async function getDefaultVoice() {
  if (defVoice) return defVoice;
  const v = (await q("SELECT value FROM meta WHERE key='tts_voice'").catch(() => ({ rows: [] }))).rows[0]?.value;
  return (defVoice = VOICES.includes(v) || v === "browser" ? v : V.ttsVoice);
}
export async function setDefaultVoice(v) {
  if (!VOICES.includes(v) && v !== "browser") throw new Error("صدای نامعتبر");
  await q("INSERT INTO meta(key, value) VALUES ('tts_voice', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [v]);
  defVoice = v;
}
const base = () => V.baseUrl || config.ai.baseUrl;
const auth = () => (config.ai.apiKey ? { Authorization: `Bearer ${config.ai.apiKey}` } : {});

// واژه‌های تخصصی برای دقت بیشتر تشخیص گفتار
const STT_PROMPT = 'گفتگو درباره‌ی ثبت اسناد و املاک: قانون، آیین‌نامه، ماده، تبصره، دفترخانه، سند رسمی، پرونده، متقاضی، کارشناس، هیئت، اعتراض، مالکیت، کد ملی.';
// متن‌های ساختگی که مدل‌های تبدیل گفتار روی سکوت یا نویز تولید می‌کنند
const JUNK = /زیرنویس|ترجمه و زیرنویس|subtitles?|amara|thank(s| you) for watching|^[\s.…،,!?؟-]*$/i;

const today = async (sql) => (await q(sql)).rows[0].v;
async function logVoice(kind, model, { chars = 0, seconds = 0, cached = false, userId = null } = {}) {
  await q('INSERT INTO voice_log(kind, model, chars, seconds, cached, user_id) VALUES ($1,$2,$3,$4,$5,$6)', [kind, model, chars, seconds, cached, userId]).catch(() => {});
}
export async function voiceToday() {
  const r = (await q(`SELECT COALESCE(sum(chars) FILTER (WHERE kind='tts' AND NOT cached),0)::int AS tts_chars,
      count(*) FILTER (WHERE kind='tts' AND cached)::int AS tts_cached, count(*) FILTER (WHERE kind='tts')::int AS tts_calls,
      COALESCE(sum(seconds) FILTER (WHERE kind='stt'),0)::real AS stt_seconds, count(*) FILTER (WHERE kind='stt')::int AS stt_calls
    FROM voice_log WHERE at >= date_trunc('day', now())`)).rows[0];
  return r;
}

// متن قابل خواندن: بدون نماد و ایموجی، فاصله‌ی یکدست
export function speakable(text) {
  return String(text || '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}️•▪●◦→←↔✓✔✗✘⚠️]/gu, ' ')
    .replace(/[*_#`>|]/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

export const voiceRouter = express.Router();

// محدودیت نرخ جدا (هر پاسخ چند جمله‌ی صوتی دارد)
const hits = new Map();
const isAdmin = async req => !config.auth.enabled || (await currentUser(req).catch(() => null))?.role === 'admin';
voiceRouter.use(async (req, res, next) => {
  if (await isAdmin(req)) return next(); // مدیر محدودیت نرخ ندارد
  const k = req.ip, now = Date.now();
  const h = (hits.get(k) || []).filter(t => now - t < 60e3);
  if (h.length >= 120) return res.status(429).json({ error: 'تعداد درخواست‌های صوتی زیاد است.' });
  h.push(now); hits.set(k, h); next();
});
voiceRouter.use((req, res, next) => voiceApiOn() ? next() : res.status(503).json({ error: 'گفتار API خاموش است' }));

// ---------- متن به گفتار ----------
// GET تا عنصر <audio> صدا را همان‌طور که می‌رسد پخش کند (شروع پخش حدود ۱ ثانیه، نه پس از تولید کامل)
voiceRouter.get('/tts', async (req, res) => {
  const text = speakable(req.query.t).slice(0, 700);
  if (!text) return res.status(400).json({ error: 'متن خالی است' });
  // فقط مدیر می‌تواند صداهای دیگر را بشنود (برای انتخاب)؛ بقیه همیشه صدای تعیین‌شده‌ی مدیر را می‌شنوند
  const u = await currentUser(req), userId = u?.id ?? null, def = await getDefaultVoice();
  const voice = VOICES.includes(req.query.v) && (!config.auth.enabled || u?.role === 'admin') ? req.query.v : VOICES.includes(def) ? def : V.ttsVoice;
  const instr = /gpt-4o/.test(V.ttsModel) ? V.ttsInstructions : '';
  const hash = crypto.createHash('sha1').update([V.ttsModel, voice, instr, text].join('|')).digest('hex');
  try {
    const hit = (await q('UPDATE tts_cache SET hits = hits + 1 WHERE hash=$1 RETURNING audio, mime', [hash])).rows[0];
    if (hit) {
      await logVoice('tts', V.ttsModel, { chars: text.length, cached: true, userId });
      return res.set({ 'Content-Type': hit.mime, 'Cache-Control': 'private, max-age=86400', 'X-Cache': 'hit' }).send(hit.audio);
    }
    if (V.ttsDailyChars > 0 && u?.role !== 'admin' && config.auth.enabled && (await today(`SELECT COALESCE(sum(chars),0)::int AS v FROM voice_log WHERE kind='tts' AND NOT cached AND at >= date_trunc('day', now())`)) >= V.ttsDailyChars)
      return res.status(429).json({ error: 'سقف روزانه‌ی خواندن صوتی پر شده است' });
    const body = { model: V.ttsModel, voice, input: text, response_format: 'mp3' };
    if (instr) body.instructions = instr;
    const r = await fetch(`${base()}/audio/speech`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...auth() }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      console.error('[tts]', r.status, j.error?.message || '');
      return res.status(502).json({ error: 'تولید صدا ناموفق بود' });
    }
    await logVoice('tts', V.ttsModel, { chars: text.length, userId });
    res.set({ 'Content-Type': 'audio/mpeg', 'Cache-Control': 'private, max-age=86400', 'X-Cache': 'miss' });
    const parts = [];
    for await (const c of r.body) { parts.push(c); res.write(c); }
    res.end();
    await q('INSERT INTO tts_cache(hash, audio, mime) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [hash, Buffer.concat(parts), 'audio/mpeg']).catch(() => {});
  } catch (e) {
    console.error('[tts]', e.cause?.code || e.message);
    if (res.headersSent) res.end(); else res.status(503).json({ error: 'اتصال به سرویس صدا برقرار نشد' });
  }
});

// ---------- گفتار به متن ----------
const EXT = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'mp4', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/x-wav': 'wav' };
voiceRouter.post('/stt', express.raw({ type: 'audio/*', limit: '4mb' }), async (req, res) => {
  const mime = String(req.headers['content-type'] || '').split(';')[0].trim();
  if (!EXT[mime] || !Buffer.isBuffer(req.body) || req.body.length < 1200) return res.status(400).json({ error: 'صدای نامعتبر' });
  const seconds = Math.min(Math.max(Number(req.headers['x-duration']) || 0, 0), 120);
  const userId = (await currentUser(req))?.id ?? null;
  try {
    if (V.sttDailySeconds > 0 && !(await isAdmin(req)) && (await today(`SELECT COALESCE(sum(seconds),0)::real AS v FROM voice_log WHERE kind='stt' AND at >= date_trunc('day', now())`)) >= V.sttDailySeconds)
      return res.status(429).json({ error: 'سقف روزانه‌ی تشخیص گفتار پر شده است' });
    const fd = new FormData();
    fd.append('file', new Blob([req.body], { type: mime }), `speech.${EXT[mime]}`);
    fd.append('model', V.sttModel);
    fd.append('language', 'fa');
    fd.append('prompt', STT_PROMPT);
    fd.append('response_format', 'json');
    fd.append('temperature', '0');
    const r = await fetch(`${base()}/audio/transcriptions`, { method: 'POST', headers: auth(), body: fd, signal: AbortSignal.timeout(30000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { console.error('[stt]', r.status, j.error?.message || ''); return res.status(502).json({ error: 'تشخیص گفتار ناموفق بود' }); }
    await logVoice('stt', V.sttModel, { seconds: j.usage?.seconds ?? seconds, userId });
    let text = String(j.text || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
    if (JUNK.test(text) || text === STT_PROMPT) text = '';
    res.json({ text });
  } catch (e) {
    console.error('[stt]', e.cause?.code || e.message);
    res.status(503).json({ error: 'اتصال به سرویس گفتار برقرار نشد' });
  }
});
