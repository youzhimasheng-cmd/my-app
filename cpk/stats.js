'use strict';
/* 工程能力（Cp / Cpk）の計算と、読み取り結果の整形。画面に依存しない関数だけを置く。
   計算式・判定は「CPK評価表_H14」のExcelと同じ:
     Cp  = 公差幅 / (6 s)            （上下限そろっているときだけ）
     Cpk = 両側: min[(USL-x̄)/3s, (x̄-LSL)/3s] / 片側上限: (USL-x̄)/3s / 片側下限: (x̄-LSL)/3s
     s   = 標本標準偏差（n-1）
     判定: 規格外の値がある→公差外れ / Cpk≧基準→合格 / 1.00≦Cpk→要改善 / それ未満→能力不足 */
(function (root) {
  const r6 = (x) => Math.round(x * 1e6) / 1e6;

  // 項目 it = { id, label, tol: 'both'|'upper'|'lower'|'none', nominal, plus, minus }
  function limits(it) {
    const nom = Number(it.nominal);
    if (it.tol === 'none' || it.nominal === null || it.nominal === undefined || it.nominal === '' || !isFinite(nom)) {
      return { usl: null, lsl: null };
    }
    const p = Number(it.plus) || 0, m = Number(it.minus) || 0;
    return {
      usl: it.tol === 'lower' ? null : r6(nom + p),
      lsl: it.tol === 'upper' ? null : r6(nom + m),
    };
  }

  function numbers(values) {
    return values.filter((v) => typeof v === 'number' && isFinite(v));
  }

  const JUDGE = {
    ok: '合格 (OK)',
    improve: '要改善',
    ng: '能力不足 (NG)',
    tol: '公差外れ (NG)',
  };

  function stats(values, it, thr) {
    const v = numbers(values);
    const n = v.length;
    const out = { n, mean: null, max: null, min: null, range: null, s: null, cp: null, cpk: null, judge: '', level: '', usl: null, lsl: null };
    const { usl, lsl } = limits(it);
    out.usl = usl; out.lsl = lsl;
    if (n === 0) return out;
    const mean = v.reduce((a, b) => a + b, 0) / n;
    out.mean = mean;
    out.max = Math.max(...v);
    out.min = Math.min(...v);
    out.range = out.max - out.min;
    if (n < 2) return out;
    const s = Math.sqrt(v.reduce((a, b) => a + (b - mean) * (b - mean), 0) / (n - 1));
    out.s = s;
    if (!(s > 0)) return out;
    if (usl !== null && lsl !== null) out.cp = (usl - lsl) / (6 * s);
    const up = usl !== null ? (usl - mean) / (3 * s) : null;
    const lo = lsl !== null ? (mean - lsl) / (3 * s) : null;
    if (up !== null && lo !== null) out.cpk = Math.min(up, lo);
    else if (up !== null) out.cpk = up;
    else if (lo !== null) out.cpk = lo;
    if (out.cpk === null) return out;
    const outOfTol = (usl !== null && r6(out.max - usl) > 0) || (lsl !== null && r6(out.min - lsl) < 0);
    if (outOfTol) out.level = 'tol';
    else if (out.cpk >= thr) out.level = 'ok';
    else if (out.cpk >= 1) out.level = 'improve';
    else out.level = 'ng';
    out.judge = JUDGE[out.level];
    return out;
  }

  // 他の値から大きく外れた値（読み違い・書き損じの疑い）の番号を返す。
  // pairs: [{no, v}]。規格外そのものは別（画面で赤くする）なので、ここでは「周りと比べて不自然か」だけ見る。
  function suspects(pairs, it) {
    const v = pairs.filter((p) => typeof p.v === 'number' && isFinite(p.v));
    if (v.length < 5) return [];
    const sorted = v.map((p) => p.v).sort((a, b) => a - b);
    const med = sorted[Math.floor(sorted.length / 2)];
    const dev = sorted.map((x) => Math.abs(x - med)).sort((a, b) => a - b);
    const mad = dev[Math.floor(dev.length / 2)];
    const sigma = 1.4826 * mad;
    const { usl, lsl } = limits(it);
    const width = usl !== null && lsl !== null ? usl - lsl : 0;
    const floor = Math.max(Math.abs(med) * 0.02, 1e-6);
    const th = Math.max(width, 8 * sigma, width ? 0 : floor);
    return v.filter((p) => Math.abs(p.v - med) > th).map((p) => p.no);
  }

  // 手書きの文字列 → 数値 / 'OK' / null
  function parseCell(x) {
    if (x === null || x === undefined) return null;
    if (typeof x === 'number') return isFinite(x) ? x : null;
    let t = String(x).trim();
    if (!t) return null;
    if (/^(ok|o\.k\.?|合格|○)$/i.test(t)) return 'OK';
    if (/^(ng|n\.g\.?|不合格|×)$/i.test(t)) return 'NG';
    t = t.replace(/[·・，,．]/g, '.').replace(/\s+/g, '').replace(/[Oo](?=\d|\.)/g, '0');
    if (!/^[+-]?\d*\.?\d+$/.test(t)) return null;
    const n = parseFloat(t);
    return isFinite(n) ? n : null;
  }

  // Claude の返答（JSON文字列を含む文章）→ { samples:[{no, values:{id:val}}], uncertain:[{no,item,read,alt,reason}] }
  function parseModelReply(text) {
    const m = String(text).match(/\{[\s\S]*\}/);
    if (!m) throw new Error('読み取り結果を解釈できませんでした。');
    let obj;
    try { obj = JSON.parse(m[0]); } catch (e) { throw new Error('読み取り結果を解釈できませんでした。'); }
    const okId = (id) => /^[A-Z]{1,2}$/.test(id);
    const samples = [];
    (obj.samples || []).forEach((s) => {
      const no = s.no === null || s.no === undefined || s.no === '' ? null : parseInt(String(s.no).replace(/\D/g, ''), 10);
      const values = {};
      Object.entries(s.values || {}).forEach(([k, raw]) => {
        const id = String(k).trim().toUpperCase();
        if (!okId(id)) return;
        const val = parseCell(raw);
        if (val !== null) values[id] = val;
      });
      samples.push({ no: Number.isFinite(no) ? no : null, values });
    });
    const uncertain = (obj.uncertain || []).map((u) => ({
      no: u.no === null || u.no === undefined ? null : parseInt(String(u.no).replace(/\D/g, ''), 10),
      item: String(u.item || '').trim().toUpperCase(),
      read: u.read === undefined || u.read === null ? '' : String(u.read),
      alt: u.alt === undefined || u.alt === null ? '' : String(u.alt),
      reason: String(u.reason || '').trim(),
    })).filter((u) => okId(u.item));
    return { samples, uncertain };
  }

  function csvEscape(x) {
    const t = x === null || x === undefined ? '' : String(x);
    return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  }

  // 評価一覧のCSV（項目ごとに1行）
  function evalCsv(data) {
    const head = ['項目', '名称', '規格タイプ', '基準寸法', '上許容差', '下許容差', 'USL', 'LSL', 'n', '平均', 'MAX', 'MIN', 'R', 's', 'Cp', 'Cpk', '判定'];
    const tolName = { both: '両側公差', upper: '片側上限', lower: '片側下限', none: '対象外' };
    const rows = [head];
    data.items.forEach((it) => {
      const st = stats(sampleValues(data, it.id).map((p) => p.v), it, data.thr);
      if (st.n === 0) return;
      const f = (x, d) => (x === null ? '' : x.toFixed(d));
      rows.push([it.id, it.label || '', tolName[it.tol], it.nominal, it.plus, it.minus, st.usl, st.lsl, st.n, f(st.mean, 4), f(st.max, 4), f(st.min, 4), f(st.range, 4), f(st.s, 5), f(st.cp, 2), f(st.cpk, 2), st.judge]);
    });
    return rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
  }

  // data.samples[id][no] → [{no, v}]（番号順。数値のみ）
  function sampleValues(data, id) {
    const m = (data.samples && data.samples[id]) || {};
    return Object.keys(m).map(Number).sort((a, b) => a - b)
      .filter((no) => typeof m[no] === 'number')
      .map((no) => ({ no, v: m[no] }));
  }

  const api = { limits, stats, suspects, parseCell, parseModelReply, evalCsv, sampleValues, JUDGE, r6 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CPK = api;
})(typeof window !== 'undefined' ? window : globalThis);
