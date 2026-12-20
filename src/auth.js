// احراز هویت: ورود با «شماره همراه + رمز عبوری که مدیر هنگام ساخت کاربر تعیین کرده»؛
// در حالت LOGIN_MODE=secure پس از آن کد یک‌بارمصرف پیامکی (فراز اس‌ام‌اس) هم لازم است.
// نشست‌ها سمت سرور (جدول sessions) نگه داشته می‌شوند و با غیرفعال‌سازی/تغییر رمز/خروج باطل می‌شوند.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import express from 'express';
import { q } from './db.js';
import { config } from './config.js';
import { toEnDigits } from './normalize.js';

const scrypt = promisify(crypto.scrypt);
const COOKIE = 'sabt_sid';
const TICKET_TTL = 5 * 60e3, OTP_TTL = 2 * 60e3, OTP_COOLDOWN = 60e3, MAX_TRIES = 5;
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const rand = (n = 32) => crypto.randomBytes(n).toString('base64url');
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const audit = (ev, d = {}) => console.log(`[auth] ${ev}`, JSON.stringify(d));

// ---------- شماره همراه و کد ملی ----------
export function normPhone(s) {
  let d = toEnDigits(s).replace(/\D/g, '');
  if (d.startsWith('0098')) d = d.slice(4); else if (d.startsWith('98') && d.length === 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith('9')) d = '0' + d;
  return /^09\d{9}$/.test(d) ? d : null;
}
export function normNationalId(s) {
  let d = toEnDigits(s).replace(/\D/g, '');
  if (d.length >= 8 && d.length < 10) d = d.padStart(10, '0');   // صفرهای ابتدای کد ملی گاهی جا می‌افتد
  if (!/^\d{10}$/.test(d) || /^(\d)\1{9}$/.test(d)) return null;
  if (!config.auth.nidChecksum) return d;   // رقم کنترل فقط با NATIONAL_ID_CHECKSUM=on بررسی می‌شود
  const sum = [...d.slice(0, 9)].reduce((a, c, i) => a + Number(c) * (10 - i), 0) % 11;
  const check = Number(d[9]);
  return (sum < 2 ? check === sum : check === 11 - sum) ? d : null;
}

// ---------- رمز (scrypt با نمک تصادفی) ----------
export async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(String(pw).normalize('NFKC'), salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64url')}$${key.toString('base64url')}`;
}
async function verifyPassword(pw, stored) {
  const [alg, salt, hash] = String(stored || '').split('$');
  if (alg !== 'scrypt' || !salt || !hash) { await scrypt('x', 'pad-timing', 64); return false; }
  const key = await scrypt(String(pw).normalize('NFKC'), Buffer.from(salt, 'base64url'), 64, { N: 16384, r: 8, p: 1 });
  return safeEq(key.toString('base64url'), hash);
}
export const passwordProblem = pw => (String(pw).length < 6 ? 'رمز باید حداقل ۶ نویسه باشد' : String(pw).length > 128 ? 'رمز بیش از حد بلند است' : null);

// ---------- محدودیت تلاش ناموفق (به ازای IP) ----------
const fails = new Map();
function blocked(ip) { const f = fails.get(ip); return f && f.until > Date.now() ? Math.ceil((f.until - Date.now()) / 60e3) : 0; }
function recordFail(ip, why) {
  const now = Date.now(), f = fails.get(ip) || { list: [], until: 0 };
  f.list = f.list.filter(t => now - t < 15 * 60e3); f.list.push(now);
  if (f.list.length >= 10) { f.until = now + 15 * 60e3; f.list = []; audit('ip_blocked', { ip, why }); }
  fails.set(ip, f);
}
setInterval(() => { const now = Date.now(); for (const [k, v] of fails) if (v.until < now && !v.list.length) fails.delete(k); for (const [k, v] of tickets) if (v.exp < now) tickets.delete(k); }, 10 * 60e3).unref();

// ---------- نشست ----------
async function createSession(res, req, user, via) {
  const token = rand(32);
  const ttl = config.auth.sessionHours * 3600e3;
  await q('INSERT INTO sessions(token_hash, user_id, expires_at, ip, via) VALUES ($1,$2,$3,$4,$5)', [sha(token), user.id, new Date(Date.now() + ttl), req.ip, via]);
  await q('UPDATE users SET last_login_at = now() WHERE id=$1', [user.id]);
  await q(`DELETE FROM sessions WHERE expires_at < now()`);
  res.set('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(ttl / 1000)}${req.secure ? '; Secure' : ''}`);
}
const tokenOf = req => (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(COOKIE + '='))?.slice(COOKIE.length + 1);
export async function currentUser(req) {
  if (req._user !== undefined) return req._user;
  const t = tokenOf(req);
  if (!t) return (req._user = null);
  const r = await q(`SELECT u.id, u.name, u.phone, u.role, u.voice_allowed FROM sessions s JOIN users u ON u.id = s.user_id
                     WHERE s.token_hash = $1 AND s.expires_at > now() AND u.active`, [sha(t)]);
  return (req._user = r.rows[0] || null);
}
// گفتگوی صوتی: مدیر همیشه؛ کاربر عادی فقط اگر مدیر اجازه داده باشد (بدون سامانه‌ی ورود، همه)
export const canVoice = u => !config.auth.enabled || u?.role === 'admin' || !!u?.voice_allowed;
export const revokeSessions =userId => q('DELETE FROM sessions WHERE user_id=$1', [userId]);

// ---------- پیامک (فراز اس‌ام‌اس، الگوی OTP) ----------
let smsDay = '', smsCount = 0;
async function sendOtpSms(phone, code) {
  const day = new Date().toISOString().slice(0, 10);
  if (smsDay !== day) { smsDay = day; smsCount = 0; }
  if (++smsCount > config.auth.smsDailyLimit) throw new Error('سقف روزانه‌ی پیامک پر شده است');
  if (config.auth.smsDev) { console.log(`[DEV] کد ورود ${phone}: ${code}`); return; }
  const { apiKey, pattern, line, url } = config.auth.faraz;
  if (!apiKey || !pattern || !line) throw new Error('تنظیمات پیامک (FARAZ_*) در .env کامل نیست');
  const r = await fetch(url, {
    method: 'POST', signal: AbortSignal.timeout(20000),
    headers: { 'Api-Key': apiKey, Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: pattern, attributes: { code }, recipient: phone, line_number: String(line).replace(/\D/g, ''), number_format: 'english' }),
  });
  const text = await r.text();
  let j = {}; try { j = JSON.parse(text); } catch {}
  if (r.ok && j.status === 'success') return;
  audit('sms_failed', { status: r.status, body: text.trimStart().startsWith('<') ? '(html)' : text.slice(0, 200) });
  throw new Error('ارسال پیامک ناموفق بود');
}

// ---------- مدیر اولیه از .env ----------
export async function seedAdmin() {
  const a = config.auth.admin;
  if (!a.phone && !a.nationalId) return;
  const phone = normPhone(a.phone), nid = normNationalId(a.nationalId);
  if (!phone || !nid) { console.warn('[auth] ADMIN_PHONE یا ADMIN_NATIONAL_ID در .env نامعتبر است (شماره ۰۹xxxxxxxxx و کد ملی ۱۰ رقمی معتبر)'); return; }
  const ex = (await q('SELECT id, password_hash FROM users WHERE phone=$1 OR national_id=$2', [phone, nid])).rows[0];
  const pwHash = a.password && !passwordProblem(a.password) ? await hashPassword(a.password) : null;
  if (!pwHash) console.warn('[auth] ADMIN_PASSWORD در .env خالی یا کوتاه‌تر از ۶ نویسه است؛ مدیر بدون رمز نمی‌تواند وارد شود.');
  if (!ex) {
    await q(`INSERT INTO users(name, phone, national_id, role, password_hash) VALUES ($1,$2,$3,'admin',$4)`, [a.name || 'مدیر سیستم', phone, nid, pwHash]);
    audit('admin_seeded', { phone: phone.slice(0, 4) + '…' });
  } else {
    // نقش مدیر و فعال بودن تضمین می‌شود؛ رمز ورود مدیر همیشه همان ADMIN_PASSWORD در .env است
    const same = pwHash && ex.password_hash && await verifyPassword(a.password, ex.password_hash);
    await q(`UPDATE users SET role='admin', active=true, phone=$2, national_id=$3, password_hash=$4 WHERE id=$1`, [ex.id, phone, nid, same || !pwHash ? ex.password_hash : pwHash]);
    if (pwHash && !same) audit('admin_password_synced', { uid: ex.id });
  }
}
export async function hasUsers() { return (await q('SELECT 1 FROM users LIMIT 1')).rowCount > 0; }

// ---------- مسیرهای ورود ----------
export const authRouter = express.Router();
const tickets = new Map(); // ticket -> { userId, phone, hasPassword, exp, tries, otp: { hash, exp, tries }, sentAt }
const GENERIC = 'شماره همراه یا رمز عبور نادرست است، یا حساب فعال نیست.';

authRouter.use((req, res, next) => {
  const m = blocked(req.ip);
  if (m) return res.status(429).json({ error: `تلاش‌های ناموفق زیاد بود؛ ${toFa(m)} دقیقه‌ی دیگر دوباره امتحان کنید.` });
  next();
});
const toFa = n => String(n).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);

// گام ۱: شماره همراه + رمز عبوری که مدیر هنگام ساخت کاربر تعیین کرده
authRouter.post('/start', async (req, res) => {
  const phone = normPhone(req.body?.phone || ''), password = String(req.body?.password || '').slice(0, 200);
  if (!phone) return res.status(400).json({ error: 'شماره همراه را به شکل ۰۹xxxxxxxxx وارد کنید.' });
  if (!password) return res.status(400).json({ error: 'رمز عبور را وارد کنید.' });
  const u = (await q('SELECT id, name, role, phone, password_hash, active FROM users WHERE phone=$1', [phone])).rows[0];
  if (u?.active && !u.password_hash) return res.status(400).json({ error: 'برای این حساب هنوز رمز عبور تعریف نشده است؛ از مدیر سامانه بخواهید رمز تعیین کند.' });
  const ok = await verifyPassword(password, u?.password_hash); // بدون هش هم زمان صرف می‌شود (یکسان‌بودن زمان پاسخ)
  if (!u || !u.active || !ok) { recordFail(req.ip, 'start'); audit('start_failed', { ip: req.ip }); return res.status(401).json({ error: GENERIC }); }
  // ورود مستقیم (LOGIN_MODE=direct): شماره + رمز کافی است
  if (config.auth.mode === 'direct') {
    await createSession(res, req, u, 'direct');
    audit('login_ok', { uid: u.id, via: 'direct', ip: req.ip });
    return res.json({ ok: true, direct: true, name: u.name, role: u.role });
  }
  const ticket = rand(24);
  tickets.set(ticket, { userId: u.id, phone, hasPassword: !!u.password_hash, exp: Date.now() + TICKET_TTL, tries: 0, otp: null, sentAt: 0 });
  // حالت secure: رمز درست بود؛ گام دوم فقط کد پیامکی است
  res.json({ ok: true, ticket, methods: ['otp'], phoneMasked: phone.slice(0, 4) + '•••' + phone.slice(-4) });
});

const getTicket = (req, res) => {
  const t = tickets.get(String(req.body?.ticket || ''));
  if (!t || t.exp < Date.now()) { res.status(410).json({ error: 'زمان ورود تمام شد؛ دوباره شماره و کد ملی را وارد کنید.', restart: true }); return null; }
  return t;
};

// گام ۲-الف: ارسال کد پیامکی
authRouter.post('/otp', async (req, res) => {
  const t = getTicket(req, res); if (!t) return;
  const wait = OTP_COOLDOWN - (Date.now() - t.sentAt);
  if (wait > 0) return res.status(429).json({ error: 'کمی صبر کنید و دوباره درخواست کد بدهید.', retryAfter: Math.ceil(wait / 1000) });
  const code = String(crypto.randomInt(10000, 100000));
  t.otp = { hash: sha(`${t.phone}:${code}`), exp: Date.now() + OTP_TTL, tries: 0 };
  t.sentAt = Date.now(); t.exp = Math.max(t.exp, Date.now() + TICKET_TTL);
  try { await sendOtpSms(t.phone, code); }
  catch (e) { t.otp = null; t.sentAt = 0; audit('otp_error', { err: e.message }); return res.status(502).json({ error: e.message }); }
  audit('otp_sent', { uid: t.userId });
  res.json({ ok: true, ttl: OTP_TTL / 1000, cooldown: OTP_COOLDOWN / 1000, dev: config.auth.smsDev || undefined });
});

async function finish(req, res, ticketKey, t, via) {
  tickets.delete(ticketKey);
  const u = (await q('SELECT id, name, role, active FROM users WHERE id=$1', [t.userId])).rows[0];
  if (!u?.active) return res.status(401).json({ error: GENERIC });
  await createSession(res, req, u, via);
  audit('login_ok', { uid: u.id, via, ip: req.ip });
  res.json({ ok: true, role: u.role, name: u.name });
}

// گام ۲-ب: تأیید کد
authRouter.post('/verify', async (req, res) => {
  const t = getTicket(req, res); if (!t) return;
  const code = toEnDigits(req.body?.code || '').replace(/\D/g, '');
  if (!t.otp || t.otp.exp < Date.now()) return res.status(400).json({ error: 'کد منقضی شده است؛ کد جدید بگیرید.' });
  if (++t.otp.tries > MAX_TRIES) { t.otp = null; recordFail(req.ip, 'otp'); return res.status(429).json({ error: 'تلاش بیش از حد؛ کد جدید بگیرید.' }); }
  if (!safeEq(t.otp.hash, sha(`${t.phone}:${code}`))) { recordFail(req.ip, 'otp'); return res.status(400).json({ error: 'کد وارد شده درست نیست.' }); }
  await finish(req, res, String(req.body.ticket), t, 'otp');
});

// گام ۲-ج: ورود با رمزی که مدیر گذاشته
authRouter.post('/password', async (req, res) => {
  const t = getTicket(req, res); if (!t) return;
  if (++t.tries > MAX_TRIES) { tickets.delete(String(req.body.ticket)); recordFail(req.ip, 'password'); return res.status(429).json({ error: 'تلاش بیش از حد؛ از ابتدا وارد شوید.', restart: true }); }
  const u = (await q('SELECT password_hash FROM users WHERE id=$1', [t.userId])).rows[0];
  if (!u?.password_hash) return res.status(400).json({ error: 'برای این حساب رمزی تعریف نشده است؛ با کد پیامکی وارد شوید.' });
  if (!(await verifyPassword(req.body?.password || '', u.password_hash))) { recordFail(req.ip, 'password'); audit('password_failed', { uid: t.userId, ip: req.ip }); return res.status(400).json({ error: 'رمز نادرست است.' }); }
  await finish(req, res, String(req.body.ticket), t, 'password');
});

authRouter.post('/logout', async (req, res) => {
  const tk = tokenOf(req);
  if (tk) await q('DELETE FROM sessions WHERE token_hash=$1', [sha(tk)]);
  res.set('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0`);
  res.json({ ok: true });
});

authRouter.get('/status', async (req, res) => res.json({ ready: await hasUsers(), mode: config.auth.mode, sms: config.auth.smsDev ? 'dev' : (config.auth.faraz.apiKey ? 'on' : 'off') }));

// ---------- مدیریت کاربران (فقط مدیر) ----------
export const adminRouter = express.Router();
adminRouter.use(async (req, res, next) => {
  const u = await currentUser(req);
  if (!u) return res.status(401).json({ error: 'ورود لازم است' });
  if (u.role !== 'admin') return res.status(403).json({ error: 'دسترسی ندارید' });
  next();
});

const pub = u => ({ id: u.id, name: u.name, phone: u.phone, nationalId: u.national_id, role: u.role, active: u.active, voiceAllowed: u.role === 'admin' || !!u.voice_allowed, hasPassword: !!u.password_hash, createdAt: u.created_at, lastLoginAt: u.last_login_at, sessions: Number(u.sessions || 0) });

adminRouter.get('/users', async (req, res) => {
  const s = String(req.query.q || '').trim();
  const like = '%' + toEnDigits(s) + '%';
  const r = await q(`SELECT u.*, (SELECT count(*) FROM sessions x WHERE x.user_id=u.id AND x.expires_at > now()) AS sessions FROM users u
                     WHERE $1 = '' OR u.name ILIKE $2 OR u.phone LIKE $2 OR u.national_id LIKE $2 ORDER BY u.role, u.id`, [s, like]);
  res.json({ users: r.rows.map(pub) });
});

async function validate(body, id = null) {
  const out = {};
  if (body.name !== undefined) out.name = String(body.name).trim().slice(0, 80);
  if (body.phone !== undefined || !id) { out.phone = normPhone(body.phone || ''); if (!out.phone) return { error: 'شماره همراه نامعتبر است (۰۹xxxxxxxxx).' }; }
  if (body.nationalId !== undefined || !id) { out.national_id = normNationalId(body.nationalId || ''); if (!out.national_id) return { error: 'کد ملی نامعتبر است.' }; }
  if (body.role !== undefined) { if (!['admin', 'user'].includes(body.role)) return { error: 'نقش نامعتبر است.' }; out.role = body.role; }
  if (body.active !== undefined) out.active = !!body.active;
  if (body.voiceAllowed !== undefined) out.voice_allowed = !!body.voiceAllowed;
  if (!id && !body.password) return { error: 'رمز عبور برای کاربر جدید الزامی است (ورود با شماره همراه و همین رمز است).' };
  if (body.password) { const p = passwordProblem(body.password); if (p) return { error: p }; out.password_hash = await hashPassword(body.password); }
  if (body.clearPassword) out.password_hash = null;
  for (const [col, label] of [['phone', 'شماره همراه'], ['national_id', 'کد ملی']]) {
    if (out[col] && (await q(`SELECT 1 FROM users WHERE ${col}=$1 AND id <> $2`, [out[col], id || 0])).rowCount) return { error: `این ${label} قبلاً برای کاربر دیگری ثبت شده است.` };
  }
  return { out };
}

adminRouter.post('/users', async (req, res) => {
  const { out, error } = await validate(req.body || {});
  if (error) return res.status(400).json({ error });
  const cols = Object.keys(out);
  const r = await q(`INSERT INTO users(${cols.join(',')}) VALUES (${cols.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`, cols.map(c => out[c]));
  audit('user_created', { by: (await currentUser(req)).id, uid: r.rows[0].id });
  res.json({ user: pub(r.rows[0]) });
});

adminRouter.put('/users/:id', async (req, res) => {
  const id = Number(req.params.id), me = await currentUser(req);
  const u = (await q('SELECT * FROM users WHERE id=$1', [id])).rows[0];
  if (!u) return res.status(404).json({ error: 'کاربر پیدا نشد' });
  const { out, error } = await validate(req.body || {}, id);
  if (error) return res.status(400).json({ error });
  if (id === me.id && (out.role === 'user' || out.active === false)) return res.status(400).json({ error: 'نمی‌توانید حساب مدیریتی خودتان را غیرفعال یا عادی کنید.' });
  if (u.role === 'admin' && (out.role === 'user' || out.active === false) && (await q(`SELECT count(*)::int n FROM users WHERE role='admin' AND active`)).rows[0].n <= 1) return res.status(400).json({ error: 'آخرین مدیر فعال سیستم را نمی‌توان عادی یا غیرفعال کرد.' });
  const cols = Object.keys(out);
  if (cols.length) await q(`UPDATE users SET ${cols.map((c, i) => `${c}=$${i + 2}`).join(',')} WHERE id=$1`, [id, ...cols.map(c => out[c])]);
  // تغییر شماره، رمز، نقش یا غیرفعال‌سازی → نشست‌های قبلی باطل می‌شوند (به‌جز نشست خود مدیر هنگام ویرایش خودش)
  if (out.active === false || (out.phone && out.phone !== u.phone) || 'password_hash' in out || (out.role && out.role !== u.role)) {
    if (id !== me.id) await revokeSessions(id);
  }
  audit('user_updated', { by: me.id, uid: id, fields: cols });
  res.json({ user: pub((await q('SELECT * FROM users WHERE id=$1', [id])).rows[0]) });
});

adminRouter.delete('/users/:id', async (req, res) => {
  const id = Number(req.params.id), me = await currentUser(req);
  if (id === me.id) return res.status(400).json({ error: 'نمی‌توانید حساب خودتان را حذف کنید.' });
  const u = (await q('SELECT role FROM users WHERE id=$1', [id])).rows[0];
  if (!u) return res.status(404).json({ error: 'کاربر پیدا نشد' });
  if (u.role === 'admin' && (await q(`SELECT count(*)::int n FROM users WHERE role='admin' AND active`)).rows[0].n <= 1) return res.status(400).json({ error: 'آخرین مدیر را نمی‌توان حذف کرد.' });
  await q('DELETE FROM users WHERE id=$1', [id]);
  audit('user_deleted', { by: me.id, uid: id });
  res.json({ ok: true });
});

adminRouter.post('/users/:id/logout', async (req, res) => { await revokeSessions(Number(req.params.id)); res.json({ ok: true }); });

// آزمایش پیامک برای مدیر (کد نمونه به شماره‌ی خود مدیر)
adminRouter.post('/sms-test', async (req, res) => {
  const me = await currentUser(req);
  try { await sendOtpSms(me.phone, '12345'); res.json({ ok: true, message: config.auth.smsDev ? 'حالت آزمایشی: کد در لاگ سرور چاپ شد.' : 'پیامک آزمایشی ارسال شد.' }); }
  catch (e) { res.status(502).json({ error: e.message }); }
});
