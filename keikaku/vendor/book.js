// 検討表の本（xlsx）を、シートごとに開く・写す・消す・式の答えを入れる・保存する部品（外の部品なし）。
//   触らないシートは中身（XML）をそのまま残す（前の月の式の答えも残る）。
//   書く: シートの並び（workbook.xml）・つながり（rels）・型（[Content_Types].xml）・シート名の一覧（app.xml）・絞り込みの名前を、今のシートから作り直す。
//   式の計算の順の表（calcChain）は外す（式を値に替えたセルが残ると Excel が開けない）。開いたときに計算し直す印（fullCalcOnLoad）を付ける。
(function (root) {
  'use strict';
  var isNode = typeof module !== 'undefined' && module.exports;
  var Zip = isNode ? require('./zip.js') : root.YakuinZip;
  var X = isNode ? require('./xlsx.js') : root.YakuinXlsx;
  var F = isNode ? require('./formula.js') : root.YakuinFormula;

  var td = new TextDecoder('utf-8');
  var te = new TextEncoder();
  var WS_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet';
  var WS_CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml';
  var CM_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments';
  var VML_TYPE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing';
  var CM_CT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml';
  var VML_CT = 'application/vnd.openxmlformats-officedocument.vmlDrawing';
  var REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  var VT_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes';
  /** 根の要素（<name ...>）に xmlns:pfx が無ければ足す。Excel で保存した本は根にある＝何も変えない（openpyxl は r を <sheet> の中・vt は宣言なし） */
  function withRootNs(xml, name, pfx, ns) {
    return xml.replace(new RegExp('<' + name + '\\b[^>]*>'), function (tag) { return new RegExp('\\sxmlns:' + pfx + '=').test(tag) ? tag : '<' + name + ' xmlns:' + pfx + '="' + ns + '"' + tag.slice(name.length + 1); });
  }
  // シートの中で legacyDrawing より後ろに来る物（この前に入れる）
  var AFTER_LEGACY = ['legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst'];
  function fail(msg) { return X.fail(msg); }
  function parseRels(xml) { var out = [], re = /<Relationship\b([^>]*?)\/>/g, m; while (xml && (m = re.exec(xml))) out.push(X.attrsOf(m[1])); return out; }
  function relsXmlOf(list) { return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + list.map(function (r) { return '<Relationship Id="' + r.Id + '" Type="' + r.Type + '" Target="' + X.esc(r.Target) + '"' + (r.TargetMode ? ' TargetMode="' + r.TargetMode + '"' : '') + '/>'; }).join('') + '</Relationships>'; }
  /** シートの rels の Target（xl/worksheets/ から見た場所）→ 本の中の場所 */
  function resolveTarget(target) {
    if (target.charAt(0) === '/') return target.slice(1);
    var parts = ('xl/worksheets/' + target).split('/'), out = [];
    parts.forEach(function (p) { if (p === '..') out.pop(); else if (p !== '.') out.push(p); });
    return out.join('/');
  }
  /** コメント（メモ）の字: <t> を全部つなぐ */
  function commentText(inner) { var t = '', re = /<t\b[^>]*>([\s\S]*?)<\/t>/g, m; while ((m = re.exec(inner))) t += X.unesc(m[1]); return t; }
  /** コメントの吹き出し（VML）。Excel はこれが無いと印（赤い三角）も吹き出しも出さない。id はほかの吹き出しと重ねない（block ごとに 1024） */
  function vmlOf(notes, block) {
    var shapes = notes.map(function (n, k) {
      var rc = X.splitRef(n.ref), ci = rc.c - 1, ri = rc.r - 1;
      return '<v:shape id="_x0000_s' + (block * 1024 + 1 + k) + '" type="#_x0000_t202" style="position:absolute;margin-left:80pt;margin-top:2pt;width:220pt;height:48pt;z-index:' + (k + 1) + ';visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto">' +
        '<v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/>' +
        '<v:textbox style="mso-direction-alt:auto"><div style="text-align:left"></div></v:textbox>' +
        '<x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:Anchor>' + (ci + 1) + ', 15, ' + Math.max(0, ri - 1) + ', 2, ' + (ci + 5) + ', 15, ' + (ri + 3) + ', 2</x:Anchor><x:AutoFill>False</x:AutoFill><x:Row>' + ri + '</x:Row><x:Column>' + ci + '</x:Column></x:ClientData></v:shape>';
    });
    return '<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel">' +
      '<o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="' + block + '"/></o:shapelayout>' +
      '<v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>' +
      shapes.join('') + '</xml>';
  }
  function commentsXmlOf(notes, author) {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>' + X.esc(author || '') + '</author></authors><commentList>' +
      notes.map(function (n) { return '<comment ref="' + n.ref + '" authorId="0"><text><t xml:space="preserve">' + X.esc(n.text) + '</t></text></comment>'; }).join('') + '</commentList></comments>';
  }
  /** シートの XML の legacyDrawing を、rid に差し替える（rid が無ければ外す） */
  function withLegacy(xml, rid) {
    xml = xml.replace(/<legacyDrawing\b[^>]*\/>/g, '');
    if (!rid) return xml;
    if (!/<worksheet\b[^>]*\bxmlns:r=/.test(xml)) xml = xml.replace(/<worksheet\b/, '<worksheet xmlns:r="' + REL_NS + '"');
    var tag = '<legacyDrawing r:id="' + rid + '"/>', at = -1;
    AFTER_LEGACY.forEach(function (n) { var i = xml.search(new RegExp('<' + n + '\\b')); if (i >= 0 && (at < 0 || i < at)) at = i; });
    if (at < 0) at = xml.lastIndexOf('</worksheet>');
    return xml.slice(0, at) + tag + xml.slice(at);
  }

  /** 本を開く → { names(), has(name), model(name), clone(src, dst), remove(name), setActive(name), comments(name), setComments(name, list), compute(name), save() } */
  async function openWorkbook(bytes) {
    var book = await X.openBook(bytes); // 中身を全部解いて持つ
    var files = book.files;
    var text = function (n) { return files.has(n) ? td.decode(files.get(n)) : null; };
    var wbXml = text('xl/workbook.xml');
    var relsXml = text('xl/_rels/workbook.xml.rels') || '';
    var relMap = {}; var rr = /<Relationship\b([^>]*?)\/>/g; var mr;
    while ((mr = rr.exec(relsXml))) { var ra = X.attrsOf(mr[1]); relMap[ra.Id] = ra; }
    var sheets = []; var re = /<sheet\b([^>]*?)\/>/g; var m;
    while ((m = re.exec(wbXml))) {
      var a = X.attrsOf(m[1]);
      var t = ((relMap[a['r:id']] || {}).Target || '').replace(/^\//, '');
      sheets.push({ name: a.name, sheetId: Number(a.sheetId), rid: a['r:id'], state: a.state || 'visible', path: t.startsWith('xl/') ? t : 'xl/' + t, model: null, xml: null });
    }
    if (!sheets.length) throw fail('検討表にシートがありません。');
    var oldNames = sheets.map(function (s) { return s.name; });
    var bv = /<workbookView\b[^>]*\bactiveTab="(\d+)"/.exec(wbXml);
    var activeName = (sheets[bv ? Number(bv[1]) : 0] || sheets[0]).name;
    var removedPaths = [];

    function find(name) { for (var i = 0; i < sheets.length; i++) if (sheets[i].name === name) return sheets[i]; return null; }
    function need(name) { var s = find(name); if (!s) throw fail('検討表に「' + name + '」シートがありません。'); return s; }
    function sheetXml(s) { return s.model ? s.model.toXml() : (s.xml !== null ? s.xml : text(s.path)); }
    function model(name) {
      var s = need(name);
      if (!s.model) { s.model = new X.SheetModel(sheetXml(s)); s.xml = null; }
      return s.model;
    }
    function editHead(s, fn) { if (s.model) s.model.head = fn(s.model.head); else s.xml = fn(sheetXml(s)); }

    /** src を写して dst を後ろに足す（中身・書式・幅・固定・絞り込み・タブの色もそのまま） */
    function clone(src, dst) {
      if (find(dst)) throw fail('「' + dst + '」シートはもうあります。');
      var s = need(src);
      var xml = sheetXml(s)
        .replace(/(<worksheet\b[^>]*?)\s+xr:uid="[^"]*"/, '$1')     // 写しに同じ番号を持たせない
        .replace(/(<autoFilter\b[^>]*?)\s+xr:uid="[^"]*"/, '$1')
        .replace(/\s+tabSelected="1"/, '');
      var used = {};
      sheets.forEach(function (x) { used[x.path] = 1; });
      files.forEach(function (v, k) { used[k] = 1; });
      var n = 1; while (used['xl/worksheets/sheet' + n + '.xml']) n++;
      var maxId = Math.max.apply(null, sheets.map(function (x) { return x.sheetId; }));
      // つながり（rels）も写す。コメントとその吹き出しは写さない（同じ部品を2つのシートで持つと Excel が直しを求める・写した先のコメントは使う側が決め直す）
      var srcRels = parseRels(text(relsOf(s))), hasCm = srcRels.some(function (r) { return r.Type === CM_TYPE; });
      var keepRels = hasCm ? srcRels.filter(function (r) { return r.Type !== CM_TYPE && r.Type !== VML_TYPE; }) : srcRels;
      if (keepRels.length) files.set('xl/worksheets/_rels/sheet' + n + '.xml.rels', te.encode(relsXmlOf(keepRels)));
      if (hasCm) xml = withLegacy(xml, null);
      sheets.push({ name: dst, sheetId: maxId + 1, rid: nextRid(), state: 'visible', path: 'xl/worksheets/sheet' + n + '.xml', model: null, xml: xml });
    }
    function relsOf(s) { return 'xl/worksheets/_rels/' + s.path.split('/').pop() + '.rels'; }
    /** シートのコメント（メモ）→ Map（セルの場所 → 字） */
    function comments(name) {
      var s = need(name), out = new Map();
      if (s.notes) { s.notes.forEach(function (n) { out.set(n.ref, n.text); }); return out; }
      parseRels(text(relsOf(s))).forEach(function (r) {
        if (r.Type !== CM_TYPE) return;
        var xml = text(resolveTarget(r.Target)); if (!xml) return;
        var re = /<comment\b([^>]*)>([\s\S]*?)<\/comment>/g, m;
        while ((m = re.exec(xml))) { var a = X.attrsOf(m[1]); if (a.ref) out.set(a.ref, commentText(m[2])); }
      });
      return out;
    }
    /** シートのコメントを、この並びに替える（[{ ref: 'C198', text }]・空ならコメントを外す）。書くのは保存のとき。author は吹き出しの書き手の名前 */
    function setComments(name, list, author) {
      var s = need(name), rels = parseRels(text(relsOf(s)));
      // 吹き出し（VML）はコメントのほかに、ボタンなどの部品にも使う。コメント無しで VML を持つシートは作り直すと部品が壊れるので止める
      if (rels.some(function (r) { return r.Type === VML_TYPE; }) && !rels.some(function (r) { return r.Type === CM_TYPE; })) throw fail('「' + name + '」シートには、コメントでない図形（ボタンなど）があるため、コメントを付けられません。');
      s.notes = (list || []).filter(function (n) { return n && n.ref && n.text; }).map(function (n) { X.splitRef(n.ref); return { ref: n.ref, text: String(n.text) }; });
      s.noteAuthor = author || '';
    }
    function nextRid() {
      var ids = Object.keys(relMap).concat(sheets.map(function (x) { return x.rid; }));
      var mx = 0; ids.forEach(function (id) { var k = /^rId(\d+)$/.exec(id); if (k) mx = Math.max(mx, Number(k[1])); });
      return 'rId' + (mx + 1);
    }
    function remove(name) {
      var i = sheets.indexOf(need(name));
      removedPaths.push(sheets[i].path);
      sheets.splice(i, 1);
      if (activeName === name) activeName = sheets[0] ? sheets[0].name : null;
    }
    /** 開いたときに出すシート。ほかのシートの選び（tabSelected）は外す */
    function setActive(name) {
      need(name); activeName = name;
      sheets.forEach(function (s) {
        var want = s.name === name;
        var has = /<sheetView\b[^>]*\btabSelected="1"/.test(s.model ? s.model.head : sheetXml(s));
        if (has === want) return;
        editHead(s, function (x) { return want ? x.replace(/<sheetView\b/, '<sheetView tabSelected="1"') : x.replace(/\s+tabSelected="1"/, ''); });
      });
    }
    /** タブの色を外す（今の月だけに色を付けるため） */
    function clearTabColor(name) {
      editHead(need(name), function (x) { return x.replace(/<tabColor\b[^>]*\/>/, ''); });
    }

    /** 共有の式（t="shared"）を、セルごとの式に開く。値を書き込む前に開く（親の式のセルに値を書くと子が壊れるため） */
    function expandShared(name) {
      var md = model(name); var masters = {};
      var isShared = function (c) { return c.f !== null && c.fAttrs && /\bt="shared"/.test(c.fAttrs); };
      md.rows.forEach(function (row) {
        row.cells.forEach(function (c) {
          if (!isShared(c)) return;
          var si = (/\bsi="(\d+)"/.exec(c.fAttrs) || [])[1];
          if (c.f !== '' && /\bref="/.test(c.fAttrs)) masters[si] = { f: c.f, r: row.r, c: c.c };
        });
      });
      var n = 0;
      md.rows.forEach(function (row) {
        row.cells.forEach(function (c) {
          if (!isShared(c)) return;
          var si = (/\bsi="(\d+)"/.exec(c.fAttrs) || [])[1];
          var ms = masters[si];
          if (!ms) throw fail('「' + name + '」シートの式（' + c.ref + '）の元の式が見つかりません。');
          if (c.f === '') c.f = F.translate(ms.f, row.r - ms.r, c.c - ms.c);
          c.fAttrs = ''; c.dirty = true; row.dirty = true; n++;
        });
      });
      return n;
    }

    /** シートの式の答えをすべて計算して入れる。答え: 数・#DIV/0! など */
    function compute(name) {
      var md = model(name);
      var map = new Map();
      md.rows.forEach(function (row) { row.cells.forEach(function (c) { map.set(row.r * 100000 + c.c, c); }); });
      var memo = new Map(); var busy = new Set(); var count = 0, errors = 0;
      function get(r, c) {
        var key = r * 100000 + c; var cell = map.get(key);
        if (!cell) return null;
        if (cell.f === null) {
          var v = X.valueOf(book, cell);
          return (v && typeof v === 'object' && v.error) ? v.error : v;
        }
        if (memo.has(key)) return memo.get(key);
        if (busy.has(key)) throw fail('「' + name + '」シートの式（' + cell.ref + '）が自分を参照しています。');
        var tree;
        try { tree = F.xlParse(cell.f); } catch (e) { throw fail('「' + name + '」シートの式（' + cell.ref + ' =' + cell.f + '）は計算できない形です（' + e.message + '）。'); }
        busy.add(key);
        var out = F.evaluateExcel(cell.f, get, tree);
        busy.delete(key);
        memo.set(key, out);
        return out;
      }
      md.rows.forEach(function (row) {
        row.cells.forEach(function (c) {
          if (c.f === null) return;
          var v = get(row.r, c.c);
          if (typeof v === 'number') { c.t = undefined; c.v = String(v); }
          else if (typeof v === 'boolean') { c.t = 'b'; c.v = v ? '1' : '0'; }
          else if (F.isErr(v)) { c.t = 'e'; c.v = v; errors++; }
          else { c.t = 'str'; c.v = String(v); }
          c.dirty = true; row.dirty = true; count++;
        });
      });
      return { formulas: count, errors: errors };
    }

    /** 保存 → xlsx の bytes */
    async function save(opts) {
      opts = opts || {};
      var out = new Map(files);
      var dropped = []; // 使わなくなったコメントと吹き出しの部品（どのシートからも指されなければ消す）
      var noteParts = function (rp) { parseRels(out.has(rp) ? td.decode(out.get(rp)) : null).forEach(function (r) { if (r.Type === CM_TYPE || r.Type === VML_TYPE) dropped.push(resolveTarget(r.Target)); }); };
      removedPaths.forEach(function (p) {
        if (sheets.some(function (s) { return s.path === p; })) return;
        var rp = 'xl/worksheets/_rels/' + p.split('/').pop() + '.rels';
        noteParts(rp); out.delete(p); out.delete(rp);
      });
      // コメント（setComments で決めたシートだけ）: コメントの部品・吹き出し（VML）・シートの rels と legacyDrawing を作り直す
      var newParts = [], block = 0;
      sheets.forEach(function (s) { if (s.notes) noteParts(relsOf(s)); });
      out.forEach(function (v, k) { if (!/\.vml$/i.test(k)) return; var d = /<o:idmap\b[^>]*\bdata="([^"]*)"/.exec(td.decode(v)); if (d) d[1].split(',').forEach(function (x) { block = Math.max(block, Number(x) || 0); }); });
      sheets.forEach(function (s) {
        var xml = (s.model || s.xml !== null || s.notes) ? sheetXml(s) : null;
        if (s.notes) {
          var rp = relsOf(s), rels = parseRels(out.has(rp) ? td.decode(out.get(rp)) : null).filter(function (r) { return r.Type !== CM_TYPE && r.Type !== VML_TYPE; });
          var rid = null;
          if (s.notes.length) {
            var k = 1; while (out.has('xl/comments' + k + '.xml') || out.has('xl/drawings/vmlDrawing' + k + '.vml')) k++;
            var used = {}; rels.forEach(function (r) { used[r.Id] = 1; });
            var nid = function () { var i = 1; while (used['rId' + i]) i++; used['rId' + i] = 1; return 'rId' + i; };
            var cid = nid(); rid = nid(); block++;
            rels.push({ Id: cid, Type: CM_TYPE, Target: '../comments' + k + '.xml' });
            rels.push({ Id: rid, Type: VML_TYPE, Target: '../drawings/vmlDrawing' + k + '.vml' });
            out.set('xl/comments' + k + '.xml', te.encode(commentsXmlOf(s.notes, s.noteAuthor)));
            out.set('xl/drawings/vmlDrawing' + k + '.vml', te.encode(vmlOf(s.notes, block)));
            newParts.push('/xl/comments' + k + '.xml');
          }
          if (rels.length) out.set(rp, te.encode(relsXmlOf(rels))); else out.delete(rp);
          xml = withLegacy(xml, rid);
        }
        if (xml !== null) out.set(s.path, te.encode(xml));
      });
      var still = new Set();
      sheets.forEach(function (s) { var rp = relsOf(s); parseRels(out.has(rp) ? td.decode(out.get(rp)) : null).forEach(function (r) { still.add(resolveTarget(r.Target)); }); });
      var gone = dropped.filter(function (p, i) { return dropped.indexOf(p) === i && !still.has(p) && out.has(p); });
      gone.forEach(function (p) { out.delete(p); });
      // workbook.xml: シートの並び・絞り込みの名前・開くシート・計算の印
      var activeIdx = Math.max(0, sheets.findIndex(function (s) { return s.name === activeName; }));
      var sheetsXml = '<sheets>' + sheets.map(function (s) {
        return '<sheet name="' + X.esc(s.name) + '" sheetId="' + s.sheetId + '"' + (s.state !== 'visible' ? ' state="' + s.state + '"' : '') + ' r:id="' + s.rid + '"/>';
      }).join('') + '</sheets>';
      var w = wbXml.replace(/<sheets>[\s\S]*?<\/sheets>/, sheetsXml);
      var keep = [];
      var dn = /<definedNames>([\s\S]*?)<\/definedNames>/.exec(wbXml);
      if (dn) {
        var red = /<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g; var md2;
        while ((md2 = red.exec(dn[1]))) {
          var da = X.attrsOf(md2[1]);
          if (da.name === '_xlnm._FilterDatabase') continue; // 下で作り直す
          if (da.localSheetId !== undefined) {
            var nm = oldNames[Number(da.localSheetId)];
            var ni = sheets.findIndex(function (s) { return s.name === nm; });
            if (ni < 0) continue;
            keep.push(md2[0].replace(/localSheetId="\d+"/, 'localSheetId="' + ni + '"'));
          } else keep.push(md2[0]);
        }
      }
      var fdb = [];
      sheets.forEach(function (s, i) {
        var af = /<autoFilter\b[^>]*\bref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/.exec(sheetXml(s));
        if (af) fdb.push('<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + X.esc(s.name).replace(/'/g, "''") + '\'!$' + af[1] + '$' + af[2] + ':$' + af[3] + '$' + af[4] + '</definedName>');
      });
      var dnList = fdb.concat(keep);
      var dnXml = dnList.length ? '<definedNames>' + dnList.join('') + '</definedNames>' : '';
      if (dn) w = w.replace(/<definedNames>[\s\S]*?<\/definedNames>/, dnXml);
      else if (dnXml) w = w.replace('</sheets>', '</sheets>' + dnXml);
      w = w.replace(/(<workbookView\b[^>]*?)\s+activeTab="\d+"/, '$1').replace(/(<workbookView\b[^>]*?)\s+firstSheet="\d+"/, '$1');
      w = w.replace(/<workbookView\b/, '<workbookView firstSheet="' + Math.max(0, activeIdx - 6) + '" activeTab="' + activeIdx + '"');
      if (opts.fullCalcOnLoad !== false) {
        if (/<calcPr\b/.test(w)) w = w.replace(/<calcPr\b([^>]*?)\s*(\/?)>/, function (all, at, sl) { return '<calcPr' + at.replace(/\s+fullCalcOnLoad="[^"]*"/, '') + ' fullCalcOnLoad="1"' + (sl ? '/' : '') + '>'; });
        else w = w.replace('</workbook>', '<calcPr fullCalcOnLoad="1"/></workbook>');
      }
      w = withRootNs(w, 'workbook', 'r', REL_NS); // 作り直した <sheet> は r:id を使う
      out.set('xl/workbook.xml', te.encode(w));
      // rels: シートを今の並びで・計算の順の表を外す
      var relsOut = Object.keys(relMap).filter(function (id) {
        var r = relMap[id];
        return r.Type !== WS_TYPE && !/calcChain/.test(r.Type || '');
      }).map(function (id) { var r = relMap[id]; return '<Relationship Id="' + id + '" Type="' + r.Type + '" Target="' + X.esc(r.Target) + '"/>'; });
      sheets.forEach(function (s) { relsOut.push('<Relationship Id="' + s.rid + '" Type="' + WS_TYPE + '" Target="' + s.path.replace(/^xl\//, '') + '"/>'); });
      out.set('xl/_rels/workbook.xml.rels', te.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' + relsOut.join('') + '</Relationships>'));
      out.delete('xl/calcChain.xml');
      // [Content_Types].xml
      var ct = text('[Content_Types].xml')
        .replace(/<Override\b[^>]*PartName="\/xl\/calcChain\.xml"[^>]*\/>/, '')
        .replace(/<Override\b[^>]*PartName="\/xl\/worksheets\/sheet\d+\.xml"[^>]*\/>/g, '');
      ct = ct.replace('</Types>', sheets.map(function (s) { return '<Override PartName="/' + s.path + '" ContentType="' + WS_CT + '"/>'; }).join('') + '</Types>');
      gone.forEach(function (p) { ct = ct.replace(new RegExp('<Override\\b[^>]*PartName="/' + p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"[^>]*/>', 'g'), ''); });
      if (newParts.length) {
        if (!/<Default\b[^>]*\bExtension="vml"/i.test(ct)) ct = ct.replace(/(<Types\b[^>]*>)/, '$1<Default Extension="vml" ContentType="' + VML_CT + '"/>');
        ct = ct.replace('</Types>', newParts.map(function (p) { return '<Override PartName="' + p + '" ContentType="' + CM_CT + '"/>'; }).join('') + '</Types>');
      }
      out.set('[Content_Types].xml', te.encode(ct));
      // app.xml: シート名の一覧
      var app = text('docProps/app.xml');
      if (app) {
        var hp = '<HeadingPairs><vt:vector size="2" baseType="variant"><vt:variant><vt:lpstr>ワークシート</vt:lpstr></vt:variant><vt:variant><vt:i4>' + sheets.length + '</vt:i4></vt:variant></vt:vector></HeadingPairs>';
        var tp = '<TitlesOfParts><vt:vector size="' + sheets.length + '" baseType="lpstr">' + sheets.map(function (s) { return '<vt:lpstr>' + X.esc(s.name) + '</vt:lpstr>'; }).join('') + '</vt:vector></TitlesOfParts>';
        app = app.replace(/<HeadingPairs>[\s\S]*?<\/HeadingPairs>/, '').replace(/<TitlesOfParts>[\s\S]*?<\/TitlesOfParts>/, '');
        app = app.replace(/<Properties\b([^>]*?)\s*\/>/, '<Properties$1></Properties>'); // 中身の無い根（<Properties/>）にも一覧を入れる
        app = /<\/ScaleCrop>/.test(app) ? app.replace('</ScaleCrop>', '</ScaleCrop>' + hp + tp) : app.replace('</Properties>', hp + tp + '</Properties>');
        app = withRootNs(app, 'Properties', 'vt', VT_NS); // 足した一覧は vt: を使う
        out.set('docProps/app.xml', te.encode(app));
      }
      if (book.sstXml !== null || (book.sstAdded && book.sstAdded.length)) out.set('xl/sharedStrings.xml', te.encode(X.sstXmlOut(book)));
      X.ensureSstParts(out); // 文字の一覧を新しく作ったら、rels と型にも足す
      out.set('xl/styles.xml', te.encode(book.styles.toXml()));
      var order = ['[Content_Types].xml', '_rels/.rels'];
      var names = Array.from(out.keys()).sort(function (a, b) { var ia = order.indexOf(a), ib = order.indexOf(b); if (ia >= 0 || ib >= 0) return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); return 0; });
      return Zip.writeZip(names.map(function (n) { return { name: n, bytes: out.get(n) }; }), { compress: opts.compress !== false, when: opts.when });
    }

    return {
      book: book,
      names: function () { return sheets.map(function (s) { return s.name; }); },
      has: function (name) { return !!find(name); },
      model: model, clone: clone, remove: remove, setActive: setActive, clearTabColor: clearTabColor, comments: comments, setComments: setComments,
      expandShared: expandShared, compute: compute, save: save,
      addString: function (t) { return X.addSst(book, t); },
      valueOf: function (cell) { return X.valueOf(book, cell); }
    };
  }

  var api = { openWorkbook: openWorkbook };
  if (isNode) module.exports = api; else root.BumonBook = api;
})(typeof window !== 'undefined' ? window : globalThis);
