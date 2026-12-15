// 計画の計算・店への割り振り・Excel の読み書き・権限（画面・窓口のまね・node の試験で同じ物を使う）。
//   割り振り: 全体の数から、手で直した店（固定）を引き、残りを前年の売れ方の割合で残りの店へ。端数は大きい余りの順（合計は全体と1つも違わない）。
//   積み上げ: 店の数を直すとその店は固定・全体は店の合計。
//   粗利（計画）＝数量×（平均売価−納価）−売上×ロス率。粗利（実績）は推定＝売上−数量×納価−廃棄×納価。
(function (root) {
  'use strict';

  // ---- 数 ----
  function sum(a) { var s = 0; for (var i = 0; i < a.length; i++) s += a[i] || 0; return s; }
  function fmt(n) { // 3けた区切り（toLocaleString を何千回も呼ばない）
    if (n === null || n === undefined || !isFinite(n)) return '';
    var neg = n < 0; var s = String(Math.round(Math.abs(n)));
    var out = ''; while (s.length > 3) { out = ',' + s.slice(-3) + out; s = s.slice(0, -3); }
    return (neg ? '−' : '') + s + out;
  }
  function kyen(yen) { return fmt(yen / 1000); } // 千円
  function pct(r, digits) { if (r === null || !isFinite(r)) return ''; return (r * 100).toFixed(digits === undefined ? 1 : digits) + '%'; }

  // ---- 割り振り ----
  /** total を weights の割合で配る（fixed: {添字: 数} は固定）。→ { ok, qty[], over } */
  function allocate(total, weights, fixed) {
    fixed = fixed || {};
    var n = weights.length; var qty = new Array(n); var free = [];
    var fixedSum = 0;
    for (var i = 0; i < n; i++) { if (fixed[i] !== undefined) { qty[i] = fixed[i]; fixedSum += fixed[i]; } else free.push(i); }
    var rest = total - fixedSum;
    if (rest < 0) { for (var j = 0; j < free.length; j++) qty[free[j]] = 0; return { ok: false, qty: qty, over: -rest }; }
    if (!free.length) return { ok: rest === 0, qty: qty, over: 0, left: rest };
    var w = free.map(function (k) { return Math.max(0, weights[k] || 0); });
    var ws = sum(w);
    if (ws <= 0) { w = free.map(function () { return 1; }); ws = free.length; } // 前年が無い月は同じ数ずつ
    var base = 0; var rem = [];
    free.forEach(function (k, t) {
      var exact = rest * w[t] / ws; var fl = Math.floor(exact);
      qty[k] = fl; base += fl; rem.push({ k: k, r: exact - fl, w: w[t] });
    });
    rem.sort(function (a, b) { return (b.r - a.r) || (b.w - a.w) || (a.k - b.k); });
    for (var t = 0; t < rest - base; t++) qty[rem[t].k] += 1;
    return { ok: true, qty: qty, over: 0 };
  }

  /** 前年の数（店×12か月）→ 月 m の重み（店ごと）。その月の前年が全店 0 なら年計の割合 */
  function weightsFor(lyRows, m) {
    var w = lyRows.map(function (r) { return r[m] || 0; });
    if (sum(w) > 0) return w;
    return lyRows.map(function (r) { return sum(r); });
  }

  /** 計画の入れ物を作る: total[12]・locks {店番号: {月: 数}} → { total, alloc[店][月], locked {「店の添字:月」: true} } */
  function buildPlan(src, lyRows, stores) {
    var idx = {}; stores.forEach(function (s, i) { idx[s.code] = i; });
    var plan = { total: src.total.slice(), alloc: stores.map(function () { return new Array(12).fill(0); }), locked: {}, ver: src.ver || 1, by: src.by || '', at: src.at || '' };
    Object.keys(src.locks || {}).forEach(function (code) {
      Object.keys(src.locks[code]).forEach(function (m) { if (idx[code] !== undefined) { plan.locked[idx[code] + ':' + m] = true; plan.alloc[idx[code]][Number(m)] = src.locks[code][m]; } });
    });
    for (var m = 0; m < 12; m++) {
      var r = reallocMonth(plan, lyRows, m);
      if (!r.ok) plan.total[m] = sum(plan.alloc.map(function (a) { return a[m]; })); // 見本の固定が全体を超えるとき: 全体を店の合計に
    }
    return plan;
  }
  function fixedOf(plan, m) {
    var f = {}; plan.alloc.forEach(function (a, si) { if (plan.locked[si + ':' + m]) f[si] = a[m]; }); return f;
  }
  /** 月 m を全体の数で割り振り直す（固定の店はそのまま） */
  function reallocMonth(plan, lyRows, m) {
    var r = allocate(plan.total[m], weightsFor(lyRows, m), fixedOf(plan, m));
    if (r.ok) plan.alloc.forEach(function (a, si) { a[m] = r.qty[si]; });
    return r;
  }
  function clonePlan(p) { return { total: p.total.slice(), alloc: p.alloc.map(function (a) { return a.slice(); }), locked: Object.assign({}, p.locked), ver: p.ver, by: p.by, at: p.at }; }
  function emptyPlan(nStores) { return { total: new Array(12).fill(0), alloc: range(nStores).map(function () { return new Array(12).fill(0); }), locked: {}, ver: 0, by: '', at: '' }; }
  /** 全体の数を入れる → { ok, plan, over } */
  function setTotal(plan, lyRows, m, qty) {
    var p = clonePlan(plan); p.total[m] = qty;
    var r = reallocMonth(p, lyRows, m);
    return r.ok ? { ok: true, plan: p } : { ok: false, over: r.over };
  }
  /** 店の数を直す（その店は固定・全体は店の合計） */
  function setStore(plan, si, m, qty) {
    var p = clonePlan(plan); p.alloc[si][m] = qty; p.locked[si + ':' + m] = true;
    p.total[m] = sum(p.alloc.map(function (a) { return a[m]; }));
    return { ok: true, plan: p };
  }
  /** 店を自動に戻す（その店の固定を外し、全体はそのままで割り振り直す） */
  function unlockStore(plan, lyRows, si) {
    var p = clonePlan(plan);
    for (var m = 0; m < 12; m++) { if (p.locked[si + ':' + m]) { delete p.locked[si + ':' + m]; reallocMonth(p, lyRows, m); } }
    return { ok: true, plan: p };
  }
  function storeLocked(plan, si) { for (var m = 0; m < 12; m++) if (plan.locked[si + ':' + m]) return true; return false; }

  // ---- 計画と実績 ----
  /** 数量の計（sis: 店の添字の並び・null は全店／months: 月の添字の並び） */
  function planQty(plan, sis, months) {
    if (!plan) return 0; var s = 0;
    months.forEach(function (m) { if (!sis) s += plan.total[m] || 0; else sis.forEach(function (si) { s += plan.alloc[si][m] || 0; }); });
    return s;
  }
  function planMoney(item, qty) {
    var sales = qty * item.price;
    return { sales: sales, gross: qty * (item.price - item.cost) - sales * (item.loss || 0) / 100 };
  }
  /** 実績（数量・売上・粗利の推定）。data: { act, waste, actPrice }・months は実績のある月だけ渡す */
  function actual(data, item, sis, months, nStores) {
    var a = data.act[item.id], w = data.waste[item.id], pr = data.actPrice[item.id];
    var qty = 0, sales = 0, wq = 0;
    if (!a) return { qty: 0, sales: 0, gross: 0, waste: 0 };
    (sis || range(nStores)).forEach(function (si) { months.forEach(function (m) { var q = a[si][m] || 0; qty += q; sales += q * (pr[m] || item.price); if (w) wq += w[si][m] || 0; }); });
    return { qty: qty, sales: sales, gross: sales - qty * item.cost - wq * item.cost, waste: wq };
  }
  function lyQty(lyRows, sis, months) {
    if (!lyRows) return 0;
    var s = 0; (sis || range(lyRows.length)).forEach(function (si) { months.forEach(function (m) { s += lyRows[si][m] || 0; }); }); return s;
  }
  function range(n) { var a = []; for (var i = 0; i < n; i++) a.push(i); return a; }

  // ---- 権限（窓口のまねは毎回これで確かめる・画面はこれで欄を薄くする）----
  var can = {
    editItem: function (me, item) { return !!me && (me.role === 'admin' || (me.role === 'buyer' && me.dept === item.dept)); },
    addItem: function (me, dept) { return !!me && (me.role === 'admin' || (me.role === 'buyer' && me.dept === dept)); },
    comment: function (me, item, storeCode) {
      if (!me) return false;
      if (me.role === 'admin') return true;
      if (me.role === 'buyer') return me.dept === item.dept;
      if (me.role === 'store') return !!storeCode && storeCode === me.store;
      return false;
    }
  };

  // ---- 字の直し ----
  function nfkc(s) { return String(s === null || s === undefined ? '' : s).normalize('NFKC'); }
  /** 数の欄を読む → { ok, value }（空は value: null）。全角・カンマ・円・個・空白を外す */
  function readNum(v, opts) {
    opts = opts || {};
    function check(n) {
      if (!opts.allowNegative && n < 0) return { ok: false };
      if (opts.integer && Math.round(n) !== n) return { ok: true, value: Math.round(n) };
      return { ok: true, value: n };
    }
    if (v === null || v === undefined || v === '') return { ok: true, value: null };
    if (typeof v === 'number') return isFinite(v) ? check(v) : { ok: false };
    var s = nfkc(v).replace(/[,\s円個%％]/g, '').replace(/^[−ー‐]/, '-');
    if (s === '') return { ok: true, value: null };
    if (!/^-?\d+(\.\d+)?$/.test(s)) return { ok: false };
    return check(Number(s));
  }
  function janOf(s) { return nfkc(s).replace(/\s/g, ''); }
  function janOk(s) {
    s = janOf(s);
    if (!/^\d{8}$|^\d{13}$/.test(s)) return false;
    var d = s.split('').map(Number); var check = d.pop(); var t = 0;
    for (var i = d.length - 1, k = 0; i >= 0; i--, k++) t += d[i] * (k % 2 === 0 ? 3 : 1);
    return (10 - t % 10) % 10 === check;
  }

  // ---- Excel（計画のひな型）----
  var HEADS = ['行の番号', '版', '部門', '分類', 'JAN', '品名', 'メーカー', '規格', '平均売価', '納価', 'ロス率'];
  var KEYS = ['id', 'ver', 'dept', 'cat', 'jan', 'name', 'maker', 'spec', 'price', 'cost', 'loss'];
  var FIRST_ROW = 5, FIRST_MONTH_COL = 12; // L 列から 12 か月
  function monthLabels(months) { return months.map(function (m) { return m + '月'; }); }

  /** ひな型の部品の JSON（{部品の名前: XML の字}・make_proto_data.py が作る）→ Zip.writeZip に渡す並び [{ name, text }]。
   *  画面も試験も、これを通して組む（手元と公開で同じ道）。受け取るのは xlsx の決まった部品の名前だけ（__proto__・../ ・知らない名前は止める）・中身は XML の字だけ・全部で 4MB まで。
   *  失敗の文はどこが違うかを言わない（1つだけ） */
  var TPL_NAME = /^(\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(app|core)\.xml|xl\/(workbook|styles|sharedStrings)\.xml|xl\/_rels\/workbook\.xml\.rels|xl\/theme\/theme[1-9]\.xml|xl\/worksheets\/sheet[1-9]\.xml)$/;
  var TPL_NEED = ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml'];
  var TPL_MAX = 4 * 1024 * 1024;
  function templateFiles(parts) {
    function bad() { var e = new Error('ひな型の形が違います。'); e.userMessage = e.message; return e; }
    if (!parts || typeof parts !== 'object' || Array.isArray(parts)) throw bad();
    var names = Object.keys(parts), total = 0, files = [];
    for (var i = 0; i < names.length; i++) {
      var n = names[i], t = parts[n];
      if (!TPL_NAME.test(n) || typeof t !== 'string' || !/^\s*</.test(t)) throw bad();
      total += t.length; if (total > TPL_MAX) throw bad();
      files.push({ name: n, text: t });
    }
    if (TPL_NEED.some(function (x) { return names.indexOf(x) < 0; })) throw bad();
    files.sort(function (a, b) { return (b.name === '[Content_Types].xml') - (a.name === '[Content_Types].xml'); }); // 目録を先頭に
    return files;
  }

  /** ひな型に値を入れる → xlsx の bytes。Book＝BumonBook・X＝YakuinXlsx */
  async function writePlanBook(Book, X, templateBytes, rows, title) {
    var wb = await Book.openWorkbook(templateBytes);
    var md = wb.model('計画');
    var capacity = 0; md.rows.forEach(function (r) { if (r.r >= FIRST_ROW) capacity = Math.max(capacity, r.r - FIRST_ROW + 1); });
    if (rows.length > capacity) throw new Error('ひな型の行（' + capacity + '）より単品が多いです。');
    function str(ref, t) { md.set(ref, (t === '' || t === null || t === undefined) ? { kind: 'blank' } : { kind: 'str', sstIndex: wb.addString(String(t)) }); }
    function num(ref, n) { md.set(ref, (n === null || n === undefined || n === '') ? { kind: 'blank' } : { kind: 'num', value: Number(n) }); }
    if (title) str('C1', title);
    rows.forEach(function (row, i) {
      var r = FIRST_ROW + i;
      str('A' + r, row.id); num('B' + r, row.ver); str('C' + r, row.dept); str('D' + r, row.cat); str('E' + r, row.jan);
      str('F' + r, row.name); str('G' + r, row.maker); str('H' + r, row.spec); num('I' + r, row.price); num('J' + r, row.cost); num('K' + r, row.loss);
      for (var m = 0; m < 12; m++) num(X.colName(FIRST_MONTH_COL + m) + r, row.months[m]);
    });
    wb.compute('計画');
    return wb.save();
  }

  /** 上げた本の1枚目を読む（見出しの名前で列を決める）→ { rows, problems } */
  function readPlanGrid(grid, months) {
    var labels = monthLabels(months);
    var headRow = null, col = {};
    for (var r = 1; r <= Math.min(grid.maxRow, 15) && headRow === null; r++) {
      var found = {};
      for (var c = 1; c <= grid.maxCol; c++) {
        var v = grid.value(r, c); if (typeof v !== 'string') continue;
        var t = nfkc(v).replace(/\s/g, '');
        for (var k = 0; k < HEADS.length; k++) if (found[KEYS[k]] === undefined && t.indexOf(nfkc(HEADS[k])) === 0) { found[KEYS[k]] = c; break; }
        for (var m = 0; m < labels.length; m++) if (t === nfkc(labels[m])) found['m' + m] = c;
      }
      if (found.name !== undefined && found.jan !== undefined) { headRow = r; col = found; }
    }
    if (headRow === null) return { rows: [], problems: ['見出しの行（JAN・品名）が見つかりません。画面で書き出した Excel を使ってください。'] };
    var missing = labels.filter(function (h, m) { return col['m' + m] === undefined; });
    if (missing.length) return { rows: [], problems: ['月の列が足りません（' + missing.join('・') + '）。'] };
    var rows = [];
    for (var rr = headRow + 1; rr <= grid.maxRow; rr++) {
      var row = { rowNo: rr, months: [] }; var any = false;
      KEYS.forEach(function (key) { var c2 = col[key]; var v2 = c2 ? grid.value(rr, c2) : null; row[key] = v2; if (key !== 'ver' && key !== 'id' && v2 !== null && v2 !== '') any = true; });
      for (var mm = 0; mm < 12; mm++) { var v3 = grid.value(rr, col['m' + mm]); row.months.push(v3); if (v3 !== null && v3 !== '' && v3 !== 0) any = true; }
      if (!any) continue; // 空の行（書式だけ）
      rows.push(row);
    }
    return { rows: rows, problems: [] };
  }

  /**
   * 上げた行を、いまの中身と見比べる。→ [{ kind, rowNo, item, next, fields, reason }]
   *   kind: add（新しい商品）・change（変わる）・same（同じ）・bad（読めない・入れない）・conflict（画面で後から直した行）
   */
  function diffImport(rows, state, me) {
    // 鍵は Excel から来る字なので、入れ物の持つ名前（__proto__・constructor など）を引かない空の入れ物にする
    var byId = Object.create(null), byJan = Object.create(null); state.items.forEach(function (it) { byId[it.id] = it; byJan[it.jan] = it; });
    var deptNames = state.depts.map(function (d) { return d.name; });
    var seen = Object.create(null); var out = [];
    rows.forEach(function (row) {
      var id = row.id ? nfkc(row.id).trim() : ''; var jan = row.jan === null || row.jan === undefined ? '' : janOf(row.jan);
      var item = (id && byId[id]) || (jan && byJan[jan]) || null;
      var key = item ? item.id : 'J' + jan;
      function bad(reason) { out.push({ kind: 'bad', rowNo: row.rowNo, item: item, reason: reason, name: row.name }); }
      if (seen[key]) return bad('上の ' + seen[key] + ' 行目と同じ商品です（上の行を使います）');
      seen[key] = row.rowNo;
      var next = { months: [] }; var badMsg = null;
      [['price', '平均売価'], ['cost', '納価'], ['loss', 'ロス率']].forEach(function (f) {
        var r = readNum(row[f[0]]); if (!r.ok) badMsg = badMsg || (f[1] + 'が数ではありません');
        next[f[0]] = r.value;
      });
      for (var m = 0; m < 12; m++) {
        var r = readNum(row.months[m], { integer: true });
        if (!r.ok) { badMsg = badMsg || (state.meta.months[m] + '月の数量が読めません（0 以上の数）'); break; }
        next.months.push(r.value === null ? 0 : r.value);
      }
      ['name', 'maker', 'spec', 'cat', 'dept'].forEach(function (k) { next[k] = row[k] === null || row[k] === undefined ? '' : nfkc(row[k]).trim(); });
      if (next.loss !== null && (next.loss < 0 || next.loss > 100)) badMsg = badMsg || 'ロス率は 0〜100 で入れます';
      if (badMsg) return bad(badMsg);
      if (!item) { // 新しい商品
        if (!jan) return bad('JAN がありません');
        if (!janOk(jan)) return bad('JAN の桁が合いません');
        if (!next.name) return bad('品名がありません');
        if (deptNames.indexOf(next.dept) < 0) return bad('部門の名前が違います（' + deptNames.join('・') + '）');
        if (!can.addItem(me, next.dept)) return bad('担当の部門ではありません');
        if (next.price === null || next.cost === null) return bad('平均売価と納価を入れます');
        next.jan = jan; if (next.loss === null) next.loss = (state.depts.filter(function (d) { return d.name === next.dept; })[0] || {}).loss || 0;
        return out.push({ kind: 'add', rowNo: row.rowNo, item: null, next: next, fields: [] });
      }
      if (!can.editItem(me, item)) return bad('担当の部門ではありません');
      if (next.price === null) next.price = item.price; if (next.cost === null) next.cost = item.cost; if (next.loss === null) next.loss = item.loss;
      if (!next.name) next.name = item.name;
      var plan = state.plans[item.id];
      var fields = [];
      ['name', 'maker', 'spec', 'price', 'cost', 'loss'].forEach(function (k) { if (String(next[k]) !== String(item[k] === null || item[k] === undefined ? '' : item[k])) fields.push(k); });
      for (var mm = 0; mm < 12; mm++) { if ((plan ? plan.total[mm] : 0) !== next.months[mm]) fields.push('m' + mm); }
      var fileVer = readNum(row.ver).value;
      var kind = fields.length ? 'change' : 'same';
      if (fields.length && fileVer !== null && fileVer < item.ver) kind = 'conflict';
      out.push({ kind: kind, rowNo: row.rowNo, item: item, next: next, fields: fields, fileVer: fileVer });
    });
    return out;
  }

  var api = {
    sum: sum, fmt: fmt, kyen: kyen, pct: pct, range: range,
    allocate: allocate, weightsFor: weightsFor, buildPlan: buildPlan, emptyPlan: emptyPlan, setTotal: setTotal, setStore: setStore, unlockStore: unlockStore, storeLocked: storeLocked, clonePlan: clonePlan,
    planQty: planQty, planMoney: planMoney, actual: actual, lyQty: lyQty,
    can: can, readNum: readNum, janOk: janOk, nfkc: nfkc,
    HEADS: HEADS, templateFiles: templateFiles, writePlanBook: writePlanBook, readPlanGrid: readPlanGrid, diffImport: diffImport
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PlanCore = api;
})(typeof self !== 'undefined' ? self : this);
