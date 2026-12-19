import './_env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { speakable, voiceApiOn, voiceRouter, VOICES, VOICE_LABELS } from '../src/voice.js';

test('متن قابل خواندن: حذف ایموجی، نماد و فاصله‌ی اضافه', () => {
  assert.equal(speakable('⚠️ عدد ۲۰ •  در منابع\n\nیافت نشد **مهم**'), 'عدد ۲۰ در منابع یافت نشد مهم');
  assert.equal(speakable(''), '');
  assert.equal(speakable(null), '');
  assert.equal(speakable('🔊 ماده ۳ → تبصره ۱'), 'ماده ۳ تبصره ۱');
});

test('همه‌ی صداها برچسب فارسی دارند', () => {
  for (const v of VOICES) assert.ok(VOICE_LABELS[v], v);
});

test('بدون کلید API گفتار API خاموش است و مسیرها 503 می‌دهند', async () => {
  assert.equal(voiceApiOn(), false);
  const app = express(); app.use(express.json()); app.use('/api/voice', voiceRouter);
  const srv = app.listen(0); const port = srv.address().port;
  try {
    const t = await fetch(`http://127.0.0.1:${port}/api/voice/tts?t=${encodeURIComponent('سلام')}`);
    assert.equal(t.status, 503);
    const s = await fetch(`http://127.0.0.1:${port}/api/voice/stt`, { method: 'POST', headers: { 'Content-Type': 'audio/webm' }, body: Buffer.alloc(2000) });
    assert.equal(s.status, 503);
  } finally { srv.close(); }
});

test('تلفظ: «رای هیات» ← «رأی هیأت»؛ «برای» و «دارای» دست نمی‌خورد', async () => {
  const { pronounce } = await import('../src/voice.js');
  assert.equal(pronounce('ابلاغ رای هیات برای دارای رای‌ها'), 'ابلاغ رأی هیأت برای دارای رأی‌ها');
  assert.equal(pronounce('تایید شده؛ صورتجلسه کارشناسی؛ ثبت اسناد'), 'تأیید شده؛ صورت جلسه کارشناسی؛ ثبت اِسناد');
});
