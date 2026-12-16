// تاریخ شمسی: تبدیل، اختلاف روز و افزودن ماه (برای مهلت‌های قانونی)
import jalaali from 'jalaali-js';
import { toEnDigits, toFaDigits } from './normalize.js';
import { config } from './config.js';

// «1404/08/04-11:09» یا «1404/8/4» → { jy, jm, jd, hh, mm, ts }
export function parseJalali(s) {
  const t = toEnDigits(String(s ?? '')).trim();
  const m = t.match(/^(1[34]\d\d)[/\-.](\d{1,2})[/\-.](\d{1,2})(?:[\sT\-_]+(\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const [jy, jm, jd, hh = 0, mm = 0] = m.slice(1).map(x => Number(x ?? 0));
  if (jm < 1 || jm > 12 || jd < 1 || jd > 31 || !jalaali.isValidJalaaliDate(jy, jm, jd)) return null;
  const g = jalaali.toGregorian(jy, jm, jd);
  // ساعت به وقت تهران؛ چون فقط اختلاف‌ها مهم است، UTC ساده کافی است
  return { jy, jm, jd, hh, mm, ts: Date.UTC(g.gy, g.gm - 1, g.gd, hh, mm) };
}

export const isDateLike = s => !!parseJalali(s);

const pad = n => String(n).padStart(2, '0');
export const fmtJ = (d, withTime = false) => d ? `${d.jy}/${pad(d.jm)}/${pad(d.jd)}${withTime && (d.hh || d.mm) ? ' ساعت ' + pad(d.hh) + ':' + pad(d.mm) : ''}` : '—';
export const fmtFa = (d, withTime) => toFaDigits(fmtJ(d, withTime));

export function fromTs(ts) {
  const dt = new Date(ts);
  const j = jalaali.toJalaali(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
  return { jy: j.jy, jm: j.jm, jd: j.jd, hh: dt.getUTCHours(), mm: dt.getUTCMinutes(), ts };
}

// امروز (یا تاریخ مرجع از .env برای تست‌پذیری)
export function today() {
  const ref = parseJalali(config.referenceDate);
  if (ref) return ref;
  const now = new Date(Date.now() + 3.5 * 3600e3); // وقت ایران
  const j = jalaali.toJalaali(now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate());
  return { jy: j.jy, jm: j.jm, jd: j.jd, hh: 0, mm: 0, ts: Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) };
}

export const DAY = 86400e3;
// اختلاف روز تقویمی (ساعت نادیده)
export function daysBetween(a, b) {
  if (!a || !b) return null;
  const da = Date.UTC(...gParts(a)), db = Date.UTC(...gParts(b));
  return Math.round((db - da) / DAY);
}
function gParts(d) { const g = jalaali.toGregorian(d.jy, d.jm, d.jd); return [g.gy, g.gm - 1, g.gd]; }

// افزودن n ماه شمسی (روز بیش از طول ماه مقصد به آخر ماه می‌چسبد)
export function addMonths(d, n) {
  let y = d.jy, m = d.jm + n;
  while (m > 12) { m -= 12; y++; }
  while (m < 1) { m += 12; y--; }
  const jd = Math.min(d.jd, jalaali.jalaaliMonthLength(y, m));
  const g = jalaali.toGregorian(y, m, jd);
  return { jy: y, jm: m, jd, hh: d.hh, mm: d.mm, ts: Date.UTC(g.gy, g.gm - 1, g.gd, d.hh, d.mm) };
}

export const monthName = m => ['فروردین', 'اردیبهشت', 'خرداد', 'تیر', 'مرداد', 'شهریور', 'مهر', 'آبان', 'آذر', 'دی', 'بهمن', 'اسفند'][m - 1];
