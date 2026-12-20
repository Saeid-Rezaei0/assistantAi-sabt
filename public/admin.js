// مدیریت کاربران: افزودن، ویرایش، تعیین/حذف رمز، فعال/غیرفعال، حذف، خروج اجباری
const $ = id => document.getElementById(id);
const fa = s => String(s ?? '').replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
const en = s => String(s).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
let users = [], editing = null;
// فهرست کاربران پیش از اتصال رویدادها بارگذاری می‌شود تا خطای احتمالی در آن بخش جدول را خالی نگذارد
queueMicrotask(() => load());

async function api(method, url, body) {
  const r = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) { location.href = '/login.html'; throw new Error('ورود لازم است'); }
  if (r.status === 403) { location.href = '/'; throw new Error('دسترسی ندارید'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'خطا');
  return j;
}
const when = t => t ? fa(new Intl.DateTimeFormat('fa-IR-u-nu-latn', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(t))) : '—';

async function load() {
  try {
    const j = await api('GET', '/api/admin/users?q=' + encodeURIComponent(en($('search').value.trim())));
    users = j.users; render(); $('err').textContent = '';
  } catch (e) { $('err').textContent = e.message; }
}

function render() {
  $('count').textContent = `(${fa(users.length)})`;
  const tb = $('rows'); tb.replaceChildren();
  if (!users.length) { const tr = h('tr'); const td = h('td', 'muted', 'کاربری پیدا نشد.'); td.colSpan = 8; tr.append(td); tb.append(tr); return; }
  for (const u of users) {
    const tr = h('tr');
    tr.append(
      h('td', null, u.name || '—'),
      h('td', 'num', fa(u.phone)),
      h('td', 'num', fa(u.nationalId)),
      cell(h('span', 'pill' + (u.role === 'admin' ? ' admin' : ''), u.role === 'admin' ? 'مدیر' : 'کاربر')),
      cell(h('span', 'pill ' + (u.active ? 'on' : 'off'), u.active ? 'فعال' : 'غیرفعال')),
      h('td', null, (u.hasPassword ? 'رمز دارد' : '⚠️ بدون رمز') + ' · ' + (u.voiceAllowed ? 'صوتی ✓' : 'بدون صوتی')),
      h('td', 'hide-sm small muted', when(u.lastLoginAt) + (u.sessions ? ` · ${fa(u.sessions)} نشست باز` : '')),
    );
    const acts = h('div', 'row-acts');
    acts.append(btn('ویرایش', () => openForm(u)));
    if (u.sessions) acts.append(btn('خروج اجباری', async () => { await act(() => api('POST', `/api/admin/users/${u.id}/logout`)); }));
    acts.append(btn('حذف', async () => { if (confirm(`کاربر «${u.name || u.phone}» حذف شود؟`)) await act(() => api('DELETE', `/api/admin/users/${u.id}`)); }, 'danger'));
    tr.append(cell(acts));
    // برچسب ستون‌ها برای نمای کارتی گوشی
    ['نام', 'شماره همراه', 'کد ملی', 'نقش', 'وضعیت', 'رمز / صوتی', 'آخرین ورود'].forEach((l, i) => tr.children[i]?.setAttribute('data-label', l));
    tb.append(tr);
  }
}
const cell = el => { const td = h('td'); td.append(el); return td; };
const btn = (t, fn, cls) => { const b = h('button', cls, t); b.type = 'button'; b.onclick = fn; return b; };
async function act(fn) { try { await fn(); await load(); } catch (e) { $('err').textContent = e.message; } }

// ---------- فرم ----------
const F = () => $('uform').elements;
function openForm(u = null) {
  editing = u;
  $('dlgTitle').textContent = u ? `ویرایش ${u.name || fa(u.phone)}` : 'کاربر جدید';
  F().name.value = u?.name || ''; F().phone.value = u?.phone || ''; F().nationalId.value = u?.nationalId || '';
  F().role.value = u?.role || 'user'; F().active.checked = u ? u.active : true;
  F().voiceAllowed.checked = u ? u.voiceAllowed : false; // پیش‌فرض: بدون گفتگوی صوتی
  F().password.value = '';
  F().password.required = !u?.hasPassword;
  $('pwHint').textContent = u?.hasPassword ? '(خالی = رمز فعلی بماند)' : '(الزامی — کاربر با شماره همراه و همین رمز وارد می‌شود)';
  syncVoiceRow();
  $('formErr').textContent = '';
  $('dlg').hidden = false; F().name.focus();
}
const closeForm = () => { $('dlg').hidden = true; editing = null; };
$('uform').onsubmit = async e => {
  e.preventDefault();
  const body = { name: F().name.value, phone: en(F().phone.value), nationalId: en(F().nationalId.value), role: F().role.value, active: F().active.checked, voiceAllowed: F().voiceAllowed.checked };
  if (F().password.value) body.password = F().password.value;
  try {
    await api(editing ? 'PUT' : 'POST', editing ? `/api/admin/users/${editing.id}` : '/api/admin/users', body);
    closeForm(); load();
  } catch (err) { $('formErr').textContent = err.message; }
};
for (const n of ['phone', 'nationalId']) F()[n].addEventListener('input', e => { e.target.value = en(e.target.value).replace(/[^\d]/g, ''); });
// مدیر همیشه گفتگوی صوتی دارد؛ گزینه فقط برای کاربر عادی
function syncVoiceRow() { const admin = F().role.value === 'admin'; $('voiceRow').hidden = admin; if (admin) F().voiceAllowed.checked = true; }
F().role.addEventListener('change', () => { if (F().role.value === 'user') F().voiceAllowed.checked = false; syncVoiceRow(); });
$('addBtn').onclick = () => openForm();
$('dlgClose').onclick = $('cancel').onclick = closeForm;
$('dlg').onclick = e => { if (e.target === $('dlg')) closeForm(); };
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('dlg').hidden) closeForm(); });

let st; $('search').oninput = () => { clearTimeout(st); st = setTimeout(load, 250); };
// دکمه‌های اختیاری: اگر از صفحه حذف شده باشند، اسکریپت نباید از کار بیفتد
const smsBtn = $('smsTest');
if (smsBtn) smsBtn.onclick = async () => { try { const j = await api('POST', '/api/admin/sms-test'); alert(j.message); } catch (e) { alert(e.message); } };
$('logoutBtn').onclick = async () => { await fetch('/api/auth/logout', { method: 'POST' }); location.href = '/login.html'; };
