// node tests/cpk-test.js [実データ照合用JSON]
const assert = require('assert');
const CPK = require('../cpk/stats.js');
global.window = {}; require('../cpk/sample.js');
const demo = global.window.CPK_DEMO;
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const near = (a, b, e, m) => ok(Math.abs(a - b) <= e, m + ': ' + a + ' vs ' + b);

// 手計算できる例: 両側公差 10 ±0.1、値 9.98,10.00,10.02,10.01,9.99
let st = CPK.stats([9.98, 10.0, 10.02, 10.01, 9.99], { tol: 'both', nominal: 10, plus: 0.1, minus: -0.1 }, 1.33);
near(st.mean, 10.0, 1e-9, 'mean'); near(st.s, Math.sqrt(0.001 / 4 * 1 + 0) , 0.0005, 's ≈ 0.0158');
near(st.cp, 0.2 / (6 * st.s), 1e-9, 'cp'); near(st.cpk, 0.1 / (3 * st.s), 1e-9, 'cpk centered');
ok(st.level === 'ok', 'ok judge');
// 片側
st = CPK.stats([5.1, 5.2, 5.15, 5.18], { tol: 'upper', nominal: 5.5, plus: 0, minus: 0 }, 1.33);
ok(st.cp === null, 'upper-only has no Cp'); ok(st.cpk > 1.33, 'upper cpk');
// 公差外れ
st = CPK.stats([10, 10.01, 10.3], { tol: 'both', nominal: 10, plus: 0.1, minus: -0.1 }, 1.33);
ok(st.level === 'tol', 'out of tolerance');
// 範囲境界は公差内（浮動小数誤差で落とさない）
st = CPK.stats([10.1, 10.0, 9.9], { tol: 'both', nominal: 10, plus: 0.1, minus: -0.1 }, 1.33);
ok(st.level !== 'tol', 'edge is in tolerance');
// n<2
st = CPK.stats([10], { tol: 'both', nominal: 10, plus: 0.1, minus: -0.1 }, 1.33);
ok(st.cpk === null, 'n=1 no cpk');
// 規格なし
st = CPK.stats([1, 2, 3], { tol: 'none' }, 1.33);
ok(st.level === null || st.cpk === null, 'no spec');

// parseCell
ok(CPK.parseCell('13,94') === 13.94 && CPK.parseCell('13·94') === 13.94 && CPK.parseCell('ok') === 'OK' && CPK.parseCell('abc') === null, 'parseCell');
// モデル応答（コードフェンス付き・前置き付き）
const r = CPK.parseModelReply('結果です\n```json\n{"samples":[{"no":61,"values":{"A":13.94,"K":"OK","B":"6,51"}}],"uncertain":[{"no":63,"item":"B","read":"6.57","alt":"6.51","reason":"x"}]}\n```');
ok(r.samples.length === 1 && r.samples[0].values.B === 6.51 && r.samples[0].values.K === 'OK' && r.uncertain.length === 1, 'parseModelReply');
let threw = false; try { CPK.parseModelReply('読めませんでした'); } catch (e) { threw = true; }
ok(threw, 'bad reply throws');
// suspects: 書き間違い（6.152 → 0.152）を拾う
const base = Array.from({ length: 30 }, (_, i) => ({ no: i + 1, v: 6.15 + ((i * 7) % 11 - 5) * 0.004 }));
base.push({ no: 99, v: 0.152 });
ok(CPK.suspects(base, { tol: 'both', nominal: 6.15, plus: 0.1, minus: -0.1 }).includes(99), 'suspect outlier');
ok(!CPK.suspects(base.slice(0, 30), { tol: 'both', nominal: 6.15, plus: 0.1, minus: -0.1 }).length, 'no false suspects');

// デモ
const want = { A: 'ok', B: 'ok', C: 'improve', D: 'tol', E: 'ok', F: 'ng' };
demo.items.forEach((it) => { const s = CPK.stats(CPK.sampleValues(demo, it.id).map((p) => p.v), it, demo.thr); ok(s.level === want[it.id], 'demo ' + it.id + ' ' + s.level); });
ok(CPK.evalCsv(demo).split('\n').length > demo.items.length, 'csv');

// 実データ照合（任意）
const real = process.argv[2] || process.env.CPK_REAL;
if (real) {
  const { backup, expect } = JSON.parse(require('fs').readFileSync(real, 'utf8'));
  let bad = 0;
  backup.items.forEach((it) => {
    const e = expect[it.id]; if (!e) return;
    const s = CPK.stats(CPK.sampleValues(backup, it.id).map((p) => p.v), it, backup.thr);
    const chk = (k, tol) => { if (e[k] == null || s[k] == null) { if (e[k] != null || s[k] != null) { bad++; console.log('MISMATCH', it.id, k, e[k], s[k]); } return; } if (Math.abs(e[k] - s[k]) > tol) { bad++; console.log('MISMATCH', it.id, k, e[k], s[k]); } };
    chk('n', 0); chk('mean', 1e-6); chk('max', 1e-9); chk('min', 1e-9); chk('s', 1e-6); chk('cp', 1e-4); chk('cpk', 1e-4);
    if (e.judge && !String(s.judge).startsWith(String(e.judge).replace(/\s*\(.*$/, ''))) { bad++; console.log('JUDGE', it.id, e.judge, s.judge); }
    n++;
  });
  assert.strictEqual(bad, 0, '実データの不一致 ' + bad);
}
console.log('OK', n, 'checks');
