// نگهداری پرونده‌ها در حافظه و محاسبه‌ی تحلیل‌ها (۴۴ ردیف؛ محاسبه در چند میلی‌ثانیه)
import fs from 'node:fs';
import { config } from '../config.js';
import { parseCasesFile, findCasesFile } from './parse.js';
import { analyzeCase, STAGE_LABEL } from './analyze.js';
import { today, fmtJ } from '../dates.js';
import { flat, norm, similarity, toEnDigits } from '../normalize.js';
import { STEPS } from './steps.js';

let state = { file: null, mtime: 0, cases: [], day: '', analyses: [] };

export function loadCases(force = false) {
  const file = findCasesFile(config.sourceDir);
  if (!file) { state = { ...state, cases: [], analyses: [] }; return state; }
  const mtime = fs.statSync(file).mtimeMs;
  if (force || file !== state.file || mtime !== state.mtime) state = { file, mtime, cases: parseCasesFile(file), day: '', analyses: [] };
  const ref = today();
  const day = fmtJ(ref);
  if (state.day !== day) state.analyses = state.cases.map(c => analyzeCase(c, ref)), state.day = day;
  return state;
}

export const analyses = () => loadCases().analyses;

// ---------- یافتن پرونده با شماره/کدملی/همراه ----------
export function findByNumbers(text) {
  const digits = (toEnDigits(text).match(/\d{6,}/g) || []);
  if (!digits.length) return [];
  const out = new Set();
  for (const a of analyses()) for (const d of digits) {
    if (a.fileNo === d || (d.length >= 6 && a.fileNo.endsWith(d)) || a.nationalId === d || a.phone === d || a.phone.endsWith(d.replace(/^0/, '')) && d.length >= 10) out.add(a);
  }
  return [...out];
}

// ---------- یافتن متقاضی با نام (تحمل غلط تایپی/خطای تشخیص گفتار) ----------
const NAME_FILLER = new Set(['پرونده', 'پرونده ی', 'خانم', 'اقای', 'آقای', 'مراحل', 'اقدامات', 'وضعیت', 'روند', 'را', 'بگو', 'نشان', 'بده', 'توضیح', 'گزارش', 'ی', 'تحلیل', 'سرکار', 'جناب']);
export function findByName(text) {
  const qn = norm(text);
  const qFlat = qn.replace(/\s+/g, '');
  const qTokens = qn.split(' ').filter(Boolean);
  const people = new Map();
  for (const a of analyses()) { const k = flat(a.name); if (!people.has(k)) people.set(k, { name: a.name, key: k, files: [] }); people.get(k).files.push(a); }

  const scored = [];
  for (const p of people.values()) {
    if (p.key.length >= 5 && qFlat.includes(p.key)) { scored.push({ ...p, score: 1, exact: true }); continue; }
    const nt = norm(p.name).split(' ').filter(Boolean);
    let hit = 0, lastHit = false;
    nt.forEach((t, i) => {
      const ok = qTokens.some(w => w === t || (t.length >= 4 && w.length >= 4 && similarity(w, t) >= 0.8));
      if (ok) { hit++; if (i === nt.length - 1) lastHit = true; }
    });
    // نام‌های چندبخشی چسبیده («سیدعزیزاله» = «سید عزیزاله»)
    if (hit < nt.length && nt.length > 1) {
      const fl = flat(p.name);
      for (let i = 0; i < qTokens.length; i++) for (let j = i + 1; j <= Math.min(qTokens.length, i + 4); j++) {
        const chunk = qTokens.slice(i, j).join('');
        if (chunk.length >= 5 && similarity(chunk, fl) >= 0.85) { hit = nt.length; lastHit = true; }
      }
    }
    if (!hit) continue;
    const score = hit / nt.length;
    if (score === 1 || lastHit) scored.push({ ...p, score, exact: false });
    // فقط نام کوچک («سونیا»): وقتی سؤال تقریباً فقط همان نام است و نام کوچک عیناً آمده
    else if (nt[0].length >= 3 && qTokens.includes(nt[0]) && qTokens.filter(w => !NAME_FILLER.has(w)).length <= 1) scored.push({ ...p, score: score * 0.9, exact: false, firstOnly: true });
  }
  const full = scored.filter(s => s.score === 1);
  return (full.length ? full : scored).sort((a, b) => b.score - a.score);
}

// ---------- تحلیل‌های گروهی (سؤالات ۳-۱ تا ۳-۶ سند مراحل اجرایی) ----------
const row = a => ({
  fileNo: a.fileNo, name: a.name, status: a.status, stage: STAGE_LABEL[a.stage], stageKey: a.stage,
  formed: fmtJ(a.formed), approveToDecision: a.durations.approveToDecision, sinceApprove: a.durations.sinceApprove,
  score: a.score, fails: a.counts.fail, warns: a.counts.warn,
});

export function awaitingExpert() {
  return analyses().filter(a => a.flags.awaitingExpert).sort((x, y) => y.flags.awaitingExpert.days - x.flags.awaitingExpert.days)
    .map(a => ({ ...row(a), days: a.flags.awaitingExpert.days, since: fmtJ(a.flags.awaitingExpert.since), from: STEPS[a.flags.awaitingExpert.from].short }));
}
export function overdue() {
  return analyses().filter(a => a.flags.overdue).sort((x, y) => y.flags.overdue.lateDays - x.flags.overdue.lateDays)
    .map(a => ({ ...row(a), days: a.flags.overdue.days, lateDays: a.flags.overdue.lateDays, decided: a.flags.overdue.decided, result: a.flags.overdue.decided ? 'تصمیم دیرتر از ۶ ماه' : 'هنوز بدون تصمیم' }));
}
export function fast() {
  return analyses().filter(a => a.flags.fast).sort((x, y) => x.flags.fast.days - y.flags.fast.days)
    .map(a => ({ ...row(a), days: a.flags.fast.days, decision: STEPS[a.flags.fast.step].short }));
}
export function duplicates() {
  return analyses().filter(a => a.flags.duplicate)
    .map(a => ({ ...row(a), decisions: a.flags.duplicate.steps.map(s => STEPS[s].short).join(' + '), contradictory: a.flags.duplicate.contradictory }));
}
export function violations() {
  return analyses().filter(a => a.counts.fail).sort((x, y) => y.counts.fail - x.counts.fail || x.score - y.score)
    .map(a => ({ ...row(a), issues: a.checks.filter(c => c.status === 'fail').map(c => c.title).join('، ') }));
}
export function byStep(step, present = true) {
  return analyses().filter(a => a.timeline.some(t => t.step === step) === present).map(row);
}
export function byStatus(re) { return analyses().filter(a => re.test(a.status) || re.test(STAGE_LABEL[a.stage])).map(row); }
export function byFormedYear(y) { return analyses().filter(a => a.formed?.jy === y).map(row); }
export function rankingDuration(order = 'desc') {
  const list = analyses().filter(a => a.durations.approveToDecision != null);
  list.sort((x, y) => order === 'asc' ? x.durations.approveToDecision - y.durations.approveToDecision : y.durations.approveToDecision - x.durations.approveToDecision);
  return list.map(row);
}

export function overview() {
  const all = analyses();
  const count = (arr, f) => arr.reduce((m, x) => { const k = f(x); if (k != null) m[k] = (m[k] || 0) + 1; return m; }, {});
  const decided = all.filter(a => a.durations.approveToDecision != null);
  const avg = decided.length ? Math.round(decided.reduce((s, a) => s + a.durations.approveToDecision, 0) / decided.length) : null;
  const sortedD = decided.map(a => a.durations.approveToDecision).sort((a, b) => a - b);
  const median = sortedD.length ? sortedD[Math.floor(sortedD.length / 2)] : null;
  const ruleFails = {};
  for (const a of all) for (const c of a.checks) if (c.status === 'fail') ruleFails[c.title] = (ruleFails[c.title] || 0) + 1;
  const months = count(all.filter(a => a.formed), a => `${a.formed.jy}/${String(a.formed.jm).padStart(2, '0')}`);
  const stepFreq = {};
  for (const a of all) for (const t of new Set(a.timeline.map(t => t.step))) stepFreq[t] = (stepFreq[t] || 0) + 1;
  return {
    total: all.length,
    people: new Set(all.map(a => flat(a.name))).size,
    byStatus: count(all, a => a.status || 'نامشخص'),
    byStage: count(all, a => STAGE_LABEL[a.stage]),
    outcomes: count(all.filter(a => a.flags.outcome), a => ({ positive: 'رأی مثبت', negative: 'رأی منفی', reject: 'رد درخواست', other: 'تصمیم هیأت' })[a.flags.outcome]),
    avgApproveToDecision: avg, medianApproveToDecision: median, decidedCount: decided.length,
    awaitingExpert: all.filter(a => a.flags.awaitingExpert).length,
    overdue: all.filter(a => a.flags.overdue).length,
    fast: all.filter(a => a.flags.fast).length,
    duplicates: all.filter(a => a.flags.duplicate).length,
    withFails: all.filter(a => a.counts.fail).length,
    ruleFails,
    formedByMonth: Object.fromEntries(Object.entries(months).sort()),
    stepFrequency: Object.fromEntries(Object.entries(stepFreq).map(([k, v]) => [STEPS[k].short, v]).sort((a, b) => b[1] - a[1])),
    durations: decided.map(a => ({ name: a.name, fileNo: a.fileNo, days: a.durations.approveToDecision, outcome: a.flags.outcome })).sort((a, b) => a.days - b.days),
    reference: fmtJ(today()),
  };
}

export function getCase(fileNo) { return analyses().find(a => a.fileNo === fileNo) || null; }
export const caseNames = () => [...new Set(analyses().map(a => a.name))];
