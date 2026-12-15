// 式の部品（外の部品なし）: 式の場所ずらし（共有の式・行を足したとき）と、式の答えの計算（ひな形に入っている形だけ）。
//   計算できる形: 足す・引く・掛ける・割る・かっこ・SUM（範囲と並べた場所）。空のセルは 0。0 で割ると #DIV/0!。
//   それ以外の形が来たら、答えを入れずに（Excel が開いたときに計算する）「計算できない式」として数える。
(function (root) {
  'use strict';
  function colIndex(letters) { var n = 0; for (var i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64); return n; }
  function colName(n) { var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }

  var REF_RE = /(\$?)([A-Z]{1,3})(\$?)(\d+)(?![\d(A-Za-z_])/g;
  /** 式の中のセルの場所を dr 行・dc 列ずらす（$ の付いた所はずらさない）。文字（"…"）の中は触らない */
  function translate(formula, dr, dc) {
    var parts = String(formula).split('"');
    for (var i = 0; i < parts.length; i += 2) {
      parts[i] = parts[i].replace(REF_RE, function (m, ac, col, ar, row, off, whole) {
        var prev = whole[off - 1];
        if (prev && /[A-Za-z_]/.test(prev)) return m; // 関数の名前の一部など
        var c = ac ? col : colName(colIndex(col) + dc);
        var r = ar ? row : String(Number(row) + dr);
        return ac + c + ar + r;
      });
    }
    return parts.join('"');
  }

  function tokenize(s) {
    var out = []; var i = 0;
    while (i < s.length) {
      var ch = s[i];
      if (ch === ' ') { i++; continue; }
      var m;
      var rest = s.slice(i);
      if ((m = /^(\d+\.?\d*(?:[eE][+-]?\d+)?|\.\d+)/.exec(rest))) { out.push({ t: 'num', v: Number(m[1]) }); i += m[1].length; continue; }
      if ((m = /^\$?([A-Z]{1,3})\$?(\d+):\$?([A-Z]{1,3})\$?(\d+)/.exec(rest))) { out.push({ t: 'range', c1: colIndex(m[1]), r1: Number(m[2]), c2: colIndex(m[3]), r2: Number(m[4]) }); i += m[0].length; continue; }
      if ((m = /^([A-Z]+)\(/.exec(rest))) { out.push({ t: 'fn', v: m[1] }); i += m[1].length; continue; }
      if ((m = /^\$?([A-Z]{1,3})\$?(\d+)/.exec(rest))) { out.push({ t: 'ref', c: colIndex(m[1]), r: Number(m[2]) }); i += m[0].length; continue; }
      if ('+-*/(),^'.indexOf(ch) >= 0) { out.push({ t: 'op', v: ch }); i++; continue; }
      throw new Error('式の形に対応していません: ' + s);
    }
    return out;
  }

  var ERR = { div0: '#DIV/0!', value: '#VALUE!' };
  function isErr(v) { return typeof v === 'string' && v[0] === '#'; }

  /** 式を計算する。get(r, c) → 数・null・文字・エラー文字 */
  function evaluate(formula, get) {
    var toks = tokenize(String(formula).replace(/^=/, ''));
    var p = 0;
    function peek() { return toks[p]; }
    function next() { return toks[p++]; }
    function num(v) {
      if (isErr(v)) return v;
      if (v === null || v === undefined || v === '') return 0;
      if (typeof v === 'number') return v;
      if (typeof v === 'boolean') return v ? 1 : 0;
      return ERR.value;
    }
    function bin(a, op, b) {
      a = num(a); b = num(b);
      if (isErr(a)) return a; if (isErr(b)) return b;
      if (op === '+') return a + b;
      if (op === '-') return a - b;
      if (op === '*') return a * b;
      if (op === '/') return b === 0 ? ERR.div0 : a / b;
      if (op === '^') return Math.pow(a, b);
      throw new Error('式の記号に対応していません: ' + op);
    }
    function primary() {
      var t = next();
      if (!t) throw new Error('式が途中で終わっています: ' + formula);
      if (t.t === 'num') return t.v;
      if (t.t === 'ref') return get(t.r, t.c);
      if (t.t === 'op' && t.v === '(') { var v = expr(); var c = next(); if (!c || c.v !== ')') throw new Error('かっこが閉じていません: ' + formula); return v; }
      if (t.t === 'op' && t.v === '-') { var u = primary(); u = num(u); return isErr(u) ? u : -u; }
      if (t.t === 'op' && t.v === '+') return num(primary());
      if (t.t === 'fn') {
        if (t.v !== 'SUM') throw new Error('式の関数に対応していません: ' + t.v);
        var o = next(); if (!o || o.v !== '(') throw new Error('式の形に対応していません: ' + formula);
        var total = 0; var err = null;
        for (;;) {
          var a = peek();
          if (a && a.t === 'op' && a.v === ')') { next(); break; }
          if (a && a.t === 'range') {
            next();
            for (var r = a.r1; r <= a.r2; r++) for (var c2 = a.c1; c2 <= a.c2; c2++) { var x = get(r, c2); if (isErr(x)) err = err || x; else if (typeof x === 'number') total += x; }
          } else {
            var val = expr();
            if (isErr(val)) err = err || val; else if (typeof val === 'number') total += val;
          }
          var sep = next();
          if (!sep) throw new Error('式が途中で終わっています: ' + formula);
          if (sep.v === ')') break;
          if (sep.v !== ',') throw new Error('式の形に対応していません: ' + formula);
        }
        return err || total;
      }
      throw new Error('式の形に対応していません: ' + formula);
    }
    function power() { var v = primary(); while (peek() && peek().v === '^') { next(); v = bin(v, '^', primary()); } return v; }
    function term() { var v = power(); while (peek() && (peek().v === '*' || peek().v === '/')) { var op = next().v; v = bin(v, op, power()); } return v; }
    function expr() { var v = term(); while (peek() && (peek().v === '+' || peek().v === '-')) { var op = next().v; v = bin(v, op, term()); } return v; }
    var out = expr();
    if (p < toks.length) throw new Error('式の形に対応していません: ' + formula);
    return out;
  }

  // ── Excel と同じ答えの計算（部門損益転記の検討表・本物の Excel で測った決まり 2026-12-07） ──
  //   空のセルは 0・真偽は 1/0・数の形の文字は数・数でない文字は #VALUE!・0 で割ると #DIV/0!・エラーは左の項から伝わる。
  //   SUM は範囲1つ（範囲の中の文字・真偽・空は飛ばし、エラーがあればそのエラー）。
  //   式のいちばん外が足し算・引き算（かっこで囲んでいない）で、答えが左の数の ulp の 8 倍より小さいときは 0（桁落ちの残りを消す Excel の決まり）。
  //   それ以外の形はエラーで止める（黙って空にしない）。
  var XL_TOKEN = /^(?:(\s+)|([A-Za-z_][A-Za-z0-9_.]*\()|(\$?[A-Z]{1,3}\$?[0-9]+:\$?[A-Z]{1,3}\$?[0-9]+)|(\$?[A-Z]{1,3}\$?[0-9]+)(?![0-9A-Za-z_.!(:])|((?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[Ee][+-]?[0-9]+)?)(?![0-9A-Za-z_.])|([+\-*/(),]))/;
  var NUM_TEXT = /^\s*[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[Ee][+-]?[0-9]+)?\s*$/;
  function rcOf(t) { var m = /^\$?([A-Z]{1,3})\$?([0-9]+)$/.exec(t); return { r: Number(m[2]), c: colIndex(m[1]) }; }
  function xlParse(formula) {
    var s = String(formula).replace(/^=/, ''); var toks = []; var p = 0;
    while (p < s.length) {
      var m = XL_TOKEN.exec(s.slice(p));
      if (!m) throw new Error('読めない字があります: ' + s.slice(p, p + 12));
      if (m[2]) toks.push({ k: 'func', v: m[2].slice(0, -1).toUpperCase() });
      else if (m[3]) toks.push({ k: 'range', v: m[3] });
      else if (m[4]) toks.push({ k: 'ref', v: m[4] });
      else if (m[5]) toks.push({ k: 'num', v: Number(m[5]) });
      else if (m[6]) toks.push({ k: 'op', v: m[6] });
      p += m[0].length;
    }
    var i = 0;
    function peek() { return toks[i] || { k: 'end', v: '' }; }
    function isOp(v) { var t = peek(); return t.k === 'op' && t.v === v; }
    function expect(v) { var t = toks[i++]; if (!t || t.k !== 'op' || t.v !== v) throw new Error('「' + v + '」があるはずの所に ' + (t ? t.v : '式の終わり')); }
    function expr() { var n = term(); while (isOp('+') || isOp('-')) { var op = toks[i++].v; n = ['bin', op, n, term()]; } return n; }
    function term() { var n = unary(); while (isOp('*') || isOp('/')) { var op = toks[i++].v; n = ['bin', op, n, unary()]; } return n; }
    function unary() { if (isOp('+')) { i++; return ['pos', unary()]; } if (isOp('-')) { i++; return ['neg', unary()]; } return primary(); }
    function primary() {
      var t = toks[i++];
      if (!t) throw new Error('式が途中で終わっています');
      if (t.k === 'num') return ['num', t.v];
      if (t.k === 'ref') { var a = rcOf(t.v); return ['ref', a.r, a.c]; }
      if (t.k === 'op' && t.v === '(') { var n = expr(); expect(')'); return ['paren', n]; }
      if (t.k === 'func') {
        if (t.v !== 'SUM') throw new Error('使っていない関数です: ' + t.v);
        var g = toks[i++];
        if (!g || g.k !== 'range') throw new Error('SUM は範囲1つだけの形を計算します');
        expect(')');
        var ab = g.v.split(':'), x = rcOf(ab[0]), y = rcOf(ab[1]);
        return ['sum', Math.min(x.r, y.r), Math.min(x.c, y.c), Math.max(x.r, y.r), Math.max(x.c, y.c)];
      }
      if (t.k === 'range') throw new Error('範囲は SUM の中だけで使えます');
      throw new Error('ここに来るはずのない字: ' + t.v);
    }
    var tree = expr();
    if (i < toks.length) throw new Error('式の後ろに余りがあります: ' + toks[i].v);
    return tree;
  }
  function ulp(x) {
    x = Math.abs(x);
    if (x === 0) return Number.MIN_VALUE;
    if (!isFinite(x)) return NaN;
    var e = Math.floor(Math.log2(x));
    if (Math.pow(2, e) > x) e--; else if (Math.pow(2, e + 1) <= x) e++;
    return Math.pow(2, Math.max(e, -1022) - 52);
  }
  function xlNum(v) {
    if (v === null || v === undefined || v === '') return v === '' ? ERR.value : 0;
    if (isErr(v)) return v;
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'number') return v;
    if (typeof v === 'string' && NUM_TEXT.test(v)) return Number(v.trim());
    return ERR.value;
  }
  /** Excel と同じ答え。get(r, c) → 数・null・文字・真偽・エラー文字。tree は xlParse の答え（何度も計算するときに渡す） */
  function evaluateExcel(formula, get, tree) {
    tree = tree || xlParse(formula);
    function ev(n, top) {
      switch (n[0]) {
        case 'num': return n[1];
        case 'ref': return get(n[1], n[2]);
        case 'paren': case 'pos': return ev(n[1]);
        case 'neg': { var x = xlNum(ev(n[1])); return isErr(x) ? x : -x; }
        case 'bin': {
          var a = xlNum(ev(n[2])), b = xlNum(ev(n[3]));
          if (isErr(a)) return a; if (isErr(b)) return b;
          var op = n[1], r;
          if (op === '+' || op === '-') { r = op === '+' ? a + b : a - b; return (top && r !== 0 && Math.abs(r) < 8 * ulp(a)) ? 0 : r; }
          if (op === '*') return a * b;
          return b === 0 ? ERR.div0 : a / b;
        }
        case 'sum': {
          var t = 0;
          for (var rr = n[1]; rr <= n[3]; rr++) for (var cc = n[2]; cc <= n[4]; cc++) {
            var v = get(rr, cc);
            if (isErr(v)) return v;
            if (typeof v === 'number') t += v;
          }
          return t;
        }
      }
      throw new Error('式の形に対応していません: ' + formula);
    }
    var out = ev(tree, true);
    return (out === null || out === undefined) ? 0 : out;
  }

  var api = { translate: translate, evaluate: evaluate, evaluateExcel: evaluateExcel, xlParse: xlParse, isErr: isErr, colIndex: colIndex, colName: colName };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.YakuinFormula = api;
})(typeof window !== 'undefined' ? window : globalThis);
