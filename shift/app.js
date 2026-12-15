// シフト・人時の部屋の画面。窓口（ShiftApi）から受け取った物だけを描く。
//   データの字は textContent で入れる（HTML として読ませない）。innerHTML は使わない。
//   直したらすぐ画面に出し、0.7 秒止まったら1日ずつ窓口へ送る（保存の釦は無い）。窓口が毎回、役割を確かめる。
(function () {
  'use strict';
  var BUILD = '0.1.0';
  var C = window.ShiftCore, api = window.ShiftApi, SN = window.SearchNorm || null;
  var $ = function (id) { return document.getElementById(id); };
  var main = $('main'), tree = $('tree'), parts = $('parts'), saveEl = $('save'), fixHead = $('fixHead');
  var header = document.querySelector('header.top'), side = $('side'), menu = $('menu'), back = $('back');
  var gd = $('gd'), gbody = $('gbody'), gtoc = $('gtoc'), qEl = $('q'), sres = $('sres'), who = $('who');
  var times = window.__shiftTimes = [];

  var SCREENS = {
    need: { no: 1, name: '必要な人数', secs: [['need-sum', 'まとめ'], ['need-heat', '曜日×時刻'], ['need-line', '1日の流れ'], ['need-tbl', '15分ごとの明細']] },
    shift: { no: 2, name: 'シフトの提案と調整', secs: [['shift-sum', 'まとめと提案'], ['shift-day', '1日の帯（直す所）'], ['shift-week', '1週間の表']] },
    cost: { no: 3, name: '人件費・人時生産性', secs: [['cost-sum', 'まとめ'], ['cost-day', '曜日ごと'], ['cost-store', '店ごと（本部）']] },
    checks: { no: 4, name: '後で確認する項目', secs: [['chk-list', '項目の一覧']] }
  };
  var ORDER = ['need', 'shift', 'cost', 'checks'];
  function isScreen(k) { return typeof k === 'string' && ORDER.indexOf(k) >= 0; }   // #__proto__ などを画面の名前として通さない
  var WHO = [['hq', '', '本部'], ['manager', 'S', '店長（店S）'], ['manager', 'M', '店長（店M）'], ['manager', 'L', '店長（店L）'],
             ['chief', 'S', 'レジチーフ（店S）'], ['chief', 'M', 'レジチーフ（店M）'], ['chief', 'L', 'レジチーフ（店L）'], ['viewer', 'M', '閲覧（店M）']];

  var A = { boot: null, screen: 'need', store: null, day: 5, sel: null, need: {}, secs: [], depth: 0, guideBack: null,
            chk: 'all', hit: null, confirm: null, lastDel: null, msg: '', busy: '', touched: false, focusCtl: null, gScroll: 0 };

  // ================================================================ 小さな部品（字はいつも textContent）
  function add(e, k) {
    if (k === null || k === undefined || k === false) return;
    if (Array.isArray(k)) { k.forEach(function (x) { add(e, x); }); return; }
    if (typeof k === 'string' || typeof k === 'number') { e.appendChild(document.createTextNode(String(k))); return; }
    e.appendChild(k);
  }
  function h(tag, a, kids) {
    var e = document.createElement(tag);
    if (a) Object.keys(a).forEach(function (k) {
      var v = a[k];
      if (v === null || v === undefined || v === false) return;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (k === 'data') Object.keys(v).forEach(function (d) { e.dataset[d] = v[d]; });
      else e.setAttribute(k, v === true ? '' : String(v));
    });
    add(e, kids);
    return e;
  }
  var NS = 'http://www.w3.org/2000/svg';
  function s(tag, a, kids) {
    var e = document.createElementNS(NS, tag);
    if (a) Object.keys(a).forEach(function (k) { if (k === 'text') e.textContent = a[k]; else e.setAttribute(k, String(a[k])); });
    add(e, kids);
    return e;
  }
  var fmt = C.fmt, hm = C.hm;
  function hours(q) { return fmt(q, q % 1 ? 2 : 0); }
  function now() { var d = new Date(), z = function (n) { return (n < 10 ? '0' : '') + n; }; return z(d.getHours()) + ':' + z(d.getMinutes()); }
  function opId() { var a = new Uint32Array(2); window.crypto.getRandomValues(a); return 'o' + Date.now().toString(36) + a[0].toString(36) + a[1].toString(36); }
  function barId() { var a = new Uint32Array(1); window.crypto.getRandomValues(a); return 'u' + Date.now().toString(36) + (a[0] % 46656).toString(36); }
  function topLine() { return header.getBoundingClientRect().bottom; }
  function mark(op, t0, calls0) { times.push({ op: op, ms: Math.round(performance.now() - t0), calls: api.perf.calls - (calls0 || 0) }); }

  // ================================================================ 受け取った物
  function P() { return A.boot.params; }
  function storeOf(code) { return A.boot.stores.filter(function (x) { return x.code === code; })[0] || null; }
  function canOf(code) { return A.boot.can[code] || { names: false, edit: false, money: false }; }
  function needOf(code) { if (!A.need[code]) A.need[code] = C.needWeek(storeOf(code), P()); return A.need[code]; }
  function plan(code) { return A.boot.plans[code]; }
  function staffOf(code) { return A.boot.staff[code] || []; }
  function personOf(code, id) { return staffOf(code).filter(function (p) { return p.id === id; })[0] || null; }
  function ctxOf(code, d) { return { store: storeOf(code), staff: staffOf(code), P: P(), d: d, other: plan(code).days }; }
  function useBoot(b) {
    A.boot = b; A.need = {};
    var codes = b.stores.map(function (x) { return x.code; });
    if (codes.indexOf(A.store) < 0) A.store = b.me.store && codes.indexOf(b.me.store) >= 0 ? b.me.store : (codes.indexOf('M') >= 0 ? 'M' : codes[0]);
    A.sel = null; A.confirm = null; A.lastDel = null; A.msg = '';
    who.value = b.me.role + ':' + (b.me.store || '');
    buildIndex();
    syncGuideRoles();
  }

  // ================================================================ 保存（0.7 秒止まったら・1日ずつ・前の送りが終わってから次）
  var pend = {}, timer = null, chain = Promise.resolve(), inflight = 0, lastErr = null, lastAt = '';
  function setSave(kind, text) {
    saveEl.className = 'savest' + (kind === 'busy' ? ' busy' : kind === 'ng' ? ' ng' : kind === 'ok' ? ' okk' : '');
    saveEl.textContent = '';
    if (kind === 'busy') saveEl.appendChild(h('span', { class: 'spin', 'aria-hidden': 'true' }));
    if (text) saveEl.appendChild(document.createTextNode(text));
  }
  function idleSave() {
    if (inflight || timer || Object.keys(pend).length) return;
    if (lastErr) setSave('ng', '⚠ ' + lastErr);
    else if (lastAt) setSave('ok', '✓ 自動保存 ' + lastAt);
    else setSave('', canOf(A.store).edit ? '' : '見るだけ');
  }
  function markDirty(code, d) {
    pend[code + '|' + d] = true; lastErr = null;
    setSave('busy', '保存中…');
    clearTimeout(timer); timer = setTimeout(flush, 700);
  }
  function flush() {
    clearTimeout(timer); timer = null;
    Object.keys(pend).forEach(function (k) { var p = k.split('|'); enqueue(p[0], +p[1]); });
    pend = {};
    return chain;
  }
  function enqueue(code, d) {
    inflight++;
    var c0 = api.perf.calls, t0 = performance.now();
    chain = chain.then(function () {
      var pl = plan(code);
      return api.call('saveDay', { store: code, day: d, bars: pl.days[d], ver: pl.ver[d], opId: opId() }).then(function (r) {
        if (r.ok) { pl.ver[d] = r.ver; lastAt = r.at || now(); mark('保存', t0, c0); return; }
        lastErr = r.msg || '保存できませんでした';
        if (r.code === 'conflict') { pl.days[d] = r.bars; pl.ver[d] = r.ver; render(); }
      });
    }).catch(function () { lastErr = '通信で止まりました。もう一度直すと送り直します'; })
      .then(function () { inflight--; idleSave(); });
  }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flush(); });
  window.addEventListener('pagehide', function () { flush(); });

  // ================================================================ 画面の行き来（戻る・TOP・左の目次）
  function go(screen, o) {
    o = o || {};
    if (!isScreen(screen)) screen = 'need';
    var t0 = performance.now(), c0 = api.perf.calls;
    var changed = screen !== A.screen;
    if (!o.fromGuide && !o.keepGuide) A.guideBack = null;
    A.screen = screen;
    if (o.store && storeOf(o.store)) A.store = o.store;
    if (typeof o.day === 'number') A.day = o.day;
    if (o.sel !== undefined) A.sel = o.sel;
    if (o.hit !== undefined) A.hit = o.hit;
    if (changed || o.push) { A.depth++; history.pushState({ screen: screen, d: A.depth }, '', '#' + screen); }
    render();
    if (o.sec) toSec(o.sec, !!o.fromGuide);
    else if (o.row) toRow(o.row);
    else if (changed) window.scrollTo(0, 0);
    if (changed) mark('画面を替える', t0, c0);
    updBack();
    closeMenu();
  }
  window.addEventListener('popstate', function (e) {
    var st = e.state || {}, hs = (location.hash || '').slice(1);
    A.depth = st.d || 0;
    A.screen = isScreen(st.screen) ? st.screen : isScreen(hs) ? hs : 'need';   // アドレスの #〜 を打ち替えたときも同じ画面の決まりで（窓口が役割を確かめる）
    render(); window.scrollTo(0, 0); updBack();
  });
  function updBack() {
    var g = !!A.guideBack;
    back.textContent = g ? '← 利用ガイドに戻る' : '← 戻る';
    back.classList.toggle('toguide', g);
    back.disabled = !g && A.depth === 0 && history.length <= 1;
    back.title = back.disabled ? 'これより前の画面はありません' : '';
  }
  back.addEventListener('click', function () {
    if (A.guideBack) { var g = A.guideBack; A.guideBack = null; updBack(); openGuide(g); return; }
    history.back();
  });
  $('toTop').addEventListener('click', function () { window.scrollTo({ top: 0, behavior: document.visibilityState === 'hidden' ? 'auto' : 'smooth' }); });
  function closeMenu() { side.classList.remove('open'); menu.setAttribute('aria-expanded', 'false'); }
  menu.addEventListener('click', function () { var o = side.classList.toggle('open'); menu.setAttribute('aria-expanded', String(o)); });
  function smoothTo(y) {
    y = Math.max(0, Math.round(y));
    if (document.visibilityState === 'hidden') { window.scrollTo(0, y); return; }
    window.scrollTo({ top: y, behavior: 'smooth' });
    setTimeout(function () { if (Math.abs(window.scrollY - y) > 2 && Math.abs(document.documentElement.scrollHeight - window.innerHeight - window.scrollY) > 2) window.scrollTo(0, y); }, 900);
  }
  function toSec(id, flash) {
    var el = document.getElementById(id);
    if (!el) return;
    smoothTo(window.scrollY + el.getBoundingClientRect().top - topLine() - 8);
    if (flash) { el.classList.remove('gflash'); void el.offsetWidth; el.classList.add('gflash'); setTimeout(function () { el.classList.remove('gflash'); }, 10300); }
  }
  function toRow(st) {
    var rows = main.querySelectorAll('table.gantt tr.p');
    for (var i = 0; i < rows.length; i++) if (rows[i].dataset.st === st) { smoothTo(window.scrollY + rows[i].getBoundingClientRect().top - topLine() - 60); return; }
  }

  // ================================================================ 描く
  function render() {
    var gw = main.querySelector('.tw.gw'); if (gw) A.gScroll = gw.scrollLeft;
    fhReset();
    A.secs = [];
    main.textContent = '';
    if (A.verNote) main.appendChild(A.verNote);
    ({ need: drawNeed, shift: drawShift, cost: drawCost, checks: drawChecks })[A.screen](main);
    drawSide();
    var g2 = main.querySelector('.tw.gw'); if (g2) g2.scrollLeft = A.gScroll;
    if (A.focusCtl) { var f = main.querySelector('[data-ctl="' + A.focusCtl + '"]'); if (f) f.focus({ preventScroll: true }); A.focusCtl = null; }
    fhCollect();
    spy();
    idleSave();
  }
  function sec(id, title, sub) {
    var el = h('section', { class: 'blk', id: id }, [h('h2', null, [title, sub ? h('span', { class: 'sub', text: sub }) : null])]);
    A.secs.push([id, title]);
    return el;
  }
  function card(k, v, unit, sub, cls) {
    return h('div', { class: 'card' + (cls ? ' ' + cls : '') }, [h('div', { class: 'k', text: k }), h('div', { class: 'v' }, [v, unit ? h('small', { text: unit }) : null]), sub ? h('div', { class: 's', text: sub }) : null]);
  }
  function chip(label, on, fn, badge, badgeZero) {
    return h('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), 'aria-pressed': on ? 'true' : 'false', onclick: fn }, [label, badge !== undefined ? h('span', { class: 'bd' + (badgeZero ? ' z' : ''), text: badge }) : null]);
  }
  function tw(t, cls) { return h('div', { class: 'tw' + (cls ? ' ' + cls : '') }, [t]); }
  function storePick(box) {
    if (A.boot.stores.length < 2) return;
    box.appendChild(h('div', { class: 'pick' }, [h('span', { class: 'lbl', text: '店' }), h('div', { class: 'chips' }, A.boot.stores.map(function (x) {
      return chip(x.name + '（' + x.size + '・' + x.note + '）', x.code === A.store, function () { if (A.store === x.code) return; A.store = x.code; A.sel = null; A.confirm = null; render(); });
    }))]));
  }
  function dayPick(box, label, badges) {
    box.appendChild(h('div', { class: 'pick' }, [h('span', { class: 'lbl', text: label }), h('div', { class: 'chips' }, A.boot.days.map(function (dn, d) {
      var b = badges ? badges[d] : undefined;
      return chip(dn, d === A.day, function () { if (A.day === d) return; A.day = d; A.sel = null; A.msg = ''; render(); }, b === undefined ? undefined : (b ? '−' + b : '0'), !b);
    }))]));
  }
  function drawSide() {
    tree.textContent = '';
    ORDER.forEach(function (k) {
      var S = SCREENS[k], on = k === A.screen, lock = k === 'cost' && !canOf(A.store).money && !A.boot.stores.some(function (x) { return canOf(x.code).money; });
      tree.appendChild(h('a', { href: '#' + k, class: on ? 'on' : '', 'aria-current': on ? 'page' : null, onclick: function (e) { e.preventDefault(); go(k); } },
        [h('span', { class: 'no', text: S.no }), S.name, on ? h('span', { class: 'here', text: 'いまここ' }) : lock ? h('span', { class: 'lock', text: '見られません' }) : null]));
    });
    parts.textContent = '';
    A.secs.forEach(function (x) {
      parts.appendChild(h('a', { href: '#' + x[0], data: { sec: x[0] }, onclick: function (e) { e.preventDefault(); A.spyLock = x[0]; markPart(x[0]); toSec(x[0], false); closeMenu(); } }, [x[1]]));
    });
  }
  function markPart(id) { [].forEach.call(parts.querySelectorAll('a'), function (a) { a.classList.toggle('on', a.dataset.sec === id); }); }
  function spy() {
    if (A.spyLock) { markPart(A.spyLock); return; }
    var top = topLine() + 60, cur = A.secs.length ? A.secs[0][0] : null;
    var atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
    A.secs.forEach(function (x) { var el = document.getElementById(x[0]); if (el && el.getBoundingClientRect().top <= top) cur = x[0]; });
    if (atEnd && A.secs.length && window.scrollY > 0) {
      for (var i = A.secs.length - 1; i >= 0; i--) { var el = document.getElementById(A.secs[i][0]); if (el && el.getBoundingClientRect().top < window.innerHeight) { cur = A.secs[i][0]; break; } }
    }
    markPart(cur);
  }
  ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (ev) { window.addEventListener(ev, function () { A.spyLock = null; }, { passive: true }); });
  var spyRaf = 0;
  window.addEventListener('scroll', function () { fhSoon(); if (!spyRaf) spyRaf = requestAnimationFrame(function () { spyRaf = 0; spy(); }); }, { passive: true });
  var rsz = 0;
  window.addEventListener('resize', function () { clearTimeout(rsz); rsz = setTimeout(function () { if (A.boot) render(); }, 150); });

  // ================================================================ 見出しの写し（本物の見出しが上の帯より上へ流れた間だけ・上の帯の下に出す）
  var FH = { list: [], cur: null, tbl: null, raf: 0 };
  function fhReset() { FH.list = []; FH.cur = null; FH.tbl = null; fixHead.textContent = ''; fixHead.style.display = 'none'; }
  function fhCollect() {
    FH.list = [].slice.call(main.querySelectorAll('table.g'));
    FH.list.forEach(function (t) { var w = t.parentElement; if (w && !w.__fh) { w.__fh = true; w.addEventListener('scroll', fhSoon, { passive: true }); } });
    fhSoon();
  }
  function fhSoon() { if (!FH.raf) FH.raf = requestAnimationFrame(function () { FH.raf = 0; fhUpdate(); }); }
  function fhUpdate() {
    var top = topLine(), pick = null;
    for (var i = 0; i < FH.list.length; i++) {
      var t = FH.list[i];
      if (!t.isConnected || !t.tHead) continue;
      var hr = t.tHead.getBoundingClientRect(), tr = t.getBoundingClientRect();
      if (hr.top < top - 0.5 && tr.bottom > top + hr.height + 8) { pick = t; break; }
    }
    if (!pick) { fixHead.style.display = 'none'; FH.cur = null; return; }
    if (FH.cur !== pick) fhBuild(pick);
    fhPlace(pick, top);
  }
  function fhBuild(t) {
    FH.cur = t; fixHead.textContent = '';
    var ct = document.createElement('table');
    ct.className = t.className;
    var head = t.tHead.cloneNode(true);
    [].forEach.call(head.querySelectorAll('[id]'), function (e) { e.removeAttribute('id'); });
    ct.appendChild(head);
    FH.tbl = ct; fixHead.appendChild(ct); fixHead.style.display = 'block';
    var src = t.tHead.rows[0].cells, dst = head.rows[0].cells;
    for (var i = 0; i < src.length; i++) { var w = src[i].getBoundingClientRect().width + 'px'; dst[i].style.width = w; dst[i].style.minWidth = w; dst[i].style.maxWidth = w; }
    ct.style.width = t.getBoundingClientRect().width + 'px';
  }
  function fhPlace(t, top) {
    var w = t.parentElement, wr = w.getBoundingClientRect(), left = wr.left + w.clientLeft;
    fixHead.style.top = top + 'px'; fixHead.style.left = left + 'px'; fixHead.style.width = w.clientWidth + 'px'; fixHead.style.display = 'block';
    var dx = t.getBoundingClientRect().left - left;
    FH.tbl.style.transform = 'translateX(' + dx + 'px)';
    [].forEach.call(FH.tbl.querySelectorAll('.stick'), function (c) { c.style.position = 'relative'; c.style.zIndex = '2'; c.style.transform = 'translateX(' + (-dx) + 'px)'; });
  }

  // ================================================================ 1 必要な人数
  function drawNeed(m) {
    var st = storeOf(A.store), need = needOf(A.store), p = P();
    var s1 = sec('need-sum', 'まとめ', st.name + '（' + st.size + '）・見本の週・8割のお客さまが' + (p.target.sec / 60) + '分以内');
    storePick(s1);
    var cust = 0, fsC = 0, regH = 0, attH = 0, peak = { reg: 0 }, over = 0;
    need.forEach(function (nd, d) {
      cust += nd.cust; fsC += nd.fs; regH += nd.regH; attH += nd.attH; over += nd.overSlots;
      nd.slots.forEach(function (x) { if (x.reg > peak.reg) peak = { reg: x.reg, d: d, slot: x.slot }; });
    });
    s1.appendChild(h('p', { class: 'lead' }, ['いちばん混むのは ', h('b', { text: A.boot.days[peak.d] + '曜 ' + hm(peak.slot) }), ' で、登録の台 ', h('b', { text: peak.reg + '台' }), '（支払い口 ' + peak.reg * p.payPerReg + '口）。',
      over ? '店の登録の台（' + st.reg + '台）を超える15分が ' + over + ' 回あります。' : '店の登録の台（' + st.reg + '台）の中に収まります。']));
    s1.appendChild(h('div', { class: 'cards' }, [
      card('週の客（レジ）', fmt(cust), '人', st.fsUnits ? 'ほかにフルセルフ ' + fmt(fsC) + ' 人' : null),
      card('週に要る人時', hours(regH + attH), '時間', st.fsUnits ? '登録の台 ' + hours(regH) + '・見守り ' + hours(attH) : '登録の台に立つ時間の合計'),
      card('いちばん多い時', peak.reg, '台', A.boot.days[peak.d] + '曜 ' + hm(peak.slot) + '・支払い口 ' + peak.reg * p.payPerReg + '口'),
      card('店のレジ', st.reg, '台', '支払い口 ' + st.reg * p.payPerReg + '口' + (st.fsUnits ? '・フルセルフ ' + st.fsUnits + '台' : '')),
      card('別の持ち場（数えない）', st.posts.length, '所', st.posts.join('・'))
    ]));
    m.appendChild(s1);

    var s2 = sec('need-heat', '曜日×時刻の、要る登録の台', '行を押すと、その曜日の図と明細に替わります');
    s2.appendChild(h('div', { class: 'legend' }, [h('span', null, [h('span', { class: 'sw', style: 'background:#f1f5f9' }), '1台']), h('span', null, [h('span', { class: 'sw', style: 'background:#94a3b8' }), '3台']), h('span', null, [h('span', { class: 'sw', style: 'background:#334155' }), '5台']),
      h('span', null, [h('span', { class: 'sw', style: 'background:#fff;box-shadow:inset 0 0 0 2px #c62828' }), '店の台数（' + st.reg + '台）を超える']), h('span', { text: '升の数＝要る登録の台（支払い口はその2倍）' })]));
    var n = st.close - st.open, thr = h('tr', null, [h('th', { class: 'l stick', text: '曜日' })]);
    for (var i = 0; i < n; i++) { var sl = st.open + i; thr.appendChild(h('th', { class: 't', text: sl % 4 === 0 ? String(sl / 4) : '' })); }
    thr.appendChild(h('th', { text: '人時' })); thr.appendChild(h('th', { text: '最も多い' }));
    var tb = h('tbody');
    need.forEach(function (nd, d) {
      var tr = h('tr', { class: 'clk' + (d === A.day ? ' sel' : ''), onclick: function () { A.day = d; render(); } }, [h('td', { class: 'l stick', text: (d === A.day ? '▶ ' : '') + A.boot.days[d] })]);
      nd.slots.forEach(function (x) { tr.appendChild(h('td', { class: 'h v' + Math.min(6, x.reg) + (x.over ? ' over' : ''), title: hm(x.slot) + ' 客 ' + x.cust + '人・登録の台 ' + x.reg + '・支払い口 ' + x.pay, text: x.reg })); });
      tr.appendChild(h('td', { class: 'num', text: hours(nd.needH) })); tr.appendChild(h('td', { class: 'num', text: nd.maxReg + '台' }));
      tb.appendChild(tr);
    });
    s2.appendChild(tw(h('table', { class: 'g heat' }, [h('thead', null, [thr]), tb])));
    m.appendChild(s2);

    var nd = need[A.day];
    var s3 = sec('need-line', A.boot.days[A.day] + '曜の1日の流れ', '上＝客の数（15分）・下＝要る台数');
    dayPick(s3, '曜日');
    var fig = h('div', { class: 'fig' });
    s3.appendChild(fig);
    m.appendChild(s3);
    fig.appendChild(needChart(st, nd, Math.max(300, Math.floor((main.clientWidth || 900) - 60))));

    var s4 = sec('need-tbl', A.boot.days[A.day] + '曜の15分ごとの明細', '1会計の秒＝（' + p.svc.base + '秒＋1点' + p.svc.perItem + '秒×点数）×' + p.svc.slow);
    var hd = ['時刻', '客（レジ）'].concat(st.fsUnits ? ['フルセルフの客'] : []).concat(['平均の点数', '1会計の秒', '登録の台', '支払い口']).concat(st.fsUnits ? ['見守り'] : []).concat(['2分以内の割合']);
    var tb2 = h('tbody');
    nd.slots.forEach(function (x) {
      tb2.appendChild(h('tr', null, [h('td', { class: 'l stick', text: hm(x.slot) }), h('td', { class: 'num', text: fmt(x.cust, 1) })].concat(st.fsUnits ? [h('td', { class: 'num', text: fmt(x.fs, 1) })] : [])
        .concat([h('td', { class: 'num', text: fmt(x.items, 1) }), h('td', { class: 'num', text: fmt(x.sec, 1) }), h('td', { class: 'num' + (x.over ? ' bad' : ''), text: x.reg + (x.over ? '（超える）' : '') }), h('td', { class: 'num', text: x.pay })])
        .concat(st.fsUnits ? [h('td', { class: 'num', text: x.att })] : []).concat([h('td', { class: 'num', text: Math.round(x.sl * 100) + '%' })])));
    });
    s4.appendChild(tw(h('table', { class: 'g' }, [h('thead', null, [h('tr', null, hd.map(function (x, i) { return h('th', { class: i ? '' : 'l stick', text: x }); }))]), tb2])));
    m.appendChild(s4);
  }
  function niceMax(v) { if (v <= 5) return 5; var p = Math.pow(10, Math.floor(Math.log10(v))), f = v / p; return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p; }
  function needChart(st, nd, W) {
    var n = nd.slots.length, L = 44, R = 132, T = 14, HA = 120, GAP = 34, HB = 140, H = T + HA + GAP + HB + 30;
    var cw = (W - L - R) / n, x = function (i) { return L + i * cw; };
    var svg = s('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '客の数と要る台数の1日の流れ' });
    var p = P();
    // 上: 客の数（棒・量）
    var cmax = niceMax(Math.max.apply(null, nd.slots.map(function (q) { return q.cust + q.fs; })));
    var ya = function (v) { return T + HA - v / cmax * HA; };
    [0, cmax / 2, cmax].forEach(function (v) { svg.appendChild(s('line', { x1: L, x2: W - R, y1: ya(v), y2: ya(v), stroke: v ? '#e2e8f0' : '#334155' })); svg.appendChild(s('text', { x: L - 6, y: ya(v) + 4, 'font-size': 12, 'text-anchor': 'end', fill: '#475569', text: fmt(v) })); });
    nd.slots.forEach(function (q, i) {
      svg.appendChild(s('rect', { x: x(i) + 1, y: ya(q.cust), width: Math.max(1, cw - 2), height: Math.max(0, T + HA - ya(q.cust)), fill: '#64748b' }));
      if (q.fs) svg.appendChild(s('rect', { x: x(i) + 1, y: ya(q.cust + q.fs), width: Math.max(1, cw - 2), height: Math.max(0, ya(q.cust) - ya(q.cust + q.fs)), fill: '#99c2c0' }));
    });
    svg.appendChild(s('text', { x: W - R + 8, y: T + 14, 'font-size': 12.5, fill: '#334155', text: '客（レジ・15分）' }));
    if (st.fsUnits) svg.appendChild(s('text', { x: W - R + 8, y: T + 32, 'font-size': 12.5, fill: '#0f766e', text: '＋フルセルフの客' }));
    // 下: 要る台数（線）と店の台数（点線）
    var top = T + HA + GAP, vmax = Math.max(st.reg * p.payPerReg, Math.max.apply(null, nd.slots.map(function (q) { return q.pay; }))) + 1;
    var yb = function (v) { return top + HB - v / vmax * HB; };
    for (var v = 0; v <= vmax; v += vmax > 10 ? 2 : 1) { svg.appendChild(s('line', { x1: L, x2: W - R, y1: yb(v), y2: yb(v), stroke: v ? '#eef2f7' : '#334155' })); svg.appendChild(s('text', { x: L - 6, y: yb(v) + 4, 'font-size': 12, 'text-anchor': 'end', fill: '#475569', text: v })); }
    function step(key, color, dash, wid) {
      var d = '';
      nd.slots.forEach(function (q, i) { d += (i ? 'L' : 'M') + x(i) + ' ' + yb(q[key]) + 'L' + x(i + 1) + ' ' + yb(q[key]); });
      svg.appendChild(s('path', { d: d, fill: 'none', stroke: color, 'stroke-width': wid || 2.5, 'stroke-dasharray': dash || 'none' }));
    }
    function cap(v, color, label, dy) {
      svg.appendChild(s('line', { x1: L, x2: W - R, y1: yb(v), y2: yb(v), stroke: color, 'stroke-dasharray': '3 4', 'stroke-width': 1.5 }));
      svg.appendChild(s('text', { x: W - R + 8, y: yb(v) + 4 + (dy || 0), 'font-size': 12, fill: color, text: label }));
    }
    cap(st.reg * p.payPerReg, '#64748b', '店の支払い口 ' + st.reg * p.payPerReg, -6);
    cap(st.reg, '#64748b', '店の登録の台 ' + st.reg, 8);
    step('pay', '#0f766e', '7 4');
    step('reg', '#0f172a');
    var last = nd.slots[n - 1];
    svg.appendChild(s('text', { x: W - R + 8, y: yb(last.pay) - 8, 'font-size': 12.5, fill: '#0f766e', 'font-weight': 700, text: '要る支払い口' }));
    svg.appendChild(s('text', { x: W - R + 8, y: yb(last.reg) + 16, 'font-size': 12.5, fill: '#0f172a', 'font-weight': 700, text: '要る登録の台' }));
    // 時刻の目盛り
    nd.slots.forEach(function (q, i) { if (q.slot % 4 === 0) { svg.appendChild(s('line', { x1: x(i), x2: x(i), y1: top + HB, y2: top + HB + 4, stroke: '#334155' })); svg.appendChild(s('text', { x: x(i), y: top + HB + 18, 'font-size': 12, 'text-anchor': 'middle', fill: '#475569', text: (q.slot / 4) + '時' })); } });
    return svg;
  }

  // ================================================================ 2 シフトの提案と調整
  function drawShift(m) {
    var code = A.store, st = storeOf(code), can = canOf(code), need = needOf(code), pl = plan(code), p = P();
    var diffs = need.map(function (nd, d) { return C.diffDay(nd, pl.days[d], st); });
    var shortN = 0, overH = 0, needH = 0, inH = 0, worst = 0;
    diffs.forEach(function (df, d) { shortN += df.shortN; overH += df.overH; needH += need[d].needH; if (df.shortN > diffs[worst].shortN) worst = d; });
    pl.days.forEach(function (bars) { bars.forEach(function (b) { inH += C.workOf(b) / 4; }); });

    var s1 = sec('shift-sum', 'まとめと提案', st.name + '・見本の週' + (pl.by ? '・いまの中身: ' + pl.by + (pl.at ? ' ' + pl.at : '') : ''));
    storePick(s1);
    s1.appendChild(h('p', { class: 'lead' }, shortN ? ['足りない15分が週に ', h('b', { text: shortN + ' 回' }), '（いちばん多いのは ' + A.boot.days[worst] + '曜の ' + diffs[worst].shortN + ' 回）。入れる人がいない時間です。人を替える・帯をのばすで埋めます。']
      : ['足りない時間はありません。余る人時は ' + hours(overH) + ' 時間です。']));
    s1.appendChild(h('div', { class: 'cards' }, [
      card('要る人時', hours(needH), '時間', '必要な人数から'),
      card('入る人時', hours(inH), '時間', '休憩を除いた実働'),
      card('足りない', shortN, '回', '15分の数（赤）', shortN ? 'bad' : ''),
      card('余る', hours(overH), '時間', '要る数より多い人時（青）')
    ]));
    var tools = h('div', { class: 'tools' });
    if (can.edit) {
      tools.appendChild(h('button', { type: 'button', class: 'btn pri', disabled: A.busy ? true : null, onclick: function () { A.confirm = A.confirm === 'repro' ? null : 'repro'; render(); } }, [A.busy === 'repro' ? '作り直しています…' : '提案し直す']));
      if (pl.canUndo) tools.appendChild(h('button', { type: 'button', class: 'btn', disabled: A.busy ? true : null, onclick: doUndo }, [A.busy === 'undo' ? '戻しています…' : '元に戻す（提案し直す前へ）']));
    } else tools.appendChild(h('span', { class: 'hint', text: '見るだけです（帯を直せるのは、その店の店長とレジチーフ）。' }));
    s1.appendChild(tools);
    if (A.confirm === 'repro') {
      s1.appendChild(h('div', { class: 'confirm' }, [h('p', { text: '1週間の帯を、必要な人数から作り直します。直した帯も作り直されます（あとで「元に戻す」で戻せます）。' }),
        h('button', { type: 'button', class: 'btn pri', onclick: doRepropose }, ['作り直す']), h('button', { type: 'button', class: 'btn', onclick: function () { A.confirm = null; render(); } }, ['やめる'])]));
    }
    s1.appendChild(h('div', { class: 'legend' }, [
      h('span', null, [h('span', { class: 'sw', style: 'background:#475569' }), '登録の台']),
      st.fsUnits ? h('span', null, [h('span', { class: 'sw', style: 'background:#b45309' }), '見守り（フルセルフ）']) : null,
      h('span', null, [h('span', { class: 'sw', style: 'background:repeating-linear-gradient(135deg,#e2e8f0 0 4px,#fff 4px 8px)' }), '休憩']),
      can.names ? h('span', null, [h('span', { class: 'sw', style: 'background:repeating-linear-gradient(135deg,#f1f5f9 0 3px,#fff 3px 7px)' }), '入れる時間の外']) : null,
      h('span', null, [h('span', { class: 'sw', style: 'background:#fde2e2' }), '足りない（−）']),
      h('span', null, [h('span', { class: 'sw', style: 'background:#e3f0fd' }), '余る（＋）'])
    ]));
    m.appendChild(s1);

    var s2 = sec('shift-day', A.boot.days[A.day] + '曜の帯（直す所）', can.edit ? '人の行を押すと、すぐ下に直す欄が開きます' : '人の行を押すと、帯の中身が開きます');
    dayPick(s2, '曜日（赤＝足りない15分の数）', diffs.map(function (df) { return df.shortN; }));
    s2.appendChild(tw(gantt(code, A.day, diffs[A.day]), 'gw'));
    m.appendChild(s2);

    var s3 = sec('shift-week', '1週間の表', '升を押すと、その日のその人の帯へ');
    s3.appendChild(tw(weekTable(code, need, diffs)));
    m.appendChild(s3);
  }

  function gantt(code, d, df) {
    var st = storeOf(code), can = canOf(code), bars = plan(code).days[d], n = st.close - st.open, p = P();
    var warn = {};
    if (can.names) { var chk = C.checkDay(bars, ctxOf(code, d)); if (chk.ok) chk.warn.forEach(function (w) { (warn[w.id] = warn[w.id] || []).push(w.msg); }); }
    var byP = {}; bars.forEach(function (b) { byP[b.st] = b; });
    var people = staffOf(code).slice().sort(function (x, y) {
      var a = byP[x.id], b = byP[y.id];
      if (a && b) return a.s - b.s || a.e - b.e; if (a) return -1; if (b) return 1; return 0;
    });
    var thr = h('tr', null, [h('th', { class: 'l stick', text: '人（' + A.boot.days[d] + '曜）' })]);
    for (var i = 0; i < n; i++) { var sl = st.open + i; thr.appendChild(h('th', { class: 't' + (sl % 4 === 0 ? ' hr' : ''), text: sl % 4 === 0 ? String(sl / 4) : '' })); }
    var tb = h('tbody');
    people.forEach(function (pp) {
      var b = byP[pp.id], a = can.names ? C.availOf(pp, d) : null, sel = A.sel === pp.id;
      var info = b ? hm(b.s) + '〜' + hm(b.e) + (b.bl ? '・休 ' + hm(b.b) + '〜' + hm(b.b + b.bl) : '') + (b.job === '見守り' ? '・見守り' : '') : '入っていない';
      var wtxt = b && warn[b.id] ? '! ' + warn[b.id].join('・') : '';
      var tr = h('tr', { class: 'p' + (b ? '' : ' off') + (sel ? ' sel' : ''), data: { st: pp.id }, tabindex: '0', 'aria-expanded': sel ? 'true' : 'false',
        onclick: function () { A.sel = sel ? null : pp.id; A.msg = ''; A.lastDel = null; render(); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); A.sel = sel ? null : pp.id; A.msg = ''; render(); } } },
        [h('td', { class: 'who l stick' }, [h('b', { text: (sel ? '▼ ' : '▶ ') + pp.name }), ' ', h('span', { class: 'unit', text: pp.cls }), h('span', { class: 't', text: info }), wtxt ? h('span', { class: 'w', text: wtxt }) : null])]);
      for (var i = 0; i < n; i++) {
        var t = st.open + i, c = 's' + (t % 4 === 0 ? ' hr' : '');
        if (b && t >= b.s && t < b.e) c += b.bl && t >= b.b && t < b.b + b.bl ? ' k' : b.job === '見守り' ? ' a' : ' w';
        if (a !== null && can.names && (!a || t < a[0] || t >= a[1])) c += ' na';
        tr.appendChild(h('td', { class: c }));
      }
      tb.appendChild(tr);
      if (sel) tb.appendChild(h('tr', { class: 'edit' }, [h('td', { colspan: n + 1 }, [editPanel(code, d, pp, b)])]));
    });
    var nd = needOf(code)[d];
    var fr = [h('tr', null, [h('td', { class: 'l stick', text: '必要（台＋見守り）' })]), h('tr', null, [h('td', { class: 'l stick', text: '入る（人）' })]), h('tr', null, [h('td', { class: 'l stick', text: '差（−足りない・＋余る）' })])];
    df.slots.forEach(function (x, i) {
      var t = st.open + i, hr = t % 4 === 0 ? ' hr' : '';
      fr[0].appendChild(h('td', { class: 's' + hr, text: x.reg + x.att }));
      fr[1].appendChild(h('td', { class: 's' + hr, text: x.covReg + x.covAtt }));
      var v = x.short < 0 ? x.short : x.over, cls = x.short < 0 ? (x.short <= -2 ? ' sh2' : ' sh1') : x.over > 0 ? (x.over >= 2 ? ' ov2' : ' ov1') : '';
      fr[2].appendChild(h('td', { class: 's' + hr + cls, title: hm(t) + (x.short < 0 ? ' 足りない ' + (-x.short) : x.over ? ' 余る ' + x.over : ''), text: v < 0 ? '−' + (-v) : v > 0 ? '+' + v : '' }));
    });
    void nd;
    return h('table', { class: 'g gantt' }, [h('thead', null, [thr]), tb, h('tfoot', null, fr)]);
  }

  function editPanel(code, d, pp, b) {
    var st = storeOf(code), can = canOf(code), p = P();
    var box = h('div', { class: 'ep' });
    var a = can.names ? C.availOf(pp, d) : null;
    var head = h('div', { class: 'row' }, [h('span', { class: 'ttl' }, [pp.name + '（' + pp.cls + '）', h('small', { text: b ? hm(b.s) + '〜' + hm(b.e) + (b.bl ? '・休憩 ' + (b.bl * 15) + '分' : '') + '・実働 ' + hours(C.workOf(b) / 4) + '時間' : A.boot.days[d] + '曜は入っていません' })]),
      can.names ? h('span', { class: 'ro', text: '入れる時間: ' + (a ? hm(a[0]) + '〜' + hm(a[1]) : 'この曜日は休み') + '・週の上限 ' + pp.weekMax + '時間' }) : null,
      h('button', { type: 'button', class: 'btn', onclick: function () { A.sel = null; A.msg = ''; render(); } }, ['閉じる'])]);
    box.appendChild(head);
    if (!can.edit) { box.appendChild(h('div', { class: 'ro', text: '見るだけです（帯を直せるのは、その店の店長とレジチーフ）。' })); return box; }
    if (!b) {
      box.appendChild(h('div', { class: 'row' }, [h('button', { type: 'button', class: 'btn pri', 'data-ctl': 'add', onclick: function () { addBar(code, d, pp); } }, ['この人の帯を足す（' + p.minLen + '時間）'])]));
      if (A.lastDel && A.lastDel.d === d && A.lastDel.bar.st === pp.id) box.appendChild(undoDelRow(code));
      if (A.msg) box.appendChild(h('div', { class: 'msg', text: A.msg }));
      return box;
    }
    var r1 = h('div', { class: 'row' });
    r1.appendChild(timeSel('始まり', st.open, b.e - 1, b.s, 'ts', function (v) { editBar(code, d, b.id, function (x) { x.s = v; }); }));
    r1.appendChild(timeSel('終わり', b.s + 1, st.close, b.e, 'te', function (v) { editBar(code, d, b.id, function (x) { x.e = v; }); }));
    r1.appendChild(h('span', { class: 'grp' }, [
      h('button', { type: 'button', class: 'btn', 'data-ctl': 'mvl', disabled: b.s <= st.open ? true : null, onclick: function () { A.focusCtl = 'mvl'; editBar(code, d, b.id, function (x) { x.s--; x.e--; if (x.bl) x.b--; }); } }, ['◀ 15分前へ']),
      h('button', { type: 'button', class: 'btn', 'data-ctl': 'mvr', disabled: b.e >= st.close ? true : null, onclick: function () { A.focusCtl = 'mvr'; editBar(code, d, b.id, function (x) { x.s++; x.e++; if (x.bl) x.b++; }); } }, ['15分後へ ▶'])]));
    r1.appendChild(h('span', { class: 'grp' }, [
      h('button', { type: 'button', class: 'btn', 'data-ctl': 'shr', disabled: b.e - b.s <= 1 ? true : null, onclick: function () { A.focusCtl = 'shr'; editBar(code, d, b.id, function (x) { x.e--; }); } }, ['−15分']),
      h('button', { type: 'button', class: 'btn', 'data-ctl': 'grw', disabled: b.e >= st.close ? true : null, onclick: function () { A.focusCtl = 'grw'; editBar(code, d, b.id, function (x) { x.e++; }); } }, ['＋15分'])]));
    box.appendChild(r1);
    var r2 = h('div', { class: 'row' });
    if (b.bl) r2.appendChild(timeSel('休憩の始まり', b.s + 1, b.e - b.bl - 1, b.b, 'tb', function (v) { editBar(code, d, b.id, function (x) { x.b = v; }); }));
    if (st.fsUnits) {
      r2.appendChild(h('span', { class: 'seg', role: 'group', 'aria-label': '仕事' }, ['登録', '見守り'].map(function (j) {
        return h('button', { type: 'button', class: b.job === j ? 'on' : '', 'aria-pressed': b.job === j ? 'true' : 'false', 'data-ctl': 'job' + j, onclick: function () { if (b.job === j) return; A.focusCtl = 'job' + j; editBar(code, d, b.id, function (x) { x.job = j; }); } }, [j]);
      })));
    }
    var others = staffOf(code).filter(function (q) { return q.id !== pp.id; });
    var bars = plan(code).days[d];
    var swap = h('select', { 'data-ctl': 'swap', 'aria-label': '人を替える' });
    swap.add(new Option('人を替える…', ''));
    others.forEach(function (q) {
      var on = bars.some(function (x) { return x.st === q.id; }), qa = C.availOf(q, d);
      var fits = qa && b.s >= qa[0] && b.e <= qa[1];
      swap.add(new Option(q.name + '（' + q.cls + '）' + (on ? '・この日の帯と入れ替え' : '') + (fits ? '' : '・入れる時間の外'), q.id));
    });
    swap.addEventListener('change', function () { if (!swap.value) return; A.focusCtl = 'swap'; swapPerson(code, d, b.id, swap.value); });
    r2.appendChild(h('label', null, ['人', swap]));
    r2.appendChild(h('button', { type: 'button', class: 'btn warn', 'data-ctl': 'del', onclick: function () { delBar(code, d, b.id); } }, ['この帯を消す']));
    box.appendChild(r2);
    var chk = C.checkDay(bars, ctxOf(code, d));
    var ws = chk.ok ? chk.warn.filter(function (w) { return w.id === b.id; }) : [];
    ws.forEach(function (w) { box.appendChild(h('div', { class: 'wn', text: '! ' + w.msg + '（このままでも保存します）' })); });
    if (A.msg) box.appendChild(h('div', { class: 'msg', text: A.msg }));
    return box;
  }
  function timeSel(label, from, to, val, ctl, fn) {
    var sel = h('select', { 'data-ctl': ctl, 'aria-label': label });
    for (var t = from; t <= to; t++) { var o = new Option(hm(t), String(t)); if (t === val) o.selected = true; sel.add(o); }
    sel.addEventListener('change', function () { A.focusCtl = ctl; fn(parseInt(sel.value, 10)); });
    return h('label', null, [label, sel]);
  }
  function undoDelRow(code) {
    return h('div', { class: 'row' }, [h('span', { class: 'ro', text: '帯を消しました。' }), h('button', { type: 'button', class: 'btn', onclick: function () {
      var x = A.lastDel; if (!x) return; var bars = plan(code).days[x.d].concat([x.bar]);
      apply(code, x.d, bars, performance.now(), api.perf.calls); A.lastDel = null; render();
    } }, ['元に戻す'])]);
  }
  /** 直した1日を、窓口と同じ決まりで確かめてから、画面に出して保存を予約する */
  function apply(code, d, next, t0, c0) {
    var chk = C.checkDay(next, ctxOf(code, d));
    if (!chk.ok) { A.msg = chk.msg; render(); return false; }
    plan(code).days[d] = chk.bars; A.msg = ''; A.touched = true;
    markDirty(code, d);
    render();
    mark('帯を直す（画面）', t0, c0);
    return true;
  }
  function editBar(code, d, id, fn) {
    var t0 = performance.now(), c0 = api.perf.calls;
    var bars = plan(code).days[d], i = -1;
    bars.forEach(function (b, k) { if (b.id === id) i = k; });
    if (i < 0) return;
    var nb = { id: bars[i].id, st: bars[i].st, job: bars[i].job, s: bars[i].s, e: bars[i].e, b: bars[i].b, bl: bars[i].bl };
    fn(nb); C.fixBreak(nb, P());
    var next = bars.slice(); next[i] = nb;
    A.lastDel = null;
    apply(code, d, next, t0, c0);
  }
  function addBar(code, d, pp) {
    var t0 = performance.now(), c0 = api.perf.calls, st = storeOf(code), p = P(), a = C.availOf(pp, d);
    var s0 = a ? Math.max(a[0], st.open) : st.open; var e0 = Math.min(s0 + p.minLen * 4, st.close); if (e0 - s0 < 1) { s0 = st.close - p.minLen * 4; e0 = st.close; }
    var nb = C.fixBreak({ id: barId(), st: pp.id, job: st.fsUnits && pp.jobs[0] === '見守り' ? '見守り' : '登録', s: s0, e: e0, b: -1, bl: 0 }, p);
    A.focusCtl = 'ts'; A.lastDel = null;
    apply(code, d, plan(code).days[d].concat([nb]), t0, c0);
  }
  function delBar(code, d, id) {
    var t0 = performance.now(), c0 = api.perf.calls, bars = plan(code).days[d];
    var gone = bars.filter(function (b) { return b.id === id; })[0];
    if (apply(code, d, bars.filter(function (b) { return b.id !== id; }), t0, c0)) { A.lastDel = { d: d, bar: gone }; render(); }
  }
  function swapPerson(code, d, id, to) {
    var t0 = performance.now(), c0 = api.perf.calls, bars = plan(code).days[d];
    var mine = bars.filter(function (b) { return b.id === id; })[0], theirs = bars.filter(function (b) { return b.st === to; })[0];
    if (!mine) return;
    var next = bars.map(function (b) {
      if (b.id === mine.id) return { id: b.id, st: to, job: b.job, s: b.s, e: b.e, b: b.b, bl: b.bl };
      if (theirs && b.id === theirs.id) return { id: b.id, st: mine.st, job: b.job, s: b.s, e: b.e, b: b.b, bl: b.bl };
      return b;
    });
    A.sel = to; A.lastDel = null;
    apply(code, d, next, t0, c0);
  }
  function doRepropose() {
    var code = A.store, t0 = performance.now(), c0 = api.perf.calls;
    A.confirm = null; A.busy = 'repro'; render();
    setSave('busy', '作り直しています…');
    flush().then(function () { return api.call('repropose', { store: code, opId: opId() }); }).then(function (r) {
      A.busy = '';
      if (!r.ok) { lastErr = r.msg; render(); return; }
      A.boot.plans[code] = r.plan; A.sel = null; A.msg = ''; lastErr = null; lastAt = now();
      render(); mark('提案し直す', t0, c0);
    }).catch(function () { A.busy = ''; lastErr = '通信で止まりました'; render(); });
  }
  function doUndo() {
    var code = A.store, t0 = performance.now(), c0 = api.perf.calls;
    A.busy = 'undo'; render();
    flush().then(function () { return api.call('undoRepropose', { store: code, opId: opId() }); }).then(function (r) {
      A.busy = '';
      if (!r.ok) { lastErr = r.msg; render(); return; }
      A.boot.plans[code] = r.plan; A.sel = null; lastErr = null; lastAt = now();
      render(); mark('元に戻す', t0, c0);
    }).catch(function () { A.busy = ''; lastErr = '通信で止まりました'; render(); });
  }

  function weekTable(code, need, diffs) {
    var can = canOf(code), pl = plan(code), days = A.boot.days;
    var thr = h('tr', null, [h('th', { class: 'l stick', text: '人' })].concat(days.map(function (dn, d) {
      return h('th', { class: 'dh' + (d === A.day ? ' cur' : ''), onclick: function () { A.day = d; A.sel = null; render(); toSec('shift-day', false); } }, [dn]);
    })).concat([h('th', { text: '週の計' })]));
    var tb = h('tbody'), wk = C.weekHours(pl.days);
    staffOf(code).forEach(function (pp) {
      var tr = h('tr', null, [h('td', { class: 'l stick' }, [pp.name + ' ', h('span', { class: 'unit', text: pp.cls })])]);
      days.forEach(function (dn, d) {
        var b = pl.days[d].filter(function (x) { return x.st === pp.id; })[0];
        var a = can.names ? C.availOf(pp, d) : null, out = b && can.names && (!a || b.s < a[0] || b.e > a[1]);
        tr.appendChild(h('td', { class: 'd' + (b ? (b.job === '見守り' ? ' a' : '') : ' off') + (d === A.day && A.sel === pp.id ? ' cur' : ''),
          onclick: function () { A.day = d; A.sel = pp.id; A.msg = ''; render(); toRow(pp.id); } },
          [b ? (b.job === '見守り' ? '見 ' : '') + hm(b.s) + '〜' + hm(b.e) : '—', out ? h('span', { class: 'na', text: ' !' }) : null]));
      });
      var tot = wk[pp.id] || 0, over = pp.weekMax && tot > pp.weekMax;
      tr.appendChild(h('td', { class: 'num' + (over ? ' over' : '') }, [hours(tot) + (pp.weekMax ? ' / ' + pp.weekMax : '') + ' 時間']));
      tb.appendChild(tr);
    });
    var f1 = h('tr', null, [h('td', { class: 'l stick', text: '要る人時' })]), f2 = h('tr', null, [h('td', { class: 'l stick', text: '入る人時' })]), f3 = h('tr', null, [h('td', { class: 'l stick', text: '足りない15分' })]);
    var sN = 0, sI = 0, sS = 0;
    days.forEach(function (dn, d) {
      var inn = pl.days[d].reduce(function (q, b) { return q + C.workOf(b) / 4; }, 0);
      sN += need[d].needH; sI += inn; sS += diffs[d].shortN;
      f1.appendChild(h('td', { class: 'num c', text: hours(need[d].needH) }));
      f2.appendChild(h('td', { class: 'num c', text: hours(inn) }));
      f3.appendChild(h('td', { class: 'num c' + (diffs[d].shortN ? ' over' : ''), text: diffs[d].shortN ? '−' + diffs[d].shortN : '0' }));
    });
    f1.appendChild(h('td', { class: 'num', text: hours(sN) + ' 時間' })); f2.appendChild(h('td', { class: 'num', text: hours(sI) + ' 時間' })); f3.appendChild(h('td', { class: 'num' + (sS ? ' over' : ''), text: sS ? '−' + sS + ' 回' : '0' }));
    return h('table', { class: 'g week' }, [h('thead', null, [thr]), tb, h('tfoot', null, [f1, f2, f3])]);
  }

  // ================================================================ 3 人件費・人時生産性（本部と店長だけ・窓口は、ほかの役割に時給と売上を渡さない）
  function drawCost(m) {
    var code = A.store, can = canOf(code);
    if (!can.money || !A.boot.wages || !storeOf(code).sales) {
      var s0 = sec('cost-sum', 'まとめ', '本部と店長だけ');
      s0.appendChild(h('p', { class: 'lockmsg' }, ['人件費・人時生産性は、', h('b', { text: '本部と店長だけ' }), 'が見られます（いまの見る人: ' + A.boot.me.name + '）。窓口は、この役割には時給も売上も渡していません。']));
      m.appendChild(s0);
      return;
    }
    var st = storeOf(code), pl = plan(code), W = A.boot.wages;
    var c = C.costWeek(pl.days, staffOf(code), W, st.sales), wkv = c.week;
    var hi = 0, lo = 0;
    c.days.forEach(function (r, d) { if (r.prod > c.days[hi].prod) hi = d; if (r.prod < c.days[lo].prod) lo = d; });
    var s1 = sec('cost-sum', 'まとめ', st.name + '・見本の週・レジの人時だけ');
    storePick(s1);
    s1.appendChild(h('p', { class: 'lead' }, ['人時生産性は 1時間あたり ', h('b', { text: fmt(wkv.prod) + '円' }), '。いちばん高いのは ' + A.boot.days[hi] + '曜（' + fmt(c.days[hi].prod) + '円）、低いのは ' + A.boot.days[lo] + '曜（' + fmt(c.days[lo].prod) + '円）。']));
    s1.appendChild(h('div', { class: 'cards' }, [
      card('人時', hours(wkv.hours), '時間', 'レジに入る実働の合計'),
      card('人件費', fmt(wkv.yen), '円', '人時×区分の平均の時給'),
      card('売上', fmt(wkv.sales), '円', '見本の週（作り物）'),
      card('人時生産性', fmt(wkv.prod), '円/時', '売上÷人時'),
      card('人件費率', fmt(wkv.rate * 100, 2), '%', '人件費÷売上')
    ]));
    s1.appendChild(h('p', { class: 'hint', text: '時給（区分の平均・作り物）: ' + C.CLS.map(function (k) { return k + ' ' + fmt(W[k]) + '円'; }).join('・') + '。人時はシフトの帯（休憩を除く）から数えます。' }));
    m.appendChild(s1);

    var s2 = sec('cost-day', '曜日ごと', '棒＝人時（量）・点＝人時生産性（率）');
    var wid = Math.max(300, Math.floor((main.clientWidth || 900) - 60));
    var two = wid >= 760;
    var cw = two ? Math.floor((wid - 10) / 2) - 22 : wid - 22;
    s2.appendChild(h('div', { class: 'figrow' }, [h('div', { class: 'fig' }, [hoursChart(c, cw)]), h('div', { class: 'fig' }, [prodChart(c, cw)])]));
    var hd = ['曜日', '人時（時間）'].concat(C.CLS.map(function (k) { return k + '（時間）'; })).concat(['人件費（円）', '売上（円）', '人時生産性（円/時）', '人件費率（%）']);
    var tb = h('tbody');
    c.days.forEach(function (r, d) { tb.appendChild(costRow(A.boot.days[d], r, '')); });
    tb.appendChild(costRow('週の計', wkv, 'sum'));
    s2.appendChild(tw(h('table', { class: 'g' }, [h('thead', null, [h('tr', null, hd.map(function (x, i) { return h('th', { class: i ? '' : 'l stick', text: x }); }))]), tb])));
    m.appendChild(s2);

    if (A.boot.me.role === 'hq') {
      var s3 = sec('cost-store', '店ごと（本部）', '見本の週・レジの人時だけ');
      var tb3 = h('tbody');
      A.boot.stores.forEach(function (x) {
        if (!canOf(x.code).money || !x.sales) return;
        var cc = C.costWeek(plan(x.code).days, staffOf(x.code), W, x.sales).week;
        tb3.appendChild(h('tr', { class: x.code === code ? 'sel' : '' }, [h('td', { class: 'l stick', text: x.name + '（' + x.size + '）' }), h('td', { class: 'num', text: hours(cc.hours) }), h('td', { class: 'num', text: fmt(cc.yen) }), h('td', { class: 'num', text: fmt(cc.sales) }), h('td', { class: 'num', text: fmt(cc.prod) }), h('td', { class: 'num', text: fmt(cc.rate * 100, 2) })]));
      });
      s3.appendChild(tw(h('table', { class: 'g' }, [h('thead', null, [h('tr', null, ['店', '人時（時間）', '人件費（円）', '売上（円）', '人時生産性（円/時）', '人件費率（%）'].map(function (x, i) { return h('th', { class: i ? '' : 'l stick', text: x }); }))]), tb3])));
      m.appendChild(s3);
    }
  }
  function costRow(label, r, cls) {
    return h('tr', { class: cls }, [h('td', { class: 'l stick', text: label }), h('td', { class: 'num', text: hours(r.hours) })]
      .concat(C.CLS.map(function (k) { return h('td', { class: 'num', text: hours(r.byCls[k].hours) }); }))
      .concat([h('td', { class: 'num', text: fmt(r.yen) }), h('td', { class: 'num', text: fmt(r.sales) }), h('td', { class: 'num', text: r.prod === null ? '' : fmt(r.prod) }), h('td', { class: 'num', text: r.rate === null ? '' : fmt(r.rate * 100, 2) })]));
  }
  function hoursChart(c, W) {
    var H = 220, L = 44, R = 12, T = 22, B = 28, n = 7, bw = (W - L - R) / n;
    var max = niceMax(Math.max.apply(null, c.days.map(function (r) { return r.hours; })));
    var y = function (v) { return T + (H - T - B) * (1 - v / max); };
    var svg = s('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '曜日ごとの人時' });
    svg.appendChild(s('text', { x: L, y: 14, 'font-size': 12.5, fill: '#334155', text: '人時（時間）' }));
    [0, max / 2, max].forEach(function (v) { svg.appendChild(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: v ? '#e2e8f0' : '#334155' })); svg.appendChild(s('text', { x: L - 6, y: y(v) + 4, 'font-size': 12, 'text-anchor': 'end', fill: '#475569', text: fmt(v) })); });
    c.days.forEach(function (r, d) {
      var x0 = L + d * bw + bw * 0.18, w = bw * 0.64;
      svg.appendChild(s('rect', { x: x0, y: y(r.hours), width: w, height: y(0) - y(r.hours), fill: '#475569' }));
      svg.appendChild(s('text', { x: x0 + w / 2, y: y(r.hours) - 5, 'font-size': 12, 'text-anchor': 'middle', fill: '#0f172a', text: hours(r.hours) }));
      svg.appendChild(s('text', { x: x0 + w / 2, y: H - 9, 'font-size': 12.5, 'text-anchor': 'middle', fill: '#334155', text: A.boot.days[d] }));
    });
    return svg;
  }
  function prodChart(c, W) {
    var H = 220, L = 60, R = 64, T = 22, B = 28, n = 7, bw = (W - L - R) / n;
    var vals = c.days.map(function (r) { return r.prod || 0; }).concat([c.week.prod]);
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals), pad = (hi - lo) * 0.25 || hi * 0.1;
    var y0 = Math.max(0, Math.floor((lo - pad) / 1000) * 1000), y1 = Math.ceil((hi + pad) / 1000) * 1000;
    var y = function (v) { return T + (H - T - B) * (1 - (v - y0) / (y1 - y0)); };
    var svg = s('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': '曜日ごとの人時生産性' });
    svg.appendChild(s('text', { x: L, y: 14, 'font-size': 12.5, fill: '#334155', text: '人時生産性（円/時・目盛りは ' + fmt(y0) + '円から）' }));
    [y0, (y0 + y1) / 2, y1].forEach(function (v) { svg.appendChild(s('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: '#e2e8f0' })); svg.appendChild(s('text', { x: L - 6, y: y(v) + 4, 'font-size': 12, 'text-anchor': 'end', fill: '#475569', text: fmt(v) })); });
    svg.appendChild(s('line', { x1: L, x2: W - R, y1: y(c.week.prod), y2: y(c.week.prod), stroke: '#64748b', 'stroke-dasharray': '5 4', 'stroke-width': 1.5 }));
    svg.appendChild(s('text', { x: W - R + 4, y: y(c.week.prod) + 4, 'font-size': 12, fill: '#475569', text: '週 ' + fmt(c.week.prod) }));
    var d = '';
    c.days.forEach(function (r, i) { var cx = L + i * bw + bw / 2; d += (i ? 'L' : 'M') + cx + ' ' + y(r.prod || 0); });
    svg.appendChild(s('path', { d: d, fill: 'none', stroke: '#005bac', 'stroke-width': 2 }));
    c.days.forEach(function (r, i) {
      var cx = L + i * bw + bw / 2;
      svg.appendChild(s('circle', { cx: cx, cy: y(r.prod || 0), r: 4.5, fill: '#005bac' }));
      svg.appendChild(s('text', { x: cx, y: y(r.prod || 0) - 9, 'font-size': 11.5, 'text-anchor': 'middle', fill: '#0f172a', text: fmt((r.prod || 0) / 1000, 1) + '千' }));
      svg.appendChild(s('text', { x: cx, y: H - 9, 'font-size': 12.5, 'text-anchor': 'middle', fill: '#334155', text: A.boot.days[i] }));
    });
    return svg;
  }

  // ================================================================ 4 後で確認する項目
  function drawChecks(m) {
    var list = A.boot.checks, nSt = list.filter(function (x) { return x.where === '店'; }).length, nHq = list.length - nSt;
    var s1 = sec('chk-list', '後で確認する項目', '試作で仮に置いた数');
    s1.appendChild(h('p', { class: 'lead' }, ['仮に置いた数は ', h('b', { text: list.length + ' 項目' }), '（店で確かめる ' + nSt + '・本部で確かめる ' + nHq + '）。決まったら、ここの値を直すと、必要な人数・提案・人件費の全部に入ります。']));
    s1.appendChild(h('div', { class: 'pick' }, [h('span', { class: 'lbl', text: '確かめる所' }), h('div', { class: 'chips' }, [
      chip('すべて', A.chk === 'all', function () { A.chk = 'all'; render(); }, String(list.length), true),
      chip('店で確かめる', A.chk === '店', function () { A.chk = '店'; render(); }, String(nSt), true),
      chip('本部で確かめる', A.chk === '本部', function () { A.chk = '本部'; render(); }, String(nHq), true)])]));
    var tb = h('tbody');
    list.forEach(function (x) {
      if (A.chk !== 'all' && x.where !== A.chk) return;
      tb.appendChild(h('tr', { class: A.hit === x.id ? 'hit' : '', data: { id: x.id } }, [
        h('td', { class: 'l stick wrap', style: 'min-width:180px;max-width:240px' }, [h('b', { text: x.name })]),
        h('td', { class: 'wrap', text: x.val }),
        h('td', { class: 'c' }, [h('span', { class: 'where ' + (x.where === '店' ? 'st' : 'hq'), text: x.where + 'で確かめる' })]),
        h('td', { class: 'wrap', text: x.how }),
        h('td', { class: 'c' }, [h('button', { type: 'button', class: 'golink', onclick: function () { go(x.go); } }, [isScreen(x.go) ? SCREENS[x.go].name + 'へ' : '開く'])])
      ]));
    });
    s1.appendChild(tw(h('table', { class: 'g fit' }, [h('thead', null, [h('tr', null, ['項目', 'いま仮に置いた値', '確かめる所', '確かめ方', '使う画面'].map(function (x, i) { return h('th', { class: i ? '' : 'l stick', text: x }); }))]), tb])));
    m.appendChild(s1);
  }

  // ================================================================ 探す（人・項目・画面。書き方のゆれは共通の部品で吸収）
  var IDX = [];
  function keyOf(t) { return SN ? SN.key(t) : String(t).toLowerCase(); }
  function buildIndex() {
    IDX = [];
    ORDER.forEach(function (k) {
      IDX.push({ kind: '画面', label: SCREENS[k].name, go: { screen: k } });
      SCREENS[k].secs.forEach(function (x) { if (k !== 'cost' || x[0] !== 'cost-store' || A.boot.me.role === 'hq') IDX.push({ kind: '段', label: x[1] + '（' + SCREENS[k].name + '）', go: { screen: k, sec: x[0] } }); });
    });
    A.boot.checks.forEach(function (x) { IDX.push({ kind: '項目', label: x.name, extra: x.val, go: { screen: 'checks', sec: 'chk-list', hit: x.id } }); });
    A.boot.stores.forEach(function (x) {
      if (A.boot.stores.length > 1) IDX.push({ kind: '店', label: x.name + '（' + x.size + '）', go: { screen: 'need', store: x.code, sec: 'need-sum' } });
      staffOf(x.code).forEach(function (pp) { IDX.push({ kind: '人', label: pp.name + '（' + pp.cls + '）' + (A.boot.stores.length > 1 ? ' ' + x.name : ''), go: { screen: 'shift', store: x.code, person: pp.id } }); });
    });
    IDX.forEach(function (it) { it.key = keyOf(it.label + (it.extra ? ' ' + it.extra : '')); });
  }
  var sq = { list: [], on: -1, t: 0 };
  function searchNow() {
    var q = qEl.value.trim();
    if (!q) { closeRes(); return; }
    var res = [];
    if (SN) { var terms = SN.terms(q); IDX.forEach(function (it) { if (res.length < 14 && SN.hit(it.key, terms)) res.push(it); }); }
    else { var k = q.toLowerCase(); IDX.forEach(function (it) { if (res.length < 14 && it.key.indexOf(k) >= 0) res.push(it); }); }
    sq.list = res; sq.on = res.length ? 0 : -1;
    sres.textContent = '';
    if (!res.length) sres.appendChild(h('div', { class: 'none', text: '当たる物がありません' }));
    res.forEach(function (it, i) {
      sres.appendChild(h('button', { type: 'button', role: 'option', class: i === sq.on ? 'on' : '', onmousedown: function (e) { e.preventDefault(); }, onclick: function () { choose(it); } }, [h('span', { class: 'k', text: it.kind }), it.label]));
    });
    sres.hidden = false; qEl.setAttribute('aria-expanded', 'true');
  }
  function closeRes() { sres.hidden = true; sres.textContent = ''; qEl.setAttribute('aria-expanded', 'false'); sq.list = []; sq.on = -1; }
  function choose(it) {
    closeRes();
    var g = it.go;
    if (g.person) {
      var pl = plan(g.store), d = A.day;
      if (!pl.days[d].some(function (b) { return b.st === g.person; })) for (var i = 0; i < 7; i++) if (pl.days[i].some(function (b) { return b.st === g.person; })) { d = i; break; }
      go('shift', { store: g.store, day: d, sel: g.person, row: g.person, push: true });
      return;
    }
    go(g.screen, { store: g.store, sec: g.sec, hit: g.hit, push: true });
  }
  qEl.addEventListener('input', function () { clearTimeout(sq.t); sq.t = setTimeout(searchNow, 120); });
  qEl.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') { closeRes(); return; }
    if (sres.hidden) return;
    var btns = sres.querySelectorAll('button');
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); if (!btns.length) return;
      sq.on = (sq.on + (e.key === 'ArrowDown' ? 1 : -1) + btns.length) % btns.length;
      [].forEach.call(btns, function (b, i) { b.classList.toggle('on', i === sq.on); });
      btns[sq.on].scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter') { e.preventDefault(); if (sq.list[sq.on]) choose(sq.list[sq.on]); }
  });
  document.addEventListener('click', function (e) { if (!sres.hidden && !e.target.closest('.hs')) closeRes(); });

  // ================================================================ 利用ガイド（サイドの目次と本文が双方向に連動・見たいこと → その画面へ）
  var G = { lock: null };
  function gsecs() { return [].slice.call(gbody.querySelectorAll('section[id]')); }
  function gmark(id) { [].forEach.call(gtoc.querySelectorAll('a'), function (a) { a.classList.toggle('on', a.dataset.g === id); }); }
  function gspy() {
    if (G.lock) { gmark(G.lock); return; }
    var top = gbody.getBoundingClientRect().top + 40, cur = null, list = gsecs();
    list.forEach(function (x) { if (x.getBoundingClientRect().top <= top) cur = x.id; });
    if (gbody.scrollTop + gbody.clientHeight >= gbody.scrollHeight - 2) for (var i = list.length - 1; i >= 0; i--) { if (list[i].getBoundingClientRect().top < gbody.getBoundingClientRect().bottom) { cur = list[i].id; break; } }
    gmark(cur || (list[0] && list[0].id));
  }
  function gto(id, smooth) {
    var el = document.getElementById(id); if (!el || !gbody.contains(el)) return;
    var y = gbody.scrollTop + el.getBoundingClientRect().top - gbody.getBoundingClientRect().top - 8;
    G.lock = id; gmark(id);
    if (!smooth || document.visibilityState === 'hidden') { gbody.scrollTop = y; return; }
    var y0 = gbody.scrollTop, t0 = performance.now(), dur = 320, done = false;
    function stepF(t) { var k = Math.min(1, (t - t0) / dur); gbody.scrollTop = y0 + (y - y0) * (1 - Math.pow(1 - k, 3)); if (k < 1) requestAnimationFrame(stepF); else done = true; }
    requestAnimationFrame(stepF);
    setTimeout(function () { if (!done) gbody.scrollTop = y; }, dur + 90);
  }
  function openGuide(id) {
    if (!gd.open) gd.showModal();
    gto(id || 'g-start', false);
    G.lock = null; gspy();
  }
  function syncGuideRoles() {
    var money = A.boot.stores.some(function (x) { return canOf(x.code).money; });
    [].forEach.call(gd.querySelectorAll('[data-money]'), function (b) { b.disabled = !money; });
    [].forEach.call(gd.querySelectorAll('[data-money-why]'), function (w) { w.hidden = money; });
  }
  $('guide').addEventListener('click', function () { openGuide(null); });
  $('gdClose').addEventListener('click', function () { gd.close(); });
  gbody.addEventListener('scroll', function () { requestAnimationFrame(gspy); }, { passive: true });
  ['wheel', 'touchstart', 'keydown', 'mousedown'].forEach(function (ev) { gbody.addEventListener(ev, function () { G.lock = null; }, { passive: true }); });
  [].forEach.call(gtoc.querySelectorAll('a'), function (a) { a.addEventListener('click', function (e) { e.preventDefault(); gto(a.dataset.g, true); }); });
  [].forEach.call(gd.querySelectorAll('[data-go]'), function (b) {
    b.addEventListener('click', function () {
      var scr = b.dataset.go, secId = b.dataset.sec;
      if (!isScreen(scr) || !SCREENS[scr].secs.some(function (x) { return x[0] === secId; })) return;
      var from = b.closest('section[id]');
      gd.close();
      A.guideBack = from ? from.id : 'g-start';
      go(scr, { sec: secId, fromGuide: true, push: true });
    });
  });

  // ================================================================ 見る人（試作だけ）・見本に戻す
  WHO.forEach(function (w) { who.add(new Option(w[2], w[0] + ':' + w[1])); });
  who.addEventListener('change', function () {
    var v = who.value.split(':'), t0 = performance.now(), c0 = api.perf.calls;
    setSave('busy', '切り替えています…');
    flush().then(function () { return api.call('setMe', { role: v[0], store: v[1] || null }); }).then(function (b) {
      if (!b.ok) { lastErr = b.msg; idleSave(); return; }
      lastErr = null; lastAt = ''; useBoot(b); render(); mark('見る人を替える', t0, c0);
    });
  });
  $('reset').addEventListener('click', function () { $('rconf').hidden = false; });
  $('resetNo').addEventListener('click', function () { $('rconf').hidden = true; });
  $('resetYes').addEventListener('click', function () {
    $('rconf').hidden = true; pend = {}; clearTimeout(timer); timer = null;
    chain.then(function () { return api.call('reset', {}); }).then(function (b) { if (b.ok) { lastErr = null; lastAt = ''; useBoot(b); render(); } });
  });

  // ================================================================ 公開の版（GitHub Pages は index.html を最大10分覚える。版の字だけの ver.js を毎回ちがうアドレスで読んで比べる）
  var REL = document.documentElement.dataset.rel || '';
  window.__shiftVer = function (v) {
    if (!REL || typeof v !== 'string' || v === REL) return;
    var tried = null; try { tried = sessionStorage.getItem('shift_reload'); } catch (e) { tried = 'x'; }
    if (!A.touched && tried !== v) { try { sessionStorage.setItem('shift_reload', v); } catch (e) { /* 覚えられない端末は知らせだけ */ } location.reload(); return; }
    A.verNote = h('p', { class: 'note' }, ['新しい版があります（いま ' + REL + ' → 新 ' + v + '）。 ', h('button', { type: 'button', class: 'btn', onclick: function () { flush().then(function () { location.reload(); }); } }, ['読み直す'])]);
    render();
  };
  function verCheck() { if (!REL) return; var sc = document.createElement('script'); sc.src = 'ver.js?t=' + Date.now(); sc.onload = sc.onerror = function () { sc.remove(); }; document.head.appendChild(sc); }
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') verCheck(); });
  setInterval(verCheck, 20 * 60 * 1000);

  // ================================================================ はじめ
  (function start() {
    var c0 = api.perf.calls;
    var h0 = (location.hash || '').slice(1);
    if (isScreen(h0)) A.screen = h0;
    history.replaceState({ screen: A.screen, d: 0 }, '', '#' + A.screen);
    verCheck();
    api.call('getBoot', {}).then(function (b) {
      if (!b.ok) throw new Error(b.msg || '開けませんでした');
      useBoot(b); render(); updBack();
      mark('開く', 0, c0);   // 頁の読み込みの始めから数える
      window.__shiftReady = true;
    }).catch(function () {
      // 中の言葉（例外の中身）は画面に出さない。することだけ
      main.textContent = '';
      main.appendChild(h('p', { class: 'lockmsg', text: '開けませんでした。開き直してください（直らないときは、少し時間をおいてから）。' }));
    });
  })();
})();
