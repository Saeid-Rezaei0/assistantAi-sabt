// کلاینت سازگار با OpenAI (OpenAI / AvalAI / Ollama / vLLM). همه‌ی مصرف توکن ثبت می‌شود.
import crypto from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { config, hasAI } from './config.js';
import { q, toVec } from './db.js';

const isReasoning = m => /^(gpt-5|gpt-6|o\d)/.test(m);
const noEffort = new Set();

// زمینه‌ی هر درخواست: مدیر سقف روزانه ندارد و فقط هشدار می‌گیرد ({ admin, overLimit })
export const reqCtx = new AsyncLocalStorage();

export class AIError extends Error { constructor(msg, status) { super(msg); this.status = status; } }

async function post(base, pathName, body, timeoutMs = config.ai.timeoutMs) {
  const headers = { 'Content-Type': 'application/json' };
  if (config.ai.apiKey) headers.Authorization = `Bearer ${config.ai.apiKey}`;
  let r;
  try {
    r = await fetch(`${base}${pathName}`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) { throw new AIError('اتصال به سرویس هوش مصنوعی برقرار نشد: ' + (e.cause?.code || e.message), 503); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new AIError(j.error?.message || `AI HTTP ${r.status}`, r.status);
  return j;
}

export async function tokensToday() {
  const r = await q(`SELECT COALESCE(sum(total_tokens),0)::int AS t FROM usage_log WHERE at >= date_trunc('day', now())`);
  return r.rows[0].t;
}

// تست‌ها (node --test) مدل جعلی دارند: مصرف جعلی‌شان نه ثبت می‌شود و نه سقف روزانه‌ی کاربران واقعی را پر می‌کند
const IN_TEST = !!process.env.NODE_TEST_CONTEXT;

async function logUsage(kind, model, u) {
  if (!u || IN_TEST) return;
  const pt = u.prompt_tokens ?? u.input_tokens ?? 0, ct = u.completion_tokens ?? u.output_tokens ?? 0;
  await q('INSERT INTO usage_log(kind, model, prompt_tokens, completion_tokens, total_tokens) VALUES ($1,$2,$3,$4,$5)',
    [kind, model, pt, ct, u.total_tokens ?? pt + ct]).catch(() => {});
}

// خروجی JSON با schema سخت‌گیرانه (بدون حدس‌زدن قالب)
export async function chatJSON({ model, system, user, schema, maxTokens = 400, kind = 'chat' }) {
  if (!hasAI()) throw new AIError('کلید API تنظیم نشده است', 401);
  if (!IN_TEST && config.dailyTokenLimit > 0 && (await tokensToday()) >= config.dailyTokenLimit) {
    const ctx = reqCtx.getStore();
    if (ctx?.admin) ctx.overLimit = true; // مدیر: بدون محدودیت، فقط هشدار
    else throw new AIError('سقف مصرف روزانه‌ی توکن پر شده است', 429);
  }
  const body = {
    model,
    messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
    response_format: { type: 'json_schema', json_schema: schema },
  };
  if (isReasoning(model)) { body.max_completion_tokens = maxTokens + 300; if (!noEffort.has(model)) body.reasoning_effort = 'minimal'; }
  else { body.max_tokens = maxTokens; body.temperature = 0; body.seed = 7; }

  let j;
  try { j = await post(config.ai.baseUrl, '/chat/completions', body); }
  catch (e) {
    if (e.status === 400 && /reasoning_effort/i.test(e.message) && !noEffort.has(model)) { noEffort.add(model); delete body.reasoning_effort; j = await post(config.ai.baseUrl, '/chat/completions', body); }
    else if (e.status === 400 && /seed/i.test(e.message)) { delete body.seed; j = await post(config.ai.baseUrl, '/chat/completions', body); }
    else throw e;
  }
  await logUsage(kind, model, j.usage);
  const msg = j.choices?.[0]?.message;
  if (msg?.refusal) return { data: null, usage: j.usage, refusal: msg.refusal };
  let data = null;
  try { data = JSON.parse(msg?.content || ''); } catch { throw new AIError('پاسخ مدل قالب JSON معتبر نداشت', 502); }
  return { data, usage: j.usage };
}

// embedding گروهی (برای اسناد) و تکی با کش دائمی (برای سؤال‌ها)
export async function embedMany(texts, kind = 'embed-docs') {
  if (!hasAI()) throw new AIError('کلید API تنظیم نشده است', 401);
  const base = config.ai.embedBaseUrl || config.ai.baseUrl;
  const out = [];
  for (let i = 0; i < texts.length; i += 64) {
    const batch = texts.slice(i, i + 64);
    const body = { model: config.ai.embedModel, input: batch };
    if (/text-embedding-3/.test(config.ai.embedModel)) body.dimensions = config.ai.embedDims;
    const j = await post(base, '/embeddings', body, 60000);
    await logUsage(kind, config.ai.embedModel, j.usage);
    for (const d of j.data.sort((a, b) => a.index - b.index)) out.push(d.embedding);
  }
  for (const v of out) if (v.length !== config.ai.embedDims) throw new AIError(`ابعاد embedding (${v.length}) با EMBED_DIMS (${config.ai.embedDims}) یکی نیست`, 500);
  return out;
}

export async function embedQuery(text) {
  const hash = crypto.createHash('sha1').update(config.ai.embedModel + '|' + text).digest('hex');
  const hit = await q('SELECT embedding::text AS e FROM emb_cache WHERE hash=$1', [hash]);
  if (hit.rows[0]) return { vec: JSON.parse(hit.rows[0].e), cached: true };
  const [vec] = await embedMany([text], 'embed-query');
  await q('INSERT INTO emb_cache(hash, embedding) VALUES ($1, $2) ON CONFLICT DO NOTHING', [hash, toVec(vec)]);
  return { vec, cached: false };
}
