// ایندکس‌سازی اسناد: خواندن docx → تکه‌بندی ساختاری → جدول‌ها (متن، واژه‌های BM25، بردار)
// اجرای مجدد فقط وقتی لازم است که فایل‌ها یا نسخه‌ی تکه‌بند عوض شده باشند؛ embedding فقط برای تکه‌های بدون بردار گرفته می‌شود.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config, hasAI } from '../config.js';
import { initDb, pool, q, toVec, getMeta, setMeta } from '../db.js';
import { chunkAll, DOCS } from './chunker.js';
import { terms } from '../normalize.js';
import { embedMany } from '../llm.js';

export const CHUNKER_VERSION = 'v6'; // با هر تغییر در برش‌بندی یا نرمال‌سازی افزایش دهید

export async function ensureIndex({ force = false, log = console.log } = {}) {
  await initDb();
  const docs = await chunkAll(config.sourceDir);
  if (!docs.length) throw new Error(`هیچ سند docx در ${config.sourceDir} پیدا نشد`);
  const version = crypto.createHash('sha1')
    .update(CHUNKER_VERSION + JSON.stringify(docs.map(d => d.children.map(c => [c.ref, c.searchText]))))
    .digest('hex').slice(0, 12);
  const current = await getMeta('corpus_version');

  if (force || current !== version) {
    log(`[ingest] building index ${version} (${docs.map(d => `${d.key}:${d.children.length}`).join(', ')})`);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // بردارهای قبلی تکه‌هایی که متنشان عوض نشده نگه داشته می‌شوند (صرفه‌جویی در هزینه‌ی embedding)
      const old = new Map((await client.query('SELECT search_text, embedding::text AS e FROM chunks WHERE embedding IS NOT NULL')).rows.map(r => [r.search_text, r.e]));
      await client.query('DELETE FROM chunk_terms'); await client.query('DELETE FROM chunks'); await client.query('DELETE FROM sections'); await client.query('DELETE FROM documents');
      for (const d of docs) {
        const hash = crypto.createHash('sha1').update(fs.readFileSync(path.join(config.sourceDir, d.file))).digest('hex');
        await client.query('INSERT INTO documents(key, title, file, hash) VALUES ($1,$2,$3,$4)', [d.key, DOCS[d.key].title, d.file, hash]);
        for (const p of d.parents) await client.query('INSERT INTO sections(ref, doc, label, article, text, meta) VALUES ($1,$2,$3,$4,$5,$6)', [p.ref, p.doc, p.label, p.article ?? null, p.text, !!p.meta]);
        for (const c of d.children) {
          const toks = terms(c.searchText);
          const r = await client.query(
            'INSERT INTO chunks(ref, parent, doc, label, kind, article, text, search_text, norm, len, embedding) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id',
            [c.ref, c.parent, c.doc, c.label, c.kind, c.article, c.text, c.searchText, c.norm, toks.length, old.get(c.searchText) ?? null]);
          const tf = new Map(); for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
          for (const [t, n] of tf) await client.query('INSERT INTO chunk_terms(chunk_id, term, tf) VALUES ($1,$2,$3)', [r.rows[0].id, t, n]);
        }
      }
      await client.query(`INSERT INTO meta(key, value) VALUES ('corpus_version', $1) ON CONFLICT (key) DO UPDATE SET value=$1`, [version]);
      await client.query(`DELETE FROM qa_cache WHERE assistant='law' AND version <> $1`, [version]);
      await client.query('COMMIT');
    } catch (e) { await client.query('ROLLBACK'); throw e; } finally { client.release(); }
  }

  // بردارهای جاافتاده (اولین اجرا یا بعد از اضافه‌شدن کلید API)
  const missing = (await q('SELECT id, search_text FROM chunks WHERE embedding IS NULL ORDER BY id')).rows;
  let embedded = 0;
  if (missing.length && hasAI()) {
    try {
      const vecs = await embedMany(missing.map(m => m.search_text));
      for (let i = 0; i < missing.length; i++) await q('UPDATE chunks SET embedding=$1 WHERE id=$2', [toVec(vecs[i]), missing[i].id]);
      embedded = missing.length;
      log(`[ingest] embedded ${embedded} chunks with ${config.ai.embedModel}`);
    } catch (e) { log(`[ingest] embedding skipped: ${e.message}`); }
  } else if (missing.length) log(`[ingest] ${missing.length} chunks without vectors (no API key) — semantic search disabled until a key is set`);

  const stats = (await q(`SELECT count(*)::int AS chunks, count(embedding)::int AS vectors, (SELECT count(*)::int FROM sections) AS sections FROM chunks`)).rows[0];
  await setMeta('indexed_at', new Date().toISOString());
  return { version, ...stats, embedded };
}

export async function corpusVersion() { return (await getMeta('corpus_version')) || 'none'; }

// اجرای مستقیم: npm run ingest [-- --force]
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  ensureIndex({ force: process.argv.includes('--force') })
    .then(s => { console.log('[ingest] done', s); return pool.end(); })
    .catch(e => { console.error('[ingest] failed:', e.message); process.exit(1); });
}
