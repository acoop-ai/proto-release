// xlsx を読む・ひな形を書き換える部品（外の部品なし）。
//   読む: 1枚目のシートのセル（値・式・書式の番号・表示形式）・結合・共有の文字。
//   書く: ひな形の xlsx の中身（XML）をそのまま残し、触ったセルだけを書き直す。列の幅・印刷の設定・字・罫線などは、ひな形のまま（＝見本と同じ形）。
//   前提（ASSUMPTIONS）: Excel と基幹の書き出しが作る XML の形（<c> の入れ子なし・<row> の中に <c> が並ぶ）。外れたら読めずに止まる。
(function (root) {
  'use strict';
  var Zip = (typeof module !== 'undefined' && module.exports) ? require('./zip.js') : root.YakuinZip;

  function fail(msg) { var e = new Error(msg); e.userMessage = msg; return e; }
  function unesc(s) {
    return String(s).replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, function (m, g) {
      if (g === 'amp') return '&'; if (g === 'lt') return '<'; if (g === 'gt') return '>'; if (g === 'quot') return '"'; if (g === 'apos') return "'";
      if (g[1] === 'x') return String.fromCodePoint(parseInt(g.slice(2), 16));
      return String.fromCodePoint(parseInt(g.slice(1), 10));
    });
  }
  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function attrsOf(s) {
    var out = {}; var re = /([A-Za-z_:][\w:.-]*)\s*=\s*"([^"]*)"/g; var m;
    while ((m = re.exec(s))) out[m[1]] = unesc(m[2]);
    return out;
  }
  function colIndex(letters) { var n = 0; for (var i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64); return n; }
  function colName(n) { var s = ''; while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; }
  function splitRef(ref) { var m = /^([A-Z]+)(\d+)$/.exec(ref); if (!m) throw fail('セルの場所「' + ref + '」が読めません。'); return { c: colIndex(m[1]), r: Number(m[2]) }; }
  function rangeOf(ref) { var p = ref.split(':'); var a = splitRef(p[0]); var b = splitRef(p[1] || p[0]); return { c1: a.c, r1: a.r, c2: b.c, r2: b.r }; }

  var BUILTIN_FMT = { 0: 'General', 1: '0', 2: '0.00', 3: '#,##0', 4: '#,##0.00', 9: '0%', 10: '0.00%', 11: '0.00E+00', 12: '# ?/?', 13: '# ??/??', 14: 'mm-dd-yy', 15: 'd-mmm-yy', 16: 'd-mmm', 17: 'mmm-yy', 18: 'h:mm AM/PM', 19: 'h:mm:ss AM/PM', 20: 'h:mm', 21: 'h:mm:ss', 22: 'm/d/yy h:mm', 37: '#,##0 ;(#,##0)', 38: '#,##0 ;[Red](#,##0)', 39: '#,##0.00;(#,##0.00)', 40: '#,##0.00;[Red](#,##0.00)', 45: 'mm:ss', 46: '[h]:mm:ss', 47: 'mmss.0', 48: '##0.0E+0', 49: '@' };

  function parseSst(xml) {
    var out = [];
    if (!xml) return out;
    var re = /<si>([\s\S]*?)<\/si>/g; var m;
    while ((m = re.exec(xml))) {
      var inner = m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').replace(/<phoneticPr\b[^>]*\/>/g, '');
      var t = ''; var re2 = /<t\b[^>]*>([\s\S]*?)<\/t>|<t\b[^>]*\/>/g; var m2;
      while ((m2 = re2.exec(inner))) t += m2[1] ? unesc(m2[1]) : '';
      out.push(t);
    }
    return out;
  }

  /** styles.xml を持つ（表示形式の付け替えができる） */
  function Styles(xml) {
    this.xml = xml;
    this.numFmts = {}; // id → code
    var self = this;
    var nf = /<numFmts\b[^>]*>([\s\S]*?)<\/numFmts>/.exec(xml);
    if (nf) { var re = /<numFmt\b([^>]*?)\/>/g; var m; while ((m = re.exec(nf[1]))) { var a = attrsOf(m[1]); self.numFmts[Number(a.numFmtId)] = a.formatCode; } }
    var cx = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml);
    if (!cx) throw fail('Excel の書式の表（cellXfs）が読めません。');
    this.xfs = [];
    var re2 = /<xf\b[^>]*?\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/g; var m2;
    while ((m2 = re2.exec(cx[1]))) this.xfs.push(m2[0]);
    this.added = false;
  }
  Styles.prototype.numFmtIdOf = function (s) { var x = this.xfs[Number(s) || 0]; if (!x) return 0; var m = /numFmtId="(\d+)"/.exec(x); return m ? Number(m[1]) : 0; };
  Styles.prototype.codeOf = function (s) { var id = this.numFmtIdOf(s); return this.numFmts[id] !== undefined ? this.numFmts[id] : (BUILTIN_FMT[id] || 'General'); };
  Styles.prototype.idForCode = function (code) {
    var ids = Object.keys(this.numFmts).map(Number);
    for (var i = 0; i < ids.length; i++) if (this.numFmts[ids[i]] === code) return ids[i];
    for (var k in BUILTIN_FMT) if (BUILTIN_FMT[k] === code) return Number(k);
    var next = Math.max(163, Math.max.apply(null, ids.concat([0]))) + 1;
    this.numFmts[next] = code; this.added = true;
    return next;
  };
  /** 書式の番号 s と同じ見た目で、表示形式だけを code にした書式の番号 */
  Styles.prototype.withNumFmt = function (s, code) {
    s = Number(s) || 0;
    // 同じ (s, code) は同じ答え（xfs は足すだけで書き換えない）＝覚えておく（0.4.9: 比の色で 1 冊 数千回呼ぶ）
    var memo = this.nfMemo || (this.nfMemo = Object.create(null)), key = s + '|' + code;
    if (memo[key] !== undefined) return memo[key];
    return (memo[key] = this.withNumFmtScan(s, code));
  };
  Styles.prototype.withNumFmtScan = function (s, code) {
    if (this.codeOf(s) === code) return s;
    var id = this.idForCode(code);
    var base = this.xfs[s] || this.xfs[0];
    var want = base.replace(/numFmtId="\d+"/, 'numFmtId="' + id + '"');
    if (!/numFmtId="/.test(want)) want = want.replace(/^<xf\b/, '<xf numFmtId="' + id + '"');
    if (!/applyNumberFormat="/.test(want)) want = want.replace(/^<xf\b/, '<xf applyNumberFormat="1"'); else want = want.replace(/applyNumberFormat="\d"/, 'applyNumberFormat="1"');
    var norm = function (x) { return x.replace(/\s+applyNumberFormat="\d"/, '').replace(/^<xf applyNumberFormat="\d"/, '<xf'); };
    for (var i = 0; i < this.xfs.length; i++) if (norm(this.xfs[i]) === norm(want)) return i;
    this.xfs.push(want); this.added = true;
    return this.xfs.length - 1;
  };
  /** 字（font）・塗り（fill）の一覧（styles.xml の中のまま） */
  Styles.prototype.partsOf = function (tag) {
    var m = new RegExp('<' + tag + 's\\b[^>]*>([\\s\\S]*?)</' + tag + 's>').exec(this.xml), out = [];
    if (!m) return out;
    var re = new RegExp('<' + tag + '\\b[^>]*?/>|<' + tag + '\\b[^>]*>[\\s\\S]*?</' + tag + '>', 'g'), x;
    while ((x = re.exec(m[1]))) out.push(x[0]);
    return out;
  };
  /** 字・塗りを1つ足す（同じ物があれば使い回す）→ 番号。styles.xml をその場で書き直す（画面の view.js も同じ一覧を読む） */
  Styles.prototype.addPart = function (tag, xml) {
    var list = this.partsOf(tag), i = list.indexOf(xml);
    if (i >= 0) return i;
    var re = new RegExp('(<' + tag + 's\\b[^>]*>)([\\s\\S]*?)(</' + tag + 's>)');
    if (!re.test(this.xml)) throw fail('Excel の書式の表（' + tag + 's）が読めません。');
    var n = list.length + 1;
    this.xml = this.xml.replace(re, function (all, open, body, close) { return (/\bcount="\d+"/.test(open) ? open.replace(/\bcount="\d+"/, 'count="' + n + '"') : open.replace(/>$/, ' count="' + n + '">')) + body + xml + close; });
    this.added = true;
    return n - 1;
  };
  /** 書式の番号 s と同じ罫線・表示形式で、地の色（fill）・字の色（color）・横の寄せ（h）だけを替えた書式の番号。色は 'RRGGBB' */
  Styles.prototype.withLook = function (s, look) {
    s = Number(s) || 0;
    var want = this.xfs[s] || this.xfs[0];
    function setAttr(x, k, v) { var re = new RegExp('\\s' + k + '="[^"]*"'); return re.test(x) ? x.replace(re, ' ' + k + '="' + v + '"') : x.replace(/^<xf\b/, '<xf ' + k + '="' + v + '"'); }
    if (look.fill) {
      var fid = this.addPart('fill', '<fill><patternFill patternType="solid"><fgColor rgb="FF' + look.fill + '"/><bgColor indexed="64"/></patternFill></fill>');
      want = setAttr(setAttr(want, 'fillId', fid), 'applyFill', '1');
    }
    if (look.color) {
      var fonts = this.partsOf('font'), f = fonts[Number((/\sfontId="(\d+)"/.exec(want) || [])[1] || 0)] || fonts[0] || '<font/>', col = '<color rgb="FF' + look.color + '"/>';
      if (/^<font\b[^>]*\/>$/.test(f)) f = f.replace(/\/>$/, '>' + col + '</font>');
      else if (/<color\b[^>]*\/>|<color\b[^>]*>[\s\S]*?<\/color>/.test(f)) f = f.replace(/<color\b[^>]*\/>|<color\b[^>]*>[\s\S]*?<\/color>/, col);
      else if (/<name\b/.test(f)) f = f.replace(/<name\b/, col + '<name');   // 字の中の並び: … sz・color・name …
      else f = f.replace(/<\/font>$/, col + '</font>');
      want = setAttr(setAttr(want, 'fontId', this.addPart('font', f)), 'applyFont', '1');
    }
    if (look.h) {
      if (/<alignment\b[^>]*\/>/.test(want)) want = want.replace(/<alignment\b([^>]*)\/>/, function (a, at) { at = at.replace(/\s(horizontal|wrapText|shrinkToFit)="[^"]*"/g, ''); return '<alignment horizontal="' + look.h + '"' + at + '/>'; });
      else if (/\/>$/.test(want)) want = want.replace(/\/>$/, '><alignment horizontal="' + look.h + '"/></xf>');
      else want = want.replace(/^(<xf\b[^>]*>)/, '$1<alignment horizontal="' + look.h + '"/>');   // xf の中の並び: alignment・protection
      want = setAttr(want, 'applyAlignment', '1');
    }
    for (var i = 0; i < this.xfs.length; i++) if (this.xfs[i] === want) return i;
    this.xfs.push(want); this.added = true;
    return this.xfs.length - 1;
  };
  Styles.prototype.toXml = function () {
    if (!this.added) return this.xml;
    var self = this;
    var ids = Object.keys(this.numFmts).map(Number).sort(function (a, b) { return a - b; });
    var nfXml = '<numFmts count="' + ids.length + '">' + ids.map(function (id) { return '<numFmt numFmtId="' + id + '" formatCode="' + esc(self.numFmts[id]) + '"/>'; }).join('') + '</numFmts>';
    var x = this.xml;
    if (/<numFmts\b[^>]*>[\s\S]*?<\/numFmts>/.test(x)) x = x.replace(/<numFmts\b[^>]*>[\s\S]*?<\/numFmts>/, nfXml);
    else x = x.replace(/(<styleSheet\b[^>]*>)/, '$1' + nfXml);
    x = x.replace(/<cellXfs\b[^>]*>[\s\S]*?<\/cellXfs>/, '<cellXfs count="' + this.xfs.length + '">' + this.xfs.join('') + '</cellXfs>');
    return x;
  };

  /** シートの XML を行とセルに分けて持つ（触った所だけ書き直す） */
  function SheetModel(xml) {
    var i0 = xml.indexOf('<sheetData'); var i1 = xml.indexOf('</sheetData>');
    if (i0 < 0) throw fail('シートの中身（sheetData）が読めません。');
    if (i1 < 0) { // <sheetData/> の形
      var m0 = /<sheetData\s*\/>/.exec(xml); if (!m0) throw fail('シートの中身（sheetData）が読めません。');
      this.head = xml.slice(0, m0.index) + '<sheetData>'; this.tail = '</sheetData>' + xml.slice(m0.index + m0[0].length); this.rows = []; return;
    }
    var open = xml.indexOf('>', i0) + 1;
    this.head = xml.slice(0, open);
    this.tail = xml.slice(i1);
    var body = xml.slice(open, i1);
    this.rows = [];
    var re = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g; var m;
    while ((m = re.exec(body))) {
      var ra = m[1]; var rnum = Number((/\br="(\d+)"/.exec(ra) || [])[1]);
      var row = { r: rnum, attrs: ra, cells: [], dirty: false, raw: m[0] };
      var inner = m[2] || '';
      var rec = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g; var mc;
      while ((mc = rec.exec(inner))) {
        var a = attrsOf(mc[1]);
        var ci = mc[2] || '';
        var fm = /<f\b([^>]*?)(?:\/>|>([\s\S]*?)<\/f>)/.exec(ci);
        var vm = /<v>([\s\S]*?)<\/v>/.exec(ci);
        var im = /<is>([\s\S]*?)<\/is>/.exec(ci);
        var rc = splitRef(a.r);
        row.cells.push({ ref: a.r, c: rc.c, s: a.s, t: a.t, fAttrs: fm ? fm[1] : null, f: fm ? (fm[2] !== undefined ? unesc(fm[2]) : '') : null, v: vm ? unesc(vm[1]) : null, is: im ? im[1] : null, raw: mc[0], extra: mc[1] });
      }
      this.rows.push(row);
    }
    this.byRow = new Map(); var self = this;
    this.rows.forEach(function (row) { self.byRow.set(row.r, row); });
  }
  SheetModel.prototype.cell = function (ref) {
    var rc = splitRef(ref); var row = this.byRow.get(rc.r); if (!row) return null;
    for (var i = 0; i < row.cells.length; i++) if (row.cells[i].c === rc.c) return row.cells[i];
    return null;
  };
  /** セルを書き直す（無ければ足す）。patch: { kind: 'num'|'str'|'blank'|'err'|'formula', value, s, sstIndex } */
  SheetModel.prototype.set = function (ref, patch) {
    var rc = splitRef(ref);
    var row = this.byRow.get(rc.r);
    if (!row) { row = { r: rc.r, attrs: ' r="' + rc.r + '"', cells: [], dirty: true, raw: '' }; this.byRow.set(rc.r, row); this.rows.push(row); this.rows.sort(function (a, b) { return a.r - b.r; }); }
    var cell = null; for (var i = 0; i < row.cells.length; i++) if (row.cells[i].c === rc.c) cell = row.cells[i];
    if (!cell) { cell = { ref: ref, c: rc.c, s: patch.s, t: undefined, fAttrs: null, f: null, v: null, is: null, raw: '' }; row.cells.push(cell); row.cells.sort(function (a, b) { return a.c - b.c; }); }
    if (patch.s !== undefined) cell.s = String(patch.s);
    if (patch.kind === 'num') { cell.t = undefined; cell.v = numText(patch.value); cell.f = null; cell.fAttrs = null; cell.is = null; }
    else if (patch.kind === 'str') { cell.t = 's'; cell.v = String(patch.sstIndex); cell.f = null; cell.fAttrs = null; cell.is = null; }
    else if (patch.kind === 'blank') { cell.t = undefined; cell.v = null; cell.f = null; cell.fAttrs = null; cell.is = null; }
    else if (patch.kind === 'cache') { // 式はそのまま、答えだけ
      if (patch.value === null || patch.value === undefined) { cell.v = null; cell.t = undefined; }
      else if (typeof patch.value === 'string') { cell.t = 'e'; cell.v = patch.value; }
      else { cell.t = undefined; cell.v = numText(patch.value); }
    }
    cell.dirty = true; row.dirty = true;
    return cell;
  };
  function numText(v) { if (typeof v !== 'number' || !isFinite(v)) throw fail('数でない値（' + v + '）を数のセルに入れようとしました。'); return String(v); }
  function cellXml(c) {
    if (!c.dirty) return c.raw;
    var a = ' r="' + c.ref + '"' + (c.s !== undefined && c.s !== null ? ' s="' + c.s + '"' : '') + (c.t ? ' t="' + c.t + '"' : '');
    var inner = '';
    if (c.f !== null && c.f !== undefined) inner += (c.f === '' ? '<f' + (c.fAttrs || '') + '/>' : '<f' + (c.fAttrs || '') + '>' + esc(c.f).replace(/&quot;/g, '"') + '</f>');
    if (c.is) inner += '<is>' + c.is + '</is>';
    else if (c.v !== null && c.v !== undefined) inner += '<v>' + esc(c.v) + '</v>';
    return inner ? '<c' + a + '>' + inner + '</c>' : '<c' + a + '/>';
  }
  SheetModel.prototype.toXml = function () {
    var body = this.rows.map(function (row) {
      if (!row.dirty) return row.raw;
      var inner = row.cells.map(cellXml).join('');
      return inner ? '<row' + row.attrs + '>' + inner + '</row>' : '<row' + row.attrs + '/>';
    }).join('');
    return this.head + body + this.tail;
  };

  // ひな形のように何度も開く本は、解いた中身を覚えておく（同じ bytes の入れ物のときだけ・中身は書き換えない＝保存のたびに写しを作る）
  var unzipped = typeof WeakMap !== 'undefined' ? new WeakMap() : null;
  /** 本（xlsx）を開く。1枚目のシートを読む。opts.remember: 解いた中身を覚える（ひな形） */
  async function openBook(bytes, opts) {
    var files = unzipped && bytes && typeof bytes === 'object' ? unzipped.get(bytes) : null;
    if (files) files = new Map(files);
    else {
      var zip = Zip.openZip(bytes);
      if (!zip.has('xl/workbook.xml')) throw fail('Excel のファイル（xlsx）ではありません。');
      files = new Map();
      for (var i = 0; i < zip.names.length; i++) files.set(zip.names[i], await zip.bytes(zip.names[i]));
      if (opts && opts.remember && unzipped && bytes && typeof bytes === 'object') unzipped.set(bytes, new Map(files));
    }
    var td = new TextDecoder('utf-8');
    var text = function (n) { return files.has(n) ? td.decode(files.get(n)) : null; };
    var wb = text('xl/workbook.xml');
    var rels = text('xl/_rels/workbook.xml.rels') || '';
    var sheets = []; var re = /<sheet\b([^>]*?)\/>/g; var m;
    while ((m = re.exec(wb))) { var a = attrsOf(m[1]); sheets.push({ name: a.name, rid: a['r:id'], state: a.state || 'visible' }); }
    if (!sheets.length) throw fail('Excel のファイルにシートがありません。');
    var relMap = {}; var rr = /<Relationship\b([^>]*?)\/>/g; var mr;
    while ((mr = rr.exec(rels))) { var ra = attrsOf(mr[1]); relMap[ra.Id] = ra.Target; }
    sheets.forEach(function (s) { var t = relMap[s.rid] || ''; t = t.replace(/^\//, ''); s.path = t.startsWith('xl/') ? t : 'xl/' + t; });
    var book = {
      files: files, sheets: sheets, workbookXml: wb,
      sst: parseSst(text('xl/sharedStrings.xml')),
      sstXml: text('xl/sharedStrings.xml'),
      styles: new Styles(text('xl/styles.xml') || '<styleSheet><cellXfs count="1"><xf numFmtId="0"/></cellXfs></styleSheet>'),
      sheet: null, sheetPath: sheets[0].path, sheetName: sheets[0].name
    };
    var sx = text(book.sheetPath);
    if (!sx) throw fail('1枚目のシートが読めません。');
    book.sheet = new SheetModel(sx);
    book.merges = []; var mm = /<mergeCell\b[^>]*ref="([^"]+)"/g; var mg;
    while ((mg = mm.exec(sx))) book.merges.push(rangeOf(mg[1]));
    return book;
  }

  /** セルの値（読みやすい形）: 数・文字・null。式は { f, v } */
  function valueOf(book, cell) {
    if (!cell) return null;
    var v;
    if (cell.t === 's') v = cell.v === null ? null : book.sst[Number(cell.v)];
    else if (cell.t === 'inlineStr') { var t = ''; var re = /<t\b[^>]*>([\s\S]*?)<\/t>/g; var m; while ((m = re.exec(cell.is || ''))) t += unesc(m[1]); v = t; }
    else if (cell.t === 'str') v = cell.v;
    else if (cell.t === 'b') v = cell.v === '1';
    else if (cell.t === 'e') v = { error: cell.v };
    else v = (cell.v === null || cell.v === '') ? null : Number(cell.v);
    return v;
  }
  /** 表のように引く: grid.get(r, c) → { v, f, s, fmt }。場所の鍵は 行×20000＋列（Excel の列は 16384 まで。1000 だと人件費の広い表で行が重なる） */
  function gridOf(book) {
    var map = new Map(); var maxR = 0; var maxC = 0;
    book.sheet.rows.forEach(function (row) {
      row.cells.forEach(function (c) {
        map.set(row.r * 20000 + c.c, c);
        if (row.r > maxR) maxR = row.r; if (c.c > maxC) maxC = c.c;
      });
    });
    return {
      maxRow: maxR, maxCol: maxC,
      raw: function (r, c) { return map.get(r * 20000 + c) || null; },
      value: function (r, c) { return valueOf(book, map.get(r * 20000 + c)); },
      formula: function (r, c) { var x = map.get(r * 20000 + c); return x && x.f !== null ? x.f : null; },
      fmt: function (r, c) { var x = map.get(r * 20000 + c); return x ? book.styles.codeOf(x.s) : 'General'; },
      style: function (r, c) { var x = map.get(r * 20000 + c); return x ? x.s : undefined; }
    };
  }

  /** 共有の文字に足す（同じ字があれば使い回す）→ 番号 */
  function addSst(book, text) {
    var i = book.sst.indexOf(text);
    if (i >= 0) return i;
    book.sst.push(text); book.sstAdded = (book.sstAdded || []); book.sstAdded.push(text);
    return book.sst.length - 1;
  }
  function sstXmlOut(book) {
    if (!book.sstAdded || !book.sstAdded.length) return book.sstXml;
    var adds = book.sstAdded.map(function (t) { return '<si><t' + (/^\s|\s$/.test(t) ? ' xml:space="preserve"' : '') + '>' + esc(t).replace(/&quot;/g, '"') + '</t></si>'; }).join('');
    var x = book.sstXml;
    if (!x) return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="' + book.sst.length + '" uniqueCount="' + book.sst.length + '">' + adds + '</sst>';
    x = x.replace(/<\/sst>\s*$/, adds + '</sst>');
    x = x.replace(/uniqueCount="\d+"/, 'uniqueCount="' + book.sst.length + '"');
    x = x.replace(/(<sst\b[^>]*?)\scount="(\d+)"/, function (m, a, n) { return a + ' count="' + (Number(n) + book.sstAdded.length) + '"'; });
    return x;
  }

  /** 文字の一覧（xl/sharedStrings.xml）があるのに、本のつながり（rels）と型（[Content_Types].xml）に無ければ足す。
   *  Excel 以外で作った本（openpyxl など＝文字をその場で書き、一覧を持たない）に字を足したとき、無いと Excel が開けない。Excel で保存した本はどちらもある＝何も変えない */
  function ensureSstParts(files) {
    if (!files.has('xl/sharedStrings.xml')) return;
    var td = new TextDecoder('utf-8'), enc = new TextEncoder();
    var rp = 'xl/_rels/workbook.xml.rels';
    var rels = files.has(rp) ? td.decode(files.get(rp)) : null;
    if (rels !== null && !/<Relationship\b[^>]*\bType="[^"]*\/sharedStrings"/.test(rels)) {
      var mx = 0, re = /\bId="rId(\d+)"/g, m;
      while ((m = re.exec(rels))) mx = Math.max(mx, Number(m[1]));
      rels = rels.replace('</Relationships>', '<Relationship Id="rId' + (mx + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>');
      files.set(rp, enc.encode(rels));
    }
    var ct = files.has('[Content_Types].xml') ? td.decode(files.get('[Content_Types].xml')) : null;
    if (ct !== null && !/<Override\b[^>]*\bPartName="\/xl\/sharedStrings\.xml"/i.test(ct)) {
      files.set('[Content_Types].xml', enc.encode(ct.replace('</Types>', '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/></Types>')));
    }
  }

  /** 書き換えた本を xlsx の bytes にする */
  async function saveBook(book, opts) {
    opts = opts || {};
    var enc = new TextEncoder();
    var files = new Map(book.files);
    files.set(book.sheetPath, enc.encode(book.sheet.toXml()));
    files.set('xl/styles.xml', enc.encode(book.styles.toXml()));
    if (book.sstXml !== null || (book.sstAdded && book.sstAdded.length)) files.set('xl/sharedStrings.xml', enc.encode(sstXmlOut(book)));
    ensureSstParts(files);
    if (opts.dropCalcChain && files.has('xl/calcChain.xml')) {
      files.delete('xl/calcChain.xml');
      var td = new TextDecoder();
      var ct = td.decode(files.get('[Content_Types].xml')).replace(/<Override\b[^>]*PartName="\/xl\/calcChain\.xml"[^>]*\/>/, '');
      files.set('[Content_Types].xml', enc.encode(ct));
      var rel = td.decode(files.get('xl/_rels/workbook.xml.rels')).replace(/<Relationship\b[^>]*Target="calcChain\.xml"[^>]*\/>/, '');
      files.set('xl/_rels/workbook.xml.rels', enc.encode(rel));
    }
    if (opts.workbookXml) files.set('xl/workbook.xml', enc.encode(opts.workbookXml));
    if (opts.sheetXmlOverride) files.set(book.sheetPath, enc.encode(opts.sheetXmlOverride));
    var order = ['[Content_Types].xml', '_rels/.rels'];
    var names = Array.from(files.keys()).sort(function (a, b) { var ia = order.indexOf(a), ib = order.indexOf(b); if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); return 0; });
    return Zip.writeZip(names.map(function (n) { return { name: n, bytes: files.get(n) }; }), { compress: opts.compress !== false, when: opts.when });
  }

  /** 縮めずに作った xlsx を、保存するときに縮める（中身は同じ） */
  async function recompress(bytes) {
    var zip = Zip.openZip(bytes);
    var list = [];
    for (var i = 0; i < zip.names.length; i++) list.push({ name: zip.names[i], bytes: await zip.bytes(zip.names[i]) });
    return Zip.writeZip(list, { compress: true });
  }

  var api = { openBook: openBook, saveBook: saveBook, recompress: recompress, gridOf: gridOf, valueOf: valueOf, addSst: addSst, sstXmlOut: sstXmlOut, ensureSstParts: ensureSstParts, colIndex: colIndex, colName: colName, splitRef: splitRef, rangeOf: rangeOf, esc: esc, unesc: unesc, attrsOf: attrsOf, SheetModel: SheetModel, fail: fail };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.YakuinXlsx = api;
})(typeof window !== 'undefined' ? window : globalThis);
