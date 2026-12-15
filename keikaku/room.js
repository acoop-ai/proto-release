// 上位単品の年間販売計画の部屋（ヒッスルの中に足せる形）。KeikakuRoom.mount(本文の箱, 窓口, { side, search, save, data })
//   ① 計画を書く（全店の合計を月ごと・Excel を出す／上げる）② 店への割り振り（前年の売れ方で自動・店ごとに直せる）③ 進み具合を見る（全体→エリア→店・コメント）
//   入力は保存ボタンなしの自動保存（手が止まって 0.7 秒・欄を離れたらすぐ）。打っている間は表を描き直さない（その行の計だけ直す）。
//   窓口（api）は、試作は api_fake.js・本番は GAS。だれが何をできるかは窓口が毎回確かめる（画面の薄い欄は目印だけ）。
//   Excel を上げるのは積み上げ式（何度選んでも積む・同じファイルは1回・同じ単品は上の行）。見比べてから「この内容で入れる」。
(function (root) {
  'use strict';
  var P = root.PlanCore, SN = root.SearchNorm;
  var VIEWS = [
    { id: 'plan', no: '1', name: '計画を書く', lead: '月ごとの数量（全店の合計）を入れます。店への割り振りは前年の売れ方で自動です。' },
    { id: 'alloc', no: '2', name: '店への割り振り', lead: '全体を入れると、手で直した店（手）を除いて、前年の売れ方で店へ配ります。店の数を直すと全体は店の合計になります。' },
    { id: 'prog', no: '3', name: '進み具合を見る', lead: '単品の行を押すと、エリア・店と、振り返り（A）・次の手（PD）が開きます。' }
  ];
  var R = null;

  // ---- 小さな道具 ----
  function esc(s) { return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function $(sel, el) { return (el || document).querySelector(sel); }
  function $$(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }
  function deptOf(name) { return R.D.depts.filter(function (d) { return d.name === name; })[0] || { accent: '#94a3b8', bg: '#fff' }; }
  function itemOf(id) { return R.D.items.filter(function (x) { return x.id === id; })[0]; }
  function planOf(id) { return R.D.plans[id] || null; }
  function lyOf(id) { return R.D.ly[id] || null; }
  function months() { return R.D.meta.months; }
  function actMonths() { return P.range(R.D.meta.actualMonths); }
  function all12() { return P.range(12); }
  function storeIdx(code) { for (var i = 0; i < R.D.stores.length; i++) if (R.D.stores[i].code === code) return i; return -1; }
  function areaStores(a) { var out = []; R.D.stores.forEach(function (s, i) { if (s.area === a) out.push(i); }); return out; }
  var SPIN = '<span class="spin"></span>';
  /** 足す送りの札（窓口は同じ札を2回受けても1回だけ足す） */
  function newOpId() { return 'op' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }

  // ---- 保存の表示（右上）と保存の列（1件ずつ送る）----
  var queue = Promise.resolve(); var pending = 0; var lastNg = false;
  function saveState(kind, text) {
    var el = R.saveEl; if (!el) return;
    el.className = 'savest' + (kind === 'busy' ? ' busy' : kind === 'ng' ? ' ng' : '');
    el.innerHTML = kind === 'busy' ? SPIN + '保存中…' : esc(text);
  }
  function hm() { var d = new Date(); return (d.getHours() < 10 ? '0' : '') + d.getHours() + ':' + (d.getMinutes() < 10 ? '0' : '') + d.getMinutes(); }
  function enqueue(fn) {
    pending++; saveState('busy');
    var p = queue.then(fn).then(function (r) { lastNg = !!(r && r.ok === false); return r; },
      function (e) { lastNg = true; return { ok: false, msg: '保存できませんでした（' + (e && e.message || e) + '）' }; });
    queue = p.then(function () {
      pending--;
      if (!pending) saveState(lastNg ? 'ng' : 'ok', lastNg ? '⚠ 直せなかった所があります' : '✓ 自動保存 ' + hm());
    });
    return p;
  }

  // ---- 押した所のすぐ下に字を出す ----
  function pop(anchor, msg, good) {
    $$('.pop').forEach(function (x) { x.remove(); });
    var r = anchor.getBoundingClientRect();
    var d = document.createElement('div'); d.className = 'pop'; d.setAttribute('role', good ? 'status' : 'alert'); d.textContent = msg;
    if (good) { d.style.color = 'var(--good)'; d.style.borderColor = '#bfdbfe'; }
    d.style.left = Math.max(8, Math.min(window.scrollX + r.left, window.scrollX + document.documentElement.clientWidth - 310)) + 'px';
    d.style.top = (window.scrollY + r.bottom + 4) + 'px';
    document.body.appendChild(d);
    setTimeout(function () { d.remove(); }, 5000);
  }

  // ---- 数の欄（自動保存） ----
  /** input に自動保存を付ける。commit(値) → Promise<{ok,msg}>。opts.decimal: 小数を許す */
  function bindNum(inp, commit, opts) {
    opts = opts || {};
    inp._orig = inp.value;
    function flush() {
      clearTimeout(inp._t);
      if (inp.value === inp._orig) return;
      var r = P.readNum(inp.value, { integer: !opts.decimal });
      if (!r.ok || (opts.max !== undefined && r.value > opts.max)) { pop(inp, opts.badMsg || '0 以上の数で入れます'); inp.value = inp._orig; return; }
      var v = r.value === null ? 0 : r.value;
      var shown = opts.decimal ? String(v) : P.fmt(v);
      if (document.activeElement !== inp) inp.value = shown;
      if (shown === inp._orig) return;
      var before = inp._orig; inp._orig = shown;
      enqueue(function () { return commit(v); }).then(function (res) {
        if (!res || !res.ok) { pop(inp, (res && res.msg) || '保存できませんでした'); inp.value = before; inp._orig = before; }
      });
    }
    inp.addEventListener('input', function () { clearTimeout(inp._t); inp._t = setTimeout(flush, 700); });
    inp.addEventListener('blur', function () { flush(); if (inp._orig !== undefined && P.readNum(inp.value).ok && inp.value !== '') inp.value = inp._orig; });
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); flush(); moveDown(inp, e.shiftKey ? -1 : 1); }
      if (e.key === 'Escape') { inp.value = inp._orig; clearTimeout(inp._t); }
    });
    inp.addEventListener('focus', function () { inp.select(); });
  }
  function moveDown(inp, dir) {
    var td = inp.closest('td'); var tr = td.closest('tr'); var col = Array.prototype.indexOf.call(tr.children, td);
    var t = dir > 0 ? tr.nextElementSibling : tr.previousElementSibling;
    while (t) { var c = t.children[col]; var n = c && c.querySelector('input:not([disabled])'); if (n) { n.focus(); return; } t = dir > 0 ? t.nextElementSibling : t.previousElementSibling; }
  }
  function numInput(value, attrs, enabled, cls) {
    return '<input class="n' + (cls ? ' ' + cls : '') + '" inputmode="numeric" autocomplete="off" value="' + esc(value) + '"' + (attrs || '') + (enabled ? '' : ' disabled') + '>';
  }

  // ---- 探す・絞る（_共通 の探す欄の写し: ひらがな・カタカナ・ローマ字・漢字の読みのゆれを吸収）----
  function keyOf(it) {
    var src = [it.name, it.cat, it.maker, it.spec].join(' ');
    if (!R.keys[it.id] || R.keys[it.id].src !== src) R.keys[it.id] = { src: src, k: SN ? SN.key(src) : null, plain: P.nfkc(src).toLowerCase() };
    return R.keys[it.id];
  }
  function filtered() {
    var q = (R.q || '').trim(); var nq = P.nfkc(q); var terms = q && SN ? SN.terms(q) : null; var digits = /^\d{3,}$/.test(nq) ? nq : null;
    return R.D.items.filter(function (it) {
      if (R.dept !== '全部門' && it.dept !== R.dept) return false;
      if (!q) return true;
      if (digits && it.jan.indexOf(digits) >= 0) return true;
      var k = keyOf(it);
      return terms ? SN.hit(k.k, terms) : k.plain.indexOf(nq.toLowerCase()) >= 0;
    });
  }

  // ---- サイド（画面の木・部門） ----
  function renderSide() {
    var s = R.side; if (!s) return;
    var html = '<h2>画面</h2><div class="tree" role="navigation" aria-label="画面">';
    VIEWS.forEach(function (v) {
      var on = v.id === R.view;
      html += '<a href="#' + v.id + '" data-view="' + v.id + '"' + (on ? ' class="on" aria-current="page"' : '') + '><span class="no">' + v.no + '</span>' + esc(v.name) + (on ? '<span class="here">いまここ</span>' : '') + '</a>';
    });
    html += '</div><h2 style="margin-top:16px">部門</h2><div class="tree depts" role="group" aria-label="部門">';
    ['全部門'].concat(R.D.depts.map(function (d) { return d.name; })).forEach(function (n) {
      var on = n === R.dept; var d = deptOf(n);
      var cnt = n === '全部門' ? R.D.items.length : R.D.items.filter(function (x) { return x.dept === n; }).length;
      html += '<a href="#" data-dept="' + esc(n) + '"' + (on ? ' class="on" aria-current="true"' : '') + '><span class="no" style="' + (n === '全部門' ? '' : 'background:' + d.bg + ';color:' + d.accent) + '">' + (n === '全部門' ? '全' : esc(n.charAt(0))) + '</span>' + esc(n) + '<span class="cnt">' + cnt + '</span></a>';
    });
    html += '</div>';
    s.innerHTML = html;
  }

  // ---- 画面の切り替え ----
  function go(view, flash) {
    if (VIEWS.every(function (v) { return v.id !== view; })) view = 'plan';
    R.view = view;
    if (location.hash !== '#' + view) history.pushState(null, '', '#' + view);
    renderSide(); render();
    if (flash) { var t = $('.tbl-wrap', R.el); if (t) { t.classList.remove('flash'); void t.offsetWidth; t.classList.add('flash'); window.scrollTo(0, 0); } }
    else window.scrollTo(0, 0);
  }
  function render() {
    $$('.pop').forEach(function (x) { x.remove(); });
    if (R.view === 'alloc') renderAlloc(); else if (R.view === 'prog') renderProg(); else renderPlan();
  }
  function head(v, extra) {
    var me = R.D.me;
    return '<div class="tools"><h2>' + esc(v.no + '. ' + v.name) + '</h2><span class="hint">' + esc(R.D.meta.label) + '・' + esc(me.name) + (R.dept !== '全部門' ? '・' + esc(R.dept) : '') + '・' + filtered().length + ' 品' + (R.q ? '（「' + esc(R.q) + '」で探した）' : '') + '</span>' + (extra || '') + '</div><p class="lead">' + esc(v.lead) + '</p>';
  }

  // =========================================================== ① 計画を書く
  function planRowCalc(it) {
    var p = planOf(it.id); var qty = P.planQty(p, null, all12()); var ly = P.lyQty(lyOf(it.id), null, all12());
    var mny = P.planMoney(it, qty);
    return { qty: qty, ly: ly, yoy: ly ? qty / ly : null, sales: mny.sales, gross: mny.gross, has: !!p && qty > 0 };
  }
  function planCalcCells(it) {
    var c = planRowCalc(it);
    return '<td class="num" data-k="qty">' + (c.has ? P.fmt(c.qty) : '<span class="chip-mada">まだ</span>') + '</td>' +
      '<td class="num mute" data-k="ly">' + P.fmt(c.ly) + '</td>' +
      '<td class="num ' + (c.has && c.yoy !== null ? (c.yoy >= 1 ? 'good' : 'bad') : '') + '" data-k="yoy">' + (c.has && c.yoy !== null ? P.pct(c.yoy) : '') + '</td>' +
      '<td class="num" data-k="sales">' + (c.has ? P.kyen(c.sales) : '') + '</td>' +
      '<td class="num" data-k="gross">' + (c.has ? P.kyen(c.gross) : '') + '</td>';
  }
  function refreshPlanRow(tr, it) {
    var tmp = document.createElement('tbody'); tmp.innerHTML = '<tr>' + planCalcCells(it) + '</tr>';
    $$('td[data-k]', tmp).forEach(function (td) { var o = $('td[data-k="' + td.dataset.k + '"]', tr); if (o) { o.className = td.className; o.innerHTML = td.innerHTML; } });
  }
  function canWriteAny() { var me = R.D.me; return me.role === 'admin' || me.role === 'buyer'; }
  function renderPlan() {
    var v = VIEWS[0]; var list = filtered();
    var html = head(v, canWriteAny() ? '<span style="flex:1"></span><button class="btn" id="xOut">Excel に書き出す</button><label class="btn" id="xInL" tabindex="0" role="button">Excel を上げる<input type="file" id="xIn" accept=".xlsx" multiple hidden></label>' : '');
    html += '<div id="stage"></div>';
    html += '<div class="tbl-wrap"><table class="g" id="tPlan"><thead><tr><th class="stick l">品名<span class="unit">（部門・分類・規格）</span></th><th>メーカー</th><th>JAN</th><th>平均売価<br><span class="unit">円</span></th><th>納価<br><span class="unit">円</span></th><th>ロス率<br><span class="unit">%</span></th>';
    months().forEach(function (m) { html += '<th>' + m + '月<br><span class="unit">数量</span></th>'; });
    html += '<th>年計<br><span class="unit">数量</span></th><th>前年<br><span class="unit">数量</span></th><th>前年比</th><th>売上計画<br><span class="unit">千円</span></th><th>粗利計画<br><span class="unit">千円</span></th></tr></thead><tbody>';
    list.forEach(function (it) { html += planRowHtml(it); });
    html += blankRowHtml();
    html += '</tbody></table></div>';
    if (!list.length) html += '<p class="hint" style="margin:10px 4px">当てはまる単品がありません。探す字を消すか、部門を「全部門」にしてください。</p>';
    R.el.innerHTML = html;
    $$('#tPlan tbody tr[data-id]').forEach(bindPlanRow);
    bindBlankRow();
    var xo = $('#xOut'); if (xo) xo.addEventListener('click', exportExcel);
    var xi = $('#xIn'); if (xi) xi.addEventListener('change', function () { var fs = Array.prototype.slice.call(xi.files); xi.value = ''; if (fs.length) stackFiles(fs); });
    var xl = $('#xInL'); if (xl) xl.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); xi.click(); } });
    if (R.stack && R.stack.length) showStage();
  }
  function planRowHtml(it) {
    var d = deptOf(it.dept); var ed = P.can.editItem(R.D.me, it); var p = planOf(it.id);
    var html = '<tr data-id="' + it.id + '"><td class="stick l nm" style="border-left:5px solid ' + d.accent + '">' + esc(it.name) + (it.added ? '<span class="chip-new">新</span>' : '') + '<span class="sub">' + esc(it.dept + '・' + it.cat + '・' + it.spec) + '</span></td>' +
      '<td class="l">' + esc(it.maker) + '</td><td class="l num">' + esc(it.jan) + '</td>' +
      '<td>' + numInput(P.fmt(it.price), ' data-f="price" aria-label="' + esc(it.name) + ' 平均売価"', ed) + '</td>' +
      '<td>' + numInput(P.fmt(it.cost), ' data-f="cost" aria-label="' + esc(it.name) + ' 納価"', ed) + '</td>' +
      '<td>' + numInput(String(it.loss), ' data-f="loss" aria-label="' + esc(it.name) + ' ロス率"', ed) + '</td>';
    for (var m = 0; m < 12; m++) html += '<td>' + numInput(p ? P.fmt(p.total[m]) : '', ' data-m="' + m + '" aria-label="' + esc(it.name) + ' ' + months()[m] + '月"', ed) + '</td>';
    return html + planCalcCells(it) + '</tr>';
  }
  function bindPlanRow(tr) {
    var it = itemOf(tr.dataset.id);
    $$('input[data-f]', tr).forEach(function (inp) {
      var f = inp.dataset.f;
      bindNum(inp, function (v) {
        var patch = {}; patch[f] = v;
        return R.api.saveItem(it.id, patch).then(function (r) { if (r.ok) { Object.assign(it, r.item); refreshPlanRow(tr, it); } return r; });
      }, f === 'loss' ? { decimal: true, max: 100, badMsg: 'ロス率は 0〜100 で入れます' } : {});
    });
    $$('input[data-m]', tr).forEach(function (inp) {
      var m = Number(inp.dataset.m);
      bindNum(inp, function (v) {
        return R.api.setTotal(it.id, m, v).then(function (r) { if (r.ok) { R.D.plans[it.id] = r.plan; Object.assign(it, r.item); refreshPlanRow(tr, it); } return r; });
      });
    });
  }
  function blankRowHtml() {
    var me = R.D.me;
    if (!canWriteAny()) return '';
    if (me.role === 'buyer' && R.dept !== '全部門' && R.dept !== me.dept) return '';
    var dept = R.dept !== '全部門' ? R.dept : (me.role === 'buyer' ? me.dept : '');
    var sel = !dept
      ? '<select id="nbDept" aria-label="新しい単品の部門">' + R.D.depts.map(function (d) { return '<option>' + esc(d.name) + '</option>'; }).join('') + '</select>'
      : esc(dept) + '<input type="hidden" id="nbDept" value="' + esc(dept) + '">';
    return '<tr class="blank"><td class="stick l nm"><input class="t" id="nbName" placeholder="新しい単品の品名" aria-label="新しい単品の品名"><span class="sub">' + sel + '</span></td>' +
      '<td class="l"><input class="t" id="nbMaker" placeholder="メーカー" aria-label="新しい単品のメーカー" style="min-width:90px"></td>' +
      '<td class="l"><input class="t" id="nbJan" placeholder="JAN" inputmode="numeric" aria-label="新しい単品の JAN" style="min-width:130px"></td>' +
      '<td><input class="n" id="nbPrice" inputmode="numeric" aria-label="新しい単品の平均売価"></td><td><input class="n" id="nbCost" inputmode="numeric" aria-label="新しい単品の納価"></td>' +
      '<td colspan="' + (1 + 12 + 5) + '" class="l hint">品名と JAN を入れると、行になります（月の数量はそのあと入れます）。</td></tr>';
  }
  function bindBlankRow() {
    var nm = $('#nbName'); if (!nm) return;
    var jan = $('#nbJan'), price = $('#nbPrice'), cost = $('#nbCost'), maker = $('#nbMaker');
    var busy = false; var t = null;
    function tryAdd(fromBlur) {
      clearTimeout(t);
      if (busy || !nm.value.trim() || !jan.value.trim()) return;
      if (!P.janOk(jan.value)) { if (fromBlur) pop(jan, 'JAN の桁が合いません（8けたか13けた）'); return; }
      var pr = P.readNum(price.value, { integer: true }), co = P.readNum(cost.value, { integer: true });
      if (!pr.ok || !co.ok) { pop(pr.ok ? cost : price, '0 以上の数で入れます'); return; }
      busy = true; var opId = newOpId();
      enqueue(function () { return R.api.addItem({ opId: opId, dept: $('#nbDept').value, name: nm.value, jan: jan.value, maker: maker.value, price: pr.value || 0, cost: co.value || 0 }); }).then(function (r) {
        busy = false;
        if (!r.ok) { pop(jan, r.msg); return; }
        R.D.items.push(r.item);
        renderPlan();
        var row = $('#tPlan tr[data-id="' + r.item.id + '"]'); if (row) { var f = $('input[data-m="0"]', row); if (f) f.focus(); }
      });
    }
    [nm, jan, price, cost, maker].forEach(function (el) {
      el.addEventListener('input', function () { clearTimeout(t); t = setTimeout(function () { tryAdd(false); }, 700); });
      el.addEventListener('blur', function () { setTimeout(function () { if (![nm, jan, price, cost, maker].some(function (x) { return x === document.activeElement; })) tryAdd(true); }, 0); });
      el.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); tryAdd(true); } });
    });
  }

  // ---- Excel を出す ----
  var tplBytes = null;
  function getTemplate() { // ひな型は、部品の JSON（XML の字のまま）から、その場で xlsx に組む（手元も公開も同じ道・組んだ物は覚えておく）
    if (tplBytes) return Promise.resolve(tplBytes);
    return fetch('xlsx/plan_template.parts.json').then(function (r) { if (!r.ok) throw null; return r.json(); })
      .then(function (parts) { return root.YakuinZip.writeZip(P.templateFiles(parts)); }) // 縮めない（すぐ開き直すので、組むのが速い）
      .then(function (b) { tplBytes = b; return b; }, function (e) { // 通信・JSON・形のどれで落ちても、決まった文だけ出す（中の文を出さない）
        if (e && e.userMessage) throw e;
        var c = new Error('ひな型を読めません。'); c.userMessage = c.message; throw c;
      });
  }
  function exportExcel() {
    var btn = $('#xOut'); var me = R.D.me;
    var list = filtered().filter(function (it) { return P.can.editItem(me, it); });
    if (!list.length) { pop(btn, '書き出せる単品がありません（担当の部門の単品だけ書き出します）'); return; }
    btn.disabled = true; var label = btn.textContent; btn.innerHTML = SPIN + '作っています…';
    var rows = list.map(function (it) { var p = planOf(it.id); return { id: it.id, ver: it.ver, dept: it.dept, cat: it.cat, jan: it.jan, name: it.name, maker: it.maker, spec: it.spec, price: it.price, cost: it.cost, loss: it.loss, months: p ? p.total.slice() : new Array(12).fill(0) }; });
    var dept = R.dept !== '全部門' ? R.dept : (me.role === 'buyer' ? me.dept : '全部門');
    var title = '上位単品の年間販売計画（' + R.D.meta.label + '・' + dept + '）';
    getTemplate().then(function (tpl) { return P.writePlanBook(root.BumonBook, root.YakuinXlsx, tpl, rows, title); }).then(function (bytes) {
      var blob = new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
      var d = new Date(); a.download = '計画_' + R.D.meta.label + '_' + dept + '_' + d.getFullYear() + ('0' + (d.getMonth() + 1)).slice(-2) + ('0' + d.getDate()).slice(-2) + '.xlsx';
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      btn.disabled = false; btn.textContent = label; pop(btn, '書き出しました（' + rows.length + ' 品）。直したら「Excel を上げる」で入れます。', true);
    }).catch(function (e) { btn.disabled = false; btn.textContent = label; pop(btn, '書き出せませんでした: ' + (e.userMessage || e.message)); });
  }

  // ---- Excel を上げる（積み上げ式・見比べてから入れる） ----
  var KIND = { add: ['足す', 'k-add'], change: ['変わる', 'k-change'], conflict: ['画面で後から直した', 'k-conflict'], bad: ['入れない', 'k-bad'], same: ['同じ', 'k-same'] };
  var FIELD = { name: '品名', maker: 'メーカー', spec: '規格', price: '平均売価', cost: '納価', loss: 'ロス率' };
  function stackFiles(files) {
    R.stack = R.stack || [];
    var st = $('#stage');
    st.innerHTML = '<div class="stage"><h3><span class="savest busy" style="text-align:left">' + SPIN + '読んでいます…</span></h3></div>';
    var notes = [];
    var jobs = files.map(function (f) {
      var key = f.name + '|' + f.size;
      if (R.stack.some(function (x) { return x.key === key; })) { notes.push('「' + f.name + '」は、もう積んであります（1回だけ使います）'); return Promise.resolve(); }
      return f.arrayBuffer().then(function (buf) { return root.YakuinXlsx.openBook(new Uint8Array(buf)); }).then(function (book) {
        var read = P.readPlanGrid(root.YakuinXlsx.gridOf(book), months());
        R.stack.push({ key: key, name: f.name, rows: read.rows, problems: read.problems });
      }, function (e) { R.stack.push({ key: key, name: f.name, rows: [], problems: [(e.userMessage || e.message) + '（画面で書き出した xlsx を使ってください）'] }); });
    });
    // 見比べる相手は、窓口のいまの中身（ほかの人が後から直した分も「画面で後から直した」に出す）
    Promise.all(jobs).then(function () { return R.api.state(); }).then(function (snap) { R.D = snap; R.stackNotes = notes; renderPlan(); }); // 表も新しい中身で描き直す（見比べは renderPlan の最後に出る）
  }
  function stageDiff() {
    var many = R.stack.length > 1; var rows = [];
    R.stack.forEach(function (f) { f.rows.forEach(function (r) { rows.push(Object.assign({}, r, { rowNo: (many ? f.name + ' の ' : '') + r.rowNo })); }); });
    return P.diffImport(rows, R.D, R.D.me);
  }
  function showStage() {
    var st = $('#stage'); if (!st) return;
    var diff = stageDiff(); var n = { add: 0, change: 0, conflict: 0, bad: 0, same: 0 };
    diff.forEach(function (d) { n[d.kind]++; });
    var rows = diff.filter(function (d) { return d.kind !== 'same'; });
    var html = '<div class="stage"><h3>上げた Excel の見比べ（まだ入れていません）</h3><div class="sum">';
    R.stack.forEach(function (f, i) { html += '<span class="hint">📄 ' + esc(f.name) + '（' + f.rows.length + ' 行）<button class="unlock" data-drop="' + i + '" aria-label="' + esc(f.name) + ' を外す">✕ 外す</button></span>'; });
    html += '</div>';
    (R.stackNotes || []).concat([].concat.apply([], R.stack.map(function (f) { return f.problems.map(function (p) { return '「' + f.name + '」: ' + p; }); }))).forEach(function (t) { html += '<p class="bad" style="margin:2px 0">' + esc(t) + '</p>'; });
    html += '<div class="sum">';
    ['add', 'change', 'conflict', 'bad', 'same'].forEach(function (k) { html += '<span class="' + KIND[k][1] + '">' + KIND[k][0] + ' <b>' + n[k] + '</b></span>'; });
    html += '</div>';
    if (rows.length) {
      html += '<div class="tbl-wrap"><table class="g"><thead><tr><th class="stick l">Excel の行</th><th class="l">どうなる</th><th class="l">品名</th><th class="l">変わる所（いま → Excel）</th><th class="l">どちらにするか</th></tr></thead><tbody>';
      rows.forEach(function (d, i) {
        var nm = d.item ? d.item.name : (d.next ? d.next.name : d.name || '');
        var what = '';
        if (d.kind === 'bad') what = '<span class="bad">' + esc(d.reason) + '</span>';
        else if (d.kind === 'add') what = '新しい単品（' + esc(d.next.dept) + '・JAN ' + esc(d.next.jan) + '・年計 ' + P.fmt(P.sum(d.next.months)) + '）';
        else what = d.fields.map(function (f) {
          if (/^m\d+$/.test(f)) { var m = Number(f.slice(1)); /* 月の欄（m0〜m11）。maker を月と取り違えない */ var p = planOf(d.item.id); return months()[m] + '月 ' + P.fmt(p ? p.total[m] : 0) + ' → <b>' + P.fmt(d.next.months[m]) + '</b>'; }
          return FIELD[f] + ' ' + esc(d.item[f]) + ' → <b>' + esc(d.next[f]) + '</b>';
        }).join('・');
        var choose = d.kind === 'conflict' ? '<label><input type="radio" name="cf' + i + '" value="keep" checked> 画面のまま</label> <label><input type="radio" name="cf' + i + '" value="take"> Excel にする</label>' : (d.kind === 'bad' ? '入れない' : 'Excel にする');
        html += '<tr><td class="stick l num">' + esc(d.rowNo) + '</td><td class="l ' + KIND[d.kind][1] + '">' + KIND[d.kind][0] + '</td><td class="l">' + esc(nm) + '</td><td class="l" style="white-space:normal;max-width:560px">' + what + '</td><td class="l">' + choose + '</td></tr>';
      });
      html += '</tbody></table></div>';
    }
    var go = n.add + n.change + n.conflict;
    html += '<div class="acts">' + (go ? '<button class="btn pri" id="stGo">この内容で入れる</button>' : '<span class="hint">入れる行はありません（全部同じか、入れない行だけ）。</span>') + '<button class="btn" id="stClose">やめる</button>' +
      '<span class="hint">もう1つ上げると、ここに積みます。' + (n.conflict ? '「画面で後から直した」は、書き出したあとに画面で直した行です。どちらにするか選んでください。' : '') + '</span></div></div>';
    st.innerHTML = html;
    $('#stClose').onclick = function () { R.stack = []; R.stackNotes = []; st.innerHTML = ''; };
    $$('button[data-drop]', st).forEach(function (b) { b.onclick = function () { R.stack.splice(Number(b.dataset.drop), 1); R.stackNotes = []; if (R.stack.length) showStage(); else st.innerHTML = ''; }; });
    var b = $('#stGo'); if (b) b.onclick = function () {
      var list = [];
      rows.forEach(function (d, i) {
        if (d.kind === 'add' || d.kind === 'change') list.push(d);
        if (d.kind === 'conflict') { var r = $('input[name="cf' + i + '"]:checked', st); if (r && r.value === 'take') list.push(Object.assign({}, d, { force: true })); }
      });
      b.disabled = true; b.innerHTML = SPIN + '入れています…';
      enqueue(function () { return R.api.importPlan(list); }).then(function (r) {
        return R.api.state().then(function (snap) { R.D = snap; return r; });
      }).then(function (r) {
        R.stack = []; R.stackNotes = [];
        renderPlan();
        var st2 = $('#stage'); var ng = r.failed && r.failed.length;
        st2.innerHTML = '<div class="stage"><h3 class="' + (ng ? 'bad' : 'good') + '">入れました: ' + r.done + ' 行' + (ng ? '・入れられなかった行 ' + r.failed.length : '') + '</h3>' +
          (ng ? '<p>' + r.failed.map(function (f) { return esc(f.rowNo + ' 行目: ' + f.msg); }).join('<br>') + '</p>' : '') + '<div class="acts"><button class="btn" id="stClose">閉じる</button></div></div>';
        $('#stClose').onclick = function () { st2.innerHTML = ''; };
      });
    };
  }

  // =========================================================== ② 店への割り振り
  function renderAlloc() {
    var v = VIEWS[1]; var list = filtered();
    if (!list.length) { R.el.innerHTML = head(v) + '<p class="hint">当てはまる単品がありません。探す字を消すか、部門を「全部門」にしてください。</p>'; return; }
    if (!R.sel || !list.some(function (x) { return x.id === R.sel; })) R.sel = list[0].id;
    var it = itemOf(R.sel); var idx = list.indexOf(it); var ed = P.can.editItem(R.D.me, it);
    var html = head(v);
    html += '<div class="pick"><button class="btn" id="aPrev"' + (idx > 0 ? '' : ' disabled') + '>← 前の単品</button><select id="aSel" aria-label="単品を選ぶ">' +
      list.map(function (x) { return '<option value="' + x.id + '"' + (x.id === it.id ? ' selected' : '') + '>' + esc(x.dept + '｜' + x.name + '（' + x.spec + '）') + (planOf(x.id) ? '' : '・まだ') + '</option>'; }).join('') +
      '</select><button class="btn" id="aNext"' + (idx < list.length - 1 ? '' : ' disabled') + '>次の単品 →</button><span class="hint">' + (idx + 1) + ' / ' + list.length + '</span></div>';
    html += '<div class="acard" id="aCard"></div>';
    html += '<div class="legend"><span><span class="sw"></span>＝手で直した店（全体を変えても動かない）</span><span>↺ 自動に戻す＝その店を前年の売れ方の割り振りに戻す</span>' + (ed ? '' : '<span class="bad">この単品は見るだけです（担当の部門ではありません）</span>') + '</div>';
    html += '<div class="tbl-wrap"><table class="g" id="tAlloc"><thead><tr><th class="stick l">店</th><th>前年の<br>割合</th>';
    months().forEach(function (m) { html += '<th>' + m + '月</th>'; });
    html += '<th>年計</th><th>前年<br><span class="unit">年計</span></th><th class="l">手で直した店</th></tr></thead><tbody>';
    var ly = lyOf(it.id); var lyAll = P.lyQty(ly, null, all12());
    html += '<tr class="sum" data-row="total"><td class="stick l">全体（全店の合計）</td><td class="num">100.0%</td>';
    for (var m = 0; m < 12; m++) html += '<td>' + numInput('', ' data-total="' + m + '" aria-label="全体 ' + months()[m] + '月"', ed, 'w') + '</td>';
    html += '<td class="num" data-c="yr"></td><td class="num mute">' + P.fmt(lyAll) + '</td><td></td></tr>';
    R.D.areas.forEach(function (a) {
      var sis = areaStores(a); var lyA = P.lyQty(ly, sis, all12());
      html += '<tr class="area" data-area="' + esc(a) + '"><td class="stick l">' + esc(a) + '<span class="unit">（' + sis.length + '店）</span></td><td class="num">' + (lyAll ? P.pct(lyA / lyAll) : '') + '</td>';
      for (var m2 = 0; m2 < 12; m2++) html += '<td class="num" data-am="' + m2 + '"></td>';
      html += '<td class="num" data-c="yr"></td><td class="num mute">' + P.fmt(lyA) + '</td><td></td></tr>';
      sis.forEach(function (si) {
        var s = R.D.stores[si]; var lyS = P.lyQty(ly, [si], all12());
        html += '<tr data-si="' + si + '"><td class="stick l">' + esc(s.name) + '</td><td class="num mute">' + (lyAll ? P.pct(lyS / lyAll, 2) : '') + '</td>';
        for (var m3 = 0; m3 < 12; m3++) html += '<td>' + numInput('', ' data-si="' + si + '" data-m="' + m3 + '" aria-label="' + esc(s.name) + ' ' + months()[m3] + '月"', ed) + '</td>';
        html += '<td class="num" data-c="yr"></td><td class="num mute">' + P.fmt(lyS) + '</td><td class="l" data-c="lk"></td></tr>';
      });
    });
    html += '</tbody></table></div>';
    R.el.innerHTML = html;
    $('#aSel').addEventListener('change', function () { R.sel = this.value; renderAlloc(); });
    $('#aPrev').addEventListener('click', function () { R.sel = list[idx - 1].id; renderAlloc(); });
    $('#aNext').addEventListener('click', function () { R.sel = list[idx + 1].id; renderAlloc(); });
    fillAlloc(it);
    if (!ed) return;
    $$('#tAlloc input[data-total]').forEach(function (inp) {
      var m = Number(inp.dataset.total);
      bindNum(inp, function (q) { return R.api.setTotal(it.id, m, q).then(function (r) { if (r.ok) { R.D.plans[it.id] = r.plan; Object.assign(it, r.item); fillAlloc(it, inp); } return r; }); });
    });
    $$('#tAlloc input[data-si]').forEach(function (inp) {
      var si = Number(inp.dataset.si), m = Number(inp.dataset.m);
      bindNum(inp, function (q) { return R.api.setStore(it.id, si, m, q).then(function (r) { if (r.ok) { R.D.plans[it.id] = r.plan; Object.assign(it, r.item); fillAlloc(it, inp); } return r; }); });
    });
    $('#tAlloc').addEventListener('click', function (e) {
      var b = e.target.closest('button.unlock'); if (!b) return;
      var si = Number(b.dataset.si); b.disabled = true;
      enqueue(function () { return R.api.unlockStore(it.id, si); }).then(function (r) { if (r.ok) { R.D.plans[it.id] = r.plan; Object.assign(it, r.item); fillAlloc(it); } else pop(b, r.msg); });
    });
  }
  /** 割り振りの表の数を、計画から入れ直す（打っている欄 except は触らない） */
  function fillAlloc(it, except) {
    var p = planOf(it.id) || P.emptyPlan(R.D.stores.length);
    var ly = lyOf(it.id); var lyAll = P.lyQty(ly, null, all12());
    var t = $('#tAlloc'); if (!t) return;
    function setInp(inp, v) { var s = P.fmt(v); inp._orig = s; if (inp === except || inp === document.activeElement) return; inp.value = s; }
    $$('input[data-total]', t).forEach(function (inp) { setInp(inp, p.total[Number(inp.dataset.total)]); });
    $('tr[data-row="total"] td[data-c="yr"]', t).textContent = P.fmt(P.sum(p.total));
    $$('input[data-si]', t).forEach(function (inp) {
      var si = Number(inp.dataset.si), m = Number(inp.dataset.m);
      setInp(inp, p.alloc[si][m]);
      inp.closest('td').classList.toggle('lk', !!p.locked[si + ':' + m]);
    });
    $$('tr[data-si]', t).forEach(function (tr) {
      var si = Number(tr.dataset.si);
      $('td[data-c="yr"]', tr).textContent = P.fmt(P.sum(p.alloc[si]));
      var lk = P.storeLocked(p, si);
      $('td[data-c="lk"]', tr).innerHTML = lk && P.can.editItem(R.D.me, it) ? '<button class="unlock" data-si="' + si + '">↺ 自動に戻す</button>' : (lk ? '手' : '');
    });
    $$('tr.area', t).forEach(function (tr) {
      var sis = areaStores(tr.dataset.area);
      $$('td[data-am]', tr).forEach(function (td) { td.textContent = P.fmt(P.planQty(p, sis, [Number(td.dataset.am)])); });
      $('td[data-c="yr"]', tr).textContent = P.fmt(P.planQty(p, sis, all12()));
    });
    var nLock = 0; R.D.stores.forEach(function (s, si) { if (P.storeLocked(p, si)) nLock++; });
    var yr = P.sum(p.total); var mny = P.planMoney(it, yr);
    var card = $('#aCard');
    function tile(lab, val, after) { return '<div class="tile"><span class="lab">' + lab + '</span><span class="val">' + val + (after ? '<small>' + after + '</small>' : '') + '</span></div>'; }
    if (card) card.innerHTML = '<div class="aname" style="border-left-color:' + esc(deptOf(it.dept).accent) + '"><b>' + esc(it.name) + '</b><span>' + esc(it.dept + '・' + it.cat + '・' + it.spec) + '</span></div>' + // 品名の見出し＋文字の幅の小さな札（横に並べる・引き伸ばさない）
      tile('年計', P.fmt(yr), '') + tile('前年', P.fmt(lyAll), lyAll && yr ? '<span class="' + (yr >= lyAll ? 'good' : 'bad') + '">' + P.pct(yr / lyAll) + '</span>' : '') +
      tile('売上計画', P.kyen(mny.sales), '千円') + tile('手で直した店', String(nLock), '店');
  }

  // =========================================================== ③ 進み具合を見る
  function rateSvg(r) {
    if (r === null || !isFinite(r)) return '<span class="hint">計画まだ</span>';
    var W = 150, H = 18; var x = Math.max(4, Math.min(W - 4, (r - 0.5) / 1.0 * W)); var col = r >= 1 ? 'var(--good)' : 'var(--bad)';
    return '<span class="rate"><svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true"><line x1="0" y1="9" x2="' + W + '" y2="9" stroke="#e2e8f0" stroke-width="2"/><line x1="' + (W / 2) + '" y1="1" x2="' + (W / 2) + '" y2="17" stroke="#334155" stroke-width="1.5"/>' +
      '<line x1="' + (W / 2) + '" y1="9" x2="' + x + '" y2="9" stroke="' + col + '" stroke-width="2"/><circle cx="' + x + '" cy="9" r="5" fill="' + col + '"/></svg><span class="v ' + (r >= 1 ? 'good' : 'bad') + '">' + P.pct(r) + '</span></span>';
  }
  function progMonths() { return R.per === 'cum' ? actMonths() : [Number(R.per)]; }
  function progScope() { return R.scope === 'all' ? null : [storeIdx(R.scope)]; }
  function progCalc(it, sis) {
    var ms = progMonths(); var p = planOf(it.id);
    var pq = P.planQty(p, sis, ms); var pm = P.planMoney(it, pq);
    var a = P.actual(R.D, it, sis, ms, R.D.stores.length); var lq = P.lyQty(lyOf(it.id), sis, ms);
    return { pq: pq, ps: pm.sales, pg: pm.gross, aq: a.qty, as: a.sales, ag: a.gross, rate: pq ? a.qty / pq : null, yoy: lq ? a.qty / lq : null };
  }
  function progCells(c, cm) {
    return '<td class="num">' + (c.pq ? P.fmt(c.pq) : '<span class="chip-mada">まだ</span>') + '</td><td class="num">' + P.fmt(c.aq) + '</td><td>' + rateSvg(c.rate) + '</td>' +
      '<td class="num ' + (c.yoy === null ? '' : c.yoy >= 1 ? 'good' : 'bad') + '">' + (c.yoy === null ? '' : P.pct(c.yoy)) + '</td>' +
      '<td class="num">' + (c.pq ? P.kyen(c.ps) : '') + '</td><td class="num">' + P.kyen(c.as) + '</td><td class="num">' + (c.pq ? P.kyen(c.pg) : '') + '</td><td class="num">' + P.kyen(c.ag) + '</td>' +
      '<td class="l">' + (cm || '') + '</td>';
  }
  function cmMonth() { return R.per === 'cum' ? R.D.meta.actualMonths - 1 : Number(R.per); }
  function commentsFor(it, storeCode) {
    var m = cmMonth();
    return R.D.comments.filter(function (c) { return c.item === it.id && c.month === m && (storeCode ? (c.store === storeCode || !c.store) : true); });
  }
  function renderProg() {
    var v = VIEWS[2]; var list = filtered(); var me = R.D.me;
    if (R.scope === undefined) R.scope = me.role === 'store' ? me.store : 'all';
    if (R.per === undefined) R.per = 'cum';
    var sis = progScope();
    var calc = list.map(function (it) { return { it: it, c: progCalc(it, sis) }; });
    if (R.sort === 'rate') calc.sort(function (a, b) { var x = a.c.rate === null ? 9 : a.c.rate, y = b.c.rate === null ? 9 : b.c.rate; return x - y; });
    if (!R.openInit) { // 見本を1つ開いた状態で出す（コメントのある単品）
      R.openInit = true; var first = calc.filter(function (x) { return commentsFor(x.it, null).length; })[0] || calc[0];
      if (first) R.open[first.it.id] = true;
    }
    var am = actMonths();
    var html = head(v);
    html += '<div class="pick"><span class="hint">期間</span><span class="chips" role="group" aria-label="期間">' +
      '<button class="chip' + (R.per === 'cum' ? ' on' : '') + '" data-per="cum">' + months()[0] + '〜' + months()[am.length - 1] + '月の累計</button>' +
      am.map(function (m) { return '<button class="chip' + (String(R.per) === String(m) ? ' on' : '') + '" data-per="' + m + '">' + months()[m] + '月</button>'; }).join('') + '</span>' +
      '<span class="hint" style="margin-left:10px">範囲</span><select id="pScope" aria-label="範囲">' + scopeOptions() + '</select>' +
      '<span class="hint" style="margin-left:10px">並び</span><span class="chips" role="group" aria-label="並び"><button class="chip' + (R.sort !== 'rate' ? ' on' : '') + '" data-sort="dept">部門の順</button><button class="chip' + (R.sort === 'rate' ? ' on' : '') + '" data-sort="rate">届いていない順</button></span></div>';
    html += '<div class="legend"><span>達成率＝実績 ÷ 計画（数量）。点が真ん中の線（100%）より右で<b class="good">青</b>＝計画を超えた・左で<b class="bad">赤</b>＝届いていない。</span><span>粗利の実績は推定（売上−数量×納価−廃棄×納価）。</span><span class="hint">数は ' + esc(R.D.meta.asOf) + ' の時点のつもりの作り物。</span></div>';
    html += '<div class="tbl-wrap"><table class="g" id="tProg"><thead><tr><th class="stick l">単品<span class="unit">（押すと開く）</span></th><th>計画<br><span class="unit">数量</span></th><th>実績<br><span class="unit">数量</span></th><th>達成率<br><span class="unit">数量・線＝100%</span></th><th>前年比<br><span class="unit">数量</span></th><th>売上計画<br><span class="unit">千円</span></th><th>売上実績<br><span class="unit">千円</span></th><th>粗利計画<br><span class="unit">千円</span></th><th>粗利実績<br><span class="unit">千円・推定</span></th><th class="l">コメント</th></tr></thead><tbody>';
    // 計の行は、計画のある単品だけで比べる（計画まだの単品の実績を混ぜると、実績が計画を超えて見えても達成率は届かない、と食い違う）
    var tot = { ps: 0, as: 0, pg: 0, ag: 0 }; var planned = 0;
    calc.forEach(function (x) { if (x.c.pq) { tot.ps += x.c.ps; tot.pg += x.c.pg; tot.as += x.c.as; tot.ag += x.c.ag; planned++; } });
    var tRate = tot.ps ? tot.as / tot.ps : null;
    html += '<tr class="sum"><td class="stick l">' + (sis ? esc(R.D.stores[sis[0]].name) : '全社') + 'の計<span class="sub unit">計画のある ' + planned + ' 品（' + calc.length + ' 品のうち）・達成率は売上で</span></td><td class="num mute">—</td><td class="num mute">—</td><td>' + rateSvg(tRate) + '</td><td></td>' +
      '<td class="num">' + P.kyen(tot.ps) + '</td><td class="num">' + P.kyen(tot.as) + '</td><td class="num">' + P.kyen(tot.pg) + '</td><td class="num">' + P.kyen(tot.ag) + '</td><td></td></tr>';
    calc.forEach(function (x) { html += progItemRows(x.it, x.c, sis); });
    html += '</tbody></table></div>';
    if (!list.length) html += '<p class="hint" style="margin:10px 4px">当てはまる単品がありません。</p>';
    R.el.innerHTML = html;
    $$('button[data-per]', R.el).forEach(function (b) { b.addEventListener('click', function () { R.per = b.dataset.per; renderProg(); }); });
    $$('button[data-sort]', R.el).forEach(function (b) { b.addEventListener('click', function () { R.sort = b.dataset.sort; renderProg(); }); });
    $('#pScope').addEventListener('change', function () { R.scope = this.value; renderProg(); });
    $('#tProg').addEventListener('click', function (e) {
      if (e.target.closest('textarea,button,a,input,select')) return;
      var tr = e.target.closest('tr.it,tr.ar'); if (!tr) return;
      var key = tr.dataset.key; R.open[key] = !R.open[key];
      var wrap = $('#tProg').closest('.tbl-wrap'); R.keepScroll = wrap.scrollTop;
      renderProg();
      var again = $('#tProg tr[data-key="' + key.replace(/"/g, '') + '"]');
      if (again) { again.focus({ preventScroll: true }); var w2 = again.closest('.tbl-wrap'); var r = again.getBoundingClientRect(); var wr = w2.getBoundingClientRect(); var below = again.nextElementSibling ? again.nextElementSibling.getBoundingClientRect().bottom : r.bottom; if (below > wr.bottom - 20) w2.scrollTop += Math.min(below - wr.bottom + 40, r.top - wr.top - 40); }
    });
    $('#tProg').addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('tr.it,tr.ar')) { e.preventDefault(); e.target.click(); }
    });
    bindComments();
    if (R.keepScroll) { $('#tProg').closest('.tbl-wrap').scrollTop = R.keepScroll; R.keepScroll = 0; }
  }
  function scopeOptions() {
    var me = R.D.me; var html = '<option value="all"' + (R.scope === 'all' ? ' selected' : '') + '>全社（全体→エリア→店）</option>';
    R.D.areas.forEach(function (a) {
      html += '<optgroup label="' + esc(a) + '">';
      areaStores(a).forEach(function (si) { var s = R.D.stores[si]; html += '<option value="' + s.code + '"' + (R.scope === s.code ? ' selected' : '') + '>' + esc(s.name) + (me.role === 'store' && me.store === s.code ? '（自店）' : '') + '</option>'; });
      html += '</optgroup>';
    });
    return html;
  }
  function progItemRows(it, c, sis) {
    var d = deptOf(it.dept); var open = !!R.open[it.id]; var cms = commentsFor(it, sis ? R.D.stores[sis[0]].code : null);
    var nA = cms.filter(function (x) { return x.kind === 'A'; }).length, nP = cms.length - nA;
    var cm = (nA ? '<span class="cmcnt">A ' + nA + '</span>' : '') + (nP ? '<span class="cmcnt">PD ' + nP + '</span>' : '');
    var html = '<tr class="it' + (open ? ' open' : '') + '" data-id="' + it.id + '" data-key="' + it.id + '" tabindex="0" aria-expanded="' + open + '"><td class="stick l nm" style="border-left:5px solid ' + d.accent + '"><span class="tw">' + (open ? '▼' : '▶') + '</span>' + esc(it.name) + '<span class="sub">' + esc(it.dept + '・' + it.spec) + '</span></td>' + progCells(c, cm) + '</tr>';
    if (!open) return html;
    html += commentRow(it, sis);
    if (sis) return html;
    R.D.areas.forEach(function (a) {
      var asis = areaStores(a); var key = it.id + '|' + a; var ao = !!R.open[key];
      html += '<tr class="ar' + (ao ? ' open' : '') + '" data-id="' + it.id + '" data-area="' + esc(a) + '" data-key="' + esc(key) + '" tabindex="0" aria-expanded="' + ao + '"><td class="stick l nm"><span class="tw">' + (ao ? '▼' : '▶') + '</span>' + esc(a) + '<span class="unit">（' + asis.length + '店）</span></td>' + progCells(progCalc(it, asis)) + '</tr>';
      if (ao) asis.forEach(function (si) { html += '<tr class="st"><td class="stick l nm">' + esc(R.D.stores[si].name) + '</td>' + progCells(progCalc(it, [si])) + '</tr>'; });
    });
    return html;
  }
  function commentRow(it, sis) {
    var code = sis ? R.D.stores[sis[0]].code : null; var m = cmMonth();
    var cms = commentsFor(it, code); var can = P.can.comment(R.D.me, it, code);
    var where = code ? R.D.stores[sis[0]].name : '全社';
    var role = R.D.me.role;
    var why = can ? '' : (role === 'store' ? '店長は、範囲で自店を選ぶと書けます。' : role === 'viewer' ? '閲覧の方は書けません。' : '担当の部門ではないので書けません。');
    function col(kind, title, cls) {
      var h = '<div class="cmcol"><h4><span class="k ' + cls + '">' + kind + '</span>' + title + '</h4>';
      cms.filter(function (x) { return x.kind === kind; }).forEach(function (x) {
        var st = x.store ? (R.D.stores[storeIdx(x.store)] || {}).name : null;
        h += '<div class="cmitem">' + esc(x.text) + '<div class="meta">' + esc(x.by) + (st ? '・' + esc(st) + 'の話' : '') + '・' + esc(x.at) + '</div></div>';
      });
      h += '<textarea data-kind="' + kind + '" data-item="' + it.id + '" data-store="' + esc(code || '') + '" data-m="' + m + '" placeholder="' + esc(can ? '書いて欄を離れると保存されます' : why) + '" aria-label="' + esc(it.name + ' ' + title) + '"' + (can ? '' : ' disabled') + '></textarea></div>';
      return h;
    }
    return '<tr class="cm"><td class="stick l" colspan="10"><div class="cmhead">' + esc(months()[m] + '月の振り返りと次の手（' + where + '）') + '</div><div class="cmgrid">' + col('A', '振り返り', '') + col('PD', '次の手', 'pd') + '</div></td></tr>';
  }
  function bindComments() {
    $$('#tProg textarea[data-kind]').forEach(function (ta) {
      var busy = false;
      function save() {
        var text = ta.value.trim(); if (!text || busy) return;
        busy = true; var opId = newOpId();
        enqueue(function () { return R.api.addComment({ opId: opId, item: ta.dataset.item, store: ta.dataset.store || null, month: Number(ta.dataset.m), kind: ta.dataset.kind, text: text }); }).then(function (r) {
          busy = false;
          if (!r.ok) { pop(ta, r.msg); return; }
          R.D.comments.push(r.comment); ta.value = '';
          R.keepScroll = $('#tProg').closest('.tbl-wrap').scrollTop;
          renderProg();
        });
      }
      ta.addEventListener('blur', save);
      ta.addEventListener('keydown', function (e) { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save(); } });
    });
  }

  // ---- 入口 ----
  function mount(el, api, opts) {
    opts = opts || {};
    R = { el: el, api: api, side: opts.side, saveEl: opts.save, D: opts.data, keys: {}, open: {}, q: '', dept: '全部門', view: null, stack: [] };
    var me = R.D.me; if (me.role === 'buyer') R.dept = me.dept;
    var hv = (location.hash || '').slice(1);
    R.view = VIEWS.some(function (v) { return v.id === hv; }) ? hv : (me.role === 'store' || me.role === 'viewer' ? 'prog' : 'plan');
    if (location.hash !== '#' + R.view) history.replaceState(null, '', '#' + R.view);
    if (opts.search) {
      var t = null;
      opts.search.addEventListener('input', function () { clearTimeout(t); t = setTimeout(function () { R.q = opts.search.value; render(); }, 150); });
    }
    if (R.side) R.side.addEventListener('click', function (e) {
      var a = e.target.closest('a'); if (!a) return; e.preventDefault();
      if (a.dataset.view) go(a.dataset.view);
      if (a.dataset.dept) { R.dept = a.dataset.dept; renderSide(); render(); }
      if (opts.onNavigate) opts.onNavigate();
    });
    window.addEventListener('popstate', function () { var h = (location.hash || '').slice(1); if (h && h !== R.view && VIEWS.some(function (v) { return v.id === h; })) { R.view = h; renderSide(); render(); } });
    saveState('ok', '✓ 保存済み');
    renderSide(); render();
    return {
      go: go,
      /** 見る人を替えたあと（試作）: 窓口から読み直して描き直す */
      refresh: function () { return api.state().then(function (snap) { R.D = snap; var m = R.D.me; R.dept = m.role === 'buyer' ? m.dept : '全部門'; R.scope = undefined; R.open = {}; R.openInit = false; R.stack = []; renderSide(); render(); }); }
    };
  }
  root.KeikakuRoom = { mount: mount };
})(typeof self !== 'undefined' ? self : this);
