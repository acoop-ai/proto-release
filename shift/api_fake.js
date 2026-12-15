// 窓口のまね（試作だけ）。本番は GAS の窓口に替える＝同じ仕事の名前（getBoot・saveDay・repropose・undoRepropose・getCost）・同じ返し方。
//   中身は端末の覚え（localStorage）。動くたびに「だれが・どの店の・何を」を確かめる（画面で釦を薄くするだけにしない）。
//   人の名前・入れる時間は、その店の店長とレジチーフにだけ渡す。時給・人件費・売上は、本部とその店の店長にだけ渡す（渡さない＝画面に出せない）。
//   見る人の切り替え（setMe）と見本に戻す（reset）は試作だけ。本番は Google のアカウントで窓口が決める。
(function (root) {
  'use strict';
  var KEY = 'shift_proto_v1';
  var OPS_MAX = 300;
  var OP_RE = /^[A-Za-z0-9_-]{8,64}$/;

  /**
   * 窓口を作る。opts: { load: () => Promise<見本のデータ>, storage: { getItem, setItem, removeItem } か null, delay: ミリ秒, core: ShiftCore }
   */
  function make(opts) {
    var C = opts.core || root.ShiftCore;
    var store = opts.storage || null;
    var DELAY = opts.delay === undefined ? 60 : opts.delay;
    var perf = { calls: 0, byName: {} };
    var base = null, S = null, ready = null;

    // 本番（GAS）と同じく、渡す物はいつも写し（画面が持つ物と窓口が持つ物を同じ物にしない）
    function copy(v) { return JSON.parse(JSON.stringify(v)); }
    function reply(v) { var c = copy(v); return new Promise(function (res) { if (DELAY) setTimeout(function () { res(c); }, DELAY); else res(c); }); }
    function ng(code, msg) { return { ok: false, code: code, msg: msg }; }
    function stamp() { var d = new Date(); var z = function (n) { return (n < 10 ? '0' : '') + n; }; return z(d.getHours()) + ':' + z(d.getMinutes()); }
    function codes() { return base.stores.map(function (s) { return s.code; }); }
    function storeOf(code) { return typeof code === 'string' && codes().indexOf(code) >= 0 ? base.stores.filter(function (s) { return s.code === code; })[0] : null; }
    function persist() {
      if (!store) return true;
      try { store.setItem(KEY, JSON.stringify({ sig: base.meta.seed, me: S.me, plans: S.plans, ops: S.ops, opOrder: S.opOrder })); return true; }
      catch (e) { return false; }
    }
    function freshPlan(st) {
      var need = C.needWeek(st, base.params);
      return { days: C.propose(st, base.staff[st.code], need, base.params), ver: [1, 1, 1, 1, 1, 1, 1], prev: null, by: '提案', at: '' };
    }
    function fresh(me) {
      var plans = Object.create(null);
      base.stores.forEach(function (st) { plans[st.code] = freshPlan(st); });
      return { me: me, plans: plans, ops: Object.create(null), opOrder: [] };
    }
    function defaultMe() { return { role: 'manager', store: 'M' }; }
    function meOk(me) {
      if (!me || typeof me !== 'object' || C.ROLES.indexOf(me.role) < 0) return false;
      return me.role === 'hq' ? me.store === null : !!storeOf(me.store);
    }
    function init() {
      if (ready) return ready;
      ready = Promise.resolve(opts.load()).then(function (b) {
        base = b;
        var saved = null;
        try { saved = store ? JSON.parse(store.getItem(KEY) || 'null') : null; } catch (e) { saved = null; }
        S = fresh(defaultMe());
        if (saved && saved.sig === base.meta.seed && saved.plans) {
          if (meOk(saved.me)) S.me = { role: saved.me.role, store: saved.me.store };
          codes().forEach(function (c) { var p = saved.plans[c]; if (p && Array.isArray(p.days) && p.days.length === 7 && Array.isArray(p.ver)) S.plans[c] = p; });
          if (saved.ops && Array.isArray(saved.opOrder)) { saved.opOrder.forEach(function (k) { if (C.has(saved.ops, k)) { S.ops[k] = saved.ops[k]; S.opOrder.push(k); } }); }
        }
      });
      return ready;
    }
    // 足す・直す仕事は、同じ opId がなん回届いても1回だけ（2回めからは1回めの返事をそのまま返す）
    function once(args, fn) {
      if (!args || typeof args.opId !== 'string' || !OP_RE.test(args.opId)) return ng('bad', '送り番号（opId）が違います');
      if (C.has(S.ops, args.opId)) { var r = copy(S.ops[args.opId]); r.dup = true; return r; }
      var res = fn();
      if (res.ok) {
        S.ops[args.opId] = res; S.opOrder.push(args.opId);
        while (S.opOrder.length > OPS_MAX) delete S.ops[S.opOrder.shift()];
        if (!persist()) return ng('store', 'この PC に保存できませんでした（ブラウザの覚えがいっぱい・使えない）');
      }
      return res;
    }
    // 人の名前を見せない役割には、番号を付け替えた人の表と帯を渡す（店の番号順に 人 01・人 02 …）
    function maskMap(code) { var m = {}; base.staff[code].forEach(function (p, i) { m[p.id] = 'x' + code + (i < 9 ? '0' : '') + (i + 1); }); return m; }
    function staffFor(me, code) {
      if (C.can.names(me, code)) return base.staff[code];
      var m = maskMap(code);
      return base.staff[code].map(function (p, i) { return { id: m[p.id], name: '人 ' + (i < 9 ? '0' : '') + (i + 1), cls: p.cls, masked: true }; });
    }
    function daysFor(me, code) {
      var days = S.plans[code].days;
      if (C.can.names(me, code)) return days;
      var m = maskMap(code);
      return days.map(function (bars) { return bars.map(function (b) { return { id: b.id, st: m[b.st], job: b.job, s: b.s, e: b.e, b: b.b, bl: b.bl }; }); });
    }
    function planFor(me, code) {
      var p = S.plans[code];
      return { days: daysFor(me, code), ver: p.ver, canUndo: !!p.prev && C.can.edit(me, code), by: p.by, at: p.at };
    }
    function boot() {
      var me = S.me, out = { ok: true, me: { role: me.role, store: me.store, name: C.roleName(me, base.stores) }, meta: base.meta, days: base.days, params: base.params, stores: [], staff: {}, plans: {}, can: {} };
      base.stores.forEach(function (st) {
        if (!C.can.see(me, st.code)) return;
        var s = { code: st.code, name: st.name, size: st.size, note: st.note, open: st.open, close: st.close, reg: st.reg, fsUnits: st.fsUnits, posts: st.posts, cust: st.cust, items: st.items };
        if (st.fs) s.fs = st.fs;
        if (C.can.money(me, st.code)) s.sales = st.sales;
        out.stores.push(s);
        out.staff[st.code] = staffFor(me, st.code);
        out.plans[st.code] = planFor(me, st.code);
        out.can[st.code] = { names: C.can.names(me, st.code), edit: C.can.edit(me, st.code), money: C.can.money(me, st.code) };
      });
      if (out.stores.some(function (s) { return C.can.money(me, s.code); })) out.wages = base.wages;
      out.checks = C.checkList(base, me);
      return out;
    }
    function gate(args, what) {
      var st = storeOf(args && args.store);
      if (!st) return { err: ng('bad', '店が違います') };
      if (!C.can.see(S.me, st.code)) return { err: ng('forbidden', 'この店は見られません') };
      if (what && !C.can[what](S.me, st.code)) return { err: ng('forbidden', what === 'money' ? '人件費は本部と店長だけが見られます' : 'この役割では直せません（その店の店長・レジチーフだけ）') };
      return { st: st };
    }
    function summary(st, days) {
      var need = C.needWeek(st, base.params), shortN = 0, overH = 0;
      days.forEach(function (bars, d) { var df = C.diffDay(need[d], bars, st); shortN += df.shortN; overH += df.overH; });
      return { shortN: shortN, overH: overH };
    }

    var jobs = {
      /** 開いたときに1回: 見てよい店・人・帯・数だけを渡す */
      getBoot: function () { return boot(); },
      /** 1日の帯を保存（直したあと 0.7 秒止まったら画面が送る）。ver が違えば、いまの中身を返す */
      saveDay: function (args) {
        return once(args, function () {
          var g = gate(args, 'edit'); if (g.err) return g.err;
          var d = args.day;
          if (typeof d !== 'number' || Math.round(d) !== d || d < 0 || d > 6) return ng('bad', '曜日が違います');
          var plan = S.plans[g.st.code];
          if (args.ver !== plan.ver[d]) return { ok: false, code: 'conflict', msg: 'ほかの画面で直されました。いまの中身に替えました', day: d, ver: plan.ver[d], bars: plan.days[d] };
          var chk = C.checkDay(args.bars, { store: g.st, staff: base.staff[g.st.code], P: base.params, d: d, other: plan.days });
          if (!chk.ok) return ng('invalid', chk.msg);
          plan.days[d] = chk.bars; plan.ver[d]++; plan.prev = null; plan.by = C.roleName(S.me, base.stores); plan.at = stamp();
          return { ok: true, day: d, ver: plan.ver[d], bars: chk.bars, warn: chk.warn, at: plan.at };
        });
      },
      /** 必要な人数から、1週間の提案を作り直す（前の中身は1つだけ覚えて、元に戻せる） */
      repropose: function (args) {
        return once(args, function () {
          var g = gate(args, 'edit'); if (g.err) return g.err;
          var plan = S.plans[g.st.code], nw = freshPlan(g.st);
          plan.prev = { days: plan.days, by: plan.by, at: plan.at };
          plan.days = nw.days; plan.ver = plan.ver.map(function (v) { return v + 1; }); plan.by = '提案し直し（' + C.roleName(S.me, base.stores) + '）'; plan.at = stamp();
          return { ok: true, plan: planFor(S.me, g.st.code), sum: summary(g.st, plan.days) };
        });
      },
      /** 提案し直す前に戻す */
      undoRepropose: function (args) {
        return once(args, function () {
          var g = gate(args, 'edit'); if (g.err) return g.err;
          var plan = S.plans[g.st.code];
          if (!plan.prev) return ng('none', '戻せる中身がありません');
          plan.days = plan.prev.days; plan.by = plan.prev.by; plan.at = plan.prev.at; plan.prev = null; plan.ver = plan.ver.map(function (v) { return v + 1; });
          return { ok: true, plan: planFor(S.me, g.st.code) };
        });
      },
      /** 店×週の人時・人件費・売上・人時生産性・人件費率（本部とその店の店長だけ） */
      getCost: function (args) {
        var g = gate(args, 'money'); if (g.err) return g.err;
        var c = C.costWeek(S.plans[g.st.code].days, base.staff[g.st.code], base.wages, g.st.sales);
        return { ok: true, store: g.st.code, cost: c };
      },
      /** 試作だけ: 見る人を替える（本番は Google のアカウントで決まる）。替えたあとの中身を返す */
      setMe: function (args) {
        var me = { role: args && args.role, store: args && args.role === 'hq' ? null : args && args.store };
        if (!meOk(me)) return ng('bad', '見る人が違います');
        S.me = me; persist();
        return boot();
      },
      /** 試作だけ: 直した中身を消して、見本の提案に戻す */
      reset: function () {
        var me = S.me; S = fresh(me);
        if (store) { try { store.removeItem(KEY); } catch (e) { /* 覚えが使えない端末では、持っている中身だけ戻す */ } }
        persist();
        return boot();
      }
    };

    return {
      /** 本番の google.script.run の代わり: call('仕事の名前', 引数) → Promise<返事> */
      call: function (name, args) {
        perf.calls++; perf.byName[name] = (perf.byName[name] || 0) + 1;
        return init().then(function () {
          if (!C.has(jobs, name)) return reply(ng('bad', 'その仕事はありません'));
          var r;
          try { r = jobs[name](args && typeof args === 'object' ? copy(args) : {}); }
          catch (e) { r = ng('error', '窓口で止まりました'); }
          return reply(r);
        });
      },
      perf: perf
    };
  }

  root.ShiftApiMake = make;
  if (typeof module !== 'undefined' && module.exports) { module.exports = make; return; }
  if (root.document && root.fetch) {
    var mem = null;
    try { root.localStorage.getItem(KEY); mem = root.localStorage; } catch (e) { mem = null; }
    root.ShiftApi = make({
      load: function () { return root.fetch('data/sample.json', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('見本のデータを読めません（' + r.status + '）'); return r.json(); }); },
      storage: mem, delay: 60
    });
    root.__shiftPerf = root.ShiftApi.perf;
  }
})(typeof window !== 'undefined' ? window : globalThis);
