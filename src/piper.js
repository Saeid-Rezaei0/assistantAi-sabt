// صدای فارسی رایگان روی خود سرور با Piper (مثل پروژه‌ی نمونه): لهجه‌ی بومی فارسی، بدون هیچ API پولی.
// چند پردازش Piper زنده نگه داشته می‌شوند تا مدل فقط یک‌بار بارگذاری شود (جمله‌ی اول ~۱ ثانیه، بعدی‌ها ~۰٫۳ ثانیه).
// Piper روی ویندوز با مسیرهای دارای حروف فارسی از کار می‌افتد؛ برای همین یک‌بار به پوشه‌ی موقت با مسیر انگلیسی کپی می‌شود.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const abs = p => (path.isAbsolute(p) ? p : path.resolve(ROOT, p));
const exe = process.platform === 'win32' ? 'piper.exe' : 'piper';
// پیش‌فرض: پوشه‌ی tools همین پروژه، وگرنه tools پروژه‌ی نمونه (یک پوشه بالاتر)
const firstExisting = (...ps) => ps.map(abs).find(p => fs.existsSync(p)) || abs(ps[0]);
const SRC_BIN = process.env.PIPER_BIN ? abs(process.env.PIPER_BIN) : firstExisting(`tools/piper/${exe}`, `../tools/piper/${exe}`, `/opt/piper/${exe}`);
const SRC_MODEL = process.env.PIPER_MODEL ? abs(process.env.PIPER_MODEL) : firstExisting('tools/voices/fa_IR-amir-medium.onnx', '../tools/voices/fa_IR-amir-medium.onnx', '/opt/voices/fa_IR-amir-medium.onnx');
const LENGTH_SCALE = String(process.env.PIPER_LENGTH_SCALE || '1.05'); // کمی آرام‌تر از پیش‌فرض: طبیعی‌تر
const MAX_PARALLEL = Math.max(1, Number(process.env.PIPER_PARALLEL || 2));
const TIMEOUT_MS = 20_000, IDLE_MS = 5 * 60_000, MAX_QUEUE = 40;

export const piperAvailable = () => fs.existsSync(SRC_BIN) && fs.existsSync(SRC_MODEL);
// چند صدای فارسی Piper (هر فایل .onnx در پوشه‌ی tools/voices این پروژه یا پروژه‌ی نمونه)
const VOICE_DIRS = [...new Set([path.dirname(SRC_MODEL), abs('tools/voices'), abs('../tools/voices')])].filter(d => fs.existsSync(d));
export function piperVoices() {
  const out = new Map();
  for (const d of VOICE_DIRS) for (const f of fs.readdirSync(d)) {
    const m = f.match(/^fa_IR-(.+)-(medium|high|low|x_low)\.onnx$/);
    if (m && fs.existsSync(path.join(d, f + '.json')) && !out.has(m[1])) out.set(m[1], path.join(d, f));
  }
  return out; // نام صدا ← مسیر مدل
}

// مسیر انگلیسی (فقط یک‌بار کپی؛ اگر فایل‌ها عوض شوند دوباره)
const ascii = p => /^[\x20-\x7e]+$/.test(p);
const DST = path.join(os.tmpdir(), 'sabt-piper');
const same = (a, b) => { try { return fs.statSync(a).size === fs.statSync(b).size; } catch { return false; } };
let binStaged = null;
function stageBin() {
  if (binStaged) return binStaged;
  if (ascii(SRC_BIN)) return (binStaged = SRC_BIN);
  const binDir = path.join(DST, 'piper');
  if (!same(SRC_BIN, path.join(binDir, exe))) fs.cpSync(path.dirname(SRC_BIN), binDir, { recursive: true });
  return (binStaged = path.join(binDir, exe));
}
function stageModel(src) {
  if (ascii(src)) return src;
  const dst = path.join(DST, path.basename(src));
  if (!same(src, dst)) { fs.mkdirSync(DST, { recursive: true }); fs.copyFileSync(src, dst); }
  if (fs.existsSync(src + '.json') && !same(src + '.json', dst + '.json')) fs.copyFileSync(src + '.json', dst + '.json');
  return dst;
}

class Worker {
  constructor() { this.proc = null; this.job = null; this.buf = ''; this.idle = null; this.dir = ''; this.model = ''; }
  get busy() { return !!this.job; }
  // کارگر بی‌کار برای صدای دیگری هم به کار می‌رود: پردازش قبلی بسته و با مدل جدید ساخته می‌شود
  retarget(model) { if (this.model === model) return; const p = this.proc; this.proc = null; this.model = model; try { p?.kill(); } catch {} }
  start() {
    const bin = stageBin(), model = stageModel(this.model);
    const dir = this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piper-'));
    const p = spawn(bin, ['--model', model, '--output_dir', dir, '--json-input', '--length_scale', LENGTH_SCALE],
      { cwd: path.dirname(bin), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.proc = p; this.buf = '';
    p.stdout.on('data', d => { this.buf += d; let i; while ((i = this.buf.indexOf('\n')) >= 0) { const line = this.buf.slice(0, i).trim(); this.buf = this.buf.slice(i + 1); if (line) this.finish(line); } });
    p.stderr.on('data', () => {});
    p.stdin.on('error', () => {});
    p.on('error', e => this.fail(e));
    p.on('close', code => { if (this.proc === p) { this.proc = null; this.fail(new Error('piper exited ' + code)); } fs.rm(dir, { recursive: true, force: true }, () => {}); });
  }
  async finish(file) {
    const job = this.job; if (!job) return;
    this.job = null; clearTimeout(job.timer);
    try {
      const f = path.isAbsolute(file) ? file : path.join(this.dir, path.basename(file));
      const buf = await fs.promises.readFile(f); fs.promises.unlink(f).catch(() => {});
      if (buf.length < 100) throw new Error('piper produced empty audio');
      job.resolve(buf);
    } catch (e) { job.reject(e); }
    clearTimeout(this.idle); this.idle = setTimeout(() => { if (!this.busy) this.proc?.kill(); }, IDLE_MS); this.idle.unref?.();
    pump();
  }
  fail(err) { const job = this.job; this.job = null; if (job) { clearTimeout(job.timer); job.reject(err); } pump(); }
  run(text) {
    return new Promise((resolve, reject) => {
      if (!this.proc) this.start();
      clearTimeout(this.idle);
      const timer = setTimeout(() => this.proc?.kill('SIGKILL'), TIMEOUT_MS);
      this.job = { resolve, reject, timer };
      this.proc.stdin.write(JSON.stringify({ text }) + '\n');
    });
  }
}

const workers = [], queue = [];
function pump() {
  while (queue.length) {
    const job = queue[0];
    let w = workers.find(x => !x.busy && x.model === job.model) || workers.find(x => !x.busy);
    if (!w && workers.length < MAX_PARALLEL) { w = new Worker(); workers.push(w); }
    if (!w) return;
    queue.shift();
    w.retarget(job.model);
    w.run(job.text).then(job.resolve, job.reject);
  }
}

// خروجی: WAV؛ name = نام صدا (amir، gyro، …)؛ بدون آن صدای پیش‌فرض
export function piperSynthesize(text, name = '') {
  if (!piperAvailable()) return Promise.reject(Object.assign(new Error('piper not installed'), { status: 503 }));
  if (queue.length >= MAX_QUEUE) return Promise.reject(Object.assign(new Error('busy'), { status: 503 }));
  const model = (name && piperVoices().get(name)) || SRC_MODEL;
  return new Promise((resolve, reject) => { queue.push({ text, model, resolve, reject }); pump(); });
}

export function stopPiper() { for (const w of workers) { try { w.proc?.kill(); } catch {} } }
process.on('exit', stopPiper);
