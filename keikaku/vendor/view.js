// 作った本のシートを、画面で Excel と同じ見た目に描くための形にする部品（役員資料 0.4.9 の view.js の写しを部門損益転記に合わせた・外の部品なし・ブラウザと Node で同じ）。
//   部門損益転記で変えた所: セルの場所は「行×20000＋列」（広い表で重ならない・known_errors J-8）／貼り付く行と列は、シートの「枠の固定」（pane の xSplit・ySplit）から読む。
//   入れる: transfer.js の views（シートの行・セル・結合と、本に1つの書式・共有の文字・テーマ）
//   出す: { cols: [{ c, px }], rows: [{ r, px, top, cells: [{ c, cs, rs, text, cls, ov, fz, left }] }], classes: [{ name, decl }], headRows, freezeCols, width }
//   見た目は全部シートの中身から読む: 字（大きさ・太さ・色）・塗り・罫線（隣のセルと強い方）・配置・折り返し・表示形式
//   （3けた区切り・小数・"%"・[Red]・[>100] の条件・負の数の括弧）・列の幅・行の高さ・結合。
//   Excel の画面と同じく、列の幅は「字の幅 7px」、行の高さは pt × 4/3 で px にする（100% のとき）。
(function (root) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var X = isNode ? require('./xlsx.js') : root.YakuinXlsx;
  var KEY = 20000; // セルの場所の鍵＝行×KEY＋列（列は 16384 まで）

  var td = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
  // 列の幅 1 字の px（Excel の 100%・96dpi）: 本の決まりの字（書式の 0 番）で決まる。ＭＳ Ｐゴシック 11 は 8px（決まりの列の幅 9＝72px）・Calibri 11 は 7px
  function mdwOf(font) { var latin = /calibri|arial|aptos|segoe|tahoma|verdana/i.test(font.name || ''); return Math.max(5, Math.round((latin ? 7 : 8) * (font.sz || 11) / 11)); }
  // 日本の Excel の決まりの表示形式（番号だけで書かれた物は、開いた Excel の国の形で出る＝この本を開く Excel は日本）
  var JP_BUILTIN = { 5: '"¥"#,##0;"¥"\-#,##0', 6: '"¥"#,##0;[Red]"¥"\-#,##0', 7: '"¥"#,##0.00;"¥"\-#,##0.00', 8: '"¥"#,##0.00;[Red]"¥"\-#,##0.00', 37: '#,##0;\-#,##0', 38: '#,##0;[Red]\-#,##0', 39: '#,##0.00;\-#,##0.00', 40: '#,##0.00;[Red]\-#,##0.00' };
  var PT = 4 / 3;
  // Excel の決まりの色（indexed）。64＝字の色（黒）・65＝地の色（白）
  var PALETTE = ['000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF', '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080', '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF', '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF', '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99', '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696', '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333'];
  var NAMED = { red: '#FF0000', black: '#000000', blue: '#0000FF', green: '#00FF00', white: '#FFFFFF', yellow: '#FFFF00', magenta: '#FF00FF', cyan: '#00FFFF' };
  var BORDER_RANK = { hair: 1, dotted: 2, dashDotDot: 3, dashDot: 4, dashed: 5, thin: 6, mediumDashDotDot: 7, slantDashDot: 8, mediumDashDot: 9, mediumDashed: 10, medium: 11, thick: 12, 'double': 13 };
  var BORDER_CSS = { hair: '1px dotted', dotted: '1px dotted', dashDotDot: '1px dotted', dashDot: '1px dashed', dashed: '1px dashed', thin: '1px solid', mediumDashDotDot: '2px dotted', slantDashDot: '2px dashed', mediumDashDot: '2px dashed', mediumDashed: '2px dashed', medium: '2px solid', thick: '3px solid', 'double': '3px double' };
  var JP_FONT = '"ＭＳ Ｐゴシック","MS PGothic","Yu Gothic UI","Meiryo",sans-serif';
  var GRID = '#D9D9D9'; // Excel の目盛りの線

  // ---------- 色 ----------
  function themeColors(xml) {
    var order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
    var out = [];
    order.forEach(function (n) {
      var m = new RegExp('<a:' + n + '>([\\s\\S]*?)</a:' + n + '>').exec(xml || '');
      var v = m ? (/lastClr="([0-9A-Fa-f]{6})"/.exec(m[1]) || /srgbClr val="([0-9A-Fa-f]{6})"/.exec(m[1]) || [])[1] : null;
      out.push(v || (n === 'lt1' ? 'FFFFFF' : '000000'));
    });
    return out;
  }
  function hexToRgb(h) { return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
  function rgbToHex(c) { return c.map(function (x) { var s = Math.max(0, Math.min(255, Math.round(x))).toString(16); return s.length < 2 ? '0' + s : s; }).join('').toUpperCase(); }
  /** Excel の tint（明るく・暗く）: HLS の明るさだけを動かす */
  function applyTint(hex, tint) {
    if (!tint) return hex;
    var c = hexToRgb(hex).map(function (x) { return x / 255; });
    var mx = Math.max.apply(null, c), mn = Math.min.apply(null, c), l = (mx + mn) / 2, h = 0, s = 0, d = mx - mn;
    if (d) { s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); h = mx === c[0] ? (c[1] - c[2]) / d + (c[1] < c[2] ? 6 : 0) : mx === c[1] ? (c[2] - c[0]) / d + 2 : (c[0] - c[1]) / d + 4; h /= 6; }
    l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
    function hue(p, q, t) { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; }
    var r, g, b;
    if (!s) { r = g = b = l; } else { var q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q; r = hue(p, q, h + 1 / 3); g = hue(p, q, h); b = hue(p, q, h - 1 / 3); }
    return rgbToHex([r * 255, g * 255, b * 255]);
  }
  /** <color …/> の属性 → '#RRGGBB'（auto・無し＝def） */
  function colorOf(attrsText, theme, def) {
    if (!attrsText) return def;
    var a = X.attrsOf(attrsText);
    if (a.rgb && /^[0-9A-Fa-f]{6,8}$/.test(a.rgb)) return '#' + a.rgb.slice(-6).toUpperCase();
    if (a.theme !== undefined && theme[Number(a.theme)]) return '#' + applyTint(theme[Number(a.theme)], Number(a.tint || 0));
    if (a.indexed !== undefined) { var i = Number(a.indexed); if (i === 64) return def || '#000000'; if (i === 65) return '#FFFFFF'; if (PALETTE[i]) return '#' + PALETTE[i]; }
    return def;
  }

  // ---------- 書式の表 ----------
  function listOf(xml, tag) {
    var m = new RegExp('<' + tag + 's\\b[^>]*>([\\s\\S]*?)</' + tag + 's>').exec(xml || ''); if (!m) return [];
    var out = [], re = new RegExp('<' + tag + '\\b[^>]*?/>|<' + tag + '\\b[^>]*>[\\s\\S]*?</' + tag + '>', 'g'), x;
    while ((x = re.exec(m[1]))) out.push(x[0]);
    return out;
  }
  function parseStyles(styles, themeXml) {
    var theme = themeColors(themeXml);
    var fonts = listOf(styles.xml, 'font').map(function (f) {
      var sz = Number((/<sz\b[^>]*val="([\d.]+)"/.exec(f) || [])[1] || 11), name = (/<name\b[^>]*val="([^"]*)"/.exec(f) || [])[1] || '';
      var cm = /<color\b([^>]*)\/>/.exec(f);
      return { sz: sz, name: name, b: /<b\s*\/>|<b\s+val="(1|true)"/.test(f), i: /<i\s*\/>|<i\s+val="(1|true)"/.test(f), u: /<u\b(?![^>]*val="none")/.test(f), color: colorOf(cm ? cm[1] : '', theme, '#000000'), latin: /segoe|arial|calibri|tahoma|verdana|consolas/i.test(name) ? name.replace(/[^A-Za-z0-9 -]/g, '') : '' }; // 字の名前は英数字だけ（CSS の字に入れる）
    });
    var fills = listOf(styles.xml, 'fill').map(function (f) {
      var pt = (/patternType="([^"]+)"/.exec(f) || [])[1] || 'none';
      if (pt !== 'solid') return null;
      var fg = /<fgColor\b([^>]*)\/>/.exec(f);
      return colorOf(fg ? fg[1] : '', theme, null);
    });
    var borders = listOf(styles.xml, 'border').map(function (b) {
      var o = {};
      ['left', 'right', 'top', 'bottom'].forEach(function (side) {
        var m = new RegExp('<' + side + '\\b([^>]*?)(?:/>|>([\\s\\S]*?)</' + side + '>)').exec(b);
        var st = m ? (/style="([^"]+)"/.exec(m[1]) || [])[1] : '';
        if (!st || !BORDER_RANK[st]) return;
        var cm = m[2] ? /<color\b([^>]*)\/>/.exec(m[2]) : null;
        o[side] = { style: st, color: colorOf(cm ? cm[1] : '', theme, '#000000') };
      });
      return o;
    });
    var xfs = styles.xfs.map(function (xf, i) {
      var a = X.attrsOf((/^<xf\b([^>]*)/.exec(xf) || [])[1] || '');
      var al = /<alignment\b([^>]*)\/>/.exec(xf), aa = al ? X.attrsOf(al[1]) : {};
      var nid = styles.numFmtIdOf(i);
      return { code: styles.numFmts[nid] !== undefined ? styles.numFmts[nid] : (JP_BUILTIN[nid] || styles.codeOf(i)), font: fonts[Number(a.fontId || 0)] || fonts[0] || { sz: 11, color: '#000000' }, fill: fills[Number(a.fillId || 0)] || null, border: borders[Number(a.borderId || 0)] || {}, h: aa.horizontal || 'general', v: aa.vertical || 'bottom', wrap: aa.wrapText === '1' || aa.wrapText === 'true', shrink: aa.shrinkToFit === '1' || aa.shrinkToFit === 'true', indent: Number(aa.indent || 0) };
    });
    return { xfs: xfs, theme: theme, mdw: mdwOf(fonts[0] || {}) };
  }

  // ---------- 表示形式 ----------
  function splitSections(code) {
    var out = [], cur = '', q = false;
    for (var i = 0; i < code.length; i++) {
      var ch = code[i];
      if (ch === '"') { q = !q; cur += ch; continue; }
      if (!q && ch === '\\' && i + 1 < code.length) { cur += ch + code[++i]; continue; }
      if (!q && ch === ';') { out.push(cur); cur = ''; continue; }
      cur += ch;
    }
    out.push(cur);
    return out;
  }
  function parseSection(sec) {
    var color = null, cond = null;
    var body = sec.replace(/\[([^\]]*)\]/g, function (m, inner) {
      var c = /^(<=|>=|<>|<|>|=)\s*(-?[\d.]+)$/.exec(inner);
      if (c) { cond = { op: c[1], n: Number(c[2]) }; return ''; }
      if (NAMED[inner.toLowerCase()]) { color = NAMED[inner.toLowerCase()]; return ''; }
      if (/^color\d+$/i.test(inner)) { color = '#' + (PALETTE[Number(inner.slice(5)) + 7] || '000000'); return ''; }
      return ''; // [$-411] など（字の地域）は見た目に出ない
    });
    return { color: color, cond: cond, body: body };
  }
  function test(cond, v) { switch (cond.op) { case '>': return v > cond.n; case '<': return v < cond.n; case '>=': return v >= cond.n; case '<=': return v <= cond.n; case '=': return v === cond.n; default: return v !== cond.n; } }
  function group3(s) { return s.replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  /** 表示形式の1つの段で、数（abs）を字にする */
  function renderNum(body, abs, minus) {
    var toks = [], i, q = false, lit = '';
    function flush() { if (lit) { toks.push({ lit: lit }); lit = ''; } }
    for (i = 0; i < body.length; i++) {
      var ch = body[i];
      if (q) { if (ch === '"') q = false; else lit += ch; continue; }
      if (ch === '"') { q = true; continue; }
      if (ch === '\\') { lit += body[++i] || ''; continue; }
      if (ch === '_') { i++; lit += ' '; continue; } // _x＝x の幅の空き
      if (ch === '*') { i++; continue; } // 埋める字（見た目では省く）
      if (ch === '0' || ch === '#' || ch === '?' || ch === ',' || ch === '.') { flush(); toks.push({ ph: ch }); continue; }
      if (ch === '%') { flush(); toks.push({ pct: true }); continue; }
      lit += ch;
    }
    flush();
    var first = -1, last = -1;
    toks.forEach(function (t, k) { if (t.ph && t.ph !== ',') { if (first < 0) first = k; last = k; } });
    if (first < 0) return (minus ? '-' : '') + toks.map(function (t) { return t.lit || (t.pct ? '%' : ''); }).join('');
    var num = toks.slice(first, last + 1), pct = toks.some(function (t) { return t.pct; });
    var dot = -1; num.forEach(function (t, k) { if (t.ph === '.' && dot < 0) dot = k; });
    var intPh = (dot < 0 ? num : num.slice(0, dot)).filter(function (t) { return t.ph && t.ph !== ','; });
    var decPh = dot < 0 ? [] : num.slice(dot + 1).filter(function (t) { return t.ph && t.ph !== ','; });
    var grouping = (dot < 0 ? num : num.slice(0, dot)).some(function (t, k, arr) { return t.ph === ',' && k > 0 && k < arr.length - 1; });
    var trailingCommas = 0; for (var k2 = (dot < 0 ? num.length : dot) - 1; k2 >= 0 && num[k2].ph === ','; k2--) trailingCommas++;
    var v = abs * (pct ? 100 : 1) / Math.pow(1000, trailingCommas);
    var d = decPh.length, p = Math.pow(10, d);
    var r = Math.round(Number((v * p).toPrecision(15))) / p;
    var s = r.toFixed(d), ip = s.split('.')[0], dp = s.split('.')[1] || '';
    var minInt = intPh.filter(function (t) { return t.ph === '0'; }).length;
    if (ip === '0' && minInt === 0) ip = '';
    while (ip.length < minInt) ip = '0' + ip;
    if (grouping) ip = group3(ip);
    var nd = decPh.length; while (nd > 0 && decPh[nd - 1].ph === '#' && dp[nd - 1] === '0') nd--;
    dp = dp.slice(0, nd);
    var numText = ip + (d && (nd || decPh.some(function (t) { return t.ph === '0'; })) ? '.' + dp : (dot >= 0 && !nd ? (decPh.length ? '' : '.') : ''));
    var before = toks.slice(0, first).map(function (t) { return t.lit || (t.pct ? '%' : ''); }).join('');
    var after = toks.slice(last + 1).map(function (t) { return t.lit || (t.pct ? '%' : ''); }).join('');
    return (minus && r !== 0 ? '-' : '') + before + numText + after;
  }
  /** 数と表示形式の字 → { text, color }（color＝[Red] などで決まる字の色・無ければ null） */
  function formatNumber(v, code) {
    code = String(code || 'General');
    if (/^general$/i.test(code) || code === '@') return { text: generalText(v), color: null };
    var secs = splitSections(code).map(parseSection);
    var hasCond = secs.some(function (s) { return s.cond; });
    var pick, minus = false;
    if (hasCond) {
      // 条件つきの段（本物の Excel で確かめた・2026-12-07）: 1つめ・2つめの条件の順に当てる。3つの段で2つめに条件が無いときは「<0」とみなす。
      // マイナスの字は、条件が「負の数だけ」を表す段（<0・<-1・<=-10 など）では出さず、ほかの段では出す。当たらなければ最後の段（3つなら3つめ）でマイナスを出す
      var c1 = secs[1] ? (secs[1].cond || (secs.length >= 3 ? { op: '<', n: 0 } : null)) : null;
      var negOnly = function (c) { return (c.op === '<' && c.n <= 0) || (c.op === '<=' && c.n < 0); };
      if (secs[0].cond && test(secs[0].cond, v)) { pick = secs[0]; minus = v < 0 && !negOnly(secs[0].cond); }
      else if (c1 && test(c1, v)) { pick = secs[1]; minus = v < 0 && !negOnly(c1); }
      else { pick = secs[secs.length >= 3 ? 2 : secs.length - 1]; minus = v < 0; }
      if (v === 0 && secs.length === 2) return { text: renderNum(pick.body, 0, false), color: null }; // 2つの段の条件つきの形では、0 に色が付かない（Excel のまま）
    } else if (secs.length === 1 || v > 0 || (v === 0 && secs.length < 3)) { pick = secs[0]; minus = v < 0; }
    else if (v < 0) pick = secs[1];
    else pick = secs[2];
    if (!pick.body.replace(/\s/g, '') && !/"/.test(pick.body)) return { text: '', color: pick.color };
    return { text: renderNum(pick.body, Math.abs(v), minus), color: pick.color };
  }
  function generalText(v) {
    if (typeof v !== 'number') return String(v);
    if (Number.isInteger(v) && Math.abs(v) < 1e11) return String(v);
    var s = String(Number(v.toPrecision(10)));
    return s;
  }

  // ---------- シート ----------
  function cellValue(sst, c) {
    if (!c) return null;
    if (c.t === 's') return c.v === null ? null : sst[Number(c.v)];
    if (c.t === 'e') return { error: c.v };
    if (c.t === 'str') return c.v;
    if (c.t === 'b') return c.v === '1' ? 'TRUE' : 'FALSE';
    if (c.t === 'inlineStr') { var t = '', re = /<t\b[^>]*>([\s\S]*?)<\/t>/g, m; while ((m = re.exec(c.is || ''))) t += X.unesc(m[1]); return t; }
    return c.v === null || c.v === '' ? null : Number(c.v);
  }
  var parsedMemo = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  function stylesOf(views) {
    var got = parsedMemo && parsedMemo.get(views.styles);
    if (got && got.n === views.styles.xfs.length) return got.p;
    var themeXml = views.files && views.files.get('xl/theme/theme1.xml') && td ? td.decode(views.files.get('xl/theme/theme1.xml')) : '';
    var p = parseStyles(views.styles, themeXml);
    if (parsedMemo) parsedMemo.set(views.styles, { n: views.styles.xfs.length, p: p });
    return p;
  }
  function stronger(a, b) { if (!a) return b || null; if (!b) return a; return (BORDER_RANK[b.style] || 0) > (BORDER_RANK[a.style] || 0) ? b : a; }

  /**
   * views（books.js）の i 番目のシート → 描くための形
   *   opts.freezeCols: 左に残す列の数（無ければ、見出しの「分類３名」の列まで）
   */
  function sheetModel(views, i, opts) {
    opts = opts || {};
    var sh = views.sheets[i];
    var st = stylesOf(views);
    var sheet = sh.sheet, sst = views.sst, notes = sh.comments && sh.comments.size ? sh.comments : null; // sh.comments: Map（セルの場所 → 字）・book.js の comments(name)
    var head = sheet.head;
    var fmt = X.attrsOf((/<sheetFormatPr\b([^>]*)\/>/.exec(head) || [])[1] || '');
    var defW = Number(fmt.defaultColWidth || (Number(fmt.baseColWidth || 8) + 0.71)), defH = Number(fmt.defaultRowHeight || 13.2);
    var colDef = {};
    var cre = /<col\b([^>]*)\/>/g, cm;
    while ((cm = cre.exec(head))) { var ca = X.attrsOf(cm[1]); for (var c0 = Number(ca.min); c0 <= Number(ca.max) && c0 <= 16384; c0++) colDef[c0] = { w: Number(ca.width || defW), hidden: ca.hidden === '1' || ca.hidden === 'true', s: ca.style }; if (Number(ca.max) - Number(ca.min) > 1000) break; }
    // 描く範囲: 値か罫線・塗りのあるセルの、いちばん下・いちばん右まで
    var byKey = new Map(), lastR = 0, lastC = 0;
    sheet.rows.forEach(function (row) {
      row.cells.forEach(function (c) {
        byKey.set(row.r * KEY + c.c, c);
        var xf = st.xfs[Number(c.s || 0)] || st.xfs[0];
        var v = cellValue(sst, c);
        var seen = (v !== null && v !== '') || (xf && (xf.fill || xf.border.left || xf.border.right || xf.border.top || xf.border.bottom));
        if (seen) { if (row.r > lastR) lastR = row.r; if (c.c > lastC) lastC = c.c; }
      });
    });
    var rowInfo = {}; sheet.rows.forEach(function (row) { var a = X.attrsOf(row.attrs); rowInfo[row.r] = { h: a.ht ? Number(a.ht) : defH, hidden: a.hidden === '1' || a.hidden === 'true' }; });
    var mergeTop = new Map(), covered = new Set();
    (sh.merges || []).forEach(function (m) {
      mergeTop.set(m.r1 * KEY + m.c1, m);
      for (var r = m.r1; r <= m.r2; r++) for (var c = m.c1; c <= m.c2; c++) if (r !== m.r1 || c !== m.c1) covered.add(r * KEY + c);
    });
    var cols = [];
    for (var c1 = 1; c1 <= lastC; c1++) { var cd = colDef[c1] || { w: defW }; if (!cd.hidden) cols.push({ c: c1, px: Math.max(1, Math.round(cd.w * st.mdw)) }); }
    // 貼り付く左の列と上の行: シートの「枠の固定」と同じ（xSplit 列・ySplit 行）
    var pane = X.attrsOf((/<pane\b([^>]*?)\/?>/.exec(head) || [])[1] || '');
    var frozen = pane.state === 'frozen' || pane.state === 'frozenSplit';
    var freezeCols = opts.freezeCols !== undefined ? opts.freezeCols : (frozen ? Number(pane.xSplit || 0) : 0);
    var freezeFrom = 1;
    var headRows = opts.headRows !== undefined ? opts.headRows : (frozen ? Number(pane.ySplit || 0) : 0);
    var leftOf = {}, acc = 0; cols.forEach(function (c) { leftOf[c.c] = acc; acc += c.px; });
    var fzLeft0 = leftOf[freezeFrom] || 0, fzWidth = 0; cols.forEach(function (c) { if (c.c >= freezeFrom && c.c <= freezeCols) fzWidth += c.px; });
    function xfOf(r, c) { var cl = byKey.get(r * KEY + c); return st.xfs[Number(cl ? cl.s || 0 : 0)] || st.xfs[0]; }
    function borderAt(r, c, side) { var b = xfOf(r, c).border; return b ? b[side] || null : null; }
    var classes = [], classOf = {};
    function cls(decl) { var k = classOf[decl]; if (!k) { k = classOf[decl] = 'x' + classes.length; classes.push({ name: k, decl: decl }); } return k; }
    // 罫線の無い所は Excel の目盛りの線（薄い灰）。塗ったセルの縁には出さない（Excel と同じ）
    function bcss(b, grid) { return b ? BORDER_CSS[b.style] + ' ' + b.color : (grid ? '1px solid ' + GRID : '1px solid transparent'); }
    var colIdx = {}; cols.forEach(function (c, i) { colIdx[c.c] = i; });
    function hasText(r, c) {
      var k = r * KEY + c; if (covered.has(k) || mergeTop.has(k)) return true;
      var v = cellValue(sst, byKey.get(k)); return v !== null && v !== undefined && v !== '';
    }
    var rows = [], topAcc = 0;
    for (var r = 1; r <= lastR; r++) {
      var ri = rowInfo[r] || { h: defH };
      if (ri.hidden) continue;
      var out = { r: r, px: Math.round(ri.h * PT * 10) / 10, cells: [] };
      if (r <= headRows) { out.top = topAcc; topAcc += out.px; } // 上に貼り付く行（上はしからの位置）
      cols.forEach(function (col) {
        var c = col.c, k = r * KEY + c;
        if (covered.has(k)) return;
        var m = mergeTop.get(k), r2 = m ? m.r2 : r, c2 = m ? m.c2 : c;
        var cl = byKey.get(k), xf = xfOf(r, c), v = cellValue(sst, cl);
        var text = '', color = null, isNum = typeof v === 'number';
        if (v && typeof v === 'object' && v.error) { text = v.error; }
        else if (isNum) { var f = formatNumber(v, xf.code); text = f.text; color = f.color; }
        else if (v !== null && v !== undefined) text = String(v);
        // 罫線: 右と下は、隣のセルの左と上と強い方（線は各セルの右と下で1本ずつ描く）
        var right = stronger(borderAt(r, c2, 'right'), c2 < lastC ? borderAt(r, c2 + 1, 'left') : null);
        var bottom = stronger(borderAt(r2, c, 'bottom'), r2 < lastR ? borderAt(r2 + 1, c, 'top') : null);
        var left = c === cols[0].c ? borderAt(r, c, 'left') : null, top = r === 1 ? borderAt(r, c, 'top') : null;
        var gridR = !xf.fill && !(c2 < lastC && xfOf(r, c2 + 1).fill), gridB = !xf.fill && !(r2 < lastR && xfOf(r2 + 1, c).fill);
        var h = xf.h === 'general' ? (isNum ? 'right' : 'left') : (xf.h === 'centerContinuous' || xf.h === 'distributed' ? 'center' : (xf.h === 'fill' || xf.h === 'justify' ? 'left' : xf.h));
        var font = xf.font;
        var decl = 'font-size:' + Math.round(font.sz * PT * 10) / 10 + 'px;' + (font.b ? 'font-weight:700;' : '') + (font.i ? 'font-style:italic;' : '') + (font.u ? 'text-decoration:underline;' : '') +
          'color:' + (color || font.color) + ';' + (font.latin ? 'font-family:"' + font.latin + '",' + JP_FONT + ';' : '') +
          (xf.fill ? 'background:' + xf.fill + ';' : '') + 'text-align:' + h + ';vertical-align:' + (xf.v === 'center' ? 'middle' : (xf.v === 'top' ? 'top' : 'bottom')) + ';' +
          (xf.wrap ? 'white-space:pre-wrap;word-break:keep-all;overflow-wrap:anywhere;' : '') + (xf.indent ? 'padding-left:' + (2 + xf.indent * 9) + 'px;' : '') +
          'border-right:' + bcss(right, gridR) + ';border-bottom:' + bcss(bottom, gridB) + ';' + (left ? 'border-left:' + bcss(left) + ';' : '') + (top ? 'border-top:' + bcss(top) + ';' : '');
        var fz = !!(freezeCols && c >= freezeFrom && c2 <= freezeCols), stk = r <= headRows;
        if ((fz || stk) && !xf.fill) decl += 'background:#FFFFFF;'; // 貼り付く列と行の地は不透明（後ろの字が透けない）
        var cell = { c: c, text: text, cls: cls(decl) };
        if (m) { var cs = 0, rs = 0; cols.forEach(function (cc) { if (cc.c >= c && cc.c <= c2) cs++; }); for (var rr = r; rr <= r2; rr++) if (!(rowInfo[rr] || {}).hidden) rs++; if (cs > 1) cell.cs = cs; if (rs > 1) cell.rs = rs; }
        // 縮小して全体を表示（Excel と同じ: はみ出さず、セルの幅に入るまで字を小さくする。小さくするのは描いたあと＝画面の fitNums）
        if (xf.shrink && !xf.wrap && text) cell.sh = true;
        // 字が隣の空いたセルへはみ出す（Excel と同じ: 折り返さない字・縮小でない・結合でないセル・はみ出す先が空いている所まで）
        else if (!isNum && text && !xf.wrap && !m && !fz && (h === 'left' || h === 'right')) {
          var w = col.px, step = h === 'left' ? 1 : -1, ci = colIdx[c] + step;
          while (ci >= 0 && ci < cols.length && !hasText(r, cols[ci].c) && !(freezeCols && cols[ci].c >= freezeFrom && cols[ci].c <= freezeCols)) { w += cols[ci].px; ci += step; }
          if (w > col.px) { cell.ov = h === 'left' ? 'l' : 'r'; cell.ovw = w; cell.ovv = xf.v; }
        }
        if (notes && notes.has(X.colName(c) + r)) cell.note = notes.get(X.colName(c) + r); // コメント（メモ）: 表では右上の印と、当てると出る字（Excel と同じ）
        if (fz) { cell.fz = true; cell.left = leftOf[c] - fzLeft0; }
        if (stk) cell.st = true;
        if (isNum) cell.num = true;
        out.cells.push(cell);
      });
      rows.push(out);
    }
    return { name: sh.name, cols: cols, rows: rows, classes: classes, headRows: headRows, headHeight: topAcc, freezeFrom: freezeFrom, freezeCols: freezeCols, freezeWidth: fzWidth, width: acc };
  }

  /** 書式の名前ごとの CSS（table.<prefix> の中だけに効く）。中身は本の書式から作った字だけ（色は #RRGGBB・字の名前は英数字だけ） */
  function cssOf(model, prefix) {
    prefix = String(prefix || 'xv').replace(/[^\w-]/g, '');
    return model.classes.map(function (k) { return 'table.' + prefix + ' td.' + k.name + '{' + k.decl + '}'; }).join('\n');
  }
  /**
   * 描くための形 → 表（DOM）。見出しの行は tr.hd・貼り付く左の列は td.fz（left は貼り付く列の左はしから）・はみ出す字は span.sp・コメントのあるセルは td.cm（title に字）
   *   字はすべて textContent で入れる（本の中の字を HTML として使わない）
   */
  function toDom(model, prefix, doc) {
    doc = doc || document;
    prefix = String(prefix || 'xv').replace(/[^\w-]/g, '');
    var t = doc.createElement('table'); t.className = 'xl ' + prefix; t.style.width = model.width + 'px';
    var cg = doc.createElement('colgroup');
    model.cols.forEach(function (c) { var e = doc.createElement('col'); e.style.width = c.px + 'px'; cg.appendChild(e); });
    t.appendChild(cg);
    var tb = doc.createElement('tbody');
    model.rows.forEach(function (row) {
      var tr = doc.createElement('tr'); if (row.top !== undefined) tr.className = 'hd';
      tr.style.height = row.px + 'px';
      row.cells.forEach(function (c) {
        var td = doc.createElement('td');
        td.className = c.cls + (c.fz ? ' fz' : '') + (c.num ? ' n' : '') + (c.ov ? ' ov' : '') + (c.sh ? ' sh' : '');
        if (c.cs) td.colSpan = c.cs;
        if (c.rs) td.rowSpan = c.rs;
        if (c.fz) td.style.left = c.left + 'px';
        if (c.st) { td.className += ' st'; td.style.top = row.top + 'px'; } // 見出しの行は上に貼り付く（枠の中で）
        if (c.note) { td.className += ' cm'; td.title = c.note; } // 印は td.cm（使う側の CSS）・字は当てると出る
        if (c.ov) { var sp = doc.createElement('span'); sp.className = 'sp ' + c.ov + ' v' + (c.ovv === 'center' ? 'c' : c.ovv === 'top' ? 't' : 'b'); sp.style.width = c.ovw + 'px'; sp.textContent = c.text; td.appendChild(sp); }
        else if (c.text) td.textContent = c.text;
        tr.appendChild(td);
      });
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    return t;
  }

  var api = { sheetModel: sheetModel, cssOf: cssOf, toDom: toDom, formatNumber: formatNumber, applyTint: applyTint, parseStyles: parseStyles };
  if (isNode) module.exports = api; else root.BumonView = api;
})(typeof window !== 'undefined' ? window : globalThis);
