// هماهنگ‌کننده‌ی دو دستیار: احوال‌پرسی، هدایت بین دو دستیار، ثبت آمار
import { REFUSAL, config, hasAI } from './config.js';
import { q } from './db.js';
import { norm } from './normalize.js';
import { answerLaw } from './rag/answer.js';
import { answerCases, localIntent } from './cases/router.js';
import { findByName, findByNumbers } from './cases/store.js';
import { search } from './rag/search.js';
import { smallTalk as chat } from './smalltalk.js';

const HELP = {
  law: 'من فقط به سؤال‌های مربوط به «قانون تعیین تکلیف وضعیت ثبتی اراضی و ساختمان‌های فاقد سند رسمی»، آیین‌نامه‌ی اجرایی آن و سند مراحل اجرایی پاسخ می‌دهم؛ مثلاً: «مهلت ارائه‌ی گزارش کارشناس چند روز است؟» یا «کدام املاک خارج از شمول قانون هستند؟»',
  cases: 'من پرونده‌های فایل نمونه را تحلیل و با قانون، آیین‌نامه و مراحل اجرایی تطبیق می‌دهم؛ مثلاً: «مراحل پرونده‌ی سونیا میر را توضیح بده»، «پرونده‌های معطل کارشناسی» یا «آمار کلی پرونده‌ها».',
};

// آیا سؤالِ دستیار قوانین در واقع درباره‌ی پرونده‌هاست؟ (بدون هزینه؛ تا پاسخ حقوقی پرهزینه برای سؤال پرونده‌ای ساخته نشود)
export function looksLikeCases(question) {
  if (findByNumbers(question).length) return true;
  const ppl = findByName(question);
  const t = norm(question);
  if (ppl.some(p => p.exact || p.score === 1)) return true;
  // نام ناقص/غلط‌شنیده همراه با واژه‌های پرونده («اقدامات خانم میر»)
  if (ppl.length && /(خانم|اقای|اقا|جناب|سرکار|پرونده|اقدامات|اقدام|مراحل|متقاضی)/.test(t)) return true;
  if (/(پرونده ها|پرونده های|کدام پرونده|کدوم پرونده|چند پرونده|چند تا پرونده|لیست|فهرست|تعداد پرونده|امار|داشبورد|متقاضیان|اقدامات (انجام|ثبت))/.test(t) && /(تاریخ|تعداد|چند|کدام|کدوم|لیست|فهرست|اسامی|نام|کی|اولین|اخرین|شروع|تشکیل|امار|میانگین|معطل|بیشترین|کمترین)/.test(t)) return true;
  return !!localIntent(question) && /(پرونده ها|پرونده های|کدام پرونده|چند پرونده|چند تا پرونده|لیست|فهرست|تعداد پرونده|امار|داشبورد)/.test(t);
}

export async function ask({ assistant, question, prev = '', subject = '', mode = 'hybrid', userId = null }) {
  const t0 = Date.now();
  const text = String(question || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  let r;
  const st = text ? chat(text, HELP[assistant]) : null;   // احوال‌پرسی و تشکر: محلی و بدون توکن
  if (!text) r = { type: 'text', text: HELP[assistant], spoken: HELP[assistant], route: 'local' };
  else if (st) r = { type: 'text', text: st, spoken: st, route: 'local' };
  else if (assistant === 'cases') {
    r = await answerCases(text, { prev, subject });
    if (!r) {
      // نه پرونده‌ای بود، نه تحلیل گروهی: اگر سؤال حقوقی است به دستیار قوانین هدایت شود؛ وگرنه «امکان پاسخگویی…»
      const s = await search(text, { mode: 'hybrid' }).catch(() => null);
      const legal = s && (s.refs.length || (s.signals.semantic ? s.signals.maxSim >= config.rag.minVectorSim + 0.05 : s.signals.coverage >= 0.6));
      r = legal
        ? { type: 'redirect', target: 'law', q: text, route: 'local', text: 'این سؤال درباره‌ی متن قانون و مقررات است؛ «دستیار قوانین و مقررات» به آن پاسخ می‌دهد.', spoken: 'این سؤال مربوط به دستیار قوانین و مقررات است.' }
        : { type: 'refuse', text: REFUSAL, spoken: REFUSAL, route: 'local' };
    }
  } else {
    if (looksLikeCases(text)) r = { type: 'redirect', target: 'cases', q: text, route: 'local', text: 'این سؤال درباره‌ی پرونده‌های فایل نمونه است؛ «دستیار تحلیل پرونده‌ها» به آن پاسخ می‌دهد.', spoken: 'این سؤال مربوط به دستیار تحلیل پرونده‌هاست.' };
    else r = await answerLaw(text, { prev, mode });
  }
  const ms = Date.now() - t0;
  const tokens = r.usage?.total_tokens || 0;
  q('INSERT INTO question_log(assistant, question, route, tokens, ms, user_id) VALUES ($1,$2,$3,$4,$5,$6)', [assistant, text, r.route || r.type, tokens, ms, userId]).catch(() => {});
  return { ...r, ms, ai: hasAI() };
}
