// 業務シフト（レジ）の計算。画面（app.js）・窓口のまね（api_fake.js）・node の試験で同じ物を使う。
//   必要な人数＝待ち行列の式（Erlang C）＋会計の時間のばらつき（Allen-Cunneen）。提案＝足りない所へ朝から順に人を当てる。
//   時刻は 15 分ごとの番号（slot）: 0＝0:00・40＝10:00。帯は [s, e)・休憩は [b, b+bl)。
(function (root) {
  'use strict';
  var DAYS = ['月', '火', '水', '木', '金', '土', '日'];
  var CLS = ['社員', 'パート', 'アルバイト'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function hm(slot) { var m = slot * 15; return Math.floor(m / 60) + ':' + pad(m % 60); }
  function has(o, k) { return o !== null && typeof o === 'object' && Object.prototype.hasOwnProperty.call(o, k); }
  function isInt(v) { return typeof v === 'number' && isFinite(v) && Math.round(v) === v; }
  /** 3けた区切り（toLocaleString を何千回も呼ばない） */
  function fmt(n, dig) {
    if (n === null || n === undefined || !isFinite(n)) return '';
    var neg = n < 0; var v = Math.abs(n);
    var s = dig ? v.toFixed(dig) : String(Math.round(v));
    var p = s.split('.'); p[0] = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '−' : '') + p.join('.');
  }

  // ================================================================ 待ち行列
  function erlangB(c, a) { var b = 1; for (var k = 1; k <= c; k++) b = a * b / (k + a * b); return b; }
  /** 待たされる人の割合（Erlang C） */
  function erlangC(c, a) { if (!(a > 0)) return 0; if (c <= a) return 1; var b = erlangB(c, a); return c * b / (c - a * (1 - b)); }
  /** 1会計の秒（登録の台）＝（基本＋1点の秒×点数）×遅めの人の速さ */
  function svcSec(items, P) { return (P.svc.base + P.svc.perItem * items) * P.svc.slow; }
  /** ばらつきの係数（Allen-Cunneen）＝（1＋会計の時間のばらつき）÷2 */
  function kOf(P) { return (1 + P.svc.cs2) / 2; }
  /** c 台のとき、t 秒以内に会計が始まる人の割合 */
  function within(c, lam, s, t, K) {
    var a = lam * s; if (!(a > 0)) return 1; if (c <= a) return 0;
    return 1 - erlangC(c, a) * Math.exp(-(c - a) * t / (s * K));
  }
  /** 15分の客 cust・平均の点数 items → 要る登録の台（目安を満たす最少の台数） */
  function lanes(cust, items, P, target) {
    var t = target || P.target;
    if (!(cust > 0)) return { c: 0, sec: 0, sl: 1, a: 0 };
    var lam = cust / 900, s = svcSec(items, P), K = kOf(P), a = lam * s;
    for (var c = Math.max(1, Math.floor(a) + 1); c < 60; c++) {
      var sl = within(c, lam, s, t.sec, K);
      if (sl >= t.share) return { c: c, sec: s, sl: sl, a: a };
    }
    return { c: 60, sec: s, sl: 0, a: a };
  }

  /** 店×1日の必要な人数（slot ごと）。target を渡すと、待ちの目安を替えて試す（保存しない） */
  function needDay(store, d, P, target) {
    var n = store.close - store.open, out = [], regQ = 0, attQ = 0, cust = 0, fs = 0, maxReg = 0, over = 0;
    for (var i = 0; i < n; i++) {
      var c = store.cust[d][i], it = store.items[d][i], f = store.fs ? store.fs[d][i] : 0;
      var L = lanes(c, it, P, target);
      var reg = Math.max(P.minReg, L.c);
      var att = store.fsUnits > 0 && f >= P.fsMin ? P.fsAtt : 0;   // フルセルフの客が少ない時間は見守り係を置かない
      var row = { slot: store.open + i, cust: c, fs: f, items: it, sec: L.sec, reg: reg, pay: reg * P.payPerReg, att: att, need: reg + att, sl: L.c ? L.sl : 1, over: reg > store.reg };
      out.push(row);
      regQ += reg; attQ += att; cust += c; fs += f; maxReg = Math.max(maxReg, reg); if (row.over) over++;
    }
    return { slots: out, regH: regQ / 4, attH: attQ / 4, needH: (regQ + attQ) / 4, cust: cust, fs: fs, maxReg: maxReg, overSlots: over };
  }
  function needWeek(store, P, target) { var w = []; for (var d = 0; d < 7; d++) w.push(needDay(store, d, P, target)); return w; }

  // ================================================================ 帯・休憩
  /** 拘束 L（15分の数）に要る休憩（15分の数）。6時間を超えたら45分・8時間を超えたら60分（P.brk） */
  function brkSlots(L, P) {
    var b = 0;
    P.brk.forEach(function (r) { if (L * 15 > r.over * 60) b = Math.max(b, Math.ceil(r.min / 15)); });
    return b;
  }
  function workOf(bar) { return bar.e - bar.s - bar.bl; }
  /** 実働が1日の最長までに収まる、拘束の最長 */
  function maxLen(P) { var L = 1; while (L < 96 && (L + 1) - brkSlots(L + 1, P) <= P.dayMax * 4) L++; return L; }
  /** 休憩を決まりに合わせる（長さが変わったとき）。いまの休憩が帯の中なら動かさない */
  function fixBreak(bar, P) {
    var bl = brkSlots(bar.e - bar.s, P);
    if (!bl) { bar.b = -1; bar.bl = 0; return bar; }
    bar.bl = bl;
    if (!(bar.b >= bar.s + 1 && bar.b + bl <= bar.e - 1)) bar.b = bar.s + Math.floor((bar.e - bar.s - bl) / 2);
    return bar;
  }
  function onAt(bar, slot) { return slot >= bar.s && slot < bar.e && !(bar.bl && slot >= bar.b && slot < bar.b + bar.bl); }
  /** 仕事ごとの、入る人の数（slot ごと） */
  function cover(bars, store, job) {
    var n = store.close - store.open, c = []; for (var i = 0; i < n; i++) c.push(0);
    bars.forEach(function (b) { if (job && b.job !== job) return; for (var t = b.s; t < b.e; t++) if (onAt(b, t)) c[t - store.open]++; });
    return c;
  }

  // ================================================================ 提案
  function availOf(p, d) { var a = p.avail && p.avail[d]; return a && a.length === 2 ? a : null; }
  function rankOf(p) { return p.cls === '社員' ? 1 : 0; }
  /**
   * 1週間の提案。曜日ごとに朝から順に、足りない所へ人を当てる。見守り係（フルセルフの店）を先に、登録を次に。
   * 決まり: 入れる曜日と時間の中・1回 P.minLen 時間から・実働 P.dayMax 時間まで・週の上限まで・1日1回・社員は最後。
   */
  function propose(store, staff, need, P) {
    var used = {}, days = [], minS = P.minLen * 4, maxL = maxLen(P);
    staff.forEach(function (p) { used[p.id] = 0; });
    // 人の足りなくなりやすい曜日（要る人時が多い順）から先に当てる＝週の上限を土日の前に使い切らない
    var order = [0, 1, 2, 3, 4, 5, 6].sort(function (x, y) { return need[y].needH - need[x].needH || x - y; });
    order.forEach(function (d) {
      var bars = [], busy = {}, n = store.close - store.open;
      var jobs = store.fsUnits > 0 ? ['見守り', '登録'] : ['登録'];
      jobs.forEach(function (job) {
        var nd = need[d].slots.map(function (x) { return job === '見守り' ? x.att : x.reg; });
        var cov = []; for (var k = 0; k < n; k++) cov.push(0);
        for (var i = 0; i < n; i++) {
          while (cov[i] < nd[i]) {
            var t = store.open + i, e = i;
            while (e + 1 < n && nd[e + 1] > cov[e + 1]) e++;
            var want = Math.max(minS, Math.min(P.dayMax * 4, e - i + 1));
            // 入れる時間の終わりまで1回の最短が無い人は、始まりを前へずらして最短を守る（閉店前の 17:00〜20:00 など）
            var cands = staff.filter(function (p) {
              var a = availOf(p, d);
              return a && !busy[p.id] && p.jobs.indexOf(job) >= 0 && a[0] <= t && t < a[1] && Math.min(a[1], store.close) - Math.max(a[0], store.open) >= minS && p.weekMax * 4 - used[p.id] >= minS;
            });
            if (!cands.length) break;   // 入れる人がいない＝足りない（赤）
            var longRun = want >= 24;   // 6時間を超える長い所は社員を先に（店の柱）・短い所は社員を後に
            cands.sort(function (x, y) {
              return (longRun ? rankOf(y) - rankOf(x) : rankOf(x) - rankOf(y)) ||
                Math.min(availOf(y, d)[1] - t, want) - Math.min(availOf(x, d)[1] - t, want) ||
                (y.weekMax * 4 - used[y.id]) - (x.weekMax * 4 - used[x.id]) ||
                (x.id < y.id ? -1 : x.id > y.id ? 1 : 0);
            });
            var p = cands[0], av = availOf(p, d);
            var endMax = Math.min(av[1], store.close);
            var s0 = Math.max(Math.min(t, endMax - minS), av[0], store.open);
            var W = Math.max(want + (t - s0), minS);   // 前へずらした分も実働に入れる
            var L = W; while (L - brkSlots(L, P) < W && L < maxL) L++;
            L = Math.min(L, endMax - s0);
            var left = p.weekMax * 4 - used[p.id];
            while (L > 1 && L - brkSlots(L, P) > left) L--;
            var bar = { id: 'd' + d + 'n' + bars.length, st: p.id, job: job, s: s0, e: s0 + L, b: -1, bl: 0 };
            var bl = brkSlots(L, P);
            if (bl) {   // 休憩は帯のまん中あたりの、要る人のいちばん少ない所
              var lo = s0 + Math.floor((L - bl) * 0.35), hi = s0 + Math.ceil((L - bl) * 0.65), best = lo, bestV = Infinity;
              for (var b = Math.max(lo, s0 + 1); b <= Math.min(hi, s0 + L - bl - 1); b++) {
                if (t >= b && t < b + bl) continue;   // 足りない所（t）を休憩にしない
                var v = 0; for (var q = b; q < b + bl; q++) v += nd[q - store.open];
                if (v < bestV) { bestV = v; best = b; }
              }
              bar.b = best; bar.bl = bl;
            }
            for (var s2 = bar.s; s2 < bar.e; s2++) if (onAt(bar, s2)) cov[s2 - store.open]++;
            used[p.id] += workOf(bar); busy[p.id] = true;
            bars.push(bar);
          }
        }
      });
      days[d] = bars;
    });
    return days;
  }

  // ================================================================ 差・人時・人件費
  /** 1日の必要との差。short＝足りない（0 か負）・over＝余る（0 か正）を仕事ごとに足した物 */
  function diffDay(nd, bars, store) {
    var cr = cover(bars, store, '登録'), ca = cover(bars, store, '見守り');
    var rows = [], shortN = 0, shortQ = 0, overQ = 0;
    nd.slots.forEach(function (x, i) {
      var dr = cr[i] - x.reg, da = ca[i] - x.att;
      var short = Math.min(0, dr) + Math.min(0, da), over = Math.max(0, dr) + Math.max(0, da);
      rows.push({ reg: x.reg, att: x.att, covReg: cr[i], covAtt: ca[i], short: short, over: over });
      if (short < 0) shortN++;
      shortQ += -short; overQ += over;
    });
    return { slots: rows, shortN: shortN, shortH: shortQ / 4, overH: overQ / 4 };
  }
  function staffMap(staff) { var m = {}; staff.forEach(function (p) { m[p.id] = p; }); return m; }
  /** 人ごとの週の実働（時間） */
  function weekHours(days) {
    var h = {};
    days.forEach(function (bars) { bars.forEach(function (b) { h[b.st] = (h[b.st] || 0) + workOf(b) / 4; }); });
    return h;
  }
  /** 店×週の人時・人件費・人時生産性・人件費率（wages: 区分の平均の時給・sales: 曜日ごとの売上） */
  function costWeek(days, staff, wages, sales) {
    var map = staffMap(staff), out = [], tot = { hours: 0, yen: 0, sales: 0, byCls: {} };
    CLS.forEach(function (c) { tot.byCls[c] = { hours: 0, yen: 0 }; });
    days.forEach(function (bars, d) {
      var r = { day: d, hours: 0, yen: 0, sales: sales[d], byCls: {} };
      CLS.forEach(function (c) { r.byCls[c] = { hours: 0, yen: 0 }; });
      bars.forEach(function (b) {
        var p = map[b.st]; var c = p ? p.cls : 'パート'; var h = workOf(b) / 4; var y = h * (wages[c] || 0);
        r.hours += h; r.yen += y; r.byCls[c].hours += h; r.byCls[c].yen += y;
      });
      r.prod = r.hours ? r.sales / r.hours : null;
      r.rate = r.sales ? r.yen / r.sales : null;
      out.push(r);
      tot.hours += r.hours; tot.yen += r.yen; tot.sales += r.sales;
      CLS.forEach(function (c) { tot.byCls[c].hours += r.byCls[c].hours; tot.byCls[c].yen += r.byCls[c].yen; });
    });
    tot.prod = tot.hours ? tot.sales / tot.hours : null;
    tot.rate = tot.sales ? tot.yen / tot.sales : null;
    return { days: out, week: tot };
  }

  // ================================================================ 窓口で確かめる（直した1日の帯）
  var ID_RE = /^[A-Za-z0-9_-]{1,24}$/;
  /**
   * 1日の帯を確かめて、知っている欄だけの写しにする。
   * ctx: { store, staff（その店の人）, P, d（曜日）, other（ほかの曜日の帯・週の上限の知らせに使う） }
   * 返す: { ok, msg, bars, warn: [{ id, msg }] }
   */
  function checkDay(bars, ctx) {
    var store = ctx.store, P = ctx.P, map = staffMap(ctx.staff);
    var jobs = store.fsUnits > 0 ? ['登録', '見守り'] : ['登録'];
    if (!Array.isArray(bars)) return { ok: false, msg: '帯の形が違います' };
    if (bars.length > 80) return { ok: false, msg: '帯が多すぎます（1日 80 まで）' };
    var out = [], seen = {};
    for (var i = 0; i < bars.length; i++) {
      var b = bars[i];
      if (!b || typeof b !== 'object' || Array.isArray(b)) return { ok: false, msg: '帯の形が違います' };
      if (typeof b.id !== 'string' || !ID_RE.test(b.id) || has(seen, b.id)) return { ok: false, msg: '帯の番号が違います' };
      seen[b.id] = true;
      if (typeof b.st !== 'string' || !has(map, b.st)) return { ok: false, msg: 'この店の人ではありません' };
      if (typeof b.job !== 'string' || jobs.indexOf(b.job) < 0) return { ok: false, msg: 'この店に無い仕事です' };
      if (![b.s, b.e, b.b, b.bl].every(isInt)) return { ok: false, msg: '時刻の形が違います' };
      if (b.s < store.open || b.e > store.close || b.e - b.s < 1) return { ok: false, msg: '営業時間（' + hm(store.open) + '〜' + hm(store.close) + '）の外です' };
      var need = brkSlots(b.e - b.s, P);
      if (b.bl !== need) return { ok: false, msg: '休憩が決まりと合いません（6時間を超えたら45分）' };
      if (need && !(b.b >= b.s + 1 && b.b + b.bl <= b.e - 1)) return { ok: false, msg: '休憩が帯の中にありません' };
      if (!need && b.b !== -1) return { ok: false, msg: '休憩が決まりと合いません' };
      if (b.e - b.s - b.bl > P.dayMax * 4) return { ok: false, msg: '1日の最長（' + P.dayMax + '時間）を超えます' };
      out.push({ id: b.id, st: b.st, job: b.job, s: b.s, e: b.e, b: b.b, bl: b.bl });
    }
    var byP = {};
    out.forEach(function (b) { (byP[b.st] = byP[b.st] || []).push(b); });
    for (var k in byP) {
      if (!has(byP, k)) continue;
      var l = byP[k].slice().sort(function (x, y) { return x.s - y.s; });
      for (var j = 1; j < l.length; j++) if (l[j].s < l[j - 1].e) return { ok: false, msg: map[k].name + ' の帯が重なっています' };
    }
    var warn = [];
    var wk = {};
    (ctx.other || []).forEach(function (dayBars, d) { if (d === ctx.d) return; dayBars.forEach(function (b) { wk[b.st] = (wk[b.st] || 0) + workOf(b); }); });
    out.forEach(function (b) {
      var p = map[b.st], a = availOf(p, ctx.d);
      if (!a || b.s < a[0] || b.e > a[1]) warn.push({ id: b.id, msg: '入れる時間の外' + (a ? '（' + hm(a[0]) + '〜' + hm(a[1]) + '）' : '（この曜日は休み）') });
      if (p.jobs.indexOf(b.job) < 0) warn.push({ id: b.id, msg: b.job + 'の仕事は、まだしていない人' });
      wk[b.st] = (wk[b.st] || 0) + workOf(b);
    });
    out.forEach(function (b) { var p = map[b.st]; if (wk[b.st] > p.weekMax * 4) warn.push({ id: b.id, msg: '週の上限（' + p.weekMax + '時間）を超えます（' + fmt(wk[b.st] / 4, 2) + '時間）' }); });
    return { ok: true, bars: out, warn: warn };
  }

  // ================================================================ だれが何をできるか（窓口が毎回確かめる・画面の薄い釦は目印だけ）
  var ROLES = ['hq', 'manager', 'chief', 'viewer'];
  var can = {
    see: function (me, s) { return me.role === 'hq' || me.store === s; },
    names: function (me, s) { return (me.role === 'manager' || me.role === 'chief') && me.store === s; },
    edit: function (me, s) { return (me.role === 'manager' || me.role === 'chief') && me.store === s; },
    money: function (me, s) { return me.role === 'hq' || (me.role === 'manager' && me.store === s); }
  };
  function roleName(me, stores) {
    var s = (stores || []).filter(function (x) { return x.code === me.store; })[0];
    var at = s ? '（' + s.name + '）' : '';
    return me.role === 'hq' ? '本部' : me.role === 'manager' ? '店長' + at : me.role === 'chief' ? 'レジチーフ' + at : '閲覧' + at;
  }

  // ================================================================ 後で確かめる項目（値は仮に置いた数から作る＝計算と同じ所）
  function checkList(base, me) {
    var P = base.params, st = base.stores;
    var money = me.role === 'hq' || me.role === 'manager';
    var fsSt = st.filter(function (s) { return s.fsUnits > 0; });
    var W = base.wages || {};
    return [
      { id: 'k01', name: '1会計の秒数（登録の台）', val: P.svc.base + '秒＋1点ごとに' + P.svc.perItem + '秒', where: '店', how: '試す店で2週、混む時間の会計の間隔を POS の時刻で測る', go: 'need' },
      { id: 'k02', name: '遅めの人の速さ', val: 'ふつうの人の ' + P.svc.slow + ' 倍の時間で組む', where: '本部', how: 'シフトが動いたら、誰が・いつ・どのレジに立ったかと POS を結び、一人ずつ測る', go: 'need' },
      { id: 'k03', name: '待ちの目安', val: Math.round(P.target.share * 100) + '%のお客さまが' + (P.target.sec / 60) + '分以内に会計が始まる', where: '本部', how: '試す店で店長と見直す（1分・3分のときの人時と並べる）', go: 'need' },
      { id: 'k04', name: '会計の時間のばらつき', val: '係数 ' + P.svc.cs2 + '（ふつうの形は 1）', where: '本部', how: '試す店の会計の間隔から出し直す', go: 'need' },
      { id: 'k05', name: '営業時間', val: st.map(function (s) { return s.name + ' ' + hm(s.open) + '〜' + hm(s.close); }).join('・'), where: '店', how: '店の掲示と、レジの最初と最後の会計の時刻', go: 'need' },
      { id: 'k06', name: '登録の台と支払い口の数', val: st.map(function (s) { return s.name + ' ' + s.reg + '台・' + (s.reg * P.payPerReg) + '口'; }).join('・'), where: '店', how: 'レジの配置を見る（登録の台1つに支払い口2つか）', go: 'need' },
      { id: 'k07', name: 'フルセルフのある店', val: fsSt.length ? fsSt.map(function (s) { return s.name + ' ' + s.fsUnits + '台・フルセルフの客が15分に ' + P.fsMin + '人から見守り係 ' + P.fsAtt + '人'; }).join('・') : 'なし', where: '店', how: 'フルセルフの台数と、見守り係を何人置くかを聞く', go: 'need' },
      { id: 'k08', name: '有人レジの扱い', val: '登録の台に含める（別に数えない）', where: '店', how: '有人レジが何台・どの時間に開くかを聞く', go: 'need' },
      { id: 'k09', name: 'サービスカウンター・ベーカリー・移動販売', val: '別の持ち場（レジの台数に入れない）', where: '店', how: 'だれが・どの時間に立つか、レジの人と兼ねるかを聞く', go: 'need' },
      { id: 'k10', name: '最低の人数', val: '開いている間は登録の台 ' + P.minReg + '台', where: '店', how: '開店すぐ・閉店前の立ち方を聞く', go: 'need' },
      { id: 'k11', name: '時給の区分と額', val: money ? CLS.map(function (c) { return c + ' ' + fmt(W[c]) + '円'; }).join('・') + '（区分の平均・作り物）' : '（本部と店長だけ見られます）', where: '本部', how: '区分ごとの平均の時給を給与の資料から出す', go: 'cost' },
      { id: 'k12', name: '休憩の決まり', val: P.brk.map(function (r) { return r.over + '時間を超えたら' + r.min + '分'; }).join('・'), where: '本部', how: '就業の決まりで確かめる', go: 'shift' },
      { id: 'k13', name: '1日の最長・1回の最短', val: '実働 ' + P.dayMax + '時間まで・1回 ' + P.minLen + '時間から', where: '本部', how: '就業の決まりと、店のいまの組み方で確かめる', go: 'shift' },
      { id: 'k14', name: '人ごとの入れる時間と週の上限', val: '人の表に仮の値（作り物）', where: '店', how: '一人ずつ、入れる曜日・時間・週の上限（扶養など）を聞く', go: 'shift' },
      { id: 'k15', name: '勤怠の仕組みの名前と月末の CSV', val: 'まだ分からない', where: '本部', how: '仕組みの名前と、月末に CSV で出せるかを確かめる', go: 'cost' },
      { id: 'k16', name: '人時生産性の分母', val: 'レジの人時だけ', where: '本部', how: '店全体の人時にするかを決める（全部門へ広げるとき）', go: 'cost' },
      { id: 'k17', name: '売上（人時生産性の分子）', val: '作り物', where: '本部', how: 'POS の日の売上を使う', go: 'cost' },
      { id: 'k18', name: 'シフトを直す人', val: '自店の店長とレジチーフ', where: '本部', how: '店ごとに、だれがシフトを確定するかを決める', go: 'shift' }
    ];
  }

  root.ShiftCore = {
    DAYS: DAYS, CLS: CLS, ROLES: ROLES, hm: hm, fmt: fmt, has: has,
    erlangB: erlangB, erlangC: erlangC, within: within, svcSec: svcSec, kOf: kOf, lanes: lanes,
    needDay: needDay, needWeek: needWeek,
    brkSlots: brkSlots, workOf: workOf, maxLen: maxLen, fixBreak: fixBreak, onAt: onAt, cover: cover, availOf: availOf,
    propose: propose, diffDay: diffDay, weekHours: weekHours, costWeek: costWeek, staffMap: staffMap,
    checkDay: checkDay, can: can, roleName: roleName, checkList: checkList
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.ShiftCore;
})(typeof window !== 'undefined' ? window : globalThis);
