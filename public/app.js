// رابط کاربری دو دستیار: گفتگوی متنی و صوتی، نمایش گرافیکی پاسخ‌ها
import { fa, hbar, columns, segmented, lifeline, table, SERIES, jDate } from './charts.js?v=4';

const $ = id => document.getElementById(id);
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const store = { get: (k, d) => { try { return localStorage.getItem(k) ?? d; } catch { return d; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch {} } };

const TABS = { law: { log: $('log-law'), prev: '' }, cases: { log: $('log-cases'), prev: '' } };
let tab = 'law';
let meta = null;

// ---------- ارتفاع واقعی صفحه (گوشی: نوار آدرس و صفحه‌کلید) ----------
// body.app دقیقاً به اندازه‌ی بخش دیدنی است تا کادر پرسش همیشه پایین صفحه و در دسترس بماند
function fitHeight() {
  const vv = window.visualViewport;
  const h = Math.round(vv?.height || window.innerHeight);
  document.documentElement.style.setProperty('--app-h', h + 'px');
  // iOS هنگام باز شدن صفحه‌کلید بخش دیدنی را پایین می‌برد؛ صفحه هم‌پای آن جابه‌جا می‌شود تا کادر پرسش درست بالای صفحه‌کلید باشد
  document.documentElement.style.setProperty('--app-top', Math.max(0, Math.round((vv?.offsetTop || 0) - window.scrollY)) + 'px');
}
fitHeight();
addEventListener('resize', fitHeight);
window.visualViewport?.addEventListener('resize', fitHeight);
window.visualViewport?.addEventListener('scroll', fitHeight);
addEventListener('orientationchange', () => setTimeout(fitHeight, 250));

// ---------- زبانه‌ها ----------
function setTab(t) {
  tab = t;
  for (const [k, v] of Object.entries(TABS)) { v.log.hidden = k !== t; $('tab-' + k).setAttribute('aria-selected', String(k === t)); }
  document.body.classList.toggle('t-cases', t === 'cases');
  const narrow = matchMedia('(max-width:620px)').matches;
  $('txt').placeholder = t === 'law' ? (narrow ? 'سؤال درباره‌ی قانون و مقررات…' : 'سؤال درباره‌ی قانون، آیین‌نامه یا مراحل اجرایی…') : (narrow ? 'نام متقاضی یا شماره پرونده…' : 'نام متقاضی، شماره پرونده یا سؤال تحلیلی…');
  store.set('tab', t);
  moveInd();
  if (t === 'cases') loadMiniKpis();
}
document.querySelectorAll('.tab').forEach(b => b.onclick = () => setTab(b.dataset.tab));
// نشانگر لغزنده‌ی زبانه‌ی فعال
function moveInd() {
  const ind = $('tabInd'), cur = document.querySelector('.tab[aria-selected="true"]');
  if (!ind || !cur) return;
  ind.style.width = cur.offsetWidth + 'px'; ind.style.transform = `translateX(${cur.offsetLeft}px)`;
}
addEventListener('resize', moveInd);
document.fonts?.ready.then(moveInd);

// نور ملایم دنبال‌کننده‌ی ماوس روی کارت‌های پیشنهادی
document.addEventListener('pointermove', e => {
  const c = e.target.closest?.('.card'); if (!c) return;
  const r = c.getBoundingClientRect();
  c.style.setProperty('--mx', (e.clientX - r.left) + 'px'); c.style.setProperty('--my', (e.clientY - r.top) + 'px');
}, { passive: true });

// ---------- پیام‌ها ----------
const toBottom = log => { log.scrollTop = log.scrollHeight; };
function addMsg(t, who, { pending = false, wide = false } = {}) {
  const log = TABS[t].log;
  log.querySelector('.empty')?.remove();
  const m = h('div', `msg ${who}${pending ? ' pending' : ''}${wide ? ' wide' : ''}`);
  const av = h('div', 'av', who === 'me' ? '🧑' : '✦');
  const b = h('div', 'b');
  m.append(av, b); log.append(m); toBottom(log);
  return b;
}

// ---------- نمایش تدریجی پاسخ (جلوه‌ی نوشتن) ----------
// متن حرف‌به‌حرف با نشانگر چشمک‌زن نوشته می‌شود؛ نمودار، جدول و کارت‌ها وقتی نوشتن به آن‌ها می‌رسد با جلوه ظاهر می‌شوند.
// صفحه همراه آخرین خطِ نوشته‌شده پایین می‌رود. پاسخ کوتاه زودتر، پاسخ بلند حداکثر ۵ ثانیه.
// لمس یا کلیک روی پاسخ، نمایش را فوراً کامل می‌کند؛ اسکرول دستی کاربر، دنبال کردن را متوقف می‌کند.
// ---------- جلوه‌ها: شمارش اعداد و شروع انیمیشن نمودار ----------
const EN = s => String(s).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
function countUp(el) {
  const m = el.textContent.match(/^([^\d۰-۹]*)([\d۰-۹][\d۰-۹٬,]*)(.*)$/s); // پیشوند، عدد صحیح، پسوند
  if (!m) return;
  const raw = EN(m[2]).replace(/[٬,]/g, ''), end = +raw;
  if (!isFinite(end) || end < 3 || end > 1e9) return;
  const full = el.textContent, t0 = performance.now(), D = 800;
  const tick = now => {
    const p = Math.min(1, (now - t0) / D), e = 1 - Math.pow(1 - p, 3);
    el.textContent = p >= 1 ? full : m[1] + fa(Math.round(end * e).toLocaleString('en')).replace(/,/g, '٬') + m[3];
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
function armFx(el) {
  if (el.matches('svg')) el.classList.add('draw');
  else if (el.matches('.kpi')) { const v = el.querySelector('.v'); if (v) countUp(v); }
}
const ATOM = 'svg,img,canvas,table,.tbl-wrap,.say,.legend,.kpi';
let finishReveal = null;
function reveal(root, maxMs = 6000) {
  finishReveal?.();                                   // نمایش قبلی (اگر هنوز تمام نشده) فوراً کامل شود
  const log = root.closest('.log');
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { if (log) toBottom(log); return; }
  const units = [], boxes = new Set();
  const walk = node => {
    for (const c of [...node.childNodes]) {
      if (c.nodeType === 3) {
        if (c.nodeValue.trim()) units.push({ t: c, full: c.nodeValue, len: c.nodeValue.length, w: c.nodeValue.length });
      } else if (c.nodeType === 1) {
        if (c.matches(ATOM) || !c.textContent.trim()) units.push({ el: c, w: c.matches('svg,table,.tbl-wrap,canvas') ? 60 : 6 });
        else { boxes.add(c); walk(c); }
      }
    }
  };
  walk(root);
  if (!units.length) return;
  for (const u of units) { if (u.t) u.t.nodeValue = ''; else u.el.classList.add('rv-wait'); }
  boxes.forEach(b => b.classList.add('rv-box'));
  root.classList.add('revealing');
  const total = units.reduce((a, u) => a + u.w, 0);
  // پاسخ کوتاه حدود ۳٫۲ ثانیه، پاسخ بلند حداکثر ۶ ثانیه
  const dur = Math.round(Math.min(maxMs, Math.max(3200, 900 + total * 6)));
  root.dataset.rvMs = dur;

  const caret = h('span', 'rv-caret');
  const range = document.createRange();
  // دنبال کردن آخرین خط: نرم (هر فریم بخشی از فاصله)، مگر کاربر خودش اسکرول کرده باشد
  let follow = !!log;
  const stopFollow = () => { follow = false; };
  if (log) { log.style.scrollBehavior = 'auto'; log.addEventListener('wheel', stopFollow, { passive: true }); log.addEventListener('touchmove', stopFollow, { passive: true }); }
  const followTo = node => {
    if (!follow || !node) return;
    let r;
    if (node.nodeType === 3) { range.selectNodeContents(node); r = range.getBoundingClientRect(); } else r = node.getBoundingClientRect();
    const lb = log.getBoundingClientRect().bottom - 24;
    const over = r.bottom - lb;
    if (over > 0) log.scrollTop += Math.max(1, over * 0.2);
  };

  const showParents = n => { for (let p = n.parentElement; p && p !== root; p = p.parentElement) if (p.classList.contains('rv-box')) p.classList.remove('rv-box'); };
  const show = u => {
    if (u.t) { showParents(u.t); u.t.nodeValue = u.full; }
    else { showParents(u.el); u.el.classList.remove('rv-wait'); u.el.classList.add('rv-in'); armFx(u.el); }
  };
  let i = 0, done = 0, raf = 0, last = null;
  const t0 = performance.now();
  const step = now => {
    const p = Math.min(1, (now - t0) / dur);
    const target = total * p;
    while (i < units.length && done + units[i].w <= target) { show(units[i]); last = units[i].t || units[i].el; done += units[i].w; i++; }
    if (i < units.length) {
      const u = units[i];
      if (u.t) {
        showParents(u.t);
        u.t.nodeValue = u.full.slice(0, Math.floor(((target - done) / u.w) * u.len));
        if (caret.previousSibling !== u.t) u.t.after(caret);
        last = u.t;
      } else caret.remove();
      followTo(u.t || u.el);
      raf = requestAnimationFrame(step);
    } else end();
  };
  const end = () => {
    cancelAnimationFrame(raf);
    for (; i < units.length; i++) show(units[i]);
    caret.remove();
    boxes.forEach(b => b.classList.remove('rv-box'));
    root.removeEventListener('pointerdown', end);
    finishReveal = null;
    if (log) {
      log.removeEventListener('wheel', stopFollow); log.removeEventListener('touchmove', stopFollow);
      log.style.scrollBehavior = '';
      if (follow) log.scrollTo({ top: log.scrollHeight, behavior: 'smooth' }); // پایان روی آخرین خط
    }
    setTimeout(() => { root.classList.remove('revealing'); root.querySelectorAll('.rv-in').forEach(e => e.classList.remove('rv-in')); }, 900);
  };
  finishReveal = end;
  root.addEventListener('pointerdown', end, { once: true });
  raf = requestAnimationFrame(step);
}

// ---------- پرسش ----------
let busy = false;
async function ask(question, { t = tab, voice = false } = {}) {
  question = question.trim();
  if (!question) return null;
  const meB = addMsg(t, 'me'); meB.textContent = question;
  const wait = addMsg(t, 'bot', { pending: true });
  wait.innerHTML = '<span class="dots" aria-label="در حال پردازش"><i></i><i></i><i></i></span>';
  setState('در حال پردازش…', 'thinking');
  let r;
  try {
    const res = await fetch('/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ assistant: t, question, prev: TABS[t].prev, subject: TABS[t].subject || '', mode: $('modeSel').value }) });
    if (res.status === 401) { location.href = '/login.html'; return null; }
    r = await res.json();
    if (!res.ok) r = { type: 'error', text: r.error || 'خطا در پردازش', spoken: r.error };
  } catch (e) { r = { type: 'error', text: 'ارتباط با سرور برقرار نشد.', spoken: 'ارتباط با سرور برقرار نشد.' }; }
  TABS[t].prev = question;
  // موضوع گفتگو (نام متقاضی) برای سؤال پیرو: «اولین اقدامش؟»
  if (r?.subject) TABS[t].subject = r.subject; else if (['cases', 'overview'].includes(r?.type)) TABS[t].subject = '';
  const msg = wait.parentElement;
  msg.classList.remove('pending');
  wait.replaceChildren();
  render(r, wait, t);
  // هشدار مصرف (فقط برای مدیر؛ مانع پاسخ نیست)
  if (r.notice) { const n = document.createElement('div'); n.className = 'notice'; n.setAttribute('role', 'status'); n.textContent = '⚠️ ' + r.notice; wait.append(n); }
  addSayBtn(wait, r);
  if (['case', 'cases', 'overview', 'multi', 'rag'].includes(r.type) || (r.type === 'fact' && (r.chart || r.checks || r.items))) msg.classList.add('wide');
  // پاسخ «نوشته» می‌شود و صفحه همراه آخرین خط پایین می‌رود
  reveal(wait);
  setState(voiceOn ? 'بپرسید، گوش می‌دهم…' : 'آماده', voiceOn ? 'listening' : '');
  refreshStats();
  return r;
}

// ---------- نمایش پاسخ ----------
function render(r, el, t) {
  switch (r.type) {
    case 'rag': return renderRag(r, el);
    case 'case': return renderCase(r, el);
    case 'fact': return renderFact(r, el, t);
    case 'multi': return renderMulti(r, el);
    case 'cases': return renderList(r, el);
    case 'overview': return renderOverview(r, el);
    case 'choose': {
      el.append(h('p', 'summary', r.text));
      const o = h('div', 'opts');
      for (const op of r.options) { const b = h('button', 'btn ghost', op.label); b.type = 'button'; b.onclick = () => ask(op.q, { t }); o.append(b); }
      el.append(o); return;
    }
    case 'redirect': {
      // خودکار به دستیار درست می‌رود و همان‌جا جواب می‌گیرد
      el.append(h('p', 'summary muted', (r.target === 'law' ? '↪ پاسخ در «دستیار قوانین و مقررات»' : '↪ پاسخ در «دستیار تحلیل پرونده‌ها»')));
      if (!r._auto) { r._auto = true; setTimeout(() => { if (!voiceOn) { setTab(r.target); ask(r.q, { t: r.target }); } }, 350); }
      return;
    }
    case 'refuse': { const p = h('div', 'refusal', r.text); el.append(p); return; }
    default: el.append(h('p', 'summary', r.text || ''));
  }
}

const METHOD = { semantic: 'معنایی', keyword: 'کلمه‌ای', fuzzy: 'فازی', reference: 'ارجاع مستقیم' };
function refChip(ref, label, methods) {
  const b = h('button', 'ref'); b.type = 'button';
  b.append('📖 ' + (label || ref));
  if (methods?.length) b.append(h('span', 'm', methods.map(m => METHOD[m] || m).join('+')));
  b.onclick = () => openSource(ref);
  return b;
}

function metaBadges(r) {
  const m = h('div', 'meta');
  const route = { cache: ['از حافظه‌ی پاسخ‌ها · بدون مصرف توکن', 'green'], 'semantic-cache': ['از حافظه‌ی معنایی · بدون مصرف توکن', 'green'], lookup: ['متن عین سند · بدون مصرف توکن', 'green'], extractive: ['حالت بدون هوش مصنوعی · متن عین سند', 'amber'], local: ['پاسخ از داده‌ها · بدون مصرف توکن', 'green'], 'plan-cache': ['پاسخ از داده‌ها · فهم سؤال از حافظه · بدون مصرف توکن', 'green'] }[r.route];
  if (route) m.append(h('span', 'badge ' + route[1], route[0]));
  else if (r.usage?.total_tokens) m.append(h('span', 'badge', `${fa(r.usage.total_tokens)} توکن`));
  if (r.route === 'ai' && r.type !== 'rag') m.append(h('span', 'badge', r.modelAnswer ? 'پاسخ هوش مصنوعی از روی داده‌های پرونده' : 'پاسخ از داده‌ها · فهم سؤال با هوش مصنوعی'));
  if (r.grounding && !r.grounding.ok) m.append(h('span', 'badge amber', `⚠ عدد ${r.grounding.ungrounded.map(fa).join('، ')} در منابع یافت نشد؛ با متن ماده تطبیق دهید`));
  if (r.fuzzy) m.append(h('span', 'badge amber', 'نام با تطبیق تقریبی پیدا شد'));
  if (r.ms != null) m.append(h('span', 'badge', `${fa(r.ms)} میلی‌ثانیه`));
  return m;
}

// ---------- دستیار ۱ ----------
function renderRag(r, el) {
  if (r.title) el.append(h('div', 'ans-title', r.title));
  el.append(h('p', 'summary', r.summary));
  if (r.kind === 'article') {
    for (const a of r.articles) { const box = h('div', 'article'); box.append(h('h5', null, a.label), a.text); el.append(box); }
  } else if (r.kind === 'steps' && r.items?.length) {
    const ol = h('ol', 'steps');
    for (const it of r.items) {
      const li = h('li'); li.append(h('b', null, it.title));
      const p = h('p', null, it.detail + ' '); if (it.ref) p.append(refChip(it.ref, it.refLabel)); li.append(p); ol.append(li);
    }
    el.append(ol);
  } else if (r.kind === 'tree' && r.items?.length) {
    const tree = h('div', 'tree'); tree.append(h('div', 'root', r.title || 'دسته‌بندی'));
    const ul = h('ul');
    for (const it of r.items) {
      const li = h('li'); const node = h('div', 'node'); node.append(h('b', null, it.title));
      if (it.detail) node.append(h('p', null, it.detail));
      if (it.ref) node.append(refChip(it.ref, it.refLabel));
      li.append(node);
      if (it.sub?.length) { const sub = h('ul'); for (const sTxt of it.sub) { const sl = h('li'); sl.append(h('div', 'node', sTxt)); sub.append(sl); } li.append(sub); }
      ul.append(li);
    }
    tree.append(ul); el.append(tree);
  } else if (r.items?.length) {
    const g = h('div', 'grid-items');
    for (const it of r.items) { const c = h('div', 'item'); c.append(h('b', null, it.title)); const p = h('p', null, it.detail + ' '); if (it.ref) p.append(refChip(it.ref, it.refLabel)); c.append(p); g.append(c); }
    el.append(g);
  }
  if (r.sources?.length) {
    const sec = h('div', 'section');
    const h4 = h('h4', null, 'منابع بازیابی‌شده '); h4.append(h('small', null, '(روش‌های یافتن هر منبع کنار آن آمده است)'));
    sec.append(h4);
    const row = h('div', 'opts');
    for (const s of r.sources) row.append(refChip(s.ref, s.label, s.methods));
    sec.append(row); el.append(sec);
  }
  el.append(metaBadges(r));
}

// ---------- دستیار ۲: یک پرونده ----------
const STATUS_ICON = { ok: ['✓', 'منطبق'], warn: ['!', 'هشدار'], fail: ['✕', 'مغایرت'], info: ['i', 'توضیح'] };
const STAGE_COLOR = { notified: '#0aac23', decidedPositive: '#0aac23', rejected: '#dc3c3d', decidedNegative: '#dc3c3d', expert: '#fbb315', inquiry: '#fbb315', approved: '#94a3b8', awaiting: '#94a3b8', deficiency: '#f18a59', decided: '#257de0', archived: '#94a3b8' };
const STAGE_FA = { awaiting: 'در انتظار تأیید', deficiency: 'اعلام نقص', approved: 'تأیید شده', expert: 'در مرحله‌ی کارشناسی', inquiry: 'در مرحله‌ی استعلام', decidedPositive: 'رأی مثبت صادر شده', notified: 'رأی صادر و ابلاغ شده', decidedNegative: 'رأی منفی', rejected: 'رد درخواست', decided: 'دارای تصمیم هیأت', archived: 'بایگانی راکد' };

function kpi(label, value, note, hero) { const k = h('div', 'kpi' + (hero ? ' hero' : '')); k.append(h('div', 'l', label), h('div', 'v', value), note ? h('div', 'n', note) : ''); return k; }

function caseBody(c, focus, fieldText) {
  const frag = document.createDocumentFragment();
  const head = h('div', 'case-head');
  const left = h('div'); left.append(h('h3', null, c.name), h('div', 'sub', `پرونده ${fa(c.fileNo)} · تشکیل ${jDate(c.formed?.ts)} · کد ملی ${fa(c.nationalId)} · همراه ${fa(c.phone)}`));
  const st = h('span', 'status', STAGE_FA[c.stage] || c.stage); st.style.setProperty('--st', STAGE_COLOR[c.stage] || '#94a3b8');
  const right = h('div', 'opts'); right.append(st, h('span', 'badge', 'وضعیت: ' + (c.status || '—')));
  head.append(left, right); frag.append(head);
  if (fieldText) frag.append(h('div', 'field-answer', fieldText));

  const d = c.durations;
  const k = h('div', 'kpis');
  k.append(
    kpi('از تأیید تا تصمیم هیأت', d.approveToDecision != null ? fa(d.approveToDecision) + ' روز' : '—', d.approveToDecision == null && d.sinceApprove != null ? `هنوز تصمیمی ندارد · ${fa(d.sinceApprove)} روز از تأیید` : 'سقف: ۶ ماه'),
    kpi('تعداد اقدامات ثبت‌شده', fa(c.timeline.length), d.total != null ? `${fa(d.total)} روز از تشکیل تا آخرین اقدام` : ''),
    kpi('امتیاز انطباق', c.score != null ? fa(c.score) + '٪' : '—', 'منطبق = ۱، هشدار = ۰٫۵'),
    kpi('مغایرت / هشدار', `${fa(c.counts.fail)} / ${fa(c.counts.warn)}`, `${fa(c.counts.ok)} مورد منطبق`),
  );
  frag.append(k);

  const secTimeline = timelineSection(c);

  const secChecks = h('div', 'section');
  const h4c = h('h4', null, 'تطبیق با قانون، آیین‌نامه و مراحل اجرایی'); secChecks.append(h4c);
  const ul = checksList(c.checks);
  secChecks.append(ul);

  const secFlow = h('div', 'section');
  secFlow.append(h('h4', null, 'مقایسه با مسیر استاندارد «مراحل طی پرونده»'));
  const flow = h('div', 'flow');
  const present = new Set(c.timeline.map(t => t.step));
  (meta?.flow || []).forEach((k2, i) => {
    if (i) flow.append(h('span', 'arr', '←'));
    flow.append(h('span', 'fs' + (present.has(k2) ? ' done' : ''), (present.has(k2) ? '✓ ' : '') + (meta.steps[k2]?.short || k2)));
  });
  for (const k2 of present) if (!(meta?.flow || []).includes(k2)) { flow.append(h('span', 'arr', '·')); flow.append(h('span', 'fs extra', '◆ ' + (meta?.steps?.[k2]?.short || k2))); }
  secFlow.append(flow);
  const lg = h('div', 'legend'); lg.append(h('span', null, '✓ انجام‌شده'), h('span', null, '◌ ثبت‌نشده'), h('span', null, '◆ اقدام خارج از مسیر اصلی (رد/رأی منفی/تصمیم/بایگانی)'));
  secFlow.append(lg);

  if (focus === 'compliance') frag.append(secChecks, secTimeline, secFlow);
  else frag.append(secTimeline, secChecks, secFlow);
  return frag;
}
const short = t => meta?.steps?.[t.step]?.short || t.label;
function timelineSection(c) {
  const secTimeline = h('div', 'section');
  if (c.timeline.length) {
    const h4 = h('h4', null, 'خط زمانی پرونده '); h4.append(h('small', null, '(Life Line — روی هر نقطه نگه دارید)'));
    secTimeline.append(h4);
    // خط سقف ۶ ماه فقط وقتی معنا دارد که تصمیمی نگرفته یا از سقف گذشته باشد (وگرنه محور زمان بی‌دلیل کش می‌آید)
    const six = c.marks?.sixMonths && (!c.flags.decided || c.flags.overdue);
    const refs = six ? [{ ts: c.marks.sixMonths.ts, label: 'سقف ۶ ماه' }] : [];
    const bands = c.marks?.expertWindow ? [{ ...c.marks.expertWindow, label: 'مهلت ۲۰ روزه‌ی کارشناس' }] : [];
    const tl = c.timeline.map(t => ({ ...t, short: short(t) }));
    secTimeline.append(lifeline(tl, { refs, bands, ariaLabel: 'خط زمانی اقدامات پرونده' }));
    const gaps = c.timeline.map((t, i) => ({ ...t, from: c.timeline[i - 1] })).filter(t => t.gapDays != null && t.from);
    if (gaps.length > 1) {
      const h5 = h('h4', null, 'فاصله‌ی هر اقدام از اقدام قبلی '); h5.append(h('small', null, '(روز)'));
      const sub = h('div', 'section'); sub.append(h5);
      sub.append(hbar(gaps, { label: g => `${fa(g.order)}. ${short(g)}`, value: g => g.gapDays, unit: 'روز', ariaLabel: 'فاصله‌ی هر اقدام از اقدام قبلی',
        tipLines: g => [`${g.from.label} ← ${g.label}`, `${fa(g.gapDays)} روز`] }));
      secTimeline.append(sub);
    }
  } else secTimeline.append(h('h4', null, 'هنوز اقدامی برای این پرونده ثبت نشده است.'));

  return secTimeline;
}
function checksList(checks) {
  const ul = h('ul', 'checks');
  for (const ch of checks) {
    const li = h('li', 'check ' + ch.status);
    const [ic, lbl] = STATUS_ICON[ch.status];
    const t = h('div', 't'); t.append(ch.title, h('span', 'lbl', lbl));
    li.append(h('span', 'ic', ic), t, h('div', 'd', ch.detail));
    if (ch.cites?.length) { const cs = h('div', 'cites'); for (const ci of ch.cites) cs.append(refChip(ci.ref, ci.label)); li.append(cs); }
    ul.append(li);
  }
  return ul;
}

// ---------- دستیار ۲: پاسخ کوتاه (فقط همان چیزی که پرسیده شده) ----------
function factBody(r, el, t) {
  el.append(h('p', 'summary fact-line', r.text));
  if (r.rows?.length) {
    const ol = h('ol', 'facts');
    for (const x of r.rows) {
      const li = h('li'); li.append(h('span', 'k', x.k), h('span', 'v', x.v)); if (x.n) li.append(h('span', 'n', x.n));
      if (x.q) { li.classList.add('go'); li.tabIndex = 0; li.onclick = () => ask(x.q, { t }); }
      ol.append(li);
    }
    el.append(ol);
  }
  if (r.checks?.length) el.append(checksList(r.checks));
  if (r.chart && r.case?.timeline?.length) el.append(timelineSection(r.case));
}
function renderFact(r, el, t) {
  if (r.items) {
    el.append(h('p', 'summary', r.text));
    for (const it of r.items) { const box = h('div', 'fact-item'); box.append(h('div', 'fact-t', it.title)); factBody({ ...it, text: it.text }, box, t); el.append(box); }
  } else factBody(r, el, t);
  el.append(metaBadges(r));
}


function renderCase(r, el) {
  el.append(caseBody(r.case, r.focus, r.field));
  el.append(metaBadges(r));
}
function renderMulti(r, el) {
  el.append(h('p', 'summary', r.text.split('\n')[0]));
  r.items.forEach((it, i) => {
    const d = h('details', 'casebox'); if (i === 0) d.open = true;
    d.append(h('summary', null, `${it.case.name} — پرونده ${fa(it.case.fileNo)} (${STAGE_FA[it.case.stage]})`));
    d.append(caseBody(it.case, it.focus, it.field));
    el.append(d);
  });
  el.append(metaBadges(r));
}

// ---------- دستیار ۲: فهرست ----------
function renderList(r, el) {
  el.append(h('div', 'ans-title', r.title));
  el.append(h('p', 'summary', r.text));
  if (r.cites?.length) { const o = h('div', 'opts'); o.append(h('span', 'badge', 'مبنا:')); for (const c of r.cites) o.append(refChip(c.ref, c.label)); el.append(o); }
  if (!r.rows.length) { el.append(metaBadges(r)); return; }
  const openCase = row => ask(`پرونده ${row.fileNo}`, { t: 'cases' });
  if (r.metric && r.chart) {
    const unit = 'روز';
    const sec = h('div', 'section');
    const rl = r.limit ? [{ value: r.limit, label: r.kind === 'fast' ? '۱ ماه' : 'مهلت ' + fa(r.limit) + ' روز' }] : [];
    sec.append(hbar(r.rows.slice(0, 25), { label: x => x.name, value: x => x[r.metric] ?? 0, unit: r.metric === 'fails' ? 'مورد' : unit, refLines: rl, onClick: openCase, ariaLabel: r.title,
      tipLines: x => [x.name, `پرونده ${fa(x.fileNo)}`, `${r.columns.find(c => c[0] === r.metric)?.[1]}: ${fa(x[r.metric])}`, 'برای گزارش کامل کلیک کنید'] }));
    el.append(sec);
  }
  const sec2 = h('div', 'section'); sec2.append(h('h4', null, 'جدول پرونده‌ها (برای جزئیات روی سطر بزنید)'));
  sec2.append(table(r.columns, r.rows, { onRow: openCase, fmt: { fileNo: v => fa(v), contradictory: v => v ? 'بله' : 'خیر', score: v => v == null ? '—' : fa(v) + '٪' } }));
  el.append(sec2);
  el.append(metaBadges(r));
}

// ---------- دستیار ۲: نمای کلی ----------
function renderOverview(r, el) {
  const o = r.stats;
  el.append(h('div', 'ans-title', 'نمای کلی پرونده‌ها'));
  el.append(h('p', 'summary', r.text));
  const k = h('div', 'kpis');
  k.append(kpi('کل پرونده‌ها', fa(o.total), `${fa(o.people)} متقاضی`, true), kpi('میانگین تأیید تا تصمیم', fa(o.avgApproveToDecision ?? 0) + ' روز', `میانه ${fa(o.medianApproveToDecision ?? 0)} روز · ${fa(o.decidedCount)} پرونده`),
    kpi('بیش از ۶ ماه', fa(o.overdue), 'بند ۳-۲'), kpi('معطل کارشناسی', fa(o.awaitingExpert), 'بند ۳-۱'));
  el.append(k);
  // نمودارها فقط وقتی خواسته شده («نمودار/داشبورد/توزیع…»)
  if (!r.chart) { el.append(metaBadges(r)); return; }

  const st = Object.entries(o.byStage).sort((a, b) => b[1] - a[1]);
  const parts = st.slice(0, 7).map(([label, value], i) => ({ label, value, color: SERIES[i] }));
  if (st.length > 7) parts.push({ label: 'سایر', value: st.slice(7).reduce((a, x) => a + x[1], 0), color: '#94a3b8' });
  const s1 = h('div', 'section'); s1.append(h('h4', null, 'توزیع پرونده‌ها بر اساس مرحله‌ی فعلی'), segmented(parts, { ariaLabel: 'توزیع مراحل' })); el.append(s1);

  const s2 = h('div', 'section');
  const h4 = h('h4', null, 'فاصله‌ی تأیید تا اولین تصمیم هیأت '); h4.append(h('small', null, '(هر سطر یک پرونده؛ کلیک = گزارش کامل)'));
  s2.append(h4);
  const outcomeFa = { positive: 'رأی مثبت', negative: 'رأی منفی', reject: 'رد درخواست', other: 'تصمیم هیأت' };
  s2.append(hbar(o.durations, { label: x => x.name, value: x => x.days, unit: 'روز', refLines: [{ value: 30, label: '۱ ماه' }, { value: 183, label: '۶ ماه', color: '#dc3c3d' }],
    onClick: x => ask(`پرونده ${x.fileNo}`, { t: 'cases' }), ariaLabel: 'مدت رسیدگی', tipLines: x => [x.name, `${fa(x.days)} روز از تأیید تا تصمیم`, outcomeFa[x.outcome] || ''] }));
  el.append(s2);

  const a = h('div', 'section'); a.append(h('h4', null, 'مغایرت‌های پرتکرار (تعداد پرونده)'));
  const rf = Object.entries(o.ruleFails).sort((x, y) => y[1] - x[1]).map(([label, value]) => ({ label, value }));
  a.append(rf.length ? hbar(rf, { label: x => x.label, value: x => x.value, unit: 'پرونده', labelW: 200, ariaLabel: 'مغایرت‌ها' }) : h('p', null, 'مغایرتی یافت نشد.'));
  const b = h('div', 'section'); b.append(h('h4', null, 'پرونده‌های تشکیل‌شده در هر ماه'));
  b.append(columns(Object.entries(o.formedByMonth).map(([label, value]) => ({ label: fa(label), value })), { unit: 'پرونده', ariaLabel: 'تشکیل ماهانه' }));
  el.append(a, b);

  const s4 = h('div', 'section'); s4.append(h('h4', null, 'فراوانی هر مرحله در پرونده‌ها'));
  s4.append(hbar(Object.entries(o.stepFrequency).map(([label, value]) => ({ label, value })), { label: x => x.label, value: x => x.value, unit: 'پرونده', ariaLabel: 'فراوانی مراحل' }));
  el.append(s4);
  if (r.cites?.length) { const op = h('div', 'opts'); op.append(h('span', 'badge', 'مبنای شاخص‌ها:')); for (const c of r.cites) op.append(refChip(c.ref, c.label)); el.append(op); }
  el.append(metaBadges(r));
}

// ---------- متن کامل منبع ----------
async function openSource(ref) {
  const r = await fetch('/api/source/' + encodeURIComponent(ref)).then(x => x.json()).catch(() => null);
  if (!r || r.error) return;
  const m = h('div', 'modal'); m.setAttribute('role', 'dialog'); m.setAttribute('aria-modal', 'true');
  const box = h('div', 'box'); const head = h('header'); head.append(h('h3', null, r.label));
  const close = h('button', 'iconbtn', '✕'); close.type = 'button'; close.setAttribute('aria-label', 'بستن');
  head.append(close); box.append(head, h('div', 'txt', r.text)); m.append(box); document.body.append(m);
  const done = () => { m.remove(); document.removeEventListener('keydown', esc); };
  const esc = e => { if (e.key === 'Escape') done(); };
  close.onclick = done; m.onclick = e => { if (e.target === m) done(); }; document.addEventListener('keydown', esc); close.focus();
}

// ---------- وضعیت و آمار ----------
const LABEL = { listening: 'گوش می‌دهم…', thinking: 'در حال پردازش…', speaking: 'در حال صحبت…' };
function setState(text, cls = '') {
  $('state').textContent = text;
  $('chipText').textContent = LABEL[cls] || 'آماده';
  document.body.classList.remove('listening', 'thinking', 'speaking');
  if (cls) document.body.classList.add(cls);
}
async function refreshStats() {
  try {
    const s = await fetch('/api/stats').then(r => r.json());
    const cached = s.routes.filter(r => /cache|lookup|local|gate/.test(r.route)).reduce((a, r) => a + r.n, 0);
    const all = s.routes.reduce((a, r) => a + r.n, 0);
    $('statLine').textContent = `امروز: ${fa(s.today.toLocaleString('en'))} توکن مصرف شده · ${fa(cached)} از ${fa(all)} پاسخ بدون فراخوانی مدل`
      + (s.voice && (s.voice.stt_calls || s.voice.tts_calls) ? ` · گفتار: ${fa(Math.round(s.voice.stt_seconds))} ثانیه شنیدن، ${fa(s.voice.tts_chars.toLocaleString('en'))} نویسه خواندن (${fa(s.voice.tts_cached)} از حافظه)` : '')
      + (meta && !meta.ai ? ' · هوش مصنوعی خاموش (کلید API تنظیم نشده)' : '');
  } catch {}
}
async function loadMiniKpis() {
  if ($('miniKpis').dataset.done) return;
  try {
    const o = await fetch('/api/overview').then(r => r.json());
    const k = $('miniKpis'); k.dataset.done = '1';
    for (const [l, v] of [['پرونده', o.total], ['بیش از ۶ ماه', o.overdue], ['معطل کارشناسی', o.awaitingExpert], ['دارای مغایرت', o.withFails]]) { const sp = h('span', null, l); sp.append(h('b', null, fa(v))); k.append(sp); }
  } catch {}
}

// ---------- ورودی متنی ----------
// کادر چندخطی که با متن بزرگ می‌شود؛ Enter ارسال، Shift+Enter خط جدید
const coarse = matchMedia('(pointer:coarse)').matches; // گوشی: پس از ارسال صفحه‌کلید بسته می‌شود تا پاسخ دیده شود
function growTxt() {
  const t = $('txt'); t.style.height = 'auto';
  t.style.height = Math.min(t.scrollHeight, 140) + 'px';
  t.style.overflowY = t.scrollHeight > 140 ? 'auto' : 'hidden';
  $('form').classList.toggle('multi', t.scrollHeight > 52);
}
$('txt').addEventListener('input', growTxt);
const submitTxt = () => { if ($('form').requestSubmit) $('form').requestSubmit(); else $('send').click(); };
$('txt').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); submitTxt(); }
});
// صفحه‌کلیدهای گوشی (به‌ویژه اندروید) برای Enter رویداد keydown درست نمی‌فرستند (key=Unidentified / 229)؛
// دکمه‌ی «ارسال» صفحه‌کلید به‌صورت درج خط جدید می‌رسد → به‌جای خط جدید، پرسش فرستاده می‌شود
$('txt').addEventListener('beforeinput', e => {
  if ((e.inputType === 'insertLineBreak' || e.inputType === 'insertParagraph') && !e.shiftKey) { e.preventDefault(); submitTxt(); }
});
// پشتیبان: اگر مرورگری خط جدید را بی‌اعلام درج کرد، آن را حذف و پرسش را ارسال کن
$('txt').addEventListener('input', e => {
  if (coarse && /\n$/.test($('txt').value) && e.inputType !== 'insertFromPaste') { $('txt').value = $('txt').value.replace(/\n+$/, ''); submitTxt(); }
});
// با باز شدن صفحه‌کلید گوشی، آخرین پیام دیده شود
$('txt').addEventListener('focus', () => setTimeout(() => toBottom(TABS[tab].log), 350));
$('form').onsubmit = async e => {
  e.preventDefault();
  const q = $('txt').value; if (!q.trim() || busy) return;
  $('txt').value = ''; growTxt(); $('send').disabled = true; busy = true;
  if (coarse) $('txt').blur();
  await ask(q);
  busy = false; $('send').disabled = false;
  if (!coarse) $('txt').focus();
};
document.querySelectorAll('.card[data-q]').forEach(c => c.onclick = () => { if (!busy) { busy = true; ask(c.dataset.q).finally(() => busy = false); } });
$('gearBtn').onclick = () => { $('settings').hidden = !$('settings').hidden; refreshStats(); };
$('modeSel').value = store.get('mode', 'hybrid'); $('modeSel').onchange = () => store.set('mode', $('modeSel').value);
$('speakChk').checked = store.get('speak', '1') === '1'; $('speakChk').onchange = () => store.set('speak', $('speakChk').checked ? '1' : '0');
$('logoutBtn').onclick = async () => { await fetch('/api/auth/logout', { method: 'POST' }); location.href = '/login.html'; };

// ======== گفتگوی صوتی زنده ========
// شنیدن: «هوش مصنوعی» (gpt-4o-mini-transcribe؛ میکروفون همیشه باز و تشخیص خودکار پایان جمله) یا تشخیص گفتار رایگان مرورگر
// گفتن: صدای طبیعی API (gpt-4o-mini-tts؛ پخش جریانی و آماده‌سازی جمله‌ی بعد هم‌زمان با پخش) یا صدای مرورگر
// وسط صحبت دستیار حرف بزنید تا ساکت شود و گوش دهد · «صبر کن» · «تکرار کن» · «خداحافظ»
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
let voiceOn = false, phase = 'off';            // off | listening | recording | busy | speaking
let mic = null, vadTimer = null, rec = null, recog = null, lastSpoken = '';
let sayTok = 0, curAudio = null;
const liveMe = $('liveMe'), liveBot = $('liveBot');
// صدای مرورگر فارسی «طبیعی» (دلارا/فرید در Edge): رایگان و با لهجه‌ی بومی
const naturalFa = () => { try { return speechSynthesis.getVoices().find(v => (/^fa(-|$)/i.test(v.lang) || /persian|farsi/i.test(v.name)) && /natural|online/i.test(v.name)) || null; } catch { return null; } };
// دقیقاً مثل پروژه‌ی «دستیار هوشمند آرد» وقتی صدای OpenAI انتخاب شده: همیشه صدای سرور (marin، خانم)؛
// صدای خود مرورگر فقط اگر سرور صدا نداشت یا خطا داد
function ttsEngine() {
  const v = $('voiceSel').value, list = meta?.voice?.voices || [];
  return list.some(o => o.id === v) ? v : (list[0]?.id || 'browser');
}
// شماره‌های بلند (پرونده، کد ملی، تلفن) خوانده نمی‌شوند؛ مثل سرور
const dropLongNumbers = t => t.replace(/\s*\(?\s*(?:(?:به|با)\s+)?(?:شماره‌?ی?|ش\.)?\s*:?\s*[0-9۰-۹]{8,}\s*\)?/g, ' ').replace(/\s+/g, ' ').trim();
const useApiTts = () => ttsEngine() !== 'browser';
const useApiStt = () => !!meta?.voice?.api && $('sttSel').value === 'api';
const rate = () => +$('rateSel').value || 1;
const note = text => { addMsg(tab, 'bot').textContent = text; };

try { speechSynthesis.getVoices(); speechSynthesis.addEventListener?.('voiceschanged', () => {}); } catch {} // فهرست صداهای مرورگر زودتر بارگذاری شود
const voiceAllowed = () => meta?.voice?.allowed !== false;
function initVoiceSettings() {
  const v = meta?.voice;
  if (!voiceAllowed()) { // مدیر اجازه‌ی گفتگوی صوتی نداده: همه‌ی امکانات صوتی پنهان و خاموش
    for (const id of ['micBtn', 'liveBtn']) $(id).hidden = true;
    for (const id of ['speakChk', 'voiceSel', 'sttSel', 'rateSel', 'bargeChk']) { const l = $(id).closest('label'); if (l) l.hidden = true; }
    $('speakChk').checked = false;
    return;
  }
  $('voiceSel').replaceChildren();
  for (const o of v?.voices?.length ? v.voices : [{ id: 'auto', label: 'سخنگو هوش مصنوعی' }]) {
    $('voiceSel').append(new Option(o.label, o.id));
  }
  if (v?.api) $('sttSel').prepend(new Option('هوش مصنوعی (دقیق‌تر)', 'api'));
  const pick = (el, key, def) => { el.value = store.get(key, def); if (!el.value) el.value = def; el.onchange = () => store.set(key, el.value); };
  // صدای دستیار را مدیر برای همه تعیین می‌کند؛ کاربران عادی همان صدا را می‌شنوند و فقط می‌بینند
  const vs = $('voiceSel');
  vs.value = v?.voice || 'auto'; if (!vs.value) vs.value = 'auto';
  if (v?.canPick) {
    vs.title = 'صدای انتخاب‌شده برای همه‌ی کاربران پیش‌فرض می‌شود';
    vs.addEventListener('change', async () => {
      const r = await fetch('/api/admin/voice', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voice: vs.value }) }).catch(() => null);
      if (r?.ok) v.voice = vs.value; else { vs.value = v.voice; return note('ذخیره‌ی صدای پیش‌فرض انجام نشد.'); }
      if (!voiceOn) speak('سلام، من دستیار ثبت اسناد هستم. مهلت اعتراض به رأی هیئت، دو ماه از تاریخ انتشار آگهی است.'); // پیش‌شنود
    });
  } else { vs.disabled = true; vs.title = 'صدای دستیار را مدیر سامانه تعیین کرده است'; }
  $('voiceHint').textContent = v?.canPick ? '(پیش‌فرض همه‌ی کاربران)' : '(تعیین‌شده توسط مدیر)';
  pick($('sttSel'), 'stt', v?.api ? 'api' : 'browser');
  pick($('rateSel'), 'rate', '1');
  $('bargeChk').checked = store.get('barge', '1') === '1';
  $('bargeChk').onchange = () => store.set('barge', $('bargeChk').checked ? '1' : '0');
}

// ---------- گفتن ----------
// جمله‌بندی برای پخش: جمله‌های کوتاه ادغام، جمله‌های بلند در ویرگول شکسته می‌شوند
function sentences(text) {
  const out = [];
  for (const x of text.replace(/[•▪●]/g, ' ').split(/(?<=[.؟?!؛:])\s+|\n+/).map(s => s.trim()).filter(Boolean)) {
    const last = out[out.length - 1];
    if (last && last.length + x.length < 90) { out[out.length - 1] = last + ' ' + x; continue; }
    if (x.length <= 260) { out.push(x); continue; }
    let cur = '';
    for (const p of x.split(/(?<=،)\s*/)) { if (cur && cur.length + p.length > 240) { out.push(cur.trim()); cur = ''; } cur += p + ' '; }
    if (cur.trim()) out.push(cur.trim());
  }
  return out.slice(0, 14);
}
function haltAudio() {
  if (curAudio) { const a = curAudio; curAudio = null; a.pause(); a.removeAttribute('src'); a.load(); a._done?.(false); }
  try { speechSynthesis.cancel(); } catch {}
}
function stopSpeaking() { sayTok++; haltAudio(); }
async function speak(text) {
  text = String(text || '').trim(); // متن همان‌طور به صدا داده می‌شود (اصلاح تلفظ فقط برای صدای سرور و در خود سرور انجام می‌شود)
  if (!text || !voiceAllowed()) return;
  haltAudio();
  const tok = ++sayTok;
  lastSpoken = text;
  const parts = sentences(text);
  if (useApiTts()) await speakApi(parts, tok); else await speakBrowser(parts, tok);
}
function ttsAudio(t) {
  const a = new Audio(`/api/voice/tts?${new URLSearchParams({ t, v: ttsEngine() })}`);
  a.preload = 'auto';
  return a;
}
// خروجی صدا از مسیر AudioContext میکروفون می‌گذرد تا بلندی‌اش را بدانیم و پژواک بلندگو با صدای کاربر اشتباه نشود
function tapOutput(a) {
  if (!mic) return;
  try { const s = mic.ctx.createMediaElementSource(a), an = mic.ctx.createAnalyser(); an.fftSize = 512; s.connect(an); an.connect(mic.ctx.destination); a._an = an; } catch {}
}
async function speakApi(parts, tok) {
  let next = ttsAudio(parts[0]);
  for (let i = 0; i < parts.length; i++) {
    if (tok !== sayTok) return;
    const a = next;
    next = i + 1 < parts.length ? ttsAudio(parts[i + 1]) : null; // جمله‌ی بعد هم‌زمان آماده می‌شود
    a.defaultPlaybackRate = a.playbackRate = rate();
    tapOutput(a);
    curAudio = a;
    if (voiceOn) liveBot.textContent = parts[i];
    const ok = await new Promise(res => { a._done = res; a.onended = () => res(true); a.onerror = () => res(false); a.play().catch(() => res(false)); });
    if (!ok && tok === sayTok) return speakBrowser(parts.slice(i), tok); // سرویس صدا در دسترس نبود → صدای مرورگر
  }
}
function speakBrowser(parts, tok) {
  return new Promise(resolve => {
    if (!('speechSynthesis' in window)) return resolve();
    const faV = speechSynthesis.getVoices().filter(v => /^fa(-|$)/i.test(v.lang) || /persian|farsi/i.test(v.name));
    if (!faV.length) { noVoiceNote(); return resolve(); }
    const voice = naturalFa() || faV.find(v => /dilara|farid/i.test(v.name)) || faV[0];
    parts.reduce((p, c) => p.then(() => new Promise(res => {
      if (tok !== sayTok) return res();
      if (voiceOn) liveBot.textContent = c;
      const u = new SpeechSynthesisUtterance(dropLongNumbers(c)); u.lang = 'fa-IR'; u.voice = voice; u.rate = rate();
      u.onend = u.onerror = () => res(); speechSynthesis.speak(u);
    })), Promise.resolve()).then(resolve);
  });
}
let noVoiceShown = false;
function noVoiceNote() {
  if (noVoiceShown) return; noVoiceShown = true;
  note('🔇 این مرورگر صدای فارسی ندارد و صدای سرور هم فعال نیست؛ پاسخ‌ها فقط نوشته می‌شوند. برای شنیدن صدای دلارا، سایت را در Microsoft Edge باز کنید.');
}

// دکمه‌ی 🔊 زیر هر پاسخ (در حالت متنی هم)
function addSayBtn(el, r) {
  const text = r?.spoken || r?.text;
  if (!text || r.type === 'error') return;
  const b = h('button', 'say', '🔊 شنیدن'); b.type = 'button';
  b.onclick = async () => {
    if (b.classList.contains('on')) { stopSpeaking(); return; }
    b.classList.add('on'); b.textContent = '⏹ توقف';
    await speak(text);
    b.classList.remove('on'); b.textContent = '🔊 شنیدن';
  };
  el.append(b);
}

// ---------- شنیدن: میکروفون و تشخیص فعالیت صوتی ----------
// پایان جمله پس از ۱٫۳ ثانیه سکوت (مکث‌های کوتاه وسط جمله قطعش نمی‌کند)؛ صدای کوتاه‌تر از ۰٫۵ ثانیه (سرفه، پژواک) فرستاده نمی‌شود
const VAD = { tick: 40, endSilence: 1300, minSpeech: 500, maxUtter: 30000, bargeHold: 450 };
let vad = { start: 0, lastVoice: 0, voiced: 0, loud: 0 };
async function openMic() {
  if (mic) return;
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  await ctx.resume().catch(() => {});
  const an = ctx.createAnalyser(); an.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(an);
  mic = { stream, ctx, an, buf: new Float32Array(an.fftSize), floor: 0.008 };
}
function closeMic() {
  clearInterval(vadTimer); vadTimer = null;
  if (mic) { mic.stream.getTracks().forEach(t => t.stop()); mic.ctx.close().catch(() => {}); mic = null; }
  document.body.style.setProperty('--lvl', 0);
}
const rmsOf = (an, buf = new Float32Array(an.fftSize)) => { an.getFloatTimeDomainData(buf); let s = 0; for (const x of buf) s += x * x; return Math.sqrt(s / buf.length); };
function vadLoop() {
  if (!mic) return;
  const rms = rmsOf(mic.an, mic.buf), now = performance.now();
  if (rms < mic.floor * 2.5 && phase !== 'speaking') mic.floor = Math.min(0.04, Math.max(0.002, mic.floor * 0.96 + rms * 0.04)); // کف نویز محیط
  const thr = Math.max(0.014, mic.floor * 3);
  document.body.style.setProperty('--lvl', Math.min(1, rms / 0.12).toFixed(3));
  if (phase === 'listening') { if (useApiStt() && rms > thr) startRecording(now); }
  else if (phase === 'recording' && rec) {
    if (rms > thr) { vad.lastVoice = now; vad.voiced += VAD.tick; }
    if (now - vad.lastVoice > VAD.endSilence || now - vad.start > VAD.maxUtter) stopRecording();
  } else if (phase === 'speaking' && $('bargeChk').checked) {
    const out = curAudio?._an ? rmsOf(curAudio._an) : 0;
    const bthr = Math.max(0.035, mic.floor * 6, out * 0.45);
    vad.loud = rms > bthr ? vad.loud + VAD.tick : 0;
    if (vad.loud >= VAD.bargeHold) bargeIn(now);
  }
}
function startRecording(now) {
  const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(t => window.MediaRecorder?.isTypeSupported?.(t));
  if (!type) { $('sttSel').value = 'browser'; note('⚠️ این مرورگر ضبط صدا ندارد؛ تشخیص گفتار مرورگر به کار می‌رود.'); return resumeListening(true); }
  const chunks = [], r = rec = new MediaRecorder(mic.stream, { mimeType: type, audioBitsPerSecond: 32000 });
  vad = { start: now, lastVoice: now, voiced: VAD.tick, loud: 0 };
  const v = vad;
  r.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  r.onstop = () => onRecorded(new Blob(chunks, { type: type.split(';')[0] }), v);
  phase = 'recording';
  setState('در حال شنیدن…', 'listening');
  liveMe.textContent = '🎙 …';
  r.start();
}
function stopRecording() { phase = 'busy'; const r = rec; rec = null; try { r?.stop(); } catch {} }
async function onRecorded(blob, v) {
  if (!voiceOn) return;
  if (v.voiced < VAD.minSpeech || blob.size < 1500) { liveMe.textContent = ''; return resumeListening(true); } // سرفه یا صدای کوتاه
  setState('در حال تبدیل گفتار به متن…', 'thinking');
  liveMe.textContent = '…';
  let text = '';
  try {
    const r = await fetch('/api/voice/stt', { method: 'POST', headers: { 'Content-Type': blob.type, 'X-Duration': ((performance.now() - v.start) / 1000).toFixed(1) }, body: blob });
    if (r.status === 401) { location.href = '/login.html'; return; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'تشخیص گفتار ناموفق بود');
    text = j.text || '';
  } catch (e) { note('⚠️ ' + e.message); }
  if (!voiceOn) return;
  if (!text) { liveMe.textContent = ''; return resumeListening(true); }
  await handleSaid(text);
}

// تشخیص گفتار مرورگر (رایگان؛ در Chrome/Edge به اینترنت نیاز دارد)
function browserListen() {
  if (!voiceOn || recog || phase !== 'listening') return;
  const r = recog = new SR(); r.lang = 'fa-IR'; r.interimResults = true; r.continuous = false;
  let text = '', done = false, timer = null;
  const finish = () => {
    if (done) return; done = true; clearTimeout(timer); recog = null;
    try { r.onend = null; r.abort(); } catch {}
    const said = text.trim();
    if (!voiceOn || phase !== 'listening') return;
    if (!said) { setTimeout(browserListen, 120); return; }
    handleSaid(said);
  };
  r.onresult = e => {
    const last = e.results[e.results.length - 1]; text = last[0].transcript;
    liveMe.textContent = text;
    clearTimeout(timer);
    if (last.isFinal) return finish();
    timer = setTimeout(finish, text.trim().split(/\s+/).length <= 1 ? 2200 : 1500);
  };
  r.onerror = e => {
    if (e.error === 'no-speech' || e.error === 'aborted') return;
    done = true; recog = null;
    if (e.error === 'network' && meta?.voice?.api) { // سرویس گفتار مرورگر در دسترس نیست → API
      $('sttSel').value = 'api'; store.set('stt', 'api');
      note('ℹ️ تشخیص گفتار مرورگر در دسترس نبود؛ از این پس تشخیص گفتار هوش مصنوعی به کار می‌رود.');
      return resumeListening(true);
    }
    const msgs = { 'not-allowed': 'اجازه‌ی میکروفون داده نشده است.', 'audio-capture': 'میکروفون در دسترس نیست.', network: 'تشخیص گفتار مرورگر به اینترنت نیاز دارد.', 'language-not-supported': 'تشخیص گفتار فارسی در این مرورگر پشتیبانی نمی‌شود.' };
    note('⚠️ ' + (msgs[e.error] || 'خطای تشخیص گفتار: ' + e.error));
    stopVoice();
  };
  r.onend = finish;
  try { r.start(); } catch { recog = null; }
}

// ---------- چرخه‌ی گفتگو ----------
const CMD = {
  end: /^(خداحافظ|خدانگهدار|بسه|کافیه|کافی است|تمام|پایان|پایان گفتگو|تمومش کن)$/,
  stop: /^(صبر کن|ساکت|ساکت شو|بس کن|وایسا|یه لحظه)$/,
  repeat: /^(تکرار کن|دوباره بگو|یه بار دیگه بگو|یک بار دیگر بگو|تکرار)$/,
};
async function handleSaid(said) {
  phase = 'busy';
  liveMe.textContent = said;
  const s = said.replace(/[.!؟?،,]/g, '').replace(/\s+/g, ' ').trim();
  if (CMD.end.test(s)) { stopVoice(); return; }
  if (CMD.stop.test(s)) { stopSpeaking(); liveBot.textContent = 'بفرمایید، گوش می‌دهم.'; return resumeListening(true); }
  if (CMD.repeat.test(s)) { if (lastSpoken) await say(lastSpoken); return resumeListening(true); }
  busy = true;
  liveBot.textContent = '…';
  let r = await ask(said, { voice: true });
  if (r?.type === 'redirect' && voiceOn) { setTab(r.target); r = await ask(r.q, { t: r.target, voice: true }); } // در گفتگوی صوتی خودکار به دستیار درست می‌رود
  busy = false;
  if (!voiceOn) return;
  const text = r?.spoken || r?.text || '';
  if (text && $('speakChk').checked) await say(text); else liveBot.textContent = text;
  resumeListening(true);
}
async function say(text) {
  phase = 'speaking'; vad.loud = 0;
  setState('در حال صحبت…', 'speaking');
  await speak(text);
}
function bargeIn(now) {
  stopSpeaking();
  liveBot.textContent = 'بفرمایید…';
  if (useApiStt()) startRecording(now);
  else { phase = 'listening'; setState('بپرسید، گوش می‌دهم…', 'listening'); browserListen(); }
}
// پس از پاسخ یا صدای نامفهوم به حالت گوش دادن برمی‌گردد (اگر قطع صحبت، ضبط را شروع نکرده باشد)
function resumeListening(force = false) {
  if (!voiceOn || phase === 'recording' || (phase === 'listening' && !force)) return;
  phase = 'listening';
  setState('بپرسید، گوش می‌دهم…', 'listening');
  if (!useApiStt()) browserListen();
}

async function startVoice() {
  if (!window.isSecureContext) { note('⚠️ میکروفون فقط روی آدرس امن (HTTPS یا localhost) کار می‌کند.'); return; }
  if (!useApiStt() && !SR) {
    if (meta?.voice?.api) $('sttSel').value = 'api';
    else { note('⚠️ این مرورگر تشخیص گفتار ندارد؛ از Chrome یا Edge استفاده کنید.'); return; }
  }
  try { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.speak(u); } catch {} // باز کردن قفل صدا با کلیک کاربر
  try { await openMic(); }
  catch (e) { note(e.name === 'NotAllowedError' ? '⚠️ اجازه‌ی میکروفون داده نشده است.' : '⚠️ میکروفون در دسترس نیست.'); return; }
  voiceOn = true;
  $('liveBtn').classList.add('on');
  $('live').hidden = false;
  liveMe.textContent = '';
  liveBot.textContent = 'سلام؛ بفرمایید، گوش می‌دهم.';
  vadTimer = setInterval(vadLoop, VAD.tick);
  phase = 'busy';
  resumeListening();
}
function stopVoice() {
  voiceOn = false; phase = 'off'; busy = false;
  stopSpeaking();
  try { if (recog) { recog.onend = null; recog.abort(); } } catch {}
  recog = null;
  try { if (rec) { rec.onstop = null; rec.stop(); } } catch {}
  rec = null;
  closeMic();
  $('liveBtn').classList.remove('on');
  $('live').hidden = true;
  setState('گفتگوی صوتی متوقف شد');
}
const toggleVoice = () => { if (dict) finishDictation(false); return voiceOn ? stopVoice() : startVoice(); };
$('liveBtn').onclick = toggleVoice;

// ======== ضبط و ارسال (مثل ChatGPT): میکروفون ← ضبط با موج زنده ← ✓ ← متن ← ارسال ========
let dict = null;
const fmtT = s => fa(`${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`);
function recUI(on, state = '') {
  $('form').classList.toggle('recording', on);
  $('recBar').hidden = !on;
  $('recBar').dataset.state = state;
  $('micBtn').classList.toggle('on', on && state === 'rec');
}
async function startDictation() {
  if (dict || busy) return;
  if (voiceOn) stopVoice();
  stopSpeaking();
  if (!window.isSecureContext) return note('⚠️ میکروفون فقط روی آدرس امن (HTTPS یا localhost) کار می‌کند.');
  const type = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4'].find(t => window.MediaRecorder?.isTypeSupported?.(t));
  const api = !!meta?.voice?.api && !!type && $('sttSel').value !== 'browser';
  if (!api && !SR) return note('⚠️ این مرورگر ضبط صدا ندارد؛ از Chrome یا Edge استفاده کنید.');
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } }); }
  catch (e) { return note(e.name === 'NotAllowedError' ? '⚠️ اجازه‌ی میکروفون داده نشده است.' : '⚠️ میکروفون در دسترس نیست.'); }
  const ctx = new (window.AudioContext || window.webkitAudioContext)(); await ctx.resume().catch(() => {});
  const an = ctx.createAnalyser(); an.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(an);
  const d = dict = { stream, ctx, an, buf: new Float32Array(an.fftSize), t0: performance.now(), last: performance.now(), voiced: 0, levels: [], floor: 0.008, api, type, chunks: [], said: '' };
  if (api) {
    d.r = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32000 });
    d.r.ondataavailable = e => { if (e.data.size) d.chunks.push(e.data); };
    d.r.start(250);
  } else { // بدون API: تشخیص گفتار مرورگر هم‌زمان با ضبط
    const r = d.sr = new SR(); r.lang = 'fa-IR'; r.interimResults = true; r.continuous = true;
    // فقط نتیجه‌های نهایی + آخرین نتیجه‌ی موقت؛ نتیجه‌ای که تکرار قبلی است (باگ کروم اندروید) حذف می‌شود
    r.onresult = e => {
      const out = [];
      for (const x of e.results) { const tx = x[0].transcript.trim(); if (!tx) continue; const last = out[out.length - 1]; if (last && tx.startsWith(last)) out[out.length - 1] = tx; else if (!last || !last.startsWith(tx)) out.push(tx); }
      d.said = out.join(' ');
    };
    r.onerror = e => { if (e.error !== 'no-speech' && e.error !== 'aborted') { note('⚠️ تشخیص گفتار مرورگر در دسترس نیست.'); finishDictation(false); } };
    try { r.start(); } catch {}
  }
  d.limit = setTimeout(() => finishDictation(true), 60000); // سقف یک دقیقه
  recUI(true, 'rec');
  setState('در حال ضبط… برای تبدیل به متن ✓ یا دوباره میکروفون را بزنید', 'listening');
  drawWave(d);
}
function drawWave(d) {
  if (dict !== d) return;
  const c = $('recWave'), w = c.clientWidth, hgt = c.clientHeight, dpr = devicePixelRatio || 1;
  if (c.width !== Math.round(w * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(hgt * dpr); }
  const now = performance.now(), rms = rmsOf(d.an, d.buf);
  if (rms < d.floor * 2.5) d.floor = Math.min(0.04, Math.max(0.002, d.floor * 0.96 + rms * 0.04));
  if (rms > Math.max(0.014, d.floor * 3)) d.voiced += now - d.last;
  if (now - (d.tick || 0) > 70) { d.tick = now; d.levels.push(Math.min(1, rms / 0.09)); }
  d.last = now;
  $('recTime').textContent = fmtT((now - d.t0) / 1000);
  const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, hgt);
  const step = 5, n = Math.floor(w / step), lv = d.levels.slice(-n), col = getComputedStyle(c).color;
  g.fillStyle = col;
  for (let i = 0; i < n; i++) {
    const v = lv[lv.length - n + i] ?? 0, bh = Math.max(2, v * (hgt - 4));
    g.globalAlpha = lv.length - n + i < 0 ? 0.25 : 0.95;
    const x = i * step; g.beginPath(); g.roundRect ? g.roundRect(x, (hgt - bh) / 2, 3, bh, 1.5) : g.rect(x, (hgt - bh) / 2, 3, bh); g.fill();
  }
  d.raf = requestAnimationFrame(() => drawWave(d));
}
async function finishDictation(send) {
  const d = dict; if (!d) return; dict = null;
  clearTimeout(d.limit); cancelAnimationFrame(d.raf);
  const secs = (performance.now() - d.t0) / 1000;
  let blob = null;
  if (d.r) blob = await new Promise(res => { d.r.onstop = () => res(new Blob(d.chunks, { type: d.type.split(';')[0] })); try { d.r.stop(); } catch { res(null); } });
  if (d.sr) { await new Promise(res => { d.sr.onend = res; try { d.sr.stop(); } catch { res(); } setTimeout(res, 1200); }); }
  d.stream.getTracks().forEach(t => t.stop()); d.ctx.close().catch(() => {});
  if (!send) { recUI(false); setState('ضبط لغو شد'); return; }
  if (d.voiced < 250 && !d.said) { recUI(false); setState('صدایی شنیده نشد؛ دوباره امتحان کنید'); return; }
  let text = d.said.trim();
  if (d.api) {
    recUI(true, 'busy'); setState('در حال تبدیل گفتار به متن…', 'thinking');
    try {
      const r = await fetch('/api/voice/stt', { method: 'POST', headers: { 'Content-Type': blob.type, 'X-Duration': secs.toFixed(1) }, body: blob });
      if (r.status === 401) { location.href = '/login.html'; return; }
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'تشخیص گفتار ناموفق بود');
      text = (j.text || '').trim();
    } catch (e) { recUI(false); note('⚠️ ' + e.message); setState('آماده'); return; }
  }
  recUI(false);
  if (!text) { setState('گفتار قابل تشخیص نبود؛ دوباره امتحان کنید'); return; }
  // مثل ChatGPT: متن در کادر نوشته می‌شود؛ کاربر ویرایش و ارسال می‌کند
  const tx = $('txt');
  tx.value = (tx.value.trim() ? tx.value.trim() + ' ' : '') + text;
  growTxt(); tx.focus(); tx.setSelectionRange(tx.value.length, tx.value.length);
  setState('متن آماده است؛ برای ارسال ↵ یا دکمه‌ی ارسال را بزنید');
}
$('micBtn').onclick = () => dict ? finishDictation(true) : startDictation();
$('recOk').onclick = () => finishDictation(true);
$('recCancel').onclick = () => finishDictation(false);
document.addEventListener('keydown', e => { if (!dict) return; if (e.key === 'Escape') { e.preventDefault(); finishDictation(false); } else if (e.key === 'Enter') { e.preventDefault(); finishDictation(true); } });
$('liveEnd').onclick = stopVoice;
document.querySelectorAll('.orb').forEach(o => o.onclick = toggleVoice);
document.addEventListener('keydown', e => { if (e.key === 'Escape' && voiceOn && !document.querySelector('.modal')) stopVoice(); });

// ---------- شروع ----------
(async () => {
  try {
    const res = await fetch('/api/meta');
    if (res.status === 401) { location.href = '/login.html'; return; }
    meta = await res.json();
    $('logoutBtn').hidden = !meta.user;
    $('adminLink').hidden = meta.user?.role !== 'admin';
    if (meta.user) $('logoutBtn').title = `خروج (${meta.user.name || meta.user.phone})`;
    if (!meta.ai) $('state').textContent = 'هوش مصنوعی خاموش است (کلید API تنظیم نشده)؛ جستجو و تحلیل پرونده‌ها فعال است.';
  } catch {}
  initVoiceSettings();
  // پیوند مستقیم: ?tab=cases&q=سونیا میر
  const u = new URLSearchParams(location.search);
  const t0 = u.get('tab') || store.get('tab', 'law');
  setTab(t0 === 'cases' ? 'cases' : 'law');
  refreshStats();
  if (u.get('q')) ask(u.get('q').slice(0, 300));
})();
