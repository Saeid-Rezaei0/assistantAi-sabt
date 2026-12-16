// هماهنگ‌کننده‌ی دو دستیار: احوال‌پرسی، هدایت بین دو دستیار، ثبت آمار
import { REFUSAL, config, hasAI } from './config.js';
import { q } from './db.js';
import { norm } from './normalize.js';
import { answerLaw } from './rag/answer.js';
import { answerCases, localIntent } from './cases/router.js';
import { findByName, findByNumbers } from './cases/store.js';
import { search } from './rag/search.js';

const HELP = {
  law: 'من فقط به سؤال‌های مربوط به «قانون تعیین تکلیف وضعیت ثبتی اراضی و ساختمان‌های فاقد سند رسمی»، آیین‌نامه‌ی اجرایی آن و سند مراحل اجرایی پاسخ می‌دهم؛ مثلاً: «مهلت ارائه‌ی گزارش کارشناس چند روز است؟» یا «کدام املاک خارج از شمول قانون هستند؟»',
  cases: 'من پرونده‌های فایل نمونه را تحلیل و با قانون، آیین‌نامه و مراحل اجرایی تطبیق می‌دهم؛ مثلاً: «مراحل پرونده‌ی سونیا میر را توضیح بده»، «پرونده‌های معطل کارشناسی» یا «آمار کلی پرونده‌ها».',
};

function smallTalk(question, assistant) {
  const t = norm(question);
  if (/^(سلام|درود|سلام علیکم|وقت بخیر|صبح بخیر|عصر بخیر|روز بخیر)( .{0,25})?$/.test(t)) return 'سلام، وقت بخیر. ' + HELP[assistant];
  if (/^(ممنون|مرسی|متشکرم|سپاس|تشکر|خیلی ممنون|دستت درد نکنه|عالی بود)/.test(t)) return 'خواهش می‌کنم. اگر سؤال دیگری دارید بپرسید.';
  if (/^(خداحافظ|خدانگهدار|بای)/.test(t)) return 'خدانگهدار.';
  if (/^(تو کی هستی|شما کی هستید|چه کار(ی)? (می ?کنی|انجام میدی)|راهنما|کمک|چطور کار می ?کنی|چه سوالی بپرسم)/.test(t)) return HELP[assistant];
  return null;
}

// آیا سؤالِ دستیار قوانین در واقع درباره‌ی پرونده‌هاست؟
function looksLikeCases(question) {
  if (findByNumbers(question).length) return true;
  const ppl = findByName(question);
  if (ppl.some(p => p.exact || p.score === 1)) return true;
  const t = norm(question);
  return !!localIntent(question) && /(پرونده ها|پرونده های|کدام پرونده|چند پرونده|چند تا پرونده|لیست|فهرست|تعداد پرونده|امار|داشبورد)/.test(t);
}

export async function ask({ assistant, question, prev = '', mode = 'hybrid', userId = null }) {
  const t0 = Date.now();
  const text = String(question || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  let r;
  const st = smallTalk(text, assistant);
  if (!text) r = { type: 'text', text: HELP[assistant], spoken: HELP[assistant], route: 'local' };
  else if (st) r = { type: 'text', text: st, spoken: st, route: 'local' };
  else if (assistant === 'cases') {
    r = await answerCases(text);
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
