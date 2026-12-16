// ورود: شماره همراه + کد ملی. در حالت direct (پیش‌فرض) همین کافی است و پیام خوش‌آمد نمایش داده می‌شود؛
// در حالت secure گام دوم: کد پیامکی یا رمزی که مدیر گذاشته
const $ = id => document.getElementById(id);
const fa = s => String(s).replace(/\d/g, d => '۰۱۲۳۴۵۶۷۸۹'[d]);
const en = s => String(s).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d)).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
let ticket = null, timerId = null;

const err = m => { $('err').textContent = m || ''; };
async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
  if (!r) return { ok: false, j: { error: 'ارتباط با سرور برقرار نشد.' } };
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j };
}
const busy = (form, on) => form.querySelectorAll('button').forEach(b => { b.disabled = on; });

// ارقام فارسی و عربی هنگام تایپ به انگلیسی تبدیل می‌شوند
for (const id of ['phone', 'nid', 'code']) $(id).addEventListener('input', e => { const v = en(e.target.value).replace(/[^\d+]/g, ''); if (v !== e.target.value) e.target.value = v; });

fetch('/api/auth/status').then(r => r.json()).then(s => {
  if (s.mode === 'direct') $('step1').querySelector('button[type=submit]').textContent = 'ورود';
  if (!s.ready) $('note').textContent = 'هنوز هیچ کاربری تعریف نشده است. مدیر سامانه باید ADMIN_PHONE و ADMIN_NATIONAL_ID را در فایل .env تنظیم کند.';
  else if (s.mode !== 'direct' && s.sms === 'off') $('note').textContent = 'ارسال پیامک تنظیم نشده است؛ با رمز عبور وارد شوید.';
}).catch(() => {});

// پیام خوش‌آمد به سبک SweetAlert (بدون کتابخانه‌ی بیرونی؛ CSP اجازه‌ی CDN نمی‌دهد)
function welcome(name) {
  const ov = document.createElement('div'); ov.className = 'swal-ov'; ov.setAttribute('role', 'alertdialog'); ov.setAttribute('aria-modal', 'true');
  const box = document.createElement('div'); box.className = 'swal';
  box.innerHTML = '<svg class="swal-ok" viewBox="0 0 52 52" aria-hidden="true"><circle cx="26" cy="26" r="24"/><path d="M15 27l7 7 15-16"/></svg><h2></h2><p></p><div class="swal-bar"><i></i></div>';
  box.querySelector('h2').textContent = name ? `${name}، خوش آمدید` : 'خوش آمدید';
  box.querySelector('p').textContent = 'ورود با موفقیت انجام شد؛ در حال انتقال به دستیار…';
  ov.append(box); document.body.append(ov);
  setTimeout(() => location.replace('/'), 1700);
}

$('step1').onsubmit = async e => {
  e.preventDefault(); err('');
  busy($('step1'), true);
  const { ok, j } = await post('/api/auth/start', { phone: $('phone').value, nationalId: $('nid').value });
  if (ok && j.direct) return welcome(j.name);
  busy($('step1'), false);
  if (!ok) return err(j.error);
  ticket = j.ticket;
  $('who').textContent = `شماره ${fa(j.phoneMasked)}`;
  $('pwTab').hidden = !j.methods.includes('password');
  $('step1').hidden = true; $('step2').hidden = false;
  setMethod(j.methods.includes('password') && localStorage.getItem('sabt-login-method') === 'password' ? 'password' : 'otp');
};

function setMethod(m) {
  document.querySelectorAll('.seg [data-m]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.m === m)));
  $('otpForm').hidden = m !== 'otp'; $('pwForm').hidden = m !== 'password';
  try { localStorage.setItem('sabt-login-method', m); } catch {}
  err('');
  (m === 'password' ? $('pw') : ($('otpBox').hidden ? $('sendOtp') : $('code'))).focus();
}
document.querySelectorAll('.seg [data-m]').forEach(b => b.onclick = () => setMethod(b.dataset.m));

function restartIfNeeded(j) { if (j.restart) { setTimeout(() => location.reload(), 1500); } }

$('sendOtp').onclick = async () => {
  err(''); $('sendOtp').disabled = true;
  const { ok, j } = await post('/api/auth/otp', { ticket });
  if (!ok) { err(j.error); restartIfNeeded(j); if (j.retryAfter) countdown(j.retryAfter, true); else $('sendOtp').disabled = false; return; }
  $('otpBox').hidden = false; $('code').value = ''; $('code').focus();
  $('sendOtp').textContent = 'ارسال دوباره‌ی کد';
  if (j.dev) $('note').textContent = 'حالت آزمایشی پیامک: کد در لاگ سرور چاپ شده است.';
  countdown(j.cooldown || 60, true);
};

function countdown(sec, lockButton) {
  clearInterval(timerId);
  let left = sec;
  const tick = () => {
    $('timer').textContent = left > 0 ? `ارسال دوباره تا ${fa(left)} ثانیه‌ی دیگر` : '';
    if (lockButton) $('sendOtp').disabled = left > 0;
    if (left-- <= 0) clearInterval(timerId);
  };
  tick(); timerId = setInterval(tick, 1000);
}

$('code').addEventListener('input', () => { if ($('code').value.length === 5) $('otpForm').requestSubmit(); });

$('otpForm').onsubmit = async e => {
  e.preventDefault(); err('');
  if (!$('code').value) return;
  busy($('otpForm'), true);
  const { ok, j } = await post('/api/auth/verify', { ticket, code: $('code').value });
  busy($('otpForm'), false);
  if (!ok) { err(j.error); restartIfNeeded(j); $('code').select(); return; }
  location.replace('/');
};

$('pwForm').onsubmit = async e => {
  e.preventDefault(); err('');
  busy($('pwForm'), true);
  const { ok, j } = await post('/api/auth/password', { ticket, password: $('pw').value });
  busy($('pwForm'), false);
  if (!ok) { err(j.error); restartIfNeeded(j); $('pw').select(); return; }
  location.replace('/');
};

$('back').onclick = () => { ticket = null; clearInterval(timerId); $('step2').hidden = true; $('step1').hidden = false; $('otpBox').hidden = true; $('sendOtp').textContent = 'ارسال کد به شماره همراه'; $('sendOtp').disabled = false; err(''); $('phone').focus(); };
