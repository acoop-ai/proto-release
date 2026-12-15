// zip を読む・書く部品（外の部品なし）。xlsx は zip。
//   読む: 縮めていない（stored）と縮めた（deflate）の両方。deflate は、ブラウザと Node にある DecompressionStream('deflate-raw') で解く。
//   書く: CompressionStream('deflate-raw') があれば縮める。無ければ縮めずに書く（Excel はどちらも開ける）。
//   CRC32 は自前。名前は UTF-8 の印（bit 11）を立てて書く。
(function (root) {
  'use strict';
  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c >>> 0; }
    return t;
  })();
  function crc32(bytes) {
    var c = 0xFFFFFFFF;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  var enc = new TextEncoder();
  var dec = new TextDecoder('utf-8');

  function fail(msg) { var e = new Error(msg); e.userMessage = msg; return e; }

  async function streamAll(stream, data) {
    var writer = stream.writable.getWriter();
    writer.write(data); writer.close();
    var reader = stream.readable.getReader();
    var parts = []; var total = 0;
    for (;;) { var r = await reader.read(); if (r.done) break; parts.push(r.value); total += r.value.length; }
    var out = new Uint8Array(total); var p = 0;
    parts.forEach(function (x) { out.set(x, p); p += x.length; });
    return out;
  }
  async function inflateRaw(data) {
    if (typeof DecompressionStream === 'undefined') throw fail('このブラウザでは Excel のファイルを開けません（圧縮を解く仕組みがありません）。Edge か Chrome の新しい版で開いてください。');
    return streamAll(new DecompressionStream('deflate-raw'), data);
  }
  async function deflateRaw(data) {
    if (typeof CompressionStream === 'undefined') return null;
    try { return await streamAll(new CompressionStream('deflate-raw'), data); } catch (e) { return null; }
  }

  function u16(b, p) { return b[p] | (b[p + 1] << 8); }
  function u32(b, p) { return (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0; }

  /** zip を開く。{ names: [...], has(name), bytes(name) → Promise<Uint8Array>, text(name) → Promise<string> } */
  function openZip(u8) {
    if (!(u8 instanceof Uint8Array)) u8 = new Uint8Array(u8);
    var eocd = -1;
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) { if (u32(u8, i) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) throw fail('Excel のファイル（xlsx）として読めませんでした。ファイルが壊れているか、別の形式です。');
    var count = u16(u8, eocd + 10);
    var cdOff = u32(u8, eocd + 16);
    var entries = new Map();
    var p = cdOff;
    for (var n = 0; n < count; n++) {
      if (u32(u8, p) !== 0x02014b50) throw fail('Excel のファイルの中身の目次が読めませんでした（壊れている見込み）。');
      var method = u16(u8, p + 10);
      var csize = u32(u8, p + 20);
      var usize = u32(u8, p + 24);
      var nlen = u16(u8, p + 28), xlen = u16(u8, p + 30), clen = u16(u8, p + 32);
      var lho = u32(u8, p + 42);
      var name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      if (name.endsWith('/')) continue; // フォルダの見出し
      var lnlen = u16(u8, lho + 26), lxlen = u16(u8, lho + 28);
      var start = lho + 30 + lnlen + lxlen;
      entries.set(name, { method: method, data: u8.subarray(start, start + csize), size: usize });
    }
    async function bytes(name) {
      var e = entries.get(name);
      if (!e) throw fail('Excel のファイルの中に「' + name + '」がありません。');
      if (e.method === 0) return e.data;
      if (e.method === 8) return inflateRaw(e.data);
      throw fail('Excel のファイルの縮め方（' + e.method + '）に対応していません。');
    }
    return {
      names: Array.from(entries.keys()),
      has: function (name) { return entries.has(name); },
      bytes: bytes,
      text: async function (name) { return dec.decode(await bytes(name)); }
    };
  }

  function dosTime(d) {
    return { time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
      date: ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate() };
  }

  /** files: [{ name, bytes | text }] → Promise<Uint8Array>。compress=true なら縮める（できる所だけ） */
  async function writeZip(files, opts) {
    opts = opts || {};
    var when = dosTime(opts.when || new Date());
    var locals = []; var centrals = []; var offset = 0;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      var name = enc.encode(f.name);
      var data = f.bytes ? f.bytes : enc.encode(f.text || '');
      var crc = crc32(data);
      var method = 0; var body = data;
      if (opts.compress && data.length > 256) {
        var z = await deflateRaw(data);
        if (z && z.length < data.length) { method = 8; body = z; }
      }
      var lh = new Uint8Array(30 + name.length); var lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true); lv.setUint16(8, method, true);
      lv.setUint16(10, when.time, true); lv.setUint16(12, when.date, true); lv.setUint32(14, crc, true);
      lv.setUint32(18, body.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true); lv.setUint16(28, 0, true);
      lh.set(name, 30);
      var ch = new Uint8Array(46 + name.length); var cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true); cv.setUint16(8, 0x0800, true); cv.setUint16(10, method, true);
      cv.setUint16(12, when.time, true); cv.setUint16(14, when.date, true); cv.setUint32(16, crc, true);
      cv.setUint32(20, body.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, name.length, true);
      cv.setUint32(42, offset, true);
      ch.set(name, 46);
      locals.push(lh, body); centrals.push(ch);
      offset += lh.length + body.length;
    }
    var cdSize = centrals.reduce(function (s, x) { return s + x.length; }, 0);
    var end = new Uint8Array(22); var ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
    ev.setUint32(12, cdSize, true); ev.setUint32(16, offset, true);
    var all = locals.concat(centrals, [end]);
    var total = all.reduce(function (s, x) { return s + x.length; }, 0);
    var out = new Uint8Array(total); var q = 0;
    all.forEach(function (x) { out.set(x, q); q += x.length; });
    return out;
  }

  var api = { openZip: openZip, writeZip: writeZip, crc32: crc32, inflateRaw: inflateRaw };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.YakuinZip = api;
})(typeof window !== 'undefined' ? window : globalThis);
