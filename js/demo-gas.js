/* =====================================================================
   CafeFlow DEMO — "Google Apps Script" tiruan yang berjalan di browser.
   Menjalankan Kode.gs yang SAMA dengan web asli (lihat demo-kode.js),
   tetapi Sheets/Drive/Properties disimpan di localStorage browser ini.
   Tidak ada koneksi ke Google, Midtrans, atau server mana pun.
   ===================================================================== */
(function (root) {
  'use strict';
  const RealDate = Date;
  const enc = new TextEncoder(), dec = new TextDecoder();

  // ---------- byte & base64 ----------
  const toU8 = v => Array.isArray(v) ? Uint8Array.from(v, b => b & 0xff) : v instanceof Uint8Array ? v : enc.encode(String(v));
  const signed = u8 => Array.from(u8, b => (b > 127 ? b - 256 : b));
  function b64e(u8) { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }
  function b64d(s) { s = String(s).replace(/[^A-Za-z0-9+/=]/g, ''); while (s.length % 4) s += '='; const bin = atob(s), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
  const rand = n => { const u = new Uint8Array(n); crypto.getRandomValues(u); return u; };
  const hex = u8 => Array.from(u8, b => b.toString(16).padStart(2, '0')).join('');
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : (h => h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32))(hex(rand(16))));

  // ---------- SHA-256 & HMAC-SHA256 (sinkron, seperti Utilities di GAS) ----------
  const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  const W64 = new Uint32Array(64);
  function sha256(m) {
    const l = m.length, n = ((l + 9 + 63) >> 6) << 6, p = new Uint8Array(n);
    p.set(m); p[l] = 0x80;
    const dv = new DataView(p.buffer), bits = l * 8;
    dv.setUint32(n - 4, bits >>> 0); dv.setUint32(n - 8, Math.floor(bits / 4294967296));
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a, h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const r = (x, k) => (x >>> k) | (x << (32 - k));
    for (let o = 0; o < n; o += 64) {
      for (let i = 0; i < 16; i++) W64[i] = dv.getUint32(o + i * 4);
      for (let i = 16; i < 64; i++) { const a = W64[i - 15], b = W64[i - 2]; W64[i] = (W64[i - 16] + (r(a, 7) ^ r(a, 18) ^ (a >>> 3)) + W64[i - 7] + (r(b, 17) ^ r(b, 19) ^ (b >>> 10))) >>> 0; }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W64[i]) >>> 0;
        const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0; h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    const out = new Uint8Array(32), ov = new DataView(out.buffer);
    [h0, h1, h2, h3, h4, h5, h6, h7].forEach((v, i) => ov.setUint32(i * 4, v));
    return out;
  }
  function hmac256(key, msg) {
    if (key.length > 64) key = sha256(key);
    const k = new Uint8Array(64); k.set(key);
    const ip = new Uint8Array(64 + msg.length), op = new Uint8Array(96);
    for (let i = 0; i < 64; i++) { ip[i] = k[i] ^ 0x36; op[i] = k[i] ^ 0x5c; }
    ip.set(msg, 64); op.set(sha256(ip), 64);
    return sha256(op);
  }

  // ---------- format tanggal WIB (Indonesia tanpa jam musim panas) ----------
  const TZ_OFF = 7 * 3600e3, BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const pad = (n, w) => String(n).padStart(w, '0');
  function formatDate(d, tz, p) {
    const t = new RealDate(d.getTime() + TZ_OFF);
    const map = { yyyy: t.getUTCFullYear(), yy: pad(t.getUTCFullYear() % 100, 2), MMM: BULAN[t.getUTCMonth()], MM: pad(t.getUTCMonth() + 1, 2), M: t.getUTCMonth() + 1, dd: pad(t.getUTCDate(), 2), d: t.getUTCDate(), HH: pad(t.getUTCHours(), 2), H: t.getUTCHours(), mm: pad(t.getUTCMinutes(), 2), ss: pad(t.getUTCSeconds(), 2) };
    return p.replace(/yyyy|yy|MMM|MM|M|dd|d|HH|H|mm|ss/g, m => map[m]);
  }

  // ---------- simpan/muat: Date disimpan sebagai {"$d": ms} ----------
  const replacer = function (k, v) { const raw = this[k]; return raw instanceof RealDate ? { $d: raw.getTime() } : v; };
  const reviver = (k, v) => (v && typeof v === 'object' && !Array.isArray(v) && typeof v.$d === 'number' && Object.keys(v).length === 1 ? new RealDate(v.$d) : v);

  function create(opt) {
    opt = opt || {};
    const KEY = opt.key || 'cfdemo';
    const R = { clockOffset: 0, logs: [], storageOk: true, fileStoreOk: true };
    let S = null, rev = null, dirty = false, batching = false, lockHeld = false;
    const bytesMem = new Map(), blobUrls = new Map();
    const now = () => RealDate.now() + R.clockOffset;
    const blank = () => ({ spreadsheets: {}, folders: {}, files: {}, props: {}, triggers: [], mt: {}, mails: [] });
    const touch = () => { dirty = true; };
    const ls = {
      get: k => { try { return localStorage.getItem(KEY + k); } catch (e) { return null; } },
      set: (k, v) => { try { localStorage.setItem(KEY + k, v); return true; } catch (e) { return false; } },
      del: k => { try { localStorage.removeItem(KEY + k); } catch (e) { } }
    };
    function load() {
      const r = ls.get('_rev');
      if (S && r === rev) return;
      const t = ls.get('_db');
      try { S = t ? JSON.parse(t, reviver) : (S || blank()); } catch (e) { S = S || blank(); }
      rev = r;
    }
    function save() {
      if (batching) return;
      const r = RealDate.now().toString(36) + Math.random().toString(36).slice(2, 6);
      R.storageOk = ls.set('_db', JSON.stringify(S, replacer)) && ls.set('_rev', r);
      rev = r;
    }

    // ---------- Spreadsheet (meniru konversi nilai & batas ukuran Sheets) ----------
    function isTextFmt(st, c, r) { const f = st.fmt[c]; return !!f && f.f === '@' && r <= f.to; }
    function conv(st, c, v, r) {
      if (v === undefined || v === null) return '';
      if (v instanceof RealDate) return new RealDate(v.getTime());
      if (typeof v === 'number' || typeof v === 'boolean') return v;
      const s = String(v);
      if (s[0] === "'") return s.slice(1);
      if (isTextFmt(st, c, r)) return s;
      if (/^-?\d+(\.\d+)?$/.test(s) && s.length < 16) return Number(s);
      return s;
    }
    function Sheet(st) { this.st = st; }
    const SP = Sheet.prototype;
    SP.getName = function () { return this.st.name; };
    SP.getLastRow = function () { const d = this.st.data; for (let r = d.length - 1; r >= 0; r--) if ((d[r] || []).some(v => v !== '' && v !== null && v !== undefined)) return r + 1; return 0; };
    SP.getLastColumn = function () { let m = 0; this.st.data.forEach(r => { for (let c = (r || []).length - 1; c >= 0; c--) if (r[c] !== '' && r[c] !== undefined && r[c] !== null) { m = Math.max(m, c + 1); break; } }); return m; };
    SP.getMaxRows = function () { return this.st.maxRows; };
    SP.getMaxColumns = function () { return this.st.maxCols; };
    SP.getRange = function (r, c, nr, nc) { nr = nr || 1; nc = nc || 1; if (r < 1 || c < 1 || r + nr - 1 > this.st.maxRows || c + nc - 1 > this.st.maxCols) throw new Error('The coordinates of the range are outside the dimensions of the sheet.'); return new Range(this.st, r, c, nr, nc); };
    SP.insertRowsAfter = function (after, n) { const d = this.st.data; while (d.length < after) d.push([]); const e = []; for (let i = 0; i < n; i++) e.push([]); d.splice(after, 0, ...e); this.st.maxRows += n; Object.keys(this.st.fmt).forEach(k => { if (after < this.st.fmt[k].to) this.st.fmt[k].to += n; }); touch(); return this; };
    SP.insertColumnsAfter = function (after, n) { this.st.maxCols += n; touch(); return this; };
    SP.deleteRows = function (start, n) { if (this.st.maxRows - n <= this.st.frozen) throw new Error('Sorry, it is not possible to delete all non-frozen rows.'); this.st.data.splice(start - 1, n); this.st.maxRows -= n; Object.keys(this.st.fmt).forEach(k => { const f = this.st.fmt[k]; if (start <= f.to) f.to = Math.max(start - 1, f.to - n); }); touch(); return this; };
    SP.getDataRange = function () { return new Range(this.st, 1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); };
    SP.appendRow = function (arr) { const r = this.getLastRow() + 1; if (r > this.st.maxRows) this.st.maxRows = r; if (arr.length > this.st.maxCols) this.st.maxCols = arr.length; this.getRange(r, 1, 1, arr.length).setValues([arr]); return this; };
    SP.setFrozenRows = function (n) { this.st.frozen = n || 0; touch(); return this; };
    SP.autoResizeColumns = function () { return this; };
    function Range(st, r, c, nr, nc) { this.st = st; this.r = r; this.c = c; this.nr = nr; this.nc = nc; }
    const RP = Range.prototype;
    RP.getValues = function () {
      const out = [];
      for (let i = 0; i < this.nr; i++) { const row = this.st.data[this.r - 1 + i] || [], o = []; for (let j = 0; j < this.nc; j++) { const v = row[this.c - 1 + j]; o.push(v === undefined || v === null ? '' : v instanceof RealDate ? new RealDate(v.getTime()) : v); } out.push(o); }
      return out;
    };
    RP.getValue = function () { return this.getValues()[0][0]; };
    RP.setValues = function (vals) {
      if (vals.length !== this.nr || vals.some(r => r.length !== this.nc)) throw new Error('Jumlah baris/kolom data tidak cocok dengan rentang.');
      for (let i = 0; i < this.nr; i++) { const ri = this.r - 1 + i; while (this.st.data.length <= ri) this.st.data.push([]); const row = this.st.data[ri]; for (let j = 0; j < this.nc; j++) row[this.c - 1 + j] = conv(this.st, this.c - 1 + j, vals[i][j], ri + 1); }
      touch(); return this;
    };
    RP.setValue = function (v) { return this.setValues([[v]]); };
    RP.clearContent = function () { for (let i = 0; i < this.nr; i++) { const row = this.st.data[this.r - 1 + i]; if (row) for (let j = 0; j < this.nc; j++) row[this.c - 1 + j] = ''; } touch(); return this; };
    RP.setNumberFormat = function (f) { for (let j = 0; j < this.nc; j++) { const k = this.c - 1 + j, o = this.st.fmt[k]; this.st.fmt[k] = { f: f, to: Math.max(o && o.f === f ? o.to : 0, this.r + this.nr - 1) }; } touch(); return this; };
    ['setFontWeight', 'setBackground', 'setFontColor', 'setHorizontalAlignment', 'setWrap'].forEach(m => { RP[m] = function () { return this; }; });
    const newSheetState = n => ({ name: n, data: [], fmt: {}, maxRows: 1000, maxCols: 26, frozen: 0 });
    function SS(id) { this.id = id; this.st = S.spreadsheets[id]; }
    const SSP = SS.prototype;
    SSP.getId = function () { return this.id; };
    SSP.getName = function () { return this.st.name; };
    SSP.getUrl = function () { return 'https://docs.google.com/spreadsheets/d/' + this.id; };
    SSP.getSheetByName = function (n) { const s = this.st.sheets.filter(x => x.name === n)[0]; return s ? new Sheet(s) : null; };
    SSP.getSheets = function () { return this.st.sheets.map(s => new Sheet(s)); };
    SSP.getActiveSheet = function () { return new Sheet(this.st.sheets[0]); };
    SSP.insertSheet = function (n) { const s = newSheetState(n); this.st.sheets.push(s); touch(); return new Sheet(s); };
    SSP.deleteSheet = function (sh) { this.st.sheets = this.st.sheets.filter(x => x.name !== sh.getName()); touch(); };
    SSP.setSpreadsheetTimeZone = function (tz) { this.st.tz = tz; touch(); };
    const newId = p => p + hex(rand(10));
    const SpreadsheetApp = {
      openById(id) { if (!S.spreadsheets[id]) throw new Error('Spreadsheet tidak ditemukan.'); return new SS(id); },
      create(name) { const id = newId('ss'); S.spreadsheets[id] = { name: name, tz: 'UTC', sheets: [newSheetState('Sheet1')] }; S.files[id] = { name: name, created: new RealDate(now()), type: 'application/vnd.google-apps.spreadsheet' }; touch(); return new SS(id); }
    };

    // ---------- Drive: berkas unggahan disimpan di localStorage ----------
    function putBytes(id, u8) { bytesMem.set(id, u8); if (!ls.set('_f_' + id, b64e(u8))) R.fileStoreOk = false; }
    function getBytes(id) { if (bytesMem.has(id)) return bytesMem.get(id); const t = ls.get('_f_' + id); if (!t) return null; const u = b64d(t); bytesMem.set(id, u); return u; }
    function File(id) { this.id = id; this.f = S.files[id]; }
    const FP = File.prototype;
    FP.getId = function () { return this.id; };
    FP.getName = function () { return this.f.name; };
    FP.getUrl = function () { return 'https://drive.google.com/file/d/' + this.id; };
    FP.getBlob = function () { return new Blob(getBytes(this.id) || new Uint8Array(0), this.f.type || 'application/octet-stream', this.f.name); };
    FP.getMimeType = function () { return this.f.type; };
    FP.moveTo = function (folder) { this.f.parent = folder.id; touch(); return this; };
    FP.setTrashed = function (t) { this.f.trashed = !!t; touch(); return this; };
    FP.isTrashed = function () { return !!this.f.trashed; };
    FP.getDateCreated = function () { return this.f.created; };
    FP.setSharing = function () { this.f.shared = true; touch(); return this; };
    FP.getParents = function () { const ps = this.f.parent && S.folders[this.f.parent] ? [new Folder(this.f.parent)] : []; let i = 0; return { hasNext: () => i < ps.length, next: () => ps[i++] }; };
    FP.makeCopy = function (n, folder) { const id = newId('f'); S.files[id] = { name: n, parent: folder ? folder.id : '', created: new RealDate(now()), type: this.f.type }; touch(); return new File(id); };
    function Folder(id) { this.id = id; this.f = S.folders[id]; }
    const DP = Folder.prototype;
    DP.getId = function () { return this.id; };
    DP.getName = function () { return this.f.name; };
    DP.getUrl = function () { return 'https://drive.google.com/drive/folders/' + this.id; };
    DP.createFolder = function (n) { return mkFolder(n, this.id); };
    DP.createFile = function (blob) { const id = newId('fl'); S.files[id] = { name: blob.getName(), type: blob.getContentType(), parent: this.id, created: new RealDate(now()) }; putBytes(id, blob.bytes); touch(); return new File(id); };
    DP.getFiles = function () { const ids = Object.keys(S.files).filter(k => S.files[k].parent === this.id && !S.files[k].trashed); let i = 0; return { hasNext: () => i < ids.length, next: () => new File(ids[i++]) }; };
    function mkFolder(name, parent) { const id = newId('fd'); S.folders[id] = { name: name, parent: parent || '' }; touch(); return new Folder(id); }
    const DriveApp = {
      createFolder: n => mkFolder(n),
      getFolderById(id) { if (!S.folders[id]) throw new Error('Folder tidak ditemukan.'); return new Folder(id); },
      getFileById(id) { if (!S.files[id]) throw new Error('File tidak ditemukan.'); return new File(id); },
      Access: { ANYONE_WITH_LINK: 'ANYONE_WITH_LINK', PRIVATE: 'PRIVATE' }, Permission: { VIEW: 'VIEW', NONE: 'NONE' }
    };

    // ---------- Blob & Utilities ----------
    function Blob(bytes, type, name) { this.bytes = toU8(bytes); this.type = type; this.name = name; }
    const BP = Blob.prototype;
    BP.getBytes = function () { return signed(this.bytes); };
    BP.getDataAsString = function () { return dec.decode(this.bytes); };
    BP.getContentType = function () { return this.type; };
    BP.getName = function () { return this.name; };
    BP.setName = function (n) { this.name = n; return this; };
    BP.setContentType = function (t) { this.type = t; return this; };
    // "PDF" di demo = HTML bertanda; halaman demo membukanya sebagai halaman cetak
    BP.getAs = function (t) { return new Blob(enc.encode('<!--CFDEMO-PDF-->' + this.getDataAsString()), t, String(this.name || 'dokumen').replace(/\.\w+$/, '') + '.pdf'); };
    const Utilities = {
      DigestAlgorithm: { SHA_256: 'sha256', SHA_512: 'sha512', MD5: 'md5' }, Charset: { UTF_8: 'utf8' },
      computeDigest(alg, v) { if (alg !== 'sha256') throw new Error('Algoritma ' + alg + ' tidak tersedia di mode demo.'); return signed(sha256(toU8(v))); },
      computeHmacSha256Signature: (v, k) => signed(hmac256(toU8(k), toU8(v))),
      base64Encode: v => b64e(toU8(v)),
      base64EncodeWebSafe: v => b64e(toU8(v)).replace(/\+/g, '-').replace(/\//g, '_'),
      base64Decode: s => signed(b64d(s)),
      base64DecodeWebSafe: s => signed(b64d(String(s).replace(/-/g, '+').replace(/_/g, '/'))),
      getUuid: uuid,
      formatDate: formatDate,
      newBlob: (data, type, name) => new Blob(data, type || 'text/plain', name || 'blob'),
      sleep: () => { }
    };

    // ---------- Cache ----------
    // Cache hasil hitungan selalu "dingin" per eksekusi (data selalu dibaca dari Sheets tiruan).
    // Kunci yang menyimpan KEADAAN (panggilan bantuan, nomor dipanggil, logout) disimpan permanen dengan masa berlaku.
    const DURABLE = /^(bantuan|panggil_last|rvt_|rev_|bt_|idem_|darurat_)/;
    function newCache() {
      const m = new Map(), D = () => (S.cache || (S.cache = {}));
      const get = k => { if (!DURABLE.test(k)) return m.has(k) ? m.get(k) : null; const e = D()[k]; if (!e) return null; if (e.exp < now()) { delete D()[k]; touch(); return null; } return e.v; };
      const put = (k, v, ttl) => { if (!DURABLE.test(k)) { m.set(k, String(v)); return; } D()[k] = { v: String(v), exp: now() + Math.min(ttl || 600, 21600) * 1000 }; touch(); };
      const del = k => { if (DURABLE.test(k)) { if (D()[k]) { delete D()[k]; touch(); } } else m.delete(k); };
      return { get: get, put: put, getAll: ks => { const o = {}; ks.forEach(k => { const v = get(k); if (v !== null) o[k] = v; }); return o; },
        putAll: (o, ttl) => Object.keys(o).forEach(k => put(k, o[k], ttl)), remove: del, removeAll: ks => ks.forEach(del) };
    }
    const scriptProps = {
      getProperty: k => (Object.prototype.hasOwnProperty.call(S.props, k) ? S.props[k] : null),
      getProperties: () => Object.assign({}, S.props),
      setProperty: (k, v) => { S.props[k] = String(v); touch(); return scriptProps; },
      setProperties: o => { Object.keys(o).forEach(k => { S.props[k] = String(o[k]); }); touch(); return scriptProps; },
      deleteProperty: k => { delete S.props[k]; touch(); return scriptProps; }
    };
    const LockService = { getScriptLock: () => ({ tryLock: () => { lockHeld = true; return true; }, waitLock: () => { lockHeld = true; }, releaseLock: () => { lockHeld = false; }, hasLock: () => lockHeld }) };
    const MailApp = { sendEmail: o => { S.mails.unshift({ to: o.to, subject: o.subject, at: now() }); S.mails.length = Math.min(S.mails.length, 20); touch(); }, getRemainingDailyQuota: () => 100 };
    // Midtrans tiruan: pembayaran ditandai lunas lewat panel demo
    const resp = (code, obj) => ({ getResponseCode: () => code, getContentText: () => JSON.stringify(obj) });
    const UrlFetchApp = { fetch(url, o) {
      o = o || {};
      const key = (() => { try { return atob(String((o.headers || {}).Authorization || '').replace('Basic ', '')).replace(/:$/, ''); } catch (e) { return ''; } })();
      if (!/^SB-Mid-server-|^Mid-server-/.test(key)) return resp(401, { status_code: '401', status_message: 'Unknown Merchant server_key/id' });
      let m;
      if (/\/v2\/charge$/.test(url)) {
        const b = JSON.parse(o.payload), id = b.transaction_details.order_id;
        S.mt[id] = { order_id: id, gross_amount: Number(b.transaction_details.gross_amount).toFixed(2), transaction_status: 'pending', status_code: '201', payment_type: b.payment_type, bank: (b.bank_transfer || {}).bank || '', dibuat: now() };
        touch();
        const r = { status_code: '201', status_message: 'Success', order_id: id, gross_amount: S.mt[id].gross_amount, transaction_status: 'pending', payment_type: b.payment_type, expiry_time: formatDate(new RealDate(now() + 15 * 60000), '', 'yyyy-MM-dd HH:mm:ss') };
        if (b.payment_type === 'qris') { r.actions = [{ name: 'generate-qr-code', url: '' }]; r.qr_string = '00020101021226DEMO' + id + '5303360540' + Math.round(b.transaction_details.gross_amount) + '5802ID6304DEMO'; }
        if (b.payment_type === 'bank_transfer') r.va_numbers = [{ bank: b.bank_transfer.bank, va_number: '9' + String(Math.floor(Math.random() * 1e10)).padStart(10, '0') }];
        return resp(201, r);
      }
      if ((m = url.match(/\/v2\/([^/]+)\/status$/))) { const t = S.mt[decodeURIComponent(m[1])]; return resp(200, t ? Object.assign({ status_code: t.transaction_status === 'settlement' ? '200' : '201' }, t) : { status_code: '404', status_message: "Transaction doesn't exist." }); }
      if ((m = url.match(/\/v2\/([^/]+)\/expire$/))) { const t = S.mt[decodeURIComponent(m[1])]; if (t) { t.transaction_status = 'expire'; touch(); } return resp(200, { status_code: '407' }); }
      return resp(404, { status_message: 'Mode demo: tidak ada koneksi internet ke ' + url });
    } };
    const ScriptApp = {
      getProjectTriggers: () => S.triggers.map(n => ({ getHandlerFunction: () => n, getUniqueId: () => n })),
      deleteTrigger: t => { S.triggers = S.triggers.filter(n => n !== t.getHandlerFunction()); touch(); },
      newTrigger: fn => { const b = { timeBased: () => b, everyMinutes: () => b, everyHours: () => b, everyDays: () => b, atHour: () => b, nearMinute: () => b, inTimezone: () => b, create: () => { S.triggers.push(fn); touch(); return { getHandlerFunction: () => fn }; } }; return b; }
    };
    const ContentService = { MimeType: { JSON: 'json', TEXT: 'text' }, createTextOutput: s => ({ content: s, setMimeType() { return this; }, getContent() { return this.content; } }) };
    const Logger = { log: s => { R.logs.push(String(s)); if (R.logs.length > 300) R.logs.shift(); } };
    const konsol = { log: () => { }, info: () => { }, warn: () => { }, error: s => Logger.log('ERR ' + s) };

    // ---------- satu "eksekusi" GAS: variabel global Kode.gs selalu baru ----------
    function services() {
      class FDate extends RealDate {
        constructor(...a) { if (a.length === 0) super(now()); else super(...a); }
        static now() { return now(); }
        static [Symbol.hasInstance](x) { return x instanceof RealDate; }
      }
      return [SpreadsheetApp, DriveApp, { getScriptCache: newCache }, { getScriptProperties: () => scriptProps }, LockService, Utilities, MailApp, UrlFetchApp, ScriptApp, ContentService, Logger, konsol, FDate];
    }
    function api() {
      load();
      const cacheSvc = newCache();
      const sv = services(); sv[2] = { getScriptCache: () => cacheSvc };
      return root.CFDEMO_KODE.apply(null, sv);
    }
    function finish() { lockHeld = false; if (dirty) { dirty = false; save(); } }
    R.exec = function (fn, args) { const A = api(); try { if (typeof A[fn] !== 'function') throw new Error('Fungsi tidak ada: ' + fn); return A[fn].apply(null, args || []); } finally { finish(); } };
    R.script = function (cb) { const A = api(); try { return cb(A); } finally { finish(); } };
    R.post = body => R.exec('doPost', [{ postData: { contents: body, type: 'text/plain' } }]).getContent();
    R.get = params => R.exec('doGet', [{ parameter: params || {} }]).getContent();
    R.call = (action, data, token) => JSON.parse(R.post(JSON.stringify({ action: action, data: data || {}, token: token || '' })));
    R.batch = function (cb) { batching = true; try { return cb(); } finally { batching = false; save(); } };
    R.state = () => { load(); return S; };
    R.touch = touch;
    R.save = () => { dirty = false; save(); };
    R.rows = function (name) {
      load(); const ss = S.spreadsheets[S.props.SPREADSHEET_ID]; if (!ss) return [];
      const sh = ss.sheets.filter(s => s.name === name)[0]; if (!sh) return [];
      const d = sh.data.filter(r => (r || []).some(v => v !== '' && v !== null && v !== undefined)), h = d[0] || [];
      return d.slice(1).map(r => { const o = {}; h.forEach((k, i) => { o[k] = r[i] === undefined ? '' : r[i]; }); return o; });
    };
    // URL gambar tiruan → blob: (agar <img> bisa menampilkan berkas yang disimpan di browser)
    R.fileUrl = function (id) {
      if (blobUrls.has(id)) return blobUrls.get(id);
      load(); const f = S.files[id], u8 = f && getBytes(id); if (!u8) return '';
      const url = URL.createObjectURL(new root.Blob([u8], { type: f.type || 'image/jpeg' }));
      blobUrls.set(id, url); return url;
    };
    R.blobMap = blobUrls;
    R.reset = function () {
      try { const del = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.indexOf(KEY + '_') === 0) del.push(k); } del.forEach(k => localStorage.removeItem(k)); } catch (e) { }
      S = blank(); rev = null; bytesMem.clear(); blobUrls.forEach(u => URL.revokeObjectURL(u)); blobUrls.clear(); R.logs = []; R.fileStoreOk = true;
    };
    R.storageKB = function () { let n = 0; try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.indexOf(KEY + '_') === 0) n += k.length + (localStorage.getItem(k) || '').length; } } catch (e) { } return Math.round(n * 2 / 1024); };
    R.meta = { get: k => ls.get('_meta_' + k), set: (k, v) => ls.set('_meta_' + k, v) };
    R._test = { sha256: u => hex(sha256(toU8(u))), hmac: (k, m) => hex(hmac256(toU8(k), toU8(m))), b64e: s => b64e(toU8(s)), b64d: s => dec.decode(b64d(s)) };
    return R;
  }
  root.CFDemoGAS = { create: create };
})(typeof window !== 'undefined' ? window : globalThis);
