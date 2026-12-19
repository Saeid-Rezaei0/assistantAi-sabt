// صدای رایگان Piper روی سرور (اگر نصب باشد): ساخت WAV معتبر از متن فارسی، حتی وقتی مسیر پروژه حروف فارسی دارد
import test from 'node:test';
import assert from 'node:assert/strict';

delete process.env.PIPER_BIN;
const { piperAvailable, piperSynthesize, stopPiper } = await import('../src/piper.js');

test('Piper: متن فارسی ← WAV', { skip: !piperAvailable() && 'Piper نصب نیست' }, async () => {
  try {
    const wav = await piperSynthesize('پرونده‌ی سونیا میر در چهارم آبان هزار و چهارصد و چهار تشکیل شده است.');
    assert.equal(wav.subarray(0, 4).toString(), 'RIFF');
    assert.ok(wav.length > 50000);
  } finally { stopPiper(); }
});
