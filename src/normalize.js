// نرمال‌سازی متن فارسی برای جستجو. متن اسناد «ي/ك/أ» عربی دارد و کاربر «ی/ک/ا» فارسی می‌نویسد؛
// بدون این مرحله جستجوی کلمه‌ای و فازی هیچ‌وقت به هم نمی‌رسند.

const DIGITS = { '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9', '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9' };
const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';

export const toEnDigits = s => String(s ?? '').replace(/[۰-۹٠-٩]/g, d => DIGITS[d]);
export const toFaDigits = s => String(s ?? '').replace(/[0-9]/g, d => FA_DIGITS[d]);

// اصلاح نویسه‌ها برای نمایش (بدون تغییر معنی): ي→ی، ك→ک
export function fixChars(s) {
  return String(s ?? '').replace(/[يى]/g, 'ی').replace(/ك/g, 'ک').replace(/ـ/g, '');
}

// نرمال‌سازی کامل برای جستجو
export function norm(s) {
  return toEnDigits(fixChars(String(s ?? '').normalize('NFKC')))
    .replace(/[ً-ٰٟٕٔ]/g, '')     // اعراب و همزه‌ی روی حرف
    .replace(/ء/g, '')                // «اعضاء/اجراء/ازاء» = «اعضا/اجرا/ازا»
    .replace(/[أإٱآ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ی')
    .replace(/[ةۀ]/g, 'ه')
    .replace(/[‌‍‎‏ ]/g, ' ')     // نیم‌فاصله = فاصله
    .replace(/[^\p{L}\p{N}/]+/gu, ' ')                       // علائم نگارشی
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// فشرده (بدون فاصله) برای مقایسه‌ی نام‌ها: «روح اله» = «روح‌اله» = «روحاله»
export const flat = s => norm(s).replace(/\s+/g, '');

// کلمات بی‌اثر برای جستجوی کلمه‌ای
export const STOP = new Set(`
و در به از که این آن را با برای است هست بود شود شد شده می نمی هم یا تا هر بر نیز اگر چه چی چیه چیست چگونه چطور کدام کدوم چرا آیا ایا چند چقدر کجا کجاست
ها های ای اي یک دو باید بوده باشد باشند هستند کند کنند کرد کرده کردن کنید کنم کن بکن بده بگو بگید توضیح لطفا لطفاً مورد موارد درباره راجع خصوص
من ما شما او آنها انها ایشان خود هیچ همه چیزی کسی کسانی کسایی کیا کی کیست کیه وقتی زمانی اینکه آنکه انکه سپس بعد قبل پس ولی اما لذا یعنی مثل مانند طبق براساس اساس
دارد دارند داره داشت ندارد نیست نیستند گفته میگه میشه میشود میتوان میتواند تواند توان کنه بشه شه ام ات اش مان تان شان
شوند میشوند نمیشوند نمیشود نشود نشوند گردد میگردد نمیگردد گردند نماید نمایند مینماید مینمایند میکند میکنند نمیکند چیه چطوری اتفاقی افتد میافتد
`.split(/\s+/).filter(Boolean).map(w => norm(w)));

// ریشه‌یابی سبک و محافظه‌کارانه (روی متن سند و سؤال یکسان اعمال می‌شود)
const SUFFIXES = ['هایی', 'های', 'ها', 'ترین', 'یان', 'ات', 'ان', 'ی', 'ش'];
const MIN_REST = { 'ش': 4 }; // ضمیر ملکی («مهلتش») فقط روی واژه‌های بلندتر
export function stem(w) {
  let t = w;
  for (let pass = 0; pass < 2; pass++) {
    const suf = SUFFIXES.find(s => t.endsWith(s) && t.length - s.length >= (MIN_REST[s] || 3));
    if (!suf) break;
    t = t.slice(0, -suf.length);
  }
  return t;
}

// توکن‌های معنادار (نرمال + بدون کلمات بی‌اثر + ریشه)
export function terms(s, { keepStop = false } = {}) {
  return norm(s).split(' ').filter(w => w && (keepStop || (!STOP.has(w) && (w.length > 1 || /\d/.test(w))))).map(stem);
}

// فاصله‌ی ویرایشی (برای تطبیق نام‌ها با خطای تایپ/گفتار)
export function levenshtein(a, b) {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
export const similarity = (a, b) => 1 - levenshtein(a, b) / Math.max(a.length, b.length, 1);

// اعداد حروفی فارسی → رقم (برای بررسی صحت عددها در پاسخ مدل)
const NUM_WORDS = {
  'یک': 1, 'دو': 2, 'سه': 3, 'چهار': 4, 'پنج': 5, 'شش': 6, 'هفت': 7, 'هشت': 8, 'نه': 9, 'ده': 10,
  'یازده': 11, 'دوازده': 12, 'سیزده': 13, 'چهارده': 14, 'پانزده': 15, 'پونزده': 15, 'شانزده': 16, 'هفده': 17, 'هجده': 18, 'هیجده': 18, 'نوزده': 19,
  'بیست': 20, 'سی': 30, 'چهل': 40, 'پنجاه': 50, 'شصت': 60, 'صد': 100, 'یکصد': 100, 'دویست': 200, 'سیصد': 300, 'چهارصد': 400, 'پانصد': 500,
};
export function numbersIn(s) {
  const t = norm(s);
  const out = new Set((t.match(/\d+/g) || []).map(Number));
  for (const w of t.split(' ')) if (NUM_WORDS[w] != null) out.add(NUM_WORDS[w]);
  // «بیست و یک» و مانند آن
  t.replace(/(بیست|سی|چهل|پنجاه|شصت) و (یک|دو|سه|چهار|پنج|شش|هفت|هشت|نه)/g, (_, a, b) => { out.add(NUM_WORDS[a] + NUM_WORDS[b]); return _; });
  return out;
}

// شماره‌ی ماده: «ماده ۱۰»، «ماده‌ی 10»، «ماده دهم»
const ORDINAL = { 'اول': 1, 'یکم': 1, 'دوم': 2, 'سوم': 3, 'چهارم': 4, 'پنجم': 5, 'ششم': 6, 'هفتم': 7, 'هشتم': 8, 'نهم': 9, 'دهم': 10, 'یازدهم': 11, 'دوازدهم': 12, 'سیزدهم': 13, 'چهاردهم': 14, 'پانزدهم': 15, 'شانزدهم': 16, 'هفدهم': 17, 'هجدهم': 18, 'نوزدهم': 19, 'بیستم': 20, 'بیست و یکم': 21 };
export function parseNumberWord(w) {
  const t = norm(w);
  if (/^\d+$/.test(t)) return Number(t);
  if (ORDINAL[t] != null) return ORDINAL[t];
  if (NUM_WORDS[t] != null) return NUM_WORDS[t];
  const m = t.match(/^(بیست) و (\S+)$/); if (m) return 20 + (NUM_WORDS[m[2]] || 0);
  return null;
}
