import './_env.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { norm, terms, flat, toEnDigits, numbersIn, parseNumberWord, similarity } from '../src/normalize.js';
import { parseJalali, daysBetween, addMonths, fmtJ } from '../src/dates.js';

test('نرمال‌سازی حروف عربی، اعراب، همزه و ارقام', () => {
  assert.equal(norm('هيأت'), 'هیات');
  assert.equal(norm('كارشناس'), 'کارشناس');
  assert.equal(norm('اعضاء'), 'اعضا');
  assert.equal(norm('مادهٔ ۱۰'), 'ماده 10');
  assert.equal(norm('آیین‌نامه'), 'ایین نامه');
  assert.equal(toEnDigits('۱۴۰۴/۰۸/۰۴'), '1404/08/04');
  assert.equal(flat('سید عزیزاله'), 'سیدعزیزاله');
});

test('ریشه‌یابی سبک: «اعضای» و «اعضاء» یکی می‌شوند؛ واژه‌های پرتکرار حذف می‌شوند', () => {
  assert.deepEqual(terms('اعضای هیات چه کسانی هستند'), ['اعضا', 'هیات']);
  assert.deepEqual(terms('اعضاء هیأت'), ['اعضا', 'هیات']);
  assert.ok(terms('کارشناسی').includes('کارشناس'));
});

test('عددها و عدد حروفی', () => {
  assert.ok(numbersIn('ظرف ۲۰ روز و دو ماه').has(20));
  assert.equal(parseNumberWord('سوم'), 3);
  assert.equal(parseNumberWord('دوازدهم'), 12);
  assert.ok(similarity('کارشناص', 'کارشناس') > 0.8);
});

test('تاریخ شمسی: فاصله‌ی روزها و افزودن ماه', () => {
  const a = parseJalali('1404/08/04-11:09'), b = parseJalali('1404/09/30');
  assert.equal(a.hh, 11);
  assert.equal(daysBetween(a, b), 56);
  assert.equal(fmtJ(addMonths(parseJalali('1404/08/04'), 6)), '1405/02/04');
  // ماه‌های ۳۱ روزه‌ی نیمه‌ی اول سال
  assert.equal(daysBetween(parseJalali('1405/01/01'), parseJalali('1405/07/01')), 186);
});
