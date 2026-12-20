// اتصال PostgreSQL و ساخت جدول‌ها (pgvector برای جستجوی معنایی، pg_trgm برای جستجوی فازی)
import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 8 });
pool.on('error', e => console.error('[db]', e.message));

export const q = (text, params) => pool.query(text, params);
export const toVec = arr => '[' + arr.map(x => Number(x).toFixed(7)).join(',') + ']';

export async function initDb() {
  const dims = config.ai.embedDims;
  await q('CREATE EXTENSION IF NOT EXISTS vector');
  await q('CREATE EXTENSION IF NOT EXISTS pg_trgm');
  await q(`CREATE TABLE IF NOT EXISTS meta (key text PRIMARY KEY, value text)`);

  // اگر مدل یا ابعاد embedding عوض شده باشد، ستون‌های برداری از نو ساخته می‌شوند
  const cur = (await q(`SELECT value FROM meta WHERE key='embed_signature'`)).rows[0]?.value;
  const sig = `${config.ai.embedModel}:${dims}`;
  if (cur && cur !== sig) {
    console.log(`[db] embedding model changed (${cur} → ${sig}); rebuilding vectors`);
    await q('DROP TABLE IF EXISTS qa_cache, emb_cache, chunk_terms, chunks, sections CASCADE');
    await q("DELETE FROM meta WHERE key='corpus_version'"); // تا ensureIndex حتماً ایندکس را با مدل جدید از نو بسازد
  }

  await q(`CREATE TABLE IF NOT EXISTS documents (
    key text PRIMARY KEY, title text NOT NULL, file text NOT NULL, hash text NOT NULL, updated_at timestamptz DEFAULT now())`);
  await q(`CREATE TABLE IF NOT EXISTS sections (
    ref text PRIMARY KEY, doc text NOT NULL, label text NOT NULL, article int, text text NOT NULL, meta boolean DEFAULT false)`);
  await q(`CREATE TABLE IF NOT EXISTS chunks (
    id serial PRIMARY KEY,
    ref text UNIQUE NOT NULL,
    parent text NOT NULL REFERENCES sections(ref) ON DELETE CASCADE,
    doc text NOT NULL, label text NOT NULL, kind text NOT NULL, article int,
    text text NOT NULL, search_text text NOT NULL, norm text NOT NULL,
    len int NOT NULL,
    embedding vector(${dims}))`);
  // جستجوی کلمه‌ای BM25: فهرست واژه‌ها (پس از نرمال‌سازی و ریشه‌یابی) با بسامد
  await q(`CREATE TABLE IF NOT EXISTS chunk_terms (
    chunk_id int NOT NULL REFERENCES chunks(id) ON DELETE CASCADE, term text NOT NULL, tf int NOT NULL, PRIMARY KEY (chunk_id, term))`);
  await q('CREATE INDEX IF NOT EXISTS chunk_terms_term ON chunk_terms(term)');
  await q('CREATE INDEX IF NOT EXISTS chunks_norm_trgm ON chunks USING gin (norm gin_trgm_ops)');
  await q('CREATE INDEX IF NOT EXISTS chunks_emb_hnsw ON chunks USING hnsw (embedding vector_cosine_ops)');

  // کش embedding سؤال‌ها و کش پاسخ (دقیق + معنایی) برای صرفه‌جویی توکن
  await q(`CREATE TABLE IF NOT EXISTS emb_cache (hash text PRIMARY KEY, embedding vector(${dims}) NOT NULL, created_at timestamptz DEFAULT now())`);
  await q(`CREATE TABLE IF NOT EXISTS qa_cache (
    id serial PRIMARY KEY, assistant text NOT NULL, version text NOT NULL, q_norm text NOT NULL,
    q_embedding vector(${dims}), answer jsonb NOT NULL, hits int DEFAULT 0, created_at timestamptz DEFAULT now(),
    UNIQUE (assistant, version, q_norm))`);
  await q(`CREATE TABLE IF NOT EXISTS usage_log (
    id bigserial PRIMARY KEY, at timestamptz DEFAULT now(), kind text NOT NULL, model text NOT NULL,
    prompt_tokens int DEFAULT 0, completion_tokens int DEFAULT 0, total_tokens int DEFAULT 0)`);
  await q(`CREATE TABLE IF NOT EXISTS question_log (
    id bigserial PRIMARY KEY, at timestamptz DEFAULT now(), assistant text, question text, route text, tokens int DEFAULT 0, ms int DEFAULT 0)`);

  await q(`INSERT INTO meta(key, value) VALUES ('embed_signature', $1) ON CONFLICT (key) DO UPDATE SET value=$1`, [sig]);
  await initAuthDb();
}

// کاربران (ورود با شماره همراه + کد ملی، سپس کد پیامکی یا رمزی که مدیر گذاشته) و نشست‌های قابل ابطال
export async function initAuthDb() {
  await q(`CREATE TABLE IF NOT EXISTS users (
    id serial PRIMARY KEY, name text NOT NULL DEFAULT '',
    phone text UNIQUE NOT NULL, national_id text UNIQUE NOT NULL,
    role text NOT NULL DEFAULT 'user' CHECK (role IN ('admin','user')),
    password_hash text, active boolean NOT NULL DEFAULT true,
    created_at timestamptz DEFAULT now(), last_login_at timestamptz)`);
  // اجازه‌ی گفتگوی صوتی: پیش‌فرض خاموش؛ مدیر برای هر کاربر تعیین می‌کند (مدیرها همیشه دارند)
  await q(`ALTER TABLE users ADD COLUMN IF NOT EXISTS voice_allowed boolean NOT NULL DEFAULT false`);
  await q(`CREATE TABLE IF NOT EXISTS sessions (
    token_hash text PRIMARY KEY, user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at timestamptz NOT NULL, created_at timestamptz DEFAULT now(), ip text, via text)`);
  await q('CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id)');
  await q('ALTER TABLE question_log ADD COLUMN IF NOT EXISTS user_id int');
  // گفتار: کش صدای تولیدشده (پاسخ تکراری = بدون هزینه‌ی دوباره) و ثبت مصرف
  await q(`CREATE TABLE IF NOT EXISTS tts_cache (hash text PRIMARY KEY, audio bytea NOT NULL, mime text NOT NULL, hits int DEFAULT 0, created_at timestamptz DEFAULT now())`);
  await q(`CREATE TABLE IF NOT EXISTS voice_log (
    id bigserial PRIMARY KEY, at timestamptz DEFAULT now(), kind text NOT NULL, model text,
    chars int DEFAULT 0, seconds real DEFAULT 0, cached boolean DEFAULT false, user_id int)`);
}

export async function getMeta(key) { return (await q('SELECT value FROM meta WHERE key=$1', [key])).rows[0]?.value ?? null; }
export async function setMeta(key, value) { await q('INSERT INTO meta(key, value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2', [key, String(value)]); }
