// 窓口のまね（試作だけ）。本番は GAS の窓口に替える＝同じ名前の関数・同じ返し方。
//   中身は端末の覚え（localStorage）。動くたびに plan_core.can で「だれが・何を」を確かめる（画面で欄を薄くするだけにしない）。
//   見る人の切り替え（setMe）は試作だけの物。本番は Google のアカウントで窓口が決める。
(function (root) {
  'use strict';
  var P = root.PlanCore;
  var KEY = 'keikaku_proto_v2'; // v2: 店の番号を作り物にした（前の覚えは店の番号が違うので読まない）
  var DELAY = 60; // 窓口の返事を待つ時間のまね（保存中… が見える）
  var S = null;   // { base, items, plans, comments, me, seq }

  // 本番（GAS）と同じく、渡す物はいつも写し（画面が持つ物と窓口が持つ物を同じ物にしない＝二重に足されない）
  function wait(v) { var c = JSON.parse(JSON.stringify(v)); return new Promise(function (res) { setTimeout(function () { res(c); }, DELAY); }); }
  function err(msg) { return wait({ ok: false, msg: msg }); }
  function now() { var d = new Date(); function z(n) { return (n < 10 ? '0' : '') + n; } return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()); }
  function persist() {
    try { localStorage.setItem(KEY, JSON.stringify({ items: S.items, plans: S.plans, comments: S.comments, me: S.me, seq: S.seq })); return true; }
    catch (e) { return false; }
  }
  function itemOf(id) { for (var i = 0; i < S.items.length; i++) if (S.items[i].id === id) return S.items[i]; return null; }
  function meName(me) {
    if (me.role === 'admin') return '管理者';
    if (me.role === 'buyer') return 'バイヤー（' + me.dept + '）';
    if (me.role === 'store') { var s = S.base.stores.filter(function (x) { return x.code === me.store; })[0]; return '店長（' + (s ? s.name : me.store) + '）'; }
    return '閲覧';
  }
  /** 見本のデータから、はじめの中身を作る */
  function fresh(base, me) {
    var plans = {};
    Object.keys(base.plans).forEach(function (id) { plans[id] = P.buildPlan(base.plans[id], base.ly[id], base.stores); });
    return { base: base, items: base.items.map(function (x) { return Object.assign({}, x); }), plans: plans, comments: base.comments.map(function (c) { return Object.assign({}, c); }), me: me, seq: 1 };
  }
  function snapshot() {
    var b = S.base;
    return { meta: b.meta, areas: b.areas, stores: b.stores, depts: b.depts, ly: b.ly, act: b.act, waste: b.waste, actPrice: b.actPrice,
             items: S.items, plans: S.plans, comments: S.comments, me: S.me };
  }
  function touch(item, plan) { item.ver = (item.ver || 0) + 1; if (plan) { plan.ver = item.ver; plan.by = meName(S.me); plan.at = now(); } }
  function lyOf(id) { return S.base.ly[id] || S.base.stores.map(function () { return new Array(12).fill(0); }); }
  function planOf(id) { return S.plans[id] || P.emptyPlan(S.base.stores.length); }
  function intOk(v) { return typeof v === 'number' && isFinite(v) && v >= 0 && Math.round(v) === v && v < 1e9; }

  var api = {
    /** はじめに1回: 見本のデータを読み、端末の覚えがあれば重ねる */
    init: async function () {
      var res = await fetch('data/sample.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error('見本のデータを読めません（' + res.status + '）');
      var base = await res.json();
      var saved = null;
      try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { saved = null; }
      S = fresh(base, { role: 'admin' });
      if (saved && saved.items && saved.plans) { S.items = saved.items; S.plans = saved.plans; S.comments = saved.comments || []; S.me = saved.me || S.me; S.seq = saved.seq || 1; }
      S.me.name = meName(S.me);
      return JSON.parse(JSON.stringify(snapshot()));
    },
    /** いまの中身（見る人を替えたあと・Excel を入れたあとに読み直す） */
    state: function () { return wait(snapshot()); },
    /** 試作だけ: 見る人を替える */
    setMe: function (me) { S.me = me; S.me.name = meName(me); persist(); return wait({ ok: true, me: S.me }); },
    /** 試作だけ: 見本の数に戻す */
    // 覚えを消すだけでなく、持っている中身も見本から作り直す（消したあとの保存で古い中身が書き戻らない）
    reset: function () { try { localStorage.removeItem(KEY); } catch (e) { /* 覚えが使えない端末 */ } S = fresh(S.base, S.me); return wait({ ok: true }); },

    /** 単品の名前・値段・ロス率を直す（patch: name・maker・spec・price・cost・loss のどれか） */
    saveItem: function (id, patch) {
      var item = itemOf(id); if (!item) return err('その単品はありません');
      if (!P.can.editItem(S.me, item)) return err('担当の部門ではないので直せません');
      var keys = Object.keys(patch);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i], v = patch[k];
        if (['name', 'maker', 'spec'].indexOf(k) >= 0) { v = String(v || '').trim(); if (k === 'name' && !v) return err('品名は空にできません'); if (v.length > 60) return err('長すぎます（60字まで）'); }
        else if (['price', 'cost'].indexOf(k) >= 0) { if (!intOk(v)) return err('0 以上の整数で入れます'); }
        else if (k === 'loss') { if (typeof v !== 'number' || !(v >= 0 && v <= 100)) return err('ロス率は 0〜100 で入れます'); }
        else return err('直せない欄です');
        patch[k] = v;
      }
      Object.assign(item, patch); touch(item, S.plans[id]);
      return wait({ ok: persist(), item: item, msg: '端末に覚えられませんでした' });
    },
    /** 新しい単品（空きマスに書いた行） */
    addItem: function (f) {
      var again = f.opId && S.items.filter(function (x) { return x.opId === f.opId; })[0]; if (again) return wait({ ok: true, item: again }); // 同じ送りが2回届いても1回
      if (!P.can.addItem(S.me, f.dept)) return err('担当の部門ではないので足せません');
      var jan = P.nfkc(f.jan).replace(/\s/g, '');
      if (!P.janOk(jan)) return err('JAN の桁が合いません');
      if (S.items.some(function (x) { return x.jan === jan; })) return err('同じ JAN の単品があります');
      var name = String(f.name || '').trim(); if (!name) return err('品名を入れます');
      var dept = S.base.depts.filter(function (d) { return d.name === f.dept; })[0]; if (!dept) return err('部門がありません');
      var id = 'N' + String(S.seq++).padStart(3, '0');
      var item = { id: id, dept: f.dept, cat: f.cat || '', jan: jan, name: name, maker: f.maker || '', spec: f.spec || '', price: f.price || 0, cost: f.cost || 0, loss: dept.loss, ver: 1, added: true, opId: f.opId || null };
      S.items.push(item);
      return wait({ ok: persist(), item: item });
    },
    /** 月の全体の数（割り振りは前年の売れ方で自動） */
    setTotal: function (id, m, qty) {
      var item = itemOf(id); if (!item) return err('その単品はありません');
      if (!P.can.editItem(S.me, item)) return err('担当の部門ではないので直せません');
      if (!intOk(qty) || m < 0 || m > 11) return err('0 以上の整数で入れます');
      var r = P.setTotal(planOf(id), lyOf(id), m, qty);
      if (!r.ok) return err('手で直した店の合計（' + P.fmt(qty + r.over) + '）より少なくできません');
      S.plans[id] = r.plan; touch(item, r.plan);
      return wait({ ok: persist(), plan: r.plan, item: item });
    },
    /** 店の数を直す（その店は固定・全体は店の合計） */
    setStore: function (id, si, m, qty) {
      var item = itemOf(id); if (!item) return err('その単品はありません');
      if (!P.can.editItem(S.me, item)) return err('担当の部門ではないので直せません');
      if (!intOk(qty) || m < 0 || m > 11 || !(si >= 0 && si < S.base.stores.length)) return err('0 以上の整数で入れます');
      var r = P.setStore(planOf(id), si, m, qty);
      S.plans[id] = r.plan; touch(item, r.plan);
      return wait({ ok: persist(), plan: r.plan, item: item });
    },
    /** 店を自動に戻す */
    unlockStore: function (id, si) {
      var item = itemOf(id); if (!item) return err('その単品はありません');
      if (!P.can.editItem(S.me, item)) return err('担当の部門ではないので直せません');
      if (!S.plans[id]) return err('まだ計画がありません');
      var r = P.unlockStore(S.plans[id], lyOf(id), si);
      S.plans[id] = r.plan; touch(item, r.plan);
      return wait({ ok: persist(), plan: r.plan, item: item });
    },
    /** Excel から入れる。list: diffImport の行（add・change・conflict で「Excel の値」を選んだ物だけ） */
    importPlan: function (list) {
      var done = 0, failed = [];
      list.forEach(function (d) {
        if (d.kind === 'add') {
          if (!P.can.addItem(S.me, d.next.dept)) { failed.push({ rowNo: d.rowNo, msg: '担当の部門ではありません' }); return; }
          if (S.items.some(function (x) { return x.jan === d.next.jan; })) { failed.push({ rowNo: d.rowNo, msg: '同じ JAN の単品があります' }); return; }
          var id = 'N' + String(S.seq++).padStart(3, '0');
          var item = { id: id, dept: d.next.dept, cat: d.next.cat, jan: d.next.jan, name: d.next.name, maker: d.next.maker, spec: d.next.spec, price: d.next.price, cost: d.next.cost, loss: d.next.loss, ver: 1, added: true };
          S.items.push(item);
          var p = P.emptyPlan(S.base.stores.length);
          for (var m = 0; m < 12; m++) p = P.setTotal(p, lyOf(id), m, d.next.months[m]).plan;
          S.plans[id] = p; touch(item, p); done++;
          return;
        }
        var it = itemOf(d.item.id);
        if (!it || !P.can.editItem(S.me, it)) { failed.push({ rowNo: d.rowNo, msg: '担当の部門ではありません' }); return; }
        // 窓口でも版を確かめる（見比べたあとに誰かが直していたら、「Excel にする」を選んだ行のほかは入れない）
        if (!d.force && d.fileVer !== null && d.fileVer !== undefined && d.fileVer < it.ver) { failed.push({ rowNo: d.rowNo, msg: '書き出したあとに画面で直されています。もう一度上げて、どちらにするか選んでください' }); return; }
        var plan = planOf(it.id);
        for (var mm = 0; mm < 12; mm++) {
          if (plan.total[mm] === d.next.months[mm]) continue;
          var r = P.setTotal(plan, lyOf(it.id), mm, d.next.months[mm]);
          if (!r.ok) { failed.push({ rowNo: d.rowNo, msg: S.base.meta.months[mm] + '月: 手で直した店の合計より少なくできません' }); return; }
          plan = r.plan;
        }
        ['name', 'maker', 'spec', 'price', 'cost', 'loss'].forEach(function (k) { it[k] = d.next[k]; });
        S.plans[it.id] = plan; touch(it, plan); done++;
      });
      return wait({ ok: persist(), done: done, failed: failed });
    },
    /** コメント（kind: A＝振り返り・PD＝次の手） */
    addComment: function (c) {
      var again = c.opId && S.comments.filter(function (x) { return x.opId === c.opId; })[0]; if (again) return wait({ ok: true, comment: again }); // 同じ送りが2回届いても1回
      var item = itemOf(c.item); if (!item) return err('その単品はありません');
      if (!P.can.comment(S.me, item, c.store || null)) return err('ここには書けません');
      var text = String(c.text || '').trim(); if (!text) return err('空です'); if (text.length > 400) return err('長すぎます（400字まで）');
      if (['A', 'PD'].indexOf(c.kind) < 0 || !(c.month >= 0 && c.month < 12)) return err('書く所が違います');
      var row = { id: 'c' + Date.now().toString(36) + (S.seq++), item: item.id, store: c.store || null, month: c.month, kind: c.kind, text: text, by: meName(S.me), role: S.me.role, at: now(), opId: c.opId || null };
      S.comments.push(row);
      return wait({ ok: persist(), comment: row });
    }
  };
  root.KeikakuApiFake = api;
})(typeof self !== 'undefined' ? self : this);
