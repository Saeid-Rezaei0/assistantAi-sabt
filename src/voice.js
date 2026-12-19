// گفتار: تبدیل گفتار به متن (STT، با فهرست نام متقاضیان برای تشخیص درست نام‌ها) و خواندن پاسخ (TTS)
// صدای پیش‌فرض رایگان و با لهجه‌ی بومی فارسی است (مثل پروژه‌ی نمونه): دلارا/فرید در مرورگر Edge، وگرنه Piper روی سرور.
// صداهای OpenAI پولی‌اند و فقط اگر مدیر انتخاب کند. صدای هر جمله کش می‌شود.
import crypto from 'node:crypto';
import express from 'express';
import { config } from './config.js';
import { q } from './db.js';
import { currentUser } from './auth.js';
import { piperAvailable, piperSynthesize, piperVoices } from './piper.js';
import { caseNames } from './cases/store.js';

const V = config.voice;
// فقط صداهای فارسیِ بومی (صداهای OpenAI حذف شدند: لهجه‌ی خارجی، «رأی» و «هشدار» را غلط می‌خواندند)
export const azureOn = () => !!V.azureKey;
// صداهای Piper همه رایگان، روی خود سرور و آموزش‌دیده روی گفتار فارسی‌زبانان‌اند
const PIPER_LABELS = { amir: 'امیر (مرد، رایگان)', gyro: 'ژیرو (مرد، رایگان)', ganji: 'گنجی (مرد، رایگان)', ganji_adabi: 'گنجی ادبی (مرد، لحن رسمی، رایگان)' };
export const VOICES = ['auto', 'azure-dilara', 'azure-farid', ...Object.keys(PIPER_LABELS).map(k => 'piper-' + k), 'browser'];
export const VOICE_LABELS = {
  auto: 'خودکار: دلارا (صدای انسانی مایکروسافت)، در صورت نبود: امیر',
  'azure-dilara': 'دلارا (زن، صدای انسانی مایکروسافت)',
  'azure-farid': 'فرید (مرد، صدای انسانی مایکروسافت)',
  ...Object.fromEntries(Object.entries(PIPER_LABELS).map(([k, v]) => ['piper-' + k, v])),
  browser: 'صدای مرورگر (رایگان)',
};
// صداهایی که واقعاً نصب‌اند (برای فهرست انتخاب)
export const installedVoices = () => { const pv = piperAvailable() ? piperVoices() : new Map(); return VOICES.filter(v => !v.startsWith('piper-') || pv.has(v.slice(6))).filter(v => !v.startsWith('azure') || azureOn()); };
const isServerVoice = v => v.startsWith('azure-') || v.startsWith('piper-');
export const voiceApiOn = () => V.engine === 'api' && (!!config.ai.apiKey || !!V.baseUrl);
// صدای پیش‌فرض همه‌ی کاربران را مدیر تعیین می‌کند (در جدول meta ذخیره می‌شود؛ «browser» یعنی صدای رایگان مرورگر)
let defVoice = null;
export async function getDefaultVoice() {
  if (defVoice) return defVoice;
  const v = (await q("SELECT value FROM meta WHERE key='tts_voice'").catch(() => ({ rows: [] }))).rows[0]?.value;
  return (defVoice = VOICES.includes(v) && (!v.startsWith('azure') || azureOn()) ? v : 'auto');
}
export async function setDefaultVoice(v) {
  if (!VOICES.includes(v)) throw new Error("صدای نامعتبر");
  await q("INSERT INTO meta(key, value) VALUES ('tts_voice', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value", [v]);
  defVoice = v;
}
const base = () => V.baseUrl || config.ai.baseUrl;
const auth = () => (config.ai.apiKey ? { Authorization: `Bearer ${config.ai.apiKey}` } : {});

// واژه‌های تخصصی برای دقت بیشتر تشخیص گفتار
// نام متقاضیان در راهنما می‌آید تا «سونیا میر» به‌جای «سونامی/سنیامیل» نوشته شود
const STT_BASE = 'گفتگو به فارسی درباره‌ی ثبت اسناد و پرونده‌های قانون تعیین تکلیف: قانون، آیین‌نامه، ماده، تبصره، پرونده، پرونده‌ها، اقدامات، متقاضی، کارشناس، کارشناسی، قرار کارشناسی، صورتجلسه، استعلام، هیأت، رأی هیأت، ابلاغ رأی، تأیید پرونده، اعتراض، کد ملی، تاریخ، تعداد.';
let sttPrompt = '';
const STT_PROMPT_OF = () => sttPrompt || (sttPrompt = STT_BASE + ' نام متقاضیان: ' + (() => { try { return caseNames().join('، '); } catch { return ''; } })() + '.');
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

// اعداد و تاریخ‌ها به صورت واژه‌ی فارسی (مدل صدا رقم‌ها را گاهی انگلیسی یا اشتباه می‌خواند)
const ONES = ['', 'یک', 'دو', 'سه', 'چهار', 'پنج', 'شش', 'هفت', 'هشت', 'نه', 'ده', 'یازده', 'دوازده', 'سیزده', 'چهارده', 'پانزده', 'شانزده', 'هفده', 'هجده', 'نوزده'];
const TENS = ['', '', 'بیست', 'سی', 'چهل', 'پنجاه', 'شصت', 'هفتاد', 'هشتاد', 'نود'];
const HUNDS = ['', 'صد', 'دویست', 'سیصد', 'چهارصد', 'پانصد', 'ششصد', 'هفتصد', 'هشتصد', 'نهصد'];
const SCALES = ['', 'هزار', 'میلیون', 'میلیارد', 'هزار میلیارد'];
function under1000(n) {
  const out = [];
  if (n >= 100) { out.push(HUNDS[Math.floor(n / 100)]); n %= 100; }
  if (n >= 20) { out.push(TENS[Math.floor(n / 10)]); n %= 10; }
  if (n) out.push(ONES[n]);
  return out.join(' و ');
}
export function faWords(n) {
  n = Math.floor(Number(n));
  if (!Number.isFinite(n)) return '';
  if (n === 0) return 'صفر';
  const parts = [];
  for (let i = 0; n > 0 && i < SCALES.length; i++, n = Math.floor(n / 1000)) {
    const c = n % 1000;
    if (c) parts.unshift(i === 1 && c === 1 ? 'هزار' : [under1000(c), SCALES[i]].filter(Boolean).join(' '));
  }
  return parts.join(' و ');
}
const MONTHS_FA = ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'];
const ORDINAL = n => { const w = faWords(n); return n === 1 ? 'یکم' : w.endsWith('سه') ? w.slice(0, -2) + 'سوم' : w.endsWith('ی') ? w + '‌ام' : w + 'م'; };
// تلفظ درست واژه‌هایی که بدون همزه/اعراب نوشته شده‌اند (در داده‌ها «رای هیات» آمده و «رای» rɑj خوانده می‌شد)
const FA = '\u0600-\u06FF';
const LEXICON = [
  [new RegExp(`(^|[^${FA}])رای(?=$|[^${FA}])`, 'g'), '$1رأی'],
  [new RegExp(`(^|[^${FA}])هیات`, 'g'), '$1هیأت'],
  [/تایید/g, 'تأیید'],
  [/صورت ?جلسه/g, 'صورت جلسه'],
  [new RegExp(`(^|[^${FA}])اسناد(?=$|[^${FA}])`, 'g'), '$1اِسناد'],
];
export const pronounce = text => LEXICON.reduce((t, [re, to]) => t.replace(re, to), String(text || ''));

export function sayNumbers(text) {
  return String(text || '')
    .replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
    .replace(/(?<!\d)(1[34]\d\d)[/\-.](\d{1,2})[/\-.](\d{1,2})(?!\d)/g, (m, y, mo, d) => +mo >= 1 && +mo <= 12 ? `${ORDINAL(+d)} ${MONTHS_FA[mo - 1]} ${faWords(+y)}` : m)
    .replace(/(\d)[٬,](?=\d{3}(?!\d))/g, '$1')
    .replace(/\d{7,}/g, m => m.split('').map(d => (d === '0' ? 'صفر' : ONES[+d])).join(' '))   // شماره‌ها رقم‌به‌رقم
    .replace(/(\d+)[.٫](\d+)/g, (m, a, b) => `${faWords(+a)} ممیز ${faWords(+b)}`)
    .replace(/\d+/g, m => faWords(+m))
    .replace(/[٪%]/g, ' درصد')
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
voiceRouter.use((req, res, next) => voiceApiOn() || (req.path === '/tts' && (piperAvailable() || azureOn())) ? next() : res.status(503).json({ error: 'گفتار API خاموش است' }));

// ---------- متن به گفتار ----------
// GET تا عنصر <audio> صدا را همان‌طور که می‌رسد پخش کند (شروع پخش حدود ۱ ثانیه، نه پس از تولید کامل)
voiceRouter.get('/tts', async (req, res) => {
  const text = pronounce(sayNumbers(speakable(req.query.t))).slice(0, 900);
  if (!text) return res.status(400).json({ error: 'متن خالی است' });
  const userId = (await currentUser(req))?.id ?? null;
  let voice = isServerVoice(String(req.query.v || '')) ? req.query.v : await getDefaultVoice();
  if (!installedVoices().includes(voice) || !isServerVoice(voice)) voice = azureOn() ? 'azure-dilara' : 'piper-amir';
  try { await sendVoice(res, text, voice, userId); }
  catch (e) {
    console.error('[tts]', voice, e.cause?.code || e.message);
    // دلارا در دسترس نبود ← امیر (رایگان، روی سرور)
    if (voice !== 'piper-amir' && !res.headersSent) { try { return await sendVoice(res, text, 'piper-amir', userId); } catch {} }
    if (!res.headersSent) res.status(503).json({ error: 'تولید صدا ناموفق بود' });
  }
});

async function sendVoice(res, text, voice, userId) {
  const hash = crypto.createHash('sha1').update(['v2', voice, text].join('|')).digest('hex');
  const hit = (await q('UPDATE tts_cache SET hits = hits + 1 WHERE hash=$1 RETURNING audio, mime', [hash])).rows[0];
  if (hit) {
    await logVoice('tts', voice, { chars: text.length, cached: true, userId });
    return res.set({ 'Content-Type': hit.mime, 'Cache-Control': 'private, max-age=86400', 'X-Cache': 'hit' }).send(hit.audio);
  }
  const [audio, mime] = voice.startsWith('piper-') ? [await piperSynthesize(text, voice.slice(6)), 'audio/wav'] : [await azureSynthesize(text, voice), 'audio/mpeg'];
  await logVoice('tts', voice, { chars: text.length, userId });
  res.set({ 'Content-Type': mime, 'Cache-Control': 'private, max-age=86400', 'X-Cache': 'miss' }).send(audio);
  await q('INSERT INTO tts_cache(hash, audio, mime) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [hash, audio, mime]).catch(() => {});
}

// صدای عصبی فارسی مایکروسافت (همان دلارا/فرید مرورگر Edge) از سرویس رسمی Azure Speech
const xml = t => t.replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));
async function azureSynthesize(text, voice) {
  const name = voice === 'azure-farid' ? 'fa-IR-FaridNeural' : 'fa-IR-DilaraNeural';
  const ssml = `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="fa-IR"><voice name="${name}"><prosody rate="-4%">${xml(text)}</prosody></voice></speak>`;
  const r = await fetch(`https://${V.azureRegion}.tts.speech.microsoft.com/cognitiveservices/v1`, {
    method: 'POST', body: ssml, signal: AbortSignal.timeout(20000),
    headers: { 'Ocp-Apim-Subscription-Key': V.azureKey, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'audio-24khz-48kbitrate-mono-mp3', 'User-Agent': 'sabt-assistant' },
  });
  if (!r.ok) throw new Error('azure tts ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 500) throw new Error('azure tts empty');
  return buf;
}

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
    fd.append('prompt', STT_PROMPT_OF());
    fd.append('response_format', 'json');
    fd.append('temperature', '0');
    const r = await fetch(`${base()}/audio/transcriptions`, { method: 'POST', headers: auth(), body: fd, signal: AbortSignal.timeout(30000) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { console.error('[stt]', r.status, j.error?.message || ''); return res.status(502).json({ error: 'تشخیص گفتار ناموفق بود' }); }
    await logVoice('stt', V.sttModel, { seconds: j.usage?.seconds ?? seconds, userId });
    let text = String(j.text || '').replace(/ي/g, 'ی').replace(/ك/g, 'ک').replace(/\s+/g, ' ').trim();
    if (JUNK.test(text) || text === STT_PROMPT_OF() || STT_PROMPT_OF().includes(text) && text.length > 40) text = '';
    res.json({ text });
  } catch (e) {
    console.error('[stt]', e.cause?.code || e.message);
    res.status(503).json({ error: 'اتصال به سرویس گفتار برقرار نشد' });
  }
});
