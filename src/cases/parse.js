// خواندن فایل اکسل نمونه‌ی پرونده‌ها.
// ساختار فایل: هر جفت ستون (تاریخ، اقدام) برای «نوع» مشخصی از اقدام است، نه به ترتیب زمانی؛
// یک جفت هم برچسب اشتباه دارد («اقدام هشت» در واقع ستون تاریخِ «اقدام هفت» است).
// پس ستون‌ها از روی «محتوا» شناخته می‌شوند: هر خانه‌ی متنیِ غیرتاریخ یک اقدام است و تاریخش خانه‌ی کناری.
import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { fixChars, norm, toEnDigits, flat } from '../normalize.js';
import { parseJalali, isDateLike } from '../dates.js';
import { stepKey } from './steps.js';

const FIXED = {
  fileNo: /^شماره پرونده$/, formed: /^تاریخ تشکیل/, name: /^نام متقاضی/, nationalId: /^(شماره|کد) ملی/,
  phone: /^(شماره )?(همراه|موبایل|تلفن)/, status: /^وضعیت/, lastAction: /^اخرین اقدام/, lastActionDate: /^تاریخ اقدام$/,
};

export function findCasesFile(dir) {
  const f = fs.readdirSync(dir).find(n => /\.xlsx?$/i.test(n) && !n.startsWith('~'));
  return f ? path.join(dir, f) : null;
}

export function parseCasesFile(file) {
  const wb = XLSX.read(fs.readFileSync(file), { type: 'buffer', cellText: true, cellDates: false });
  const cases = [];
  for (const sheetName of wb.SheetNames) {
    const ws = wb.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '' });
    if (!rows.length) continue;
    const header = rows[0].map(h => norm(h));
    const col = {};
    for (const [k, re] of Object.entries(FIXED)) col[k] = header.findIndex(h => re.test(h));
    if (col.fileNo < 0 || col.name < 0) continue;
    const fixedCols = new Set(Object.values(col).filter(i => i >= 0));

    for (let r = 1; r < rows.length; r++) {
      const row = rows[r].map(v => String(v ?? '').trim());
      const fileNo = toEnDigits(row[col.fileNo]).replace(/\D/g, '');
      if (!fileNo) continue;
      const events = [];
      row.forEach((cell, c) => {
        if (fixedCols.has(c) || !cell || isDateLike(cell)) return;
        const left = row[c - 1] ?? '';
        const d = !fixedCols.has(c - 1) && isDateLike(left) ? parseJalali(left) : null;
        events.push({ step: stepKey(cell), action: fixChars(cell), date: d, raw: left || '', col: XLSX.utils.encode_col(c) });
      });
      const g = k => (col[k] >= 0 ? row[col[k]] : '');
      cases.push({
        fileNo,
        name: fixChars(g('name')).replace(/\s+/g, ' ').trim(),
        nationalId: toEnDigits(g('nationalId')).replace(/\D/g, '').padStart(10, '0'),
        phone: (p => p && !p.startsWith('0') ? '0' + p : p)(toEnDigits(g('phone')).replace(/\D/g, '')),
        formed: parseJalali(g('formed')),
        status: fixChars(g('status')).trim(),
        lastAction: fixChars(g('lastAction')).trim(),
        lastActionDate: parseJalali(g('lastActionDate')),
        events,
        sheet: sheetName,
        row: r + 1,
      });
    }
  }
  for (const c of cases) c.key = flat(c.name);
  return cases;
}
