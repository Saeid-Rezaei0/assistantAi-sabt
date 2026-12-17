// نمودارهای SVG سبک و بدون وابستگی (راست‌به‌چپ). مشخصات: میله‌ی حداکثر ۲۴px با سر گرد ۴px، خط ۲px،
// نشانگر ≥۸px با حلقه‌ی سفید ۲px، خطوط شبکه‌ی مویی، راهنمای رنگ برای ≥۲ سری، راهنمای ابزار (tooltip) روی هر نشانه.
const NS = 'http://www.w3.org/2000/svg';
export const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'];
export const fa = s => String(s ?? '').replace(/[0-9]/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);

// مختصات نمودارها با منطق چپ‌به‌راست نوشته شده‌اند (start = چپ، end = راست)؛ چون صفحه RTL است، در SVG معنای
// start/end برعکس می‌شود. اینجا یک‌جا برگردانده می‌شود تا متن فارسی هم درست شکل بگیرد و هم درست بنشیند.
const FLIP = { start: 'end', end: 'start' };
export function s(tag, attrs = {}, ...kids) {
  if (tag === 'text' && FLIP[attrs['text-anchor']]) attrs = { ...attrs, 'text-anchor': FLIP[attrs['text-anchor']] };
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  for (const k of kids.flat()) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(String(k)));
  return e;
}
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

// ---------- تاریخ شمسی (الگوریتم استاندارد تبدیل) ----------
export function toJalali(ts) {
  const d = new Date(ts); let gy = d.getUTCFullYear(); const gm = d.getUTCMonth() + 1, gd = d.getUTCDate();
  const gdm = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  let jy = gy <= 1600 ? 0 : 979; gy -= gy <= 1600 ? 621 : 1600;
  const gy2 = gm > 2 ? gy + 1 : gy;
  let days = 365 * gy + Math.floor((gy2 + 3) / 4) - Math.floor((gy2 + 99) / 100) + Math.floor((gy2 + 399) / 400) - 80 + gd + gdm[gm - 1];
  jy += 33 * Math.floor(days / 12053); days %= 12053;
  jy += 4 * Math.floor(days / 1461); days %= 1461;
  if (days > 365) { jy += Math.floor((days - 1) / 365); days = (days - 1) % 365; }
  const jm = days < 186 ? 1 + Math.floor(days / 31) : 7 + Math.floor((days - 186) / 30);
  const jd = 1 + (days < 186 ? days % 31 : (days - 186) % 30);
  return [jy, jm, jd];
}
const p2 = n => String(n).padStart(2, '0');
export const jDate = ts => { const [y, m, d] = toJalali(ts); return fa(`${y}/${p2(m)}/${p2(d)}`); };
export const jMonth = ts => { const [y, m] = toJalali(ts); return fa(`${y}/${p2(m)}`); };

// ---------- راهنمای ابزار ----------
const tip = () => document.getElementById('tip');
export function showTip(ev, html) {
  const t = tip(); t.replaceChildren(...(Array.isArray(html) ? html : [html]).map(x => typeof x === 'string' ? h('div', null, x) : x));
  t.classList.add('on');
  const r = t.getBoundingClientRect();
  let x = (ev.clientX ?? 0) - r.width - 14, y = (ev.clientY ?? 0) + 14;
  if (x < 8) x = (ev.clientX ?? 0) + 14;
  if (y + r.height > innerHeight - 8) y = (ev.clientY ?? 0) - r.height - 14;
  t.style.left = x + 'px'; t.style.top = y + 'px';
}
export const hideTip = () => tip().classList.remove('on');
function bindTip(node, lines, onClick) {
  node.addEventListener('pointermove', e => showTip(e, lines));
  node.addEventListener('pointerleave', hideTip);
  node.addEventListener('focus', e => { const b = node.getBoundingClientRect(); showTip({ clientX: b.left, clientY: b.bottom }, lines); });
  node.addEventListener('blur', hideTip);
  if (onClick) { node.addEventListener('click', onClick); node.setAttribute('tabindex', '0'); node.setAttribute('role', 'button'); node.addEventListener('keydown', e => { if (e.key === 'Enter') onClick(); }); }
}

// مسیر مستطیل با گوشه‌ی گرد فقط در سمت داده (dir: 'left' برای میله‌ی افقی RTL، 'top' برای ستون)
function barPath(x, y, w, hgt, r, dir) {
  r = Math.max(0, Math.min(r, dir === 'left' ? w : hgt, (dir === 'left' ? hgt : w) / 2));
  if (dir === 'left') return `M${x + w},${y}H${x + r}Q${x},${y} ${x},${y + r}V${y + hgt - r}Q${x},${y + hgt} ${x + r},${y + hgt}H${x + w}Z`;
  return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`;
}
// پهنای نمودار به اندازه‌ی کادر پاسخ: در گوشی نمودار کوچک‌نمایی نمی‌شود و نوشته‌ها خوانا می‌مانند
export const chartW = () => { const log = document.querySelector(".log:not([hidden])"); return Math.round(Math.min(680, Math.max(300, (log?.clientWidth || 680) - 72))); };
const niceMax = v => { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const m = v / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p; };

// ---------- میله‌ای افقی (از راست رشد می‌کند) ----------
export function hbar(rows, { label, value, tipLines, unit = '', refLines = [], onClick, color = SERIES[0], colorOf, labelW = 170, ariaLabel = '' } = {}) {
  const W = chartW(), rowH = 28, barH = 14, top = refLines.length ? 22 : 6, axisH = 22;
  labelW = Math.min(labelW, Math.round(W * 0.36));
  const H = top + rows.length * rowH + axisH;
  const x0 = W - labelW - 8, xMin = 46;
  const max = niceMax(Math.max(1, ...rows.map(value), ...refLines.map(r => r.value)));
  const sx = v => x0 - (v / max) * (x0 - xMin);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': ariaLabel });
  // شبکه
  for (let i = 0; i <= 4; i++) {
    const v = max * i / 4, x = sx(v);
    svg.append(s('line', { x1: x, x2: x, y1: top - 4, y2: H - axisH, stroke: i ? 'var(--grid)' : 'var(--axis)', 'stroke-width': 1 }));
    svg.append(s('text', { x, y: H - 6, 'text-anchor': 'middle', class: 'tick' }, fa(Math.round(v))));
  }
  rows.forEach((r, i) => {
    const y = top + i * rowH, v = value(r), x = sx(Math.max(0, v));
    const g = s('g', { class: 'row', style: `--i:${i}` });
    g.append(s('text', { x: W - 2, y: y + rowH / 2 + 4, 'text-anchor': 'end' }, trunc(label(r), Math.round(labelW / 6.4))));
    if (v > 0) g.append(s('path', { class: 'mk hx', d: barPath(x, y + (rowH - barH) / 2, x0 - x, barH, 4, 'left'), fill: colorOf ? colorOf(r) : color }));
    g.append(s('text', { x: x - 5, y: y + rowH / 2 + 4, 'text-anchor': 'end', class: 'val' }, fa(v) + (unit ? ' ' + unit : '')));
    const hit = s('rect', { class: 'hit', x: 0, y, width: W, height: rowH });
    g.append(hit);
    bindTip(hit, tipLines ? tipLines(r) : [`${label(r)}: ${fa(v)} ${unit}`], onClick ? () => onClick(r) : null);
    svg.append(g);
  });
  for (const rl of refLines) {
    const x = sx(rl.value);
    svg.append(s('line', { x1: x, x2: x, y1: top - 6, y2: H - axisH, stroke: rl.color || '#475569', 'stroke-width': 1.5 }));
    svg.append(s('text', { x, y: top - 10, 'text-anchor': 'middle', style: 'font-size:11px;fill:#334155;font-weight:500' }, rl.label));
  }
  const d = h('div', 'chart'); d.append(svg); return d;
}
const trunc = (t, n) => (t = String(t ?? ''), t.length > n ? t.slice(0, n - 1) + '…' : t);

// ---------- ستونی (برای زمان: قدیمی‌تر سمت راست) ----------
export function columns(data, { unit = '', ariaLabel = '' } = {}) {
  const W = chartW(), H = 200, top = 18, bottom = 28, left = 8, right = 34;
  const max = niceMax(Math.max(1, ...data.map(d => d.value)));
  const n = data.length, band = (W - left - right) / Math.max(n, 1), bw = Math.min(24, band * 0.6);
  const sy = v => H - bottom - (v / max) * (H - top - bottom);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': ariaLabel });
  for (let i = 0; i <= 4; i++) {
    const v = max * i / 4, y = sy(v);
    svg.append(s('line', { x1: left, x2: W - right, y1: y, y2: y, stroke: i ? 'var(--grid)' : 'var(--axis)' }));
    svg.append(s('text', { x: W - right + 6, y: y + 4, 'text-anchor': 'start', class: 'tick' }, fa(Math.round(v))));
  }
  data.forEach((d, i) => {
    const cx = W - right - band * (i + 0.5), y = sy(d.value);
    if (d.value > 0) svg.append(s('path', { class: 'mk vy', style: `--i:${i}`, d: barPath(cx - bw / 2, y, bw, H - bottom - y, 4, 'top'), fill: SERIES[0] }));
    svg.append(s('text', { x: cx, y: y - 5, 'text-anchor': 'middle', class: 'val', style: `--i:${i}` }, fa(d.value)));
    if (band >= 44 || i % Math.ceil(44 / band) === 0) svg.append(s('text', { x: cx, y: H - 8, 'text-anchor': 'middle', class: 'tick' }, d.label)); // برچسب‌ها روی هم نیفتند
    const hit = s('rect', { class: 'hit', x: cx - band / 2, y: top, width: band, height: H - top - bottom });
    bindTip(hit, [`${d.label}: ${fa(d.value)} ${unit}`]);
    svg.append(hit);
  });
  const el = h('div', 'chart'); el.append(svg); return el;
}

// ---------- نوار بخش‌بندی‌شده (یک کل، چند جزء) + راهنما ----------
export function segmented(parts, { ariaLabel = '' } = {}) {
  const total = parts.reduce((a, p) => a + p.value, 0) || 1;
  const W = chartW(), H = 28, gap = 2;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': ariaLabel });
  let x = W;
  parts.forEach((p, i) => {
    if (!p.value) return;
    const w = Math.max(2, (p.value / total) * W - gap);
    x -= w;
    const color = p.color || SERIES[i % SERIES.length];
    const rect = s('rect', { class: 'sg', style: `--i:${i}`, x, y: 0, width: w, height: H, rx: 4, fill: color });
    svg.append(rect);
    const pct = Math.round(p.value / total * 100);
    const lbl = fa(p.value);
    if (w > 26) svg.append(s('text', { x: x + w - 8, y: 19, 'text-anchor': 'end', style: `fill:${i === 3 ? '#0b0b0b' : '#fff'};font-size:12px;font-weight:700;direction:rtl` }, lbl));
    bindTip(rect, [`${p.label}: ${fa(p.value)} (${fa(pct)}٪)`]);
    x -= gap;
  });
  const wrap = h('div', 'chart'); wrap.append(svg);
  const lg = h('div', 'legend');
  parts.forEach((p, i) => { if (!p.value) return; const sp = h('span'); const sw = h('i'); sw.style.background = p.color || SERIES[i % SERIES.length]; sp.append(sw, `${p.label}`); lg.append(sp); });
  wrap.append(lg);
  return wrap;
}

// ---------- خط زمانی پرونده (Life Line): محور افقی زمان (راست=قدیمی)، هر اقدام یک سطر ----------
export function lifeline(timeline, { refs = [], bands = [], ariaLabel = '' } = {}) {
  const dated = timeline.filter(t => t.date), undated = timeline.filter(t => !t.date);
  const rows = [...dated, ...undated];
  const W = chartW(), rowH = 30, top = refs.length ? 26 : 12, bottom = 30, labelW = Math.min(150, Math.round(W * 0.36)), left = 28;
  const H = top + rows.length * rowH + bottom;
  const minT = Math.min(...dated.map(t => t.date.ts), ...refs.map(r => r.ts), ...bands.map(b => b.from));
  const maxT = Math.max(...dated.map(t => t.date.ts), ...refs.map(r => r.ts), ...bands.map(b => b.to));
  const span = Math.max(maxT - minT, 86400e3);
  const xR = W - labelW - 14, xL = left + (undated.length ? 46 : 0);
  const sx = ts => xR - ((ts - minT) / span) * (xR - xL);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': ariaLabel });

  // نوارهای مهلت (مثلاً ۲۰ روز کارشناس)
  for (const b of bands) {
    const x1 = sx(b.from), x2 = sx(Math.min(b.to, maxT));
    svg.append(s('rect', { x: Math.min(x1, x2), y: top - 4, width: Math.abs(x1 - x2), height: rows.length * rowH + 4, fill: b.color || '#257de0', opacity: 0.1 }));
    svg.append(s('text', { x: (x1 + x2) / 2, y: H - bottom + 2 + 26, 'text-anchor': 'middle', style: 'font-size:10.5px;fill:#1757ac' }, b.label));
  }
  // شبکه‌ی عمودی و تیک‌های تاریخ
  const ticks = W < 520 ? 2 : 5; // در گوشی تاریخ‌های محور روی هم نیفتند
  for (let i = 0; i <= ticks; i++) {
    const ts = minT + span * i / ticks, x = sx(ts);
    svg.append(s('line', { x1: x, x2: x, y1: top - 4, y2: H - bottom, stroke: 'var(--grid)' }));
    svg.append(s('text', { x, y: H - bottom + 16, 'text-anchor': 'middle', class: 'tick' }, jDate(ts)));
  }
  svg.append(s('line', { x1: xL, x2: xR, y1: H - bottom, y2: H - bottom, stroke: 'var(--axis)' }));
  // برچسب سطرها
  rows.forEach((t, i) => {
    const y = top + i * rowH + rowH / 2;
    svg.append(s('line', { x1: xL, x2: xR, y1: y, y2: y, stroke: '#f1f3f7' }));
    svg.append(s('text', { x: W - 2, y: y + 4, 'text-anchor': 'end', style: 'fill:#334155' }, fa(t.order) + '. ' + trunc(t.short || t.label, Math.round(labelW / 7.2))));
  });
  // خط‌های مرجع (مثلاً سقف ۶ ماه)
  for (const r of refs) {
    const x = sx(r.ts);
    svg.append(s('line', { x1: x, x2: x, y1: top - 8, y2: H - bottom, stroke: r.color || '#dc3c3d', 'stroke-width': 1.5 }));
    svg.append(s('text', { x, y: top - 12, 'text-anchor': 'middle', style: 'font-size:11px;fill:#a61b1b;font-weight:500' }, r.label));
  }
  // خط اتصال به ترتیب زمانی
  const pts = dated.map((t, i) => [sx(t.date.ts), top + i * rowH + rowH / 2]);
  if (pts.length > 1) svg.append(s('path', { class: 'ln', pathLength: 1, d: 'M' + pts.map(p => p.join(',')).join('L'), fill: 'none', stroke: SERIES[0], 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
  // نشانگرها
  rows.forEach((t, i) => {
    const y = top + i * rowH + rowH / 2;
    const x = t.date ? sx(t.date.ts) : left + 8;
    const g = s('g', { class: 'pt', style: `--i:${i}` });
    g.append(s('circle', { cx: x, cy: y, r: 6, fill: t.date ? (t.color || SERIES[0]) : '#fff', stroke: t.date ? '#fff' : '#94a3b8', 'stroke-width': 2 }));
    if (!t.date) g.append(s('text', { x: x + 12, y: y + 4, 'text-anchor': 'start', style: 'font-size:10.5px' }, 'بدون تاریخ'));
    const hit = s('circle', { class: 'hit', cx: x, cy: y, r: 13 });
    g.append(hit);
    bindTip(hit, [h('b', null, t.label), t.date ? `تاریخ: ${jDate(t.date.ts)}${t.date.hh || t.date.mm ? ' ساعت ' + fa(p2(t.date.hh) + ':' + p2(t.date.mm)) : ''}` : 'تاریخ ثبت نشده', t.gapDays != null ? `فاصله از اقدام قبلی: ${fa(t.gapDays)} روز` : '', t.fromApprove != null ? `از تأیید پرونده: ${fa(t.fromApprove)} روز` : ''].filter(Boolean));
    svg.append(g);
  });
  const el = h('div', 'chart'); el.append(svg); return el;
}

// ---------- جدول (نمای جدولی هر نمودار) ----------
export function table(columns, rows, { onRow, fmt = {} } = {}) {
  const wrap = h('div', 'tbl-wrap'); const t = h('table', 'tbl');
  const tr = h('tr'); for (const [, title] of columns) tr.append(h('th', null, title));
  const thead = h('thead'); thead.append(tr); t.append(thead);
  const tb = h('tbody');
  for (const r of rows) {
    const row = h('tr', onRow ? 'clk' : null);
    for (const [k] of columns) {
      const v = r[k];
      row.append(h('td', null, fmt[k] ? fmt[k](v, r) : v == null || v === '' ? '—' : typeof v === 'boolean' ? (v ? 'بله' : 'خیر') : fa(v)));
    }
    if (onRow) { row.tabIndex = 0; row.onclick = () => onRow(r); row.onkeydown = e => { if (e.key === 'Enter') onRow(r); }; }
    tb.append(row);
  }
  t.append(tb); wrap.append(t); return wrap;
}
