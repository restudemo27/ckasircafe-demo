/* CafeFlow DEMO — salinan Kode.gs yang dijalankan di browser. Dibuat otomatis oleh tools/build-demo-kode.js; jangan diedit manual. */
(typeof window !== "undefined" ? window : globalThis).CFDEMO_KODE = function (SpreadsheetApp, DriveApp, CacheService, PropertiesService, LockService, Utilities, MailApp, UrlFetchApp, ScriptApp, ContentService, Logger, console, Date) {
/* =====================================================================
 * CafeFlow — Smart Cafe POS & QR Ordering System
 * Backend: Google Apps Script sebagai REST API (JSON murni)
 *
 * - Frontend terpisah (GitHub Pages) memanggil file ini lewat fetch()
 * - Semua rahasia & ID ada di Script Properties (bukan di kode / Sheets)
 * - Pola skala: cache berversi, CacheX, lock pendek, antrean email,
 *   token HMAC tanpa state, batch endpoint, warmup 3 lapis
 *
 * Langkah pertama: jalankan setupAppEnvironment() SEKALI dari editor.
 * ===================================================================== */

const APP_VERSION = '1.0.2';
const TZ = 'Asia/Jakarta';

// ---------------------------------------------------------------------
// 1. SCRIPT PROPERTIES — satu pintu (rahasia & ID hanya di sini)
// ---------------------------------------------------------------------
const PROPS = PropertiesService.getScriptProperties();
let _PROP_MEMO = null;
function prop_(key, def) {
  if (!_PROP_MEMO) _PROP_MEMO = PROPS.getProperties();
  const v = _PROP_MEMO[key];
  return v === undefined || v === null || v === '' ? (def === undefined ? '' : def) : v;
}
function setProp_(key, val) { PROPS.setProperty(key, String(val)); if (_PROP_MEMO) _PROP_MEMO[key] = String(val); }
function setProps_(obj) { PROPS.setProperties(obj); if (_PROP_MEMO) Object.keys(obj).forEach(function (k) { _PROP_MEMO[k] = String(obj[k]); }); }
function delProp_(key) { PROPS.deleteProperty(key); if (_PROP_MEMO) delete _PROP_MEMO[key]; }

// ---------------------------------------------------------------------
// 2. SKEMA DATABASE (Google Sheets) — urutan kolom hanya untuk sheet baru
//    Kode selalu membaca berdasarkan NAMA header, bukan posisi kolom.
// ---------------------------------------------------------------------
const SCHEMA = {
  Pengaturan: ['kunci', 'nilai', 'keterangan'],
  Pengguna: ['id', 'nama', 'username', 'peran', 'izin_stok', 'status', 'wajib_ganti', 'login_gagal', 'terkunci_sampai', 'dibuat', 'login_terakhir'],
  Kategori: ['id', 'nama', 'urutan', 'status'],
  Menu: ['id', 'kategori_id', 'nama', 'deskripsi', 'harga', 'harga_coret', 'foto_url', 'stok_porsi', 'tersedia', 'unggulan', 'opsi', 'urutan', 'status', 'diperbarui'],
  Meja: ['id', 'nomor', 'kapasitas', 'kode_qr', 'status_meja', 'aktif', 'catatan'],
  SesiMeja: ['id', 'meja_id', 'meja_no', 'pin', 'status', 'multi', 'maks_perangkat', 'perangkat', 'tamu', 'dibuka_oleh', 'dibuka_pada', 'ditutup_oleh', 'ditutup_pada', 'aktivitas_terakhir', 'alasan_tutup'],
  Pesanan: ['id', 'no_panggil', 'sesi_id', 'meja_id', 'meja_no', 'sumber', 'nama_pelanggan', 'kontak', 'email', 'catatan', 'subtotal', 'promo_kode', 'diskon_promo', 'diskon_manual', 'pajak', 'layanan', 'total', 'status_pesanan', 'status_bayar', 'metode_bayar', 'kasir', 'dibuat', 'diperbarui', 'waktu_siap', 'alasan_batal', 'riwayat'],
  PesananItem: ['id', 'pesanan_id', 'menu_id', 'nama', 'harga', 'qty', 'opsi', 'catatan', 'subtotal', 'dibuat'],
  Transaksi: ['id', 'pesanan_id', 'metode', 'ref_gateway', 'jumlah', 'status', 'bukti_id', 'info', 'diverifikasi_oleh', 'waktu', 'diperbarui', 'catatan'],
  Promo: ['id', 'kode', 'nama', 'tipe', 'nilai', 'min_belanja', 'maks_diskon', 'mulai', 'selesai', 'kuota', 'terpakai', 'banner_url', 'tampil', 'status'],
  PersetujuanDiskon: ['id', 'pesanan_id', 'diminta_oleh', 'tipe', 'nilai', 'jumlah', 'alasan', 'status', 'diputuskan_oleh', 'catatan_putusan', 'waktu', 'diputuskan_pada'],
  StokBahan: ['id', 'nama', 'satuan', 'stok', 'stok_minimum', 'status', 'diperbarui'],
  StokMutasi: ['id', 'bahan_id', 'bahan_nama', 'tipe', 'qty', 'stok_sesudah', 'keterangan', 'oleh', 'waktu'],
  Pelanggan: ['id', 'nama', 'kontak', 'email', 'jumlah_pesanan', 'total_belanja', 'pertama', 'terakhir'],
  PriceList: ['id', 'grup', 'nama', 'deskripsi', 'harga', 'harga_coret', 'satuan', 'foto_url', 'unggulan', 'urutan', 'status'],
  ActivityLog: ['id', 'waktu', 'pengguna', 'peran', 'aksi', 'entitas', 'entitas_id', 'nilai_lama', 'nilai_baru', 'alasan'],
  RekapHarian: ['tanggal', 'jumlah_pesanan', 'transaksi_berhasil', 'pendapatan', 'diskon', 'pajak', 'batal', 'per_metode', 'per_jam', 'menu_terlaris', 'dibuat'],
  ErrorLog: ['waktu', 'aksi', 'pesan', 'detail'],
  AppConfig: ['kunci', 'nilai', 'keterangan']
};
// Kolom yang wajib berformat teks (agar angka 0 di depan tidak hilang)
const TEXT_COLS = {
  Pengguna: ['username'], Meja: ['nomor', 'kode_qr'], SesiMeja: ['pin', 'meja_no'],
  Pesanan: ['id', 'no_panggil', 'meja_no', 'kontak'], Promo: ['kode'], Pelanggan: ['kontak'],
  RekapHarian: ['tanggal'], Pengaturan: ['nilai']
};

// ---------------------------------------------------------------------
// 3. PENGATURAN (Kelas C — boleh diubah dari dashboard)
// ---------------------------------------------------------------------
const SETTING_DEFAULT = {
  nama_aplikasi: 'CafeFlow', tagline: 'Order & Pay Direct', logo_url: '', logo_thumb_url: '',
  warna_primer: '#C2410C', warna_aksen: '#F97316',
  alamat: 'Jl. Contoh No. 1, Kota Anda', telepon: '', jam_buka: '10.00 - 22.00 WIB',
  pajak_persen: '0', layanan_persen: '0', harga_termasuk_pajak: 'N', label_pajak: 'PB1',
  batas_diskon_kasir_persen: '10', batas_diskon_kasir_nominal: '50000',
  ttl_sesi_menit: '180', pin_meja_aktif: 'N', multi_pelanggan_per_meja: 'Y', maks_perangkat_per_sesi: '0',
  tahan_dapur_sampai_lunas: 'N', ambang_waktu_tunggu_menit: '15',
  metode_aktif: 'kasir,transfer,qris_statis,qris,gopay,shopeepay,va_bca,va_bni,va_bri',
  bank_nama: '', bank_rekening: '', bank_atas_nama: '', qris_statis_url: '', batas_bayar_menit: '15',
  struk_kertas: '80', struk_footer: 'Terima kasih telah berkunjung!', struk_tampil_logo: 'Y',
  promo_harian_selesai: '22:00',
  pricelist_judul: 'Price List', pricelist_subjudul: 'Cafe & Steam — harga terbaru',
  pricelist_tampil_menu: 'Y', pricelist_info: 'Harga dapat berubah sewaktu-waktu. Tanyakan promo terbaru ke kasir.',
  midtrans_mode: 'sandbox', url_frontend: '', email_owner: '', email_ringkasan_harian: 'N',
  sambutan_aktif: 'Y', sambutan_judul: 'Selamat Datang di', sambutan_label: 'Cafe & Car Wash',
  sambutan_subjudul: 'Nikmati kopi & hidangan favorit sambil kendaraan Anda dicuci bersih.', sambutan_gambar_url: ''
};
const SETTING_KET = {
  nama_aplikasi: 'Nama cafe/aplikasi', warna_primer: 'Warna tombol utama (hex)', warna_aksen: 'Warna aksen (hex)',
  pajak_persen: 'Pajak (%)', layanan_persen: 'Biaya layanan (%)', harga_termasuk_pajak: 'Y = harga menu sudah termasuk pajak',
  metode_aktif: 'Metode bayar aktif (dipisah koma)', ttl_sesi_menit: 'Sesi meja berakhir otomatis setelah N menit tanpa aktivitas',
  midtrans_mode: 'sandbox / production', url_frontend: 'Alamat situs GitHub Pages (untuk callback e-wallet & link QR)',
  sambutan_aktif: 'Y = tampilkan pop-up sambutan saat pelanggan scan QR', sambutan_gambar_url: 'Gambar promosi pop-up sambutan'
};
// Pengaturan yang aman dikirim ke browser publik
const SETTING_PUBLIK = ['nama_aplikasi', 'tagline', 'logo_url', 'logo_thumb_url', 'warna_primer', 'warna_aksen', 'alamat', 'telepon', 'jam_buka',
  'pajak_persen', 'layanan_persen', 'harga_termasuk_pajak', 'label_pajak', 'pin_meja_aktif', 'multi_pelanggan_per_meja', 'promo_harian_selesai',
  'pricelist_judul', 'pricelist_subjudul', 'pricelist_tampil_menu', 'pricelist_info', 'struk_footer', 'struk_tampil_logo', 'struk_kertas',
  'batas_bayar_menit', 'url_frontend', 'tahan_dapur_sampai_lunas', 'ambang_waktu_tunggu_menit',
  'sambutan_aktif', 'sambutan_judul', 'sambutan_label', 'sambutan_subjudul', 'sambutan_gambar_url'];

// ---------------------------------------------------------------------
// 4. RESPON, ERROR, UTIL
// ---------------------------------------------------------------------
function AppErr(pesan, kode) { this.message = pesan; this.kode = kode || 'ERR'; }
function err_(pesan, kode) { throw new AppErr(pesan, kode); }
function ok_(data, msg) { return { ok: true, data: data === undefined ? null : data, msg: msg || '' }; }
function fail_(pesan, kode, extra) { const r = { ok: false, error: { kode: kode || 'ERR', pesan: pesan } }; if (extra !== undefined) r.error.data = extra; return r; }
function jsonOut_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function num_(v, def) { if (v === '' || v === null || v === undefined) return def === undefined ? 0 : def; const n = Number(String(v).replace(/[^\d.\-]/g, '')); return isFinite(n) ? n : (def === undefined ? 0 : def); }
function int_(v, def) { return Math.round(num_(v, def)); }
function str_(v, max) { let s = v === null || v === undefined ? '' : String(v); s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim(); return max ? s.slice(0, max) : s; }
function yes_(v) { return v === true || /^(y|ya|yes|true|1|aktif)$/i.test(String(v || '').trim()); }
function ts_(v) { if (v instanceof Date) return v.getTime(); if (typeof v === 'number') return v; if (!v) return 0; const t = Date.parse(v); return isNaN(t) ? 0 : t; }
function now_() { return Date.now(); }
function fmt_(ms, pola) { return Utilities.formatDate(new Date(ms), TZ, pola); }
function hariIni_() { return fmt_(Date.now(), 'yyyy-MM-dd'); }
function awalHari_(tglStr) { return Date.parse(tglStr + 'T00:00:00+07:00'); }
function pad_(n, w) { let s = String(n); while (s.length < w) s = '0' + s; return s; }
function rp_(n) { const s = String(Math.round(Math.abs(num_(n)))).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); return (num_(n) < 0 ? '-Rp ' : 'Rp ') + s; }
function esc_(s) { return String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function jparse_(s, def) { if (s && typeof s === 'object') return s; try { return s ? JSON.parse(s) : def; } catch (e) { return def; } }
function uid_(p) { return (p ? p + '-' : '') + Utilities.getUuid().replace(/-/g, '').slice(0, 10).toUpperCase(); }
function waOf_(v) {                                   // normalisasi nomor HP: 62/+62/8xx → 0xx
  let s = String(v === undefined || v === null ? '' : v).replace(/[^\d+]/g, '');
  if (!s) return '';
  if (s.indexOf('+62') === 0) s = '0' + s.slice(3); else if (s.indexOf('62') === 0) s = '0' + s.slice(2); else if (s[0] === '8') s = '0' + s;
  return s.replace(/\D/g, '').slice(0, 16);
}
function emailOf_(v) { const s = str_(v, 120).toLowerCase(); return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : ''; }

// ---------------------------------------------------------------------
// 5. KRIPTO — acak kuat, hash sandi, HMAC, token sesi (skill rahasia)
// ---------------------------------------------------------------------
function acak_(n, huruf) {
  huruf = huruf || 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  while (s.length < n) {
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid())
      .forEach(function (b) { if (s.length < n) s += huruf[(b & 0xff) % huruf.length]; });
  }
  return s;
}
function sandiAcak_(n) { const s = acak_(n || 12); return /\d/.test(s) && /[A-Za-z]/.test(s) ? s : sandiAcak_(n); }
function hashPass_(pass, salt) {
  let h = String(pass);
  for (let i = 0; i < 300; i++) h = Utilities.base64Encode(Utilities.computeHmacSha256Signature(h + salt, salt));
  return h;
}
function samaAman_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function samarkan_(v) { v = String(v || ''); return !v ? '' : v.length <= 8 ? '••••••' : v.slice(0, 4) + '••••••' + v.slice(-3); }
function hexOf_(bytes) { return bytes.map(function (b) { const h = (b & 0xff).toString(16); return h.length === 1 ? '0' + h : h; }).join(''); }

const SESI_JAM = 12;
function secret_() {
  let s = prop_('SESSION_SECRET');
  if (!s) { s = acak_(64); setProp_('SESSION_SECRET', s); }
  return s;
}
function hmac_(s) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(s, secret_())).replace(/=+$/, ''); }
function signToken_(p) { const body = Utilities.base64EncodeWebSafe(JSON.stringify(p)).replace(/=+$/, ''); return body + '.' + hmac_(body); }
function readToken_(t) {
  try {
    const parts = String(t || '').split('.');
    if (parts.length !== 2 || !samaAman_(hmac_(parts[0]), parts[1])) return null;
    let b = parts[0]; while (b.length % 4) b += '=';
    const p = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(b)).getDataAsString());
    if (!p.x || p.x < Date.now()) return null;
    if (cache_().get('rvt_' + parts[1].slice(0, 40))) return null;          // logout token ini
    return p;
  } catch (e) { return null; }
}
function revokeAll_(uid) { const t = String(Date.now()); setProp_('REV_' + uid, t); cache_().put('rev_' + uid, t, 21600); }
function revAt_(uid) { const c = cache_().get('rev_' + uid); return Number(c || prop_('REV_' + uid) || 0); }
// Kunci akses pesanan untuk pelanggan (diturunkan dari HMAC, tidak disimpan)
function kunciPesanan_(id) { return hmac_('ord|' + id).slice(0, 18); }

// Redaksi otomatis untuk log/error
const POLA_RAHASIA = /(token|password|passwd|sandi|secret|rahasia|credential|api[_-]?key|apikey|hash|salt|authorization|server_key|pin)/i;
function redaksi_(o, d) {
  d = d || 0;
  if (o === null || typeof o !== 'object' || d > 4) return o;
  if (Array.isArray(o)) return o.slice(0, 20).map(function (x) { return redaksi_(x, d + 1); });
  const out = {};
  Object.keys(o).forEach(function (k) { out[k] = POLA_RAHASIA.test(k) ? '[DISAMARKAN]' : (k === 'b64' ? '[berkas]' : redaksi_(o[k], d + 1)); });
  return out;
}

// ---------------------------------------------------------------------
// 6. CACHE — CacheX (pecah >100 KB) + versi per lingkup (skill turbo)
// ---------------------------------------------------------------------
function cache_() { return CacheService.getScriptCache(); }
const CacheX = {
  SZ: 90000,
  get: function (key) {
    try {
      const c = cache_(), head = c.get(key);
      if (head == null) return null;
      if (head.indexOf('__chunks:') !== 0) return JSON.parse(head);
      const n = +head.slice(9), keys = [];
      for (let i = 0; i < n; i++) keys.push(key + '#' + i);
      const parts = c.getAll(keys); let s = '';
      for (let i = 0; i < n; i++) { if (parts[keys[i]] == null) return null; s += parts[keys[i]]; }
      return JSON.parse(s);
    } catch (e) { return null; }
  },
  put: function (key, val, ttl) {
    try {
      const s = JSON.stringify(val), c = cache_();
      if (s.length <= this.SZ) { c.put(key, s, ttl); return true; }
      const n = Math.ceil(s.length / this.SZ); if (n > 25) return false;
      const m = {}; for (let i = 0; i < n; i++) m[key + '#' + i] = s.substr(i * this.SZ, this.SZ);
      c.putAll(m, ttl); c.put(key, '__chunks:' + n, ttl);
      return true;
    } catch (e) { return false; }
  },
  del: function (key) { try { cache_().remove(key); } catch (e) { } }
};
// Lingkup versi: live (pesanan/meja/trx), menu (katalog+pengaturan publik), usr, adm, trx (laporan)
function vers_(scopes) {
  const c = cache_(), keys = scopes.map(function (s) { return 'ver_' + s; }), got = c.getAll(keys), out = [], add = {};
  keys.forEach(function (k, i) { let v = got[k]; if (!v) { v = String(Date.now()) + i; add[k] = v; } out.push(v); });
  if (Object.keys(add).length) c.putAll(add, 21600);
  return out;
}
function ver_(scope) { return vers_([scope])[0]; }
let _BUMPED = {};
function bump_() {
  const c = cache_(), m = {};
  for (let i = 0; i < arguments.length; i++) { const s = arguments[i]; m['ver_' + s] = String(Date.now()) + Math.floor(Math.random() * 1000); _BUMPED[s] = 1; }
  c.putAll(m, 21600);
}

// ---------------------------------------------------------------------
// 7. AKSES SHEETS — baca berdasarkan header, tulis blok, sanitasi formula
// ---------------------------------------------------------------------
let _SS = null; const _SH = {}, _HEAD = {}, _TBL = {};
function ss_() {
  if (!_SS) {
    const id = prop_('SPREADSHEET_ID');
    if (!id) err_('Aplikasi belum di-setup. Jalankan setupAppEnvironment() dari editor Apps Script.', 'SETUP');
    _SS = SpreadsheetApp.openById(id);
  }
  return _SS;
}
function sh_(name) {
  if (!_SH[name]) { const s = ss_().getSheetByName(name); if (!s) err_('Sheet "' + name + '" tidak ditemukan. Jalankan setupAppEnvironment().', 'SETUP'); _SH[name] = s; }
  return _SH[name];
}
function headOf_(name) {
  if (!_HEAD[name]) { const s = sh_(name); _HEAD[name] = s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0].map(String); }
  return _HEAD[name];
}
function rowObj_(head, r) { const o = {}; for (let j = 0; j < head.length; j++) if (head[j]) o[head[j]] = r[j]; return o; }
function tbl_(name, fresh) {
  if (_TBL[name] && !fresh) return _TBL[name];
  const s = sh_(name), v = s.getDataRange().getValues();
  const head = (v[0] || []).map(String); _HEAD[name] = head;
  const rows = [];
  for (let i = 1; i < v.length; i++) { const r = v[i]; if (r.join('') === '') continue; const o = rowObj_(head, r); o._r = i + 1; rows.push(o); }
  return (_TBL[name] = { head: head, rows: rows });
}
function tail_(name, n) {
  const s = sh_(name), last = s.getLastRow(), head = headOf_(name);
  if (last < 2) return { head: head, rows: [] };
  const start = Math.max(2, last - n + 1);
  const v = s.getRange(start, 1, last - start + 1, head.length).getValues(), rows = [];
  v.forEach(function (r, i) { if (r.join('') === '') return; const o = rowObj_(head, r); o._r = start + i; rows.push(o); });
  return { head: head, rows: rows };
}
function safeCell_(s) { return /^[=+\-@]/.test(s) ? "'" + s : s; }
function cell_(v) {
  if (v === undefined || v === null) return '';
  if (typeof v === 'string') return safeCell_(v);
  if (typeof v === 'boolean') return v ? 'Y' : 'N';
  if (typeof v === 'object' && !(v instanceof Date)) return JSON.stringify(v);
  return v;
}
// Sheets menolak tulis di luar ukuran lembar (default 1.000 baris × 26 kolom).
// Tambah baris/kolom dulu bila perlu; baris baru diberi format teks untuk kolom TEXT_COLS.
function pastiMuat_(s, name, head, lastRow, lastCol) {
  const maxC = s.getMaxColumns(), maxR = s.getMaxRows();
  if (lastCol > maxC) s.insertColumnsAfter(maxC, lastCol - maxC);
  if (lastRow > maxR) {
    const add = lastRow - maxR + 500;
    s.insertRowsAfter(maxR, add);
    (TEXT_COLS[name] || []).forEach(function (c) { const j = head.indexOf(c); if (j > -1) s.getRange(maxR + 1, j + 1, add, 1).setNumberFormat('@'); });
  }
}
function append_(name, objs) {
  if (!objs || !objs.length) return [];
  const s = sh_(name), head = headOf_(name);
  const rows = objs.map(function (o) { return head.map(function (h) { return cell_(o[h]); }); });
  const start = s.getLastRow() + 1;
  pastiMuat_(s, name, head, start + rows.length - 1, head.length);
  s.getRange(start, 1, rows.length, head.length).setValues(rows);
  delete _TBL[name];
  return rows.map(function (_, i) { return start + i; });
}
// Ubah satu baris: baca ulang baris itu, cocokkan id, tulis 1× (dipanggil di dalam lock)
function patch_(name, r, id, changes) {
  const s = sh_(name), head = headOf_(name);
  const rng = s.getRange(r, 1, 1, head.length), row = rng.getValues()[0];
  const idCol = head.indexOf(name === 'Pengaturan' || name === 'AppConfig' ? 'kunci' : name === 'RekapHarian' ? 'tanggal' : 'id');
  if (id !== undefined && id !== null && String(row[idCol]) !== String(id)) err_('Data sudah berubah. Muat ulang lalu coba lagi.', 'STALE');
  const old = rowObj_(head, row);
  const out = row.map(function (v) { return cell_(v); });
  Object.keys(changes).forEach(function (k) { const j = head.indexOf(k); if (j > -1) out[j] = cell_(changes[k]); });
  rng.setValues([out]);
  delete _TBL[name];
  return old;
}
function findRow_(name, field, val, tailN) {
  const want = String(val);
  if (tailN) { const t = tail_(name, tailN).rows; for (let i = t.length - 1; i >= 0; i--) if (String(t[i][field]) === want) return t[i]; }
  const all = tbl_(name, true).rows;
  for (let i = all.length - 1; i >= 0; i--) if (String(all[i][field]) === want) return all[i];
  return null;
}

// ---------------------------------------------------------------------
// 8. LOCK PENDEK + kerja setelah lock (skill turbo)
// ---------------------------------------------------------------------
let _LOCK_DEPTH = 0; let _AFTER = [];
function withLock_(fn) {
  if (_LOCK_DEPTH > 0) return fn();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) err_('Server sedang sibuk melayani pesanan lain. Coba lagi beberapa detik.', 'BUSY');
  _LOCK_DEPTH++;
  try { return fn(); }
  finally {
    _LOCK_DEPTH--; lock.releaseLock();
    const after = _AFTER; _AFTER = [];
    after.forEach(function (f) { try { f(); } catch (e) { logError_('after', e); } });
  }
}

// ---------------------------------------------------------------------
// 9. PENGATURAN (dibaca sekali, cache berversi 'menu')
// ---------------------------------------------------------------------
let _SET = null;
function settings_(fresh) {
  if (_SET && !fresh) return _SET;
  const key = 'set_' + ver_('menu');
  let m = fresh ? null : CacheX.get(key);
  if (!m) {
    m = {};
    Object.keys(SETTING_DEFAULT).forEach(function (k) { m[k] = SETTING_DEFAULT[k]; });
    tbl_('Pengaturan', fresh).rows.forEach(function (r) { const k = String(r.kunci || '').trim(); if (k) m[k] = r.nilai === null || r.nilai === undefined ? '' : String(r.nilai); });
    CacheX.put(key, m, 3600);
  }
  return (_SET = m);
}

// ---------------------------------------------------------------------
// 10. LOG AKTIVITAS & ERROR
// ---------------------------------------------------------------------
function logAktivitas_(ctx, aksi, entitas, entitasId, lama, baru, alasan) {
  try {
    const u = (ctx && ctx.user) || {};
    const val = function (x) { if (x === undefined || x === null) return ''; const s = typeof x === 'object' ? JSON.stringify(redaksi_(x)) : String(x); return safeCell_(s.slice(0, 500)); };
    sh_('ActivityLog').appendRow([uid_('L'), new Date(), safeCell_(u.nama || u.username || 'sistem'), u.role || '', aksi, entitas || '', String(entitasId || ''), val(lama), val(baru), val(alasan)]);
  } catch (e) { console.error('logAktivitas gagal: ' + e.message); }
}
function logError_(aksi, e, detail) {
  try {
    const pesan = e && e.message ? e.message : String(e);
    console.error(aksi + ': ' + pesan);
    sh_('ErrorLog').appendRow([new Date(), String(aksi || ''), safeCell_(String(pesan).slice(0, 400)), safeCell_(detail ? JSON.stringify(redaksi_(detail)).slice(0, 800) : (e && e.stack ? String(e.stack).slice(0, 800) : ''))]);
  } catch (x) { }
}

// ---------------------------------------------------------------------
// 11. ANTREAN EMAIL — tidak pernah dikirim di jalur respons (skill turbo)
// ---------------------------------------------------------------------
let _IN_WEB = false; let _NQ = [];
function antreEmail_(job) {
  if (_IN_WEB) { _NQ.push(job); return; }
  kirimEmail_(job);
}
function simpanAntrean_() {
  if (!_NQ.length) return 0;
  const jobs = _NQ; _NQ = [];
  try {
    const lock = LockService.getScriptLock();
    if (lock.tryLock(3000)) {
      try { const q = CacheX.get('nq') || []; const all = q.concat(jobs).slice(-200); CacheX.put('nq', all, 21600); return all.length; }
      finally { lock.releaseLock(); }
    }
  } catch (e) { }
  jobs.forEach(kirimEmail_);                                  // cadangan: kirim langsung
  return 0;
}
function drainAntrean_(maksDetik) {
  const c = cache_(); if (!c.get('nq')) return { sent: 0, left: 0 };
  const lock = LockService.getScriptLock(); let jobs = [];
  if (!lock.tryLock(3000)) return { sent: 0, left: -1 };
  try { const q = CacheX.get('nq') || []; jobs = q.slice(0, 10); const rest = q.slice(10); if (rest.length) CacheX.put('nq', rest, 21600); else CacheX.del('nq'); }
  finally { lock.releaseLock(); }
  const t0 = Date.now(); let sent = 0; const sisa = [];
  jobs.forEach(function (j) { if (Date.now() - t0 > (maksDetik || 20) * 1000) { sisa.push(j); return; } if (kirimEmail_(j)) sent++; });
  if (sisa.length) { const q = CacheX.get('nq') || []; CacheX.put('nq', sisa.concat(q), 21600); }
  return { sent: sent, left: (CacheX.get('nq') || []).length };
}
function kirimEmail_(job) {
  try {
    if (!job || !job.to) return false;
    if (MailApp.getRemainingDailyQuota() < 1) { logError_('email', new Error('Kuota email harian habis')); return false; }
    MailApp.sendEmail({ to: job.to, subject: job.subject, htmlBody: job.html, name: job.name || settings_().nama_aplikasi });
    return true;
  } catch (e) { logError_('email', e); return false; }
}

// ---------------------------------------------------------------------
// 12. ENTRY POINT — doGet (warmup & baca publik) & doPost (semua aksi)
// ---------------------------------------------------------------------
function doGet(e) {
  const t0 = Date.now(); const p = (e && e.parameter) || {};
  let res;
  try {
    if (p.w) { res = ok_({ warm: warmCaches_(p.w === 'staff' ? 'staff' : 'pub') }); }
    else if (p.action && GET_OK[p.action]) { _IN_WEB = true; res = dispatch_(p.action, '', jparse_(p.data, {}) || {}); }
    else res = ok_({ app: 'CafeFlow API', v: APP_VERSION, waktu: new Date().toISOString() });
  } catch (err) { res = errRes_('doGet', err); }
  res.ms = Date.now() - t0; res.v = APP_VERSION;
  return jsonOut_(res);
}
const GET_OK = { 'pub.boot': 1, 'antrean.data': 1, 'ping': 1 };

function doPost(e) {
  const t0 = Date.now(); _IN_WEB = true;
  let action = '', res, body = {};
  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    try { body = JSON.parse(raw); } catch (x) { body = {}; }
    if (body && body.signature_key && body.order_id && body.transaction_status && !body.action) {
      action = 'midtrans.webhook';
      res = midtransWebhook_(body);
    } else {
      action = String(body.action || '');
      res = dispatch_(action, body.token || '', body.data || {});
    }
  } catch (err) { res = errRes_(action, err, body && body.data); }
  try { const nq = simpanAntrean_(); if (nq) res.nq = nq; } catch (x) { }
  res.ms = Date.now() - t0; res.v = APP_VERSION;
  if (res.ms > 6000) logError_('LAMBAT', new Error(action + ' ' + res.ms + ' ms'));
  return jsonOut_(res);
}
function errRes_(action, err, data) {
  if (err instanceof AppErr) return fail_(err.message, err.kode);
  logError_(action, err, data);
  return fail_('Terjadi kesalahan di server. Coba lagi sebentar lagi.', 'SERVER');
}

// Router: { roles: null (publik) | [peran], fn, write (pakai lock), stok (izin pencatat stok) }
function dispatch_(action, token, data) {
  const route = ROUTES[action];
  if (!route) return fail_('Aksi tidak dikenal: ' + action, 'UNKNOWN');
  const ctx = { action: action, token: token };
  try {
    migrasiData_();
    if (route.roles) {
      const u = authUser_(token);
      if (!u) return fail_('Sesi Anda berakhir. Silakan masuk lagi.', 'AUTH');
      const boleh = route.roles.indexOf(u.role) > -1 || (route.stok && u.izinStok);
      if (!boleh) return fail_('Akun Anda tidak punya akses untuk tindakan ini.', 'FORBIDDEN');
      if (u.wajibGanti && action !== 'auth.gantiSandi' && action !== 'auth.me' && action !== 'auth.logout') return fail_('Ganti kata sandi sementara Anda dulu.', 'GANTI_SANDI');
      ctx.user = u;
    }
    let res;
    if (route.write) res = withLock_(function () { return route.fn(ctx, data || {}); });
    else res = runRoute_(action, route, ctx, data || {});
    if (res && res.ok && (route.write || res._wrote)) bump_('adm');
    if (res) delete res._wrote;
    return res;
  } catch (e) {
    return errRes_(action, e, data);
  }
}
// Cache hasil menu admin tanpa parameter (versi 'adm'); _fresh:true = baca ulang Sheets
const ADMIN_CACHE = { 'menu.adminList': 1, 'meja.list': 1, 'pengguna.list': 1, 'promo.list': 1, 'stok.list': 1, 'pricelist.adminList': 1, 'pengaturan.get': 1, 'persetujuan.list': 1 };
function runRoute_(action, route, ctx, data) {
  if (!ADMIN_CACHE[action]) return route.fn(ctx, data);
  const key = 'ac_' + action + '_' + ver_('adm');
  if (!(data && data._fresh)) { const hit = CacheX.get(key); if (hit && hit.ok) { hit.cached = true; return hit; } }
  const res = route.fn(ctx, data);
  if (res && res.ok) CacheX.put(key, res, 600);
  return res;
}
// Batch: maks 10 aksi BACA dalam 1 eksekusi (auth dicek per aksi)
function apiBatch_(ctx, d) {
  const calls = (d.calls || []).slice(0, 10), out = [];
  calls.forEach(function (c) {
    const r = ROUTES[c.action];
    if (!r || r.write || c.action === 'batch' || NO_BATCH[c.action]) { out.push(fail_('Aksi tidak boleh di-batch: ' + c.action, 'BATCH')); return; }
    out.push(dispatch_(c.action, ctx.token, c.data || {}));
  });
  return ok_(out);
}
const NO_BATCH = { 'auth.login': 1, 'bayar.buat': 1, 'bayar.cek': 1, 'meja.masuk': 1, 'struk.pdf': 1, 'laporan.pdf': 1, 'import.jalankan': 1 };

// =====================================================================
// 13. AUTENTIKASI STAF — username + sandi (hash di Script Properties)
// =====================================================================
function usersMap_() {
  const key = 'usr_' + ver_('usr');
  let m = CacheX.get(key);
  if (!m) {
    m = {};
    tbl_('Pengguna').rows.forEach(function (u) { if (u.id) m[u.id] = { id: String(u.id), nama: String(u.nama || ''), username: String(u.username || '').toLowerCase(), peran: String(u.peran || ''), izin_stok: String(u.izin_stok || ''), status: String(u.status || ''), wajib_ganti: String(u.wajib_ganti || '') }; });
    CacheX.put(key, m, 3600);
  }
  return m;
}
let _ME = null;
function authUser_(token) {
  if (_ME && _ME.token === token) return _ME.u;
  const p = readToken_(token);
  if (!p || p.k !== 's') return null;
  if (p.i < revAt_(p.u)) return null;
  let u;
  if (p.u === 'darurat') {
    if (!prop_('EMERGENCY_PASS_HASH')) return null;
    u = { id: 'darurat', nama: 'Akses Darurat', username: 'darurat', role: 'admin', izinStok: true, darurat: true, wajibGanti: false };
  } else {
    const r = usersMap_()[p.u];
    if (!r || r.status !== 'aktif' || r.peran !== p.r) return null;
    u = { id: r.id, nama: r.nama, username: r.username, role: r.peran, izinStok: yes_(r.izin_stok) || r.peran === 'admin', wajibGanti: yes_(r.wajib_ganti) };
  }
  _ME = { token: token, u: u };
  return u;
}
function meOf_(u) { return { id: u.id, nama: u.nama, username: u.username, role: u.role, izinStok: !!u.izinStok, wajibGanti: !!u.wajibGanti, darurat: !!u.darurat }; }
function tokenStaf_(u) { const n = Date.now(); return signToken_({ k: 's', u: u.id, r: u.role, n: u.nama, i: n, x: n + SESI_JAM * 3600e3 }); }
function setSandi_(uid, pass) { const salt = Utilities.getUuid(); setProp_('PW_' + uid, salt + '$' + hashPass_(pass, salt)); }
function cekSandi_(uid, pass) { const rec = String(prop_('PW_' + uid) || ''), i = rec.indexOf('$'); if (i < 1) return false; return samaAman_(hashPass_(pass, rec.slice(0, i)), rec.slice(i + 1)); }
function sandiKuat_(p) { return p.length >= 8 && /[A-Za-z]/.test(p) && /\d/.test(p); }

function apiLogin_(ctx, d) {
  const uname = str_(d.username, 60).toLowerCase(), pass = String(d.password || '');
  if (!uname || !pass) return fail_('Isi nama pengguna dan kata sandi.');
  if (uname === 'darurat') return loginDarurat_(ctx, pass);
  const row = tbl_('Pengguna').rows.filter(function (r) { return String(r.username || '').toLowerCase() === uname; })[0];
  if (!row || String(row.status) !== 'aktif') { Utilities.sleep(400); return fail_('Nama pengguna atau kata sandi salah.'); }
  const kunci = ts_(row.terkunci_sampai);
  if (kunci > Date.now()) return fail_('Akun dikunci sementara karena terlalu banyak percobaan. Coba lagi ' + Math.ceil((kunci - Date.now()) / 60000) + ' menit lagi.', 'LOCKED');
  if (!cekSandi_(row.id, pass)) {
    let n = 0;
    withLock_(function () {
      const r = findRow_('Pengguna', 'id', row.id);
      n = int_(r.login_gagal) + 1;
      if (n >= 5) patch_('Pengguna', r._r, row.id, { login_gagal: 0, terkunci_sampai: new Date(Date.now() + 15 * 60000) });
      else patch_('Pengguna', r._r, row.id, { login_gagal: n });
    });
    if (n >= 5) logAktivitas_({ user: { nama: row.nama, role: row.peran } }, 'LOGIN_DIKUNCI', 'Pengguna', row.id, '', '', '5 kali salah kata sandi');
    Utilities.sleep(500);
    return fail_('Nama pengguna atau kata sandi salah.' + (n >= 3 && n < 5 ? ' Sisa percobaan: ' + (5 - n) + '.' : n >= 5 ? ' Akun dikunci 15 menit.' : ''));
  }
  withLock_(function () { const r = findRow_('Pengguna', 'id', row.id); patch_('Pengguna', r._r, row.id, { login_gagal: 0, terkunci_sampai: '', login_terakhir: new Date() }); });
  const u = { id: String(row.id), nama: String(row.nama), username: uname, role: String(row.peran), izinStok: yes_(row.izin_stok) || row.peran === 'admin', wajibGanti: yes_(row.wajib_ganti) };
  const res = ok_({ token: tokenStaf_(u), me: meOf_(u) });
  res._wrote = true;
  return res;
}
function loginDarurat_(ctx, pass) {
  const c = cache_(), kunci = Number(PROPS.getProperty('DARURAT_KUNCI_SAMPAI') || 0);
  if (kunci > Date.now()) return fail_('Akses darurat dikunci sementara. Coba lagi ' + Math.ceil((kunci - Date.now()) / 60000) + ' menit lagi.', 'LOCKED');
  const hash = prop_('EMERGENCY_PASS_HASH'), salt = prop_('EMERGENCY_SALT');
  if (!hash || !salt) return fail_('Akses darurat belum dikonfigurasi. Jalankan setupAppEnvironment().');
  if (!samaAman_(hashPass_(pass, salt), hash)) {
    const n = Number(c.get('darurat_gagal') || 0) + 1;
    c.put('darurat_gagal', String(n), 900);
    if (n >= 5) { setProp_('DARURAT_KUNCI_SAMPAI', String(Date.now() + 15 * 60000)); c.remove('darurat_gagal'); }
    logAktivitas_({ user: { nama: 'darurat', role: 'admin' } }, 'LOGIN_DARURAT_GAGAL', 'Keamanan', '', '', '', 'Percobaan ke-' + n);
    Utilities.sleep(600);
    return fail_('Nama pengguna atau kata sandi salah.');
  }
  c.remove('darurat_gagal');
  const u = { id: 'darurat', nama: 'Akses Darurat', username: 'darurat', role: 'admin', izinStok: true, darurat: true };
  logAktivitas_({ user: u }, 'LOGIN_DARURAT', 'Keamanan', '', '', '', 'Akses darurat dipakai');
  return ok_({ token: tokenStaf_(u), me: meOf_(u) });
}
function apiMe_(ctx) { return ok_({ me: meOf_(ctx.user) }); }
function apiLogout_(ctx) {
  const sig = String(ctx.token || '').split('.')[1];
  if (sig) cache_().put('rvt_' + sig.slice(0, 40), '1', 21600);
  return ok_(null, 'Anda sudah keluar.');
}
function apiGantiSandi_(ctx, d) {
  const u = ctx.user, lama = String(d.lama || ''), baru = String(d.baru || '');
  if (!sandiKuat_(baru)) return fail_('Kata sandi baru minimal 8 karakter dan memuat huruf serta angka.');
  if (lama === baru) return fail_('Kata sandi baru harus berbeda dari yang lama.');
  if (u.darurat) {
    if (baru.length < 12) return fail_('Kata sandi akses darurat minimal 12 karakter.');
    if (!samaAman_(hashPass_(lama, prop_('EMERGENCY_SALT')), prop_('EMERGENCY_PASS_HASH'))) return fail_('Kata sandi lama salah.');
    const salt = Utilities.getUuid();
    setProps_({ EMERGENCY_SALT: salt, EMERGENCY_PASS_HASH: hashPass_(baru, salt) });
    revokeAll_('darurat');
    logAktivitas_(ctx, 'ROTASI_SANDI_DARURAT', 'Keamanan', '', '', '', '');
    return ok_({ token: tokenStaf_(u), me: meOf_(u) }, 'Kata sandi darurat diperbarui.');
  }
  if (!cekSandi_(u.id, lama)) return fail_('Kata sandi lama salah.');
  setSandi_(u.id, baru);
  withLock_(function () { const r = findRow_('Pengguna', 'id', u.id); if (r) patch_('Pengguna', r._r, u.id, { wajib_ganti: 'N' }); });
  revokeAll_(u.id); bump_('usr');
  logAktivitas_(ctx, 'GANTI_SANDI', 'Pengguna', u.id, '', '', '');
  u.wajibGanti = false; _ME = null;
  const res = ok_({ token: tokenStaf_(u), me: meOf_(u) }, 'Kata sandi berhasil diganti.');
  res._wrote = true;
  return res;
}

// =====================================================================
// 14. KATALOG PUBLIK (menu, price list, pengaturan publik)
// =====================================================================
const GATEWAY = { qris: 1, gopay: 1, shopeepay: 1, va_bca: 1, va_bni: 1, va_bri: 1 };
function metodeTersedia_(set) {
  const gw = !!prop_('MIDTRANS_SERVER_KEY');
  return String(set.metode_aktif || '').split(',').map(function (s) { return s.trim(); }).filter(function (m) {
    if (!m) return false;
    if (m === 'kasir') return true;
    if (m === 'transfer') return !!(set.bank_rekening && set.bank_nama);
    if (m === 'qris_statis') return !!set.qris_statis_url;
    if (m === 'shopeepay') return gw && !!set.url_frontend;
    return GATEWAY[m] ? gw : false;
  });
}
// Format opsi menu (teks):  "# Nama Grup | wajib|opsional | maks"  lalu baris "Nama | harga | keterangan"
function parseOpsi_(txt) {
  const out = []; let g = null;
  String(txt || '').split(/\r?\n/).forEach(function (line) {
    const l = line.trim(); if (!l) return;
    if (l[0] === '#') {
      const p = l.slice(1).split('|').map(function (s) { return s.trim(); });
      g = { id: 'g' + out.length, nama: p[0] || 'Pilihan', wajib: /wajib/i.test(p[1] || ''), maks: Math.max(1, int_(p[2], /wajib/i.test(p[1] || '') ? 1 : 3)), pilihan: [] };
      out.push(g);
    } else if (g) {
      const p = l.split('|').map(function (s) { return s.trim(); });
      g.pilihan.push({ id: g.id + 'p' + g.pilihan.length, nama: p[0], harga: Math.max(0, int_(p[1])), ket: p[2] || '' });
    }
  });
  return out.filter(function (x) { return x.pilihan.length; });
}
function menuPub_(m) {
  const stok = m.stok_porsi === '' || m.stok_porsi === null || m.stok_porsi === undefined ? null : int_(m.stok_porsi);
  return { id: String(m.id), kat: String(m.kategori_id || ''), nama: String(m.nama || ''), desk: String(m.deskripsi || ''), harga: int_(m.harga), coret: int_(m.harga_coret),
    foto: String(m.foto_url || ''), stok: stok, ada: yes_(m.tersedia) && (stok === null || stok > 0), unggul: yes_(m.unggulan), opsi: parseOpsi_(m.opsi), urut: num_(m.urutan) };
}
function byUrut_(a, b) { return num_(a.urutan) - num_(b.urutan) || String(a.nama).localeCompare(String(b.nama)); }
function buildBoot_() {
  const set = settings_(), pub = {};
  SETTING_PUBLIK.forEach(function (k) { pub[k] = set[k]; });
  pub.metode = metodeTersedia_(set);
  const kat = tbl_('Kategori').rows.filter(function (k) { return String(k.status || 'aktif') === 'aktif'; }).sort(byUrut_)
    .map(function (k) { return { id: String(k.id), nama: String(k.nama) }; });
  const katSet = {}; kat.forEach(function (k) { katSet[k.id] = 1; });
  const menu = tbl_('Menu').rows.filter(function (m) { return String(m.status || 'aktif') === 'aktif' && katSet[String(m.kategori_id)]; }).sort(byUrut_).map(menuPub_);
  const pl = tbl_('PriceList').rows.filter(function (p) { return String(p.status || 'aktif') === 'aktif'; }).sort(byUrut_).map(function (p) {
    return { id: String(p.id), grup: String(p.grup || 'Lainnya'), nama: String(p.nama), desk: String(p.deskripsi || ''), harga: int_(p.harga), coret: int_(p.harga_coret), satuan: String(p.satuan || ''), foto: String(p.foto_url || ''), unggul: yes_(p.unggulan) };
  });
  const now = Date.now();
  const promo = tbl_('Promo').rows.filter(function (p) { return String(p.status) === 'aktif' && yes_(p.tampil) && (!ts_(p.mulai) || ts_(p.mulai) <= now) && (!ts_(p.selesai) || ts_(p.selesai) + 86400e3 > now); })
    .map(function (p) { return { kode: String(p.kode), nama: String(p.nama), tipe: String(p.tipe), nilai: num_(p.nilai), min: int_(p.min_belanja), banner: String(p.banner_url || '') }; });
  return { set: pub, kat: kat, menu: menu, pl: pl, promo: promo, at: now };
}
function apiBoot_() {
  const key = 'boot_' + ver_('menu');
  let b = CacheX.get(key);
  if (!b) { b = buildBoot_(); CacheX.put(key, b, 3600); }
  return ok_(b);
}

// =====================================================================
// 15. SESI MEJA (QR) — token meja HMAC, PIN opsional, batas perangkat
// =====================================================================
function mejaTok_(t) { const p = readToken_(t); return p && p.k === 'm' ? { s: p.s, j: p.j, n: p.n, d: p.d } : null; }
function sesiAktif_(sesiId) {
  const r = findRow_('SesiMeja', 'id', sesiId, 300);
  if (!r || String(r.status) !== 'aktif') return null;
  const ttl = num_(settings_().ttl_sesi_menit, 180) * 60000;
  if (ttl > 0 && ts_(r.aktivitas_terakhir || r.dibuka_pada) + ttl < Date.now()) return null;
  return r;
}
function apiMejaMasuk_(ctx, d) {
  const kode = str_(d.kode, 40), dev = str_(d.dev, 40) || 'x';
  const L = live_(), mj = L.meja.filter(function (x) { return x.kode === kode; })[0];
  if (!kode || !mj || !mj.aktif) return fail_('QR meja tidak dikenali. Silakan minta bantuan kasir.', 'QR');
  const base = { meja: { id: mj.id, no: mj.no } };
  const s = mj.sesi;
  if (!s) return ok_(Object.assign(base, { aktif: false }));
  if (s.pin) {
    if (!d.pin) return ok_(Object.assign(base, { aktif: true, perluPin: true }));
    const c = cache_(), fk = 'pf_' + mj.id, gagal = Number(c.get(fk) || 0);
    if (gagal >= 5) return fail_('Terlalu banyak PIN salah. Tunggu 5 menit atau minta bantuan kasir.', 'PIN_LOCK');
    if (!samaAman_(str_(d.pin, 8), String(s.pin))) { c.put(fk, String(gagal + 1), 300); return fail_('PIN meja salah. Minta PIN ke kasir.', 'PIN'); }
    c.remove(fk);
  }
  const dev0 = s.perangkat || [];
  if (dev0.indexOf(dev) === -1) {
    if (!s.multi && dev0.length >= 1) return fail_('Meja ini sedang dipakai pemesan lain. Minta kasir mengizinkan beberapa perangkat.', 'MULTI');
    if (s.maks > 0 && dev0.length >= s.maks) return fail_('Jumlah perangkat untuk meja ini sudah penuh.', 'MAKS');
    withLock_(function () {
      const row = findRow_('SesiMeja', 'id', s.id, 300);
      if (!row || String(row.status) !== 'aktif') err_('Sesi meja sudah ditutup. Minta kasir membuka meja Anda.', 'SESI_TUTUP');
      const arr = jparse_(row.perangkat, []) || [];
      if (arr.indexOf(dev) === -1) { arr.push(dev); patch_('SesiMeja', row._r, s.id, { perangkat: JSON.stringify(arr), aktivitas_terakhir: new Date() }); bump_('live'); }
    });
  }
  const n = Date.now();
  return ok_(Object.assign(base, { aktif: true, t: signToken_({ k: 'm', s: s.id, j: mj.id, n: mj.no, d: dev, i: n, x: n + 24 * 3600e3 }), tamu: s.tamu || 0 }));
}
function apiPanggilPelayan_(ctx, d) {
  const m = mejaTok_(d.t); if (!m) return fail_('Sesi meja tidak valid. Scan ulang QR meja.', 'MEJA');
  const c = cache_(), rk = 'bt_' + m.s;
  if (c.get(rk)) return ok_(null, 'Pelayan sudah dipanggil. Mohon tunggu sebentar.');
  c.put(rk, '1', 60);
  const list = (CacheX.get('bantuan') || []).filter(function (b) { return Date.now() - b.at < 30 * 60000; });
  list.push({ id: uid_('B'), mn: m.n, sesi: m.s, at: Date.now() });
  CacheX.put('bantuan', list.slice(-30), 3600);
  bump_('live');
  return ok_(null, 'Pelayan akan segera datang ke meja ' + m.n + '.');
}

// =====================================================================
// 16. HITUNG HARGA — selalu di server (angka dari browser tidak dipercaya)
// =====================================================================
function cekPromo_(kode, subtotal, rows) {
  const k = str_(kode, 30).toUpperCase(); if (!k) return null;
  const p = rows.filter(function (r) { return String(r.kode || '').toUpperCase() === k; })[0];
  if (!p || String(p.status) !== 'aktif') err_('Kode promo "' + k + '" tidak ditemukan atau tidak aktif.', 'PROMO');
  const now = Date.now();
  if (ts_(p.mulai) && ts_(p.mulai) > now) err_('Promo "' + k + '" belum dimulai.', 'PROMO');
  if (ts_(p.selesai) && ts_(p.selesai) + 86400e3 <= now) err_('Promo "' + k + '" sudah berakhir.', 'PROMO');
  if (int_(p.kuota) > 0 && int_(p.terpakai) >= int_(p.kuota)) err_('Kuota promo "' + k + '" sudah habis.', 'PROMO');
  if (subtotal < int_(p.min_belanja)) err_('Promo "' + k + '" berlaku minimal belanja ' + rp_(p.min_belanja) + '.', 'PROMO');
  let dsk = String(p.tipe) === 'persen' ? Math.floor(subtotal * num_(p.nilai) / 100) : int_(p.nilai);
  if (int_(p.maks_diskon) > 0) dsk = Math.min(dsk, int_(p.maks_diskon));
  return { kode: k, nama: String(p.nama || ''), diskon: Math.max(0, Math.min(dsk, subtotal)), row: p };
}
function totals_(sub, dPromo, dManual, set) {
  const base = Math.max(0, sub - dPromo - dManual);
  const p = num_(set.pajak_persen) / 100, l = num_(set.layanan_persen) / 100;
  const lyn = Math.round(base * l);
  let pjk, tot;
  if (yes_(set.harga_termasuk_pajak)) { tot = base + lyn; pjk = Math.round(tot - tot / (1 + p)); }
  else { pjk = Math.round((base + lyn) * p); tot = base + lyn + pjk; }
  return { pajak: pjk, layanan: lyn, total: tot };
}
// items: [{m: menuId, q: qty, o: [opsiId], c: catatan}]
function hitung_(items, promoKode, set, menuRows, promoRows) {
  if (!Array.isArray(items) || !items.length) err_('Keranjang masih kosong.', 'KOSONG');
  if (items.length > 40) err_('Terlalu banyak baris pesanan (maks. 40).', 'BANYAK');
  const byId = {}; menuRows.forEach(function (m) { byId[String(m.id)] = m; });
  const pakai = {}, lines = [];
  items.forEach(function (it) {
    const m = byId[String(it.m)];
    if (!m || String(m.status || 'aktif') !== 'aktif') err_('Ada menu yang sudah tidak tersedia. Hapus dari keranjang lalu coba lagi.', 'MENU');
    const q = int_(it.q); if (q < 1 || q > 99) err_('Jumlah "' + m.nama + '" tidak valid.', 'QTY');
    if (!yes_(m.tersedia)) err_('"' + m.nama + '" sedang habis.', 'HABIS', { menu: m.id });
    const grup = parseOpsi_(m.opsi), pilih = Array.isArray(it.o) ? it.o.map(String) : [];
    let tambah = 0; const teks = [];
    grup.forEach(function (g) {
      const dipilih = g.pilihan.filter(function (p) { return pilih.indexOf(p.id) > -1; });
      if (g.wajib && dipilih.length < 1) err_('Pilih "' + g.nama + '" untuk ' + m.nama + '.', 'OPSI');
      if (dipilih.length > g.maks) err_('Pilihan "' + g.nama + '" maksimal ' + g.maks + '.', 'OPSI');
      dipilih.forEach(function (p) { tambah += p.harga; teks.push(p.nama); });
    });
    const valid = {}; grup.forEach(function (g) { g.pilihan.forEach(function (p) { valid[p.id] = 1; }); });
    if (pilih.some(function (id) { return !valid[id]; })) err_('Opsi "' + m.nama + '" sudah berubah. Pilih ulang opsinya.', 'OPSI');
    pakai[m.id] = (pakai[m.id] || 0) + q;
    const unit = int_(m.harga) + tambah;
    lines.push({ menu: m, qty: q, unit: unit, opsi: teks.join(', '), catatan: str_(it.c, 150), subtotal: unit * q });
  });
  Object.keys(pakai).forEach(function (id) {
    const m = byId[id], st = m.stok_porsi;
    if (st !== '' && st !== null && st !== undefined && pakai[id] > int_(st)) err_(int_(st) > 0 ? 'Stok "' + m.nama + '" tinggal ' + int_(st) + ' porsi.' : '"' + m.nama + '" sedang habis.', 'STOK', { menu: id, sisa: int_(st) });
  });
  const sub = lines.reduce(function (a, l) { return a + l.subtotal; }, 0);
  const promo = promoKode ? cekPromo_(promoKode, sub, promoRows || tbl_('Promo').rows) : null;
  const dPromo = promo ? promo.diskon : 0;
  const t = totals_(sub, dPromo, 0, set);
  return { lines: lines, pakai: pakai, subtotal: sub, promo: promo, diskonPromo: dPromo, pajak: t.pajak, layanan: t.layanan, total: t.total };
}
function ringkasHitung_(h) {
  return { sub: h.subtotal, promo: h.promo ? { kode: h.promo.kode, nama: h.promo.nama, diskon: h.promo.diskon } : null, dp: h.diskonPromo, pjk: h.pajak, lyn: h.layanan, tot: h.total,
    items: h.lines.map(function (l) { return { m: String(l.menu.id), n: String(l.menu.nama), h: l.unit, q: l.qty, o: l.opsi, s: l.subtotal }; }) };
}
function apiPromoCek_(ctx, d) {
  const h = hitung_(d.items, d.kode, settings_(), tbl_('Menu').rows, tbl_('Promo').rows);
  return ok_(ringkasHitung_(h), h.promo ? 'Promo "' + h.promo.kode + '" dipakai: hemat ' + rp_(h.promo.diskon) + '.' : '');
}

// =====================================================================
// 17. BUAT PESANAN (pelanggan via QR & kasir manual)
// =====================================================================
function nextNo_() {
  const day = fmt_(Date.now(), 'yyMMdd'), cur = String(PROPS.getProperty('SEQ_PSN') || '').split(':');
  let n;
  if (cur[0] === day) n = Number(cur[1]) + 1;
  else {
    n = 1;
    tail_('Pesanan', 600).rows.forEach(function (r) { const m = String(r.id).match(/^CF-(\d{6})-(\d+)$/); if (m && m[1] === day) n = Math.max(n, Number(m[2]) + 1); });
  }
  PROPS.setProperty('SEQ_PSN', day + ':' + n);
  return n;
}
// Dipanggil DI DALAM lock. info: {sesiId, mejaId, mejaNo, items, nama, kontak, email, catatan, promo, tamu, sumber, kasir}
function buatPesanan_(ctx, info) {
  const set = settings_(), menuT = tbl_('Menu', true);
  const h = hitung_(info.items, info.promo, set, menuT.rows, info.promo ? tbl_('Promo', true).rows : []);
  const now = Date.now(), seq = nextNo_();
  const id = 'CF-' + fmt_(now, 'yyMMdd') + '-' + pad_(seq, 4), np = 'A-' + pad_(seq, 3);
  let stokBerubah = false;
  Object.keys(h.pakai).forEach(function (mid) {
    const m = menuT.rows.filter(function (r) { return String(r.id) === mid; })[0];
    if (m.stok_porsi !== '' && m.stok_porsi !== null && m.stok_porsi !== undefined) { patch_('Menu', m._r, mid, { stok_porsi: int_(m.stok_porsi) - h.pakai[mid], diperbarui: new Date() }); stokBerubah = true; }
  });
  if (h.promo) patch_('Promo', h.promo.row._r, h.promo.row.id, { terpakai: int_(h.promo.row.terpakai) + 1 });
  const by = ctx.user ? ctx.user.nama : '';
  const o = {
    id: id, no_panggil: np, sesi_id: info.sesiId || '', meja_id: info.mejaId || '', meja_no: String(info.mejaNo || ''), sumber: info.sumber,
    nama_pelanggan: str_(info.nama, 60), kontak: waOf_(info.kontak), email: emailOf_(info.email), catatan: str_(info.catatan, 200),
    subtotal: h.subtotal, promo_kode: h.promo ? h.promo.kode : '', diskon_promo: h.diskonPromo, diskon_manual: 0, pajak: h.pajak, layanan: h.layanan, total: h.total,
    status_pesanan: 'baru', status_bayar: 'belum', metode_bayar: '', kasir: by, dibuat: new Date(now), diperbarui: new Date(now), waktu_siap: '', alasan_batal: '',
    riwayat: JSON.stringify([{ s: 'baru', by: by || 'Pelanggan', at: now }])
  };
  append_('Pesanan', [o]);
  append_('PesananItem', h.lines.map(function (l, i) {
    return { id: id + '-' + (i + 1), pesanan_id: id, menu_id: String(l.menu.id), nama: String(l.menu.nama), harga: l.unit, qty: l.qty, opsi: l.opsi, catatan: l.catatan, subtotal: l.subtotal, dibuat: new Date(now) };
  }));
  if (info.sesiId) {
    const s = findRow_('SesiMeja', 'id', info.sesiId, 300);
    if (s) { const ch = { aktivitas_terakhir: new Date() }; if (int_(info.tamu) > 0) ch.tamu = Math.min(99, int_(info.tamu)); patch_('SesiMeja', s._r, info.sesiId, ch); }
  }
  bump_('live', 'trx'); if (stokBerubah) bump_('menu');
  if (o.nama_pelanggan && (o.kontak || o.email)) {
    const pel = { nama: o.nama_pelanggan, kontak: o.kontak, email: o.email, total: h.total };
    _AFTER.push(function () { withLock_(function () { upsertPelanggan_(pel); }); });
  }
  o.items = h.lines.map(function (l, i) { return { id: id + '-' + (i + 1), menu_id: l.menu.id, nama: l.menu.nama, harga: l.unit, qty: l.qty, opsi: l.opsi, catatan: l.catatan, subtotal: l.subtotal }; });
  return o;
}
function upsertPelanggan_(p) {
  const t = tbl_('Pelanggan', true).rows;
  const r = t.filter(function (x) { return (p.kontak && waOf_(x.kontak) === p.kontak) || (p.email && String(x.email).toLowerCase() === p.email); })[0];
  if (r) patch_('Pelanggan', r._r, r.id, { nama: p.nama, email: p.email || r.email, kontak: p.kontak || r.kontak, jumlah_pesanan: int_(r.jumlah_pesanan) + 1, total_belanja: int_(r.total_belanja) + p.total, terakhir: new Date() });
  else append_('Pelanggan', [{ id: uid_('P'), nama: p.nama, kontak: p.kontak, email: p.email, jumlah_pesanan: 1, total_belanja: p.total, pertama: new Date(), terakhir: new Date() }]);
}
function apiPesananBuat_(ctx, d) {
  const m = mejaTok_(d.t);
  if (!m) return fail_('Sesi meja tidak valid. Silakan scan ulang QR di meja Anda.', 'MEJA');
  const c = cache_(), idem = str_(d.idem, 60);
  if (idem) { const hit = c.get('idem_' + idem); if (hit) return JSON.parse(hit); }
  const rk = 'rl_' + m.s, n = Number(c.get(rk) || 0);
  if (n >= 15) return fail_('Terlalu banyak pesanan dalam waktu singkat. Tunggu beberapa menit.', 'RATE');
  const res = withLock_(function () {
    const s = sesiAktif_(m.s);
    if (!s) err_('Sesi meja sudah ditutup. Minta kasir membuka meja Anda kembali.', 'SESI_TUTUP');
    const o = buatPesanan_(ctx, { sesiId: m.s, mejaId: m.j, mejaNo: m.n, items: d.items, nama: d.nama, kontak: d.kontak, email: d.email, catatan: d.catatan, promo: d.promo, tamu: d.tamu, sumber: 'qr' });
    return ok_(custOrder_(viewOrder_(o, o.items), []), 'Pesanan diterima! Nomor antrean ' + o.no_panggil + '.');
  });
  c.put(rk, String(n + 1), 600);
  if (idem && res.ok) c.put('idem_' + idem, JSON.stringify(res), 600);
  res._wrote = true;
  return res;
}

// =====================================================================
// 18. TAMPILAN PESANAN (staf & pelanggan)
// =====================================================================
function viewOrder_(p, items) {
  return {
    id: String(p.id), np: String(p.no_panggil || ''), sesi: String(p.sesi_id || ''), mj: String(p.meja_id || ''), mn: String(p.meja_no || ''), src: String(p.sumber || ''),
    nama: String(p.nama_pelanggan || ''), kontak: String(p.kontak || ''), email: String(p.email || ''), cat: String(p.catatan || ''),
    sub: int_(p.subtotal), pk: String(p.promo_kode || ''), dp: int_(p.diskon_promo), dm: int_(p.diskon_manual), pjk: int_(p.pajak), lyn: int_(p.layanan), tot: int_(p.total),
    st: String(p.status_pesanan || 'baru'), sb: String(p.status_bayar || 'belum'), met: String(p.metode_bayar || ''), kasir: String(p.kasir || ''),
    dib: ts_(p.dibuat), upd: ts_(p.diperbarui), siap: ts_(p.waktu_siap), alasan: String(p.alasan_batal || ''), riw: jparse_(p.riwayat, []) || [],
    items: (items || []).map(function (i) { return { id: String(i.id), m: String(i.menu_id), n: String(i.nama), h: int_(i.harga), q: int_(i.qty), o: String(i.opsi || ''), c: String(i.catatan || ''), s: int_(i.subtotal) }; }),
    _r: p._r
  };
}
function trxView_(t) {
  return { id: String(t.id), psn: String(t.pesanan_id), met: String(t.metode), ref: String(t.ref_gateway || ''), jml: int_(t.jumlah), st: String(t.status),
    info: jparse_(t.info, {}) || {}, bukti: !!t.bukti_id, by: String(t.diverifikasi_oleh || ''), waktu: ts_(t.waktu), cat: String(t.catatan || ''), _r: t._r };
}
function custOrder_(v, trxs) {
  const tr = (trxs || []).filter(function (t) { return t.psn === v.id; }).sort(function (a, b) { return b.waktu - a.waktu; });
  const aktif = tr.filter(function (t) { return ['pending', 'verifikasi', 'tinjau', 'berhasil'].indexOf(t.st) > -1; })[0] || tr[0] || null;
  const P = cache_().get('panggil_last');
  const pg = P ? JSON.parse(P) : null;
  return { id: v.id, k: kunciPesanan_(v.id), np: v.np, mn: v.mn, nama: v.nama, cat: v.cat, sub: v.sub, pk: v.pk, dp: v.dp, dm: v.dm, pjk: v.pjk, lyn: v.lyn, tot: v.tot,
    st: v.st, sb: v.sb, met: v.met, dib: v.dib, siap: v.siap, alasan: v.alasan, items: v.items, riw: (v.riw || []).map(function (r) { return { s: r.s, at: r.at }; }), dipanggil: !!(pg && pg.id === v.id && Date.now() - pg.at < 10 * 60000),
    trx: aktif ? { id: aktif.id, met: aktif.met, st: aktif.st, jml: aktif.jml, info: aktif.info, bukti: aktif.bukti, cat: aktif.cat, waktu: aktif.waktu } : null };
}
function orderAkses_(id, k) {
  id = str_(id, 40);
  if (!id || !samaAman_(kunciPesanan_(id), String(k || ''))) err_('Akses pesanan tidak valid.', 'AKSES');
  const r = findRow_('Pesanan', 'id', id, 600);
  if (!r) err_('Pesanan tidak ditemukan.', 'NOTFOUND');
  return r;
}
function itemsOf_(id) {
  let it = tail_('PesananItem', 2500).rows.filter(function (i) { return String(i.pesanan_id) === id; });
  if (!it.length) it = tbl_('PesananItem').rows.filter(function (i) { return String(i.pesanan_id) === id; });
  return it;
}
function trxOf_(id) { return tail_('Transaksi', 1000).rows.filter(function (t) { return String(t.pesanan_id) === id; }).map(trxView_); }
function apiStatusMeja_(ctx, d) {
  const m = mejaTok_(d.t);
  if (!m) return fail_('Sesi meja tidak valid. Silakan scan ulang QR meja.', 'MEJA');
  const v = ver_('live');
  if (d.since && d.since === v) return ok_({ same: true, v: v });
  const L = live_();
  const mj = L.meja.filter(function (x) { return x.id === m.j; })[0];
  const aktif = !!(mj && mj.sesi && mj.sesi.id === m.s);
  const orders = L.orders.filter(function (o) { return o.sesi === m.s; }).map(function (o) { return custOrder_(o, L.trx); });
  return ok_({ v: v, aktif: aktif, meja: { id: m.j, no: m.n }, orders: orders });
}
function apiPesananLihat_(ctx, d) {
  const r = orderAkses_(d.id, d.k);
  return ok_(custOrder_(viewOrder_(r, itemsOf_(String(r.id))), trxOf_(String(r.id))));
}

// =====================================================================
// 19. PEMBAYARAN — kasir, transfer, QRIS statis, Midtrans (QRIS/e-wallet/VA)
// =====================================================================
function mtBase_() { return settings_().midtrans_mode === 'production' ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com'; }
function mtHeaders_() { return { Authorization: 'Basic ' + Utilities.base64Encode(prop_('MIDTRANS_SERVER_KEY') + ':'), Accept: 'application/json' }; }
function mtWaktu_(s) { if (!s) return 0; const t = Date.parse(String(s).replace(' ', 'T') + '+07:00'); return isNaN(t) ? 0 : t; }
function mtCharge_(ref, metode, jumlah, o, set) {
  const menit = Math.max(5, int_(set.batas_bayar_menit, 15));
  const body = { transaction_details: { order_id: ref, gross_amount: jumlah }, custom_expiry: { expiry_duration: menit, unit: 'minute' },
    customer_details: { first_name: str_(o.nama_pelanggan, 40) || ('Meja ' + (o.meja_no || '-')) } };
  const cb = set.url_frontend ? String(set.url_frontend).replace(/\/+$/, '') + '/?o=' + encodeURIComponent(o.id) + '&k=' + kunciPesanan_(String(o.id)) : '';
  if (metode === 'qris') { body.payment_type = 'qris'; body.qris = { acquirer: 'gopay' }; }
  else if (metode === 'gopay') { body.payment_type = 'gopay'; body.gopay = cb ? { enable_callback: true, callback_url: cb } : {}; }
  else if (metode === 'shopeepay') { body.payment_type = 'shopeepay'; body.shopeepay = { callback_url: cb }; }
  else if (metode.indexOf('va_') === 0) { body.payment_type = 'bank_transfer'; body.bank_transfer = { bank: metode.slice(3) }; }
  const r = UrlFetchApp.fetch(mtBase_() + '/v2/charge', { method: 'post', contentType: 'application/json', headers: mtHeaders_(), payload: JSON.stringify(body), muteHttpExceptions: true });
  const j = jparse_(r.getContentText(), {}) || {};
  if (!/^20[01]$/.test(String(j.status_code))) err_('Gateway pembayaran menolak permintaan: ' + (j.status_message || ('HTTP ' + r.getResponseCode())) + '. Coba metode lain.', 'GATEWAY');
  const act = {}; (j.actions || []).forEach(function (a) { act[a.name] = a.url; });
  const va = (j.va_numbers || [])[0] || {};
  const info = { qr: act['generate-qr-code'] || act['generate-qr-code-v2'] || '', deeplink: act['deeplink-redirect'] || '', qrs: j.qr_string || '', va: va.va_number || j.permata_va_number || '', bank: va.bank || (metode.indexOf('va_') === 0 ? metode.slice(3) : '') };
  return { info: info, exp: mtWaktu_(j.expiry_time) || (Date.now() + menit * 60000) };
}
function mtStatus_(ref) {
  const r = UrlFetchApp.fetch(mtBase_() + '/v2/' + encodeURIComponent(ref) + '/status', { method: 'get', headers: mtHeaders_(), muteHttpExceptions: true });
  return jparse_(r.getContentText(), {}) || {};
}
function mtExpire_(ref) { try { UrlFetchApp.fetch(mtBase_() + '/v2/' + encodeURIComponent(ref) + '/expire', { method: 'post', headers: mtHeaders_(), muteHttpExceptions: true }); } catch (e) { } }

function apiBayarBuat_(ctx, d) {
  const o = orderAkses_(d.id, d.k), set = settings_(), metode = str_(d.metode, 20);
  if (String(o.status_pesanan) === 'batal') return fail_('Pesanan ini sudah dibatalkan.', 'BATAL');
  if (String(o.status_bayar) === 'lunas') return ok_({ lunas: true }, 'Pesanan ini sudah lunas.');
  if (String(o.status_bayar) === 'verifikasi') return fail_('Bukti bayar Anda sedang diperiksa kasir. Mohon tunggu.', 'VERIF');
  if (metodeTersedia_(set).indexOf(metode) === -1) return fail_('Metode pembayaran ini sedang tidak tersedia.', 'METODE');
  const total = int_(o.total), now = Date.now(), trxs = trxOf_(String(o.id));
  const pend = trxs.filter(function (t) { return t.st === 'pending'; });
  const sama = pend.filter(function (t) { return t.met === metode && t.jml === total && (!t.info.exp || t.info.exp > now + 60000); })[0];
  if (sama) return ok_({ trx: { id: sama.id, met: sama.met, st: sama.st, jml: sama.jml, info: sama.info } });
  let info = {}, ref = '', exp = 0;
  if (GATEWAY[metode]) {
    ref = String(o.id) + '-' + acak_(5, '0123456789ABCDEFGHJKMNPQRSTVWXYZ');
    const g = mtCharge_(ref, metode, total, o, set); info = g.info; exp = g.exp;
  } else if (metode === 'transfer') { info = { bank: set.bank_nama, rek: set.bank_rekening, an: set.bank_atas_nama }; exp = now + int_(set.batas_bayar_menit, 15) * 60000 * 2; }
  else if (metode === 'qris_statis') { info = { qr: set.qris_statis_url, an: set.nama_aplikasi }; exp = now + int_(set.batas_bayar_menit, 15) * 60000 * 2; }
  info.exp = exp;
  const trxId = 'T' + fmt_(now, 'yyMMddHHmmss') + acak_(4, '0123456789ABCDEF');
  const gwLama = [];
  withLock_(function () {
    const row = findRow_('Pesanan', 'id', String(o.id), 600);
    if (String(row.status_bayar) === 'lunas') err_('Pesanan ini sudah lunas.', 'LUNAS');
    pend.forEach(function (t) {
      const tr = findRow_('Transaksi', 'id', t.id, 1000);
      if (tr && String(tr.status) === 'pending') { patch_('Transaksi', tr._r, t.id, { status: 'dibatalkan', diperbarui: new Date(), catatan: 'Diganti metode lain' }); if (GATEWAY[t.met] && t.ref) gwLama.push(t.ref); }
    });
    append_('Transaksi', [{ id: trxId, pesanan_id: String(o.id), metode: metode, ref_gateway: ref, jumlah: total, status: 'pending', info: JSON.stringify(info), waktu: new Date(now), diperbarui: new Date(now) }]);
    patch_('Pesanan', row._r, String(o.id), { status_bayar: 'menunggu', metode_bayar: metode, diperbarui: new Date() });
    bump_('live');
  });
  gwLama.forEach(mtExpire_);
  const res = ok_({ trx: { id: trxId, met: metode, st: 'pending', jml: total, info: info } });
  res._wrote = true;
  return res;
}
function apiBayarBukti_(ctx, d) {
  const o = orderAkses_(d.id, d.k), f = d.file || {};
  const tr = trxOf_(String(o.id)).filter(function (t) { return t.st === 'pending' && (t.met === 'transfer' || t.met === 'qris_statis'); })[0];
  if (!tr) return fail_('Tidak ada pembayaran transfer/QRIS yang menunggu bukti.', 'NOTRX');
  const type = String(f.type || ''), b64 = String(f.b64 || '');
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return fail_('Bukti harus berupa gambar JPG, PNG, atau WebP.', 'FILE');
  if (!b64 || b64.length > 2000000) return fail_('Ukuran gambar terlalu besar (maks. ±1,5 MB).', 'FILE');
  const blob = Utilities.newBlob(Utilities.base64Decode(b64), type, 'bukti-' + o.id + '-' + Date.now() + '.' + type.split('/')[1]);
  const file = DriveApp.getFolderById(prop_('FOLDER_BUKTI')).createFile(blob);
  withLock_(function () {
    const t = findRow_('Transaksi', 'id', tr.id, 1000), p = findRow_('Pesanan', 'id', String(o.id), 600);
    patch_('Transaksi', t._r, tr.id, { status: 'verifikasi', bukti_id: file.getId(), diperbarui: new Date() });
    if (String(p.status_bayar) !== 'lunas') patch_('Pesanan', p._r, String(o.id), { status_bayar: 'verifikasi', diperbarui: new Date() });
    bump_('live');
  });
  const res = ok_(null, 'Bukti terkirim. Kasir akan memeriksanya sebentar lagi.');
  res._wrote = true;
  return res;
}
function apiBayarCek_(ctx, d) {
  const o = orderAkses_(d.id, d.k);
  let wrote = false;
  if (String(o.status_bayar) !== 'lunas' && prop_('MIDTRANS_SERVER_KEY')) {
    trxOf_(String(o.id)).filter(function (t) { return t.st === 'pending' && GATEWAY[t.met] && t.ref; }).slice(0, 2).forEach(function (t) {
      const ck = 'ck_' + t.id; if (cache_().get(ck)) return; cache_().put(ck, '1', 4);
      if (prosesStatusGateway_(t, mtStatus_(t.ref))) wrote = true;
    });
  }
  const r = findRow_('Pesanan', 'id', String(o.id), 600);
  const res = ok_(custOrder_(viewOrder_(r, itemsOf_(String(r.id))), trxOf_(String(r.id))));
  if (wrote) res._wrote = true;
  return res;
}
// Terapkan status dari Midtrans ke transaksi. Return true bila ada perubahan.
function prosesStatusGateway_(t, st) {
  const ts = String(st.transaction_status || '');
  if (!ts || ts === 'pending') return false;
  if (ts === 'settlement' || (ts === 'capture' && String(st.fraud_status || 'accept') === 'accept')) {
    if (Math.round(num_(st.gross_amount)) !== t.jml) {
      withLock_(function () {
        const tr = findRow_('Transaksi', 'id', t.id, 1500); if (!tr || String(tr.status) === 'berhasil' || String(tr.status) === 'tinjau') return;
        patch_('Transaksi', tr._r, t.id, { status: 'tinjau', diperbarui: new Date(), catatan: 'Nominal dibayar ' + rp_(st.gross_amount) + ' ≠ tagihan ' + rp_(t.jml) });
        const p = findRow_('Pesanan', 'id', t.psn, 600); if (p && String(p.status_bayar) !== 'lunas') patch_('Pesanan', p._r, t.psn, { status_bayar: 'verifikasi', diperbarui: new Date() });
        bump_('live');
      });
      return true;
    }
    return markLunas_(t.id, 'Gateway', null);
  }
  if (['expire', 'cancel', 'deny', 'failure'].indexOf(ts) > -1) {
    let changed = false;
    withLock_(function () {
      const tr = findRow_('Transaksi', 'id', t.id, 1500); if (!tr || String(tr.status) !== 'pending') return;
      patch_('Transaksi', tr._r, t.id, { status: ts === 'expire' ? 'kedaluwarsa' : 'gagal', diperbarui: new Date() });
      const p = findRow_('Pesanan', 'id', t.psn, 600);
      const masihPending = trxOf_(t.psn).some(function (x) { return x.id !== t.id && (x.st === 'pending' || x.st === 'verifikasi'); });
      if (p && String(p.status_bayar) === 'menunggu' && !masihPending) patch_('Pesanan', p._r, t.psn, { status_bayar: 'belum', diperbarui: new Date() });
      bump_('live'); changed = true;
    });
    return changed;
  }
  return false;
}
// Tandai lunas (idempoten). by = nama petugas / 'Gateway'
function markLunas_(trxId, by, ctx) {
  let ok = false, email = null;
  withLock_(function () {
    const tr = findRow_('Transaksi', 'id', trxId, 1500);
    if (!tr || String(tr.status) === 'berhasil') return;
    const p = findRow_('Pesanan', 'id', String(tr.pesanan_id), 800);
    if (p && String(p.status_bayar) === 'lunas') {
      patch_('Transaksi', tr._r, trxId, { status: 'berhasil', diverifikasi_oleh: by, diperbarui: new Date(), catatan: 'PEMBAYARAN GANDA — perlu dikembalikan' });
      logAktivitas_(ctx || { user: { nama: by } }, 'BAYAR_GANDA', 'Transaksi', trxId, '', rp_(tr.jumlah), 'Pesanan ' + p.id + ' sudah lunas sebelumnya');
    } else {
      patch_('Transaksi', tr._r, trxId, { status: 'berhasil', diverifikasi_oleh: by, diperbarui: new Date() });
      if (p) {
        const riw = jparse_(p.riwayat, []) || []; riw.push({ s: 'lunas', by: by, at: Date.now() });
        patch_('Pesanan', p._r, String(p.id), { status_bayar: 'lunas', metode_bayar: String(tr.metode), kasir: ctx && ctx.user ? ctx.user.nama : p.kasir, diperbarui: new Date(), riwayat: JSON.stringify(riw) });
        if (p.email) email = String(p.id);
      }
    }
    bump_('live', 'trx'); ok = true;
  });
  if (email) antreStruk_(email, null);
  return ok;
}
function midtransWebhook_(b) {
  const key = prop_('MIDTRANS_SERVER_KEY');
  if (!key) return fail_('Gateway belum aktif.', 'GW');
  const sig = hexOf_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_512, String(b.order_id) + String(b.status_code) + String(b.gross_amount) + key));
  if (!samaAman_(sig, String(b.signature_key || ''))) { logError_('midtrans.webhook', new Error('Signature tidak cocok'), { order_id: b.order_id }); return fail_('Signature tidak valid.', 'SIG'); }
  const row = findRow_('Transaksi', 'ref_gateway', String(b.order_id), 1500);
  if (!row) return ok_({ ignored: true });
  prosesStatusGateway_(trxView_(row), mtStatus_(String(b.order_id)));       // verifikasi ulang server-ke-server
  return ok_({ received: true });
}

// =====================================================================
// 20. STRUK — PDF (HTML → PDF di server) & email (lewat antrean)
// =====================================================================
const LABEL_METODE = { tunai: 'Tunai', debit: 'Kartu Debit', kredit: 'Kartu Kredit', qris_kasir: 'QRIS (Kasir)', kasir: 'Bayar di Kasir', transfer: 'Transfer Bank', qris_statis: 'QRIS', qris: 'QRIS Dinamis', gopay: 'GoPay', shopeepay: 'ShopeePay', va_bca: 'VA BCA', va_bni: 'VA BNI', va_bri: 'VA BRI' };
function strukHtml_(v, set, sempit) {
  const lunas = v.sb === 'lunas';
  const baris = v.items.map(function (i) {
    return '<tr><td style="padding:6px 0"><b>' + i.q + '× ' + esc_(i.n) + '</b>' + (i.o ? '<br><span style="color:#6b7280;font-size:11px">' + esc_(i.o) + '</span>' : '') + (i.c ? '<br><span style="color:#9a3412;font-size:11px">Catatan: ' + esc_(i.c) + '</span>' : '') + '</td><td style="text-align:right;white-space:nowrap;vertical-align:top;padding:6px 0">' + rp_(i.s) + '</td></tr>';
  }).join('');
  const r = function (l, n, warna) { return '<tr><td style="padding:3px 0;color:' + (warna || '#4b5563') + '">' + l + '</td><td style="text-align:right;color:' + (warna || '#1f2937') + '">' + n + '</td></tr>'; };
  const logo = yes_(set.struk_tampil_logo) && set.logo_thumb_url ? '<img src="' + esc_(set.logo_thumb_url) + '" style="width:48px;height:48px;border-radius:12px;object-fit:cover"><br>' : '';
  return '<html><head><meta charset="utf-8"><style>body{font-family:Arial,Helvetica,sans-serif;color:#1f2937;font-size:12px;margin:0;padding:' + (sempit ? '8px' : '24px') + '}table{width:100%;border-collapse:collapse}</style></head><body>' +
    '<div style="max-width:' + (sempit ? '280px' : '420px') + ';margin:0 auto">' +
    '<div style="text-align:center">' + logo + '<div style="font-size:18px;font-weight:bold">' + esc_(set.nama_aplikasi) + '</div><div style="color:#6b7280">' + esc_(set.alamat) + (set.telepon ? '<br>' + esc_(set.telepon) : '') + '</div>' +
    '<div style="display:inline-block;margin-top:8px;padding:4px 12px;border-radius:99px;font-weight:bold;' + (lunas ? 'background:#dcfce7;color:#15803d' : 'background:#fef3c7;color:#92400e') + '">' + (lunas ? 'LUNAS • ' + esc_(LABEL_METODE[v.met] || v.met) : v.st === 'batal' ? 'DIBATALKAN' : 'BELUM LUNAS') + '</div></div>' +
    '<table style="margin-top:14px;background:#f3f4f6;border-radius:8px">' + r('No. Pesanan', '<b>' + esc_(v.id) + '</b>') + r('No. Antrean', '<b style="color:#c2410c">' + esc_(v.np) + '</b>') + r('Tanggal', fmt_(v.dib, 'dd MMM yyyy, HH:mm') + ' WIB') + r('Meja', esc_(v.mn || '-')) + (v.nama ? r('Pelanggan', esc_(v.nama)) : '') + '</table>' +
    '<div style="margin-top:12px;font-weight:bold;letter-spacing:.05em;color:#4b5563;font-size:11px">RINCIAN PESANAN</div><table>' + baris + '</table>' +
    '<table style="margin-top:8px;border-top:1px dashed #d1d5db">' + r('Subtotal', rp_(v.sub)) + (v.dp ? r('Diskon Promo' + (v.pk ? ' (' + esc_(v.pk) + ')' : ''), '-' + rp_(v.dp), '#15803d') : '') + (v.dm ? r('Diskon', '-' + rp_(v.dm), '#15803d') : '') +
    (v.lyn ? r('Biaya Layanan', rp_(v.lyn)) : '') + (v.pjk ? r((set.label_pajak || 'Pajak') + ' ' + num_(set.pajak_persen) + '%' + (yes_(set.harga_termasuk_pajak) ? ' (termasuk)' : ''), rp_(v.pjk)) : '') +
    '<tr><td style="padding-top:8px;font-size:15px;font-weight:bold">Total</td><td style="padding-top:8px;text-align:right;font-size:17px;font-weight:bold;color:#15803d">' + rp_(v.tot) + '</td></tr></table>' +
    '<p style="text-align:center;color:#6b7280;margin-top:16px">' + esc_(set.struk_footer) + '<br>Simpan struk ini sebagai bukti pembayaran yang sah.</p></div></body></html>';
}
function apiStrukPdf_(ctx, d) {
  const r = orderAkses_(d.id, d.k), v = viewOrder_(r, itemsOf_(String(r.id)));
  const blob = Utilities.newBlob(strukHtml_(v, settings_(), false), 'text/html', 'struk.html').getAs('application/pdf');
  return ok_({ nama: 'Struk-' + v.id + '.pdf', b64: Utilities.base64Encode(blob.getBytes()) });
}
function antreStruk_(orderId, emailTujuan) {
  try {
    const r = findRow_('Pesanan', 'id', orderId, 800); if (!r) return;
    const to = emailTujuan || String(r.email || ''); if (!to) return;
    const set = settings_(), v = viewOrder_(r, itemsOf_(orderId));
    antreEmail_({ to: to, subject: 'Struk ' + set.nama_aplikasi + ' — ' + v.id, html: strukHtml_(v, set, false) });
  } catch (e) { logError_('antreStruk', e); }
}
function apiStrukEmail_(ctx, d) {
  const r = orderAkses_(d.id, d.k), to = emailOf_(d.email);
  if (!to) return fail_('Alamat email tidak valid.', 'EMAIL');
  const c = cache_(), k = 'se_' + r.id, n = Number(c.get(k) || 0);
  if (n >= 3) return fail_('Struk pesanan ini sudah dikirim beberapa kali. Coba lagi nanti.', 'RATE');
  c.put(k, String(n + 1), 3600);
  antreStruk_(String(r.id), to);
  return ok_(null, 'Struk sedang dikirim ke ' + to + '.');
}

// =====================================================================
// 21. LAYAR ANTREAN (TV) — tanpa login, tanpa data pribadi
// =====================================================================
function apiAntrean_() {
  const L = live_(), set = settings_(), t0 = awalHari_(hariIni_());
  const hari = L.orders.filter(function (o) { return o.dib >= t0 && o.st !== 'batal'; });
  const P = cache_().get('panggil_last');
  return ok_({ v: ver_('live'), nama: set.nama_aplikasi, logo: set.logo_thumb_url, warna: set.warna_primer,
    proses: hari.filter(function (o) { return o.st === 'baru' || o.st === 'diproses'; }).map(function (o) { return { np: o.np, mn: o.mn }; }),
    siap: hari.filter(function (o) { return o.st === 'siap'; }).sort(function (a, b) { return b.siap - a.siap; }).map(function (o) { return { np: o.np, mn: o.mn }; }),
    panggil: P ? (function (p) { return { np: p.np, mn: p.mn, at: p.at }; })(JSON.parse(P)) : null });
}

// =====================================================================
// 22. SNAPSHOT "LIVE" — pesanan aktif, meja, transaksi (cache berversi)
//     Semua layar (kasir, dapur, pelanggan, TV) membaca dari sini.
// =====================================================================
let _LIVE = null;
function buildLive_() {
  const meja = tbl_('Meja').rows, sesi = tail_('SesiMeja', 300).rows.filter(function (s) { return String(s.status) === 'aktif'; });
  const psn = tail_('Pesanan', 600).rows, items = tail_('PesananItem', 2500).rows, trx = tail_('Transaksi', 1000).rows;
  const aprv = tail_('PersetujuanDiskon', 200).rows.filter(function (a) { return String(a.status) === 'menunggu'; });
  const t0 = awalHari_(hariIni_()), batas = t0 - 3 * 86400e3;
  const sesiAktif = {}; sesi.forEach(function (s) { sesiAktif[String(s.id)] = 1; });
  const keep = psn.filter(function (p) {
    const t = ts_(p.dibuat), st = String(p.status_pesanan), sb = String(p.status_bayar);
    if (t >= t0 || sesiAktif[String(p.sesi_id)]) return true;
    return t >= batas && ((st !== 'selesai' && st !== 'batal') || ['menunggu', 'verifikasi', 'belum'].indexOf(sb) > -1 && st !== 'batal');
  });
  const ids = {}; keep.forEach(function (p) { ids[String(p.id)] = []; });
  items.forEach(function (i) { const k = String(i.pesanan_id); if (ids[k]) ids[k].push(i); });
  const orders = keep.map(function (p) { return viewOrder_(p, ids[String(p.id)]); });
  const bySesi = {}; sesi.forEach(function (s) { bySesi[String(s.meja_id)] = s; });
  return {
    at: Date.now(),
    meja: meja.map(function (m) {
      const s = bySesi[String(m.id)];
      return { id: String(m.id), no: String(m.nomor), kap: int_(m.kapasitas), kode: String(m.kode_qr || ''), aktif: yes_(m.aktif),
        sesi: s ? { id: String(s.id), pin: String(s.pin || ''), multi: yes_(s.multi), maks: int_(s.maks_perangkat), perangkat: jparse_(s.perangkat, []) || [], tamu: int_(s.tamu),
          dibuka: ts_(s.dibuka_pada), by: String(s.dibuka_oleh || ''), akt: ts_(s.aktivitas_terakhir) } : null };
    }).sort(function (a, b) { return String(a.no).localeCompare(String(b.no), 'id', { numeric: true }); }),
    orders: orders,
    trx: trx.filter(function (t) { return ids[String(t.pesanan_id)]; }).map(trxView_),
    aprv: aprv.map(function (a) { return { id: String(a.id), psn: String(a.pesanan_id), by: String(a.diminta_oleh), tipe: String(a.tipe), nilai: num_(a.nilai), jml: int_(a.jumlah), alasan: String(a.alasan || ''), waktu: ts_(a.waktu) }; })
  };
}
function live_() {
  if (_LIVE && !_BUMPED.live) return _LIVE;
  _BUMPED.live = 0;
  const v = ver_('live'), key = 'live_' + v, c = cache_();
  let s = CacheX.get(key);
  if (!s) {
    if (c.get('lb_' + v)) { for (let i = 0; i < 8 && !s; i++) { Utilities.sleep(250); s = CacheX.get(key); } }
    if (!s) { c.put('lb_' + v, '1', 15); s = buildLive_(); s.v = v; CacheX.put(key, s, 1800); }
  }
  return (_LIVE = s);
}

// =====================================================================
// 23. DATA LIVE UNTUK STAF (polling berversi: since = versi terakhir)
// =====================================================================
function apiStafLive_(ctx, d) {
  const v = ver_('live');
  if (d.since && d.since === v) return ok_({ same: true, v: v });
  const L = live_(), set = settings_(), role = ctx.user.role;
  const P = cache_().get('panggil_last');
  const out = { v: v, at: Date.now(), role: role, panggil: P ? JSON.parse(P) : null,
    cfg: { limP: num_(set.batas_diskon_kasir_persen), limN: int_(set.batas_diskon_kasir_nominal), ambang: int_(set.ambang_waktu_tunggu_menit, 15), tahan: yes_(set.tahan_dapur_sampai_lunas) } };
  const strip = function (o) { const x = {}; Object.keys(o).forEach(function (k) { if (k !== '_r' && (role === 'admin' || (k !== 'kontak' && k !== 'email'))) x[k] = o[k]; }); return x; };
  if (role === 'dapur') {
    const tahan = yes_(set.tahan_dapur_sampai_lunas);
    out.orders = L.orders.filter(function (o) { return ['baru', 'diproses', 'siap'].indexOf(o.st) > -1 && (!tahan || o.sb === 'lunas'); }).map(strip);
  } else {
    out.orders = L.orders.map(strip);
    out.meja = L.meja.map(function (m) { return { id: m.id, no: m.no, kap: m.kap, aktif: m.aktif, sesi: m.sesi ? { id: m.sesi.id, pin: m.sesi.pin, multi: m.sesi.multi, maks: m.sesi.maks, nDev: m.sesi.perangkat.length, tamu: m.sesi.tamu, dibuka: m.sesi.dibuka, by: m.sesi.by } : null }; });
    out.trx = L.trx.filter(function (t) { return t.st === 'verifikasi' || t.st === 'tinjau' || t.st === 'pending'; }).map(strip);
    out.aprv = L.aprv;
    out.bantuan = (CacheX.get('bantuan') || []).filter(function (b) { return Date.now() - b.at < 30 * 60000; });
  }
  return ok_(out);
}

// =====================================================================
// 24. SESI MEJA — buka / tutup (kasir & admin)
// =====================================================================
function pin4_() { return acak_(4, '0123456789'); }
function bukaSesi_(ctx, mejaId, opt) {
  const set = settings_(), m = findRow_('Meja', 'id', mejaId);
  if (!m || !yes_(m.aktif)) err_('Meja tidak ditemukan atau nonaktif.', 'MEJA');
  const ada = tail_('SesiMeja', 300).rows.filter(function (s) { return String(s.meja_id) === String(mejaId) && String(s.status) === 'aktif'; })[0];
  if (ada) err_('Meja ' + m.nomor + ' sudah punya sesi aktif.', 'SESI_ADA');
  const multi = opt.multi === undefined ? yes_(set.multi_pelanggan_per_meja) : !!opt.multi;
  const s = { id: uid_('S'), meja_id: String(m.id), meja_no: String(m.nomor), pin: yes_(set.pin_meja_aktif) ? pin4_() : '', status: 'aktif', multi: multi ? 'Y' : 'N',
    maks_perangkat: opt.maks !== undefined ? int_(opt.maks) : int_(set.maks_perangkat_per_sesi), perangkat: '[]', tamu: int_(opt.tamu),
    dibuka_oleh: ctx.user ? ctx.user.nama : '', dibuka_pada: new Date(), aktivitas_terakhir: new Date() };
  append_('SesiMeja', [s]);
  patch_('Meja', m._r, String(m.id), { status_meja: 'terisi' });
  bump_('live');
  logAktivitas_(ctx, 'BUKA_SESI', 'Meja', m.nomor, '', s.id, '');
  return s;
}
function apiMejaBuka_(ctx, d) {
  const s = bukaSesi_(ctx, str_(d.mejaId, 40), { multi: d.multi, maks: d.maks, tamu: d.tamu });
  return ok_({ sesi: { id: s.id, pin: s.pin, multi: s.multi === 'Y' } }, 'Sesi meja ' + s.meja_no + ' dibuka.' + (s.pin ? ' PIN: ' + s.pin : ''));
}
function apiMejaTutup_(ctx, d) {
  const mejaId = str_(d.mejaId, 40);
  const s = tail_('SesiMeja', 300).rows.filter(function (x) { return String(x.meja_id) === mejaId && String(x.status) === 'aktif'; })[0];
  if (!s) return fail_('Meja ini tidak punya sesi aktif.', 'NOSESI');
  const belum = tail_('Pesanan', 600).rows.filter(function (p) { return String(p.sesi_id) === String(s.id) && String(p.status_pesanan) !== 'batal' && String(p.status_bayar) !== 'lunas' && String(p.status_bayar) !== 'refund'; });
  if (belum.length && !d.paksa) return fail_(belum.length + ' pesanan di meja ini belum lunas.', 'UNPAID', belum.map(function (p) { return { id: String(p.id), np: String(p.no_panggil), tot: int_(p.total) }; }));
  const alasan = str_(d.alasan, 200);
  if (belum.length && alasan.length < 3) return fail_('Isi alasan menutup paksa meja yang belum lunas.', 'ALASAN');
  patch_('SesiMeja', s._r, String(s.id), { status: 'ditutup', ditutup_oleh: ctx.user.nama, ditutup_pada: new Date(), alasan_tutup: alasan });
  const m = findRow_('Meja', 'id', mejaId); if (m) patch_('Meja', m._r, mejaId, { status_meja: 'tersedia' });
  bump_('live');
  logAktivitas_(ctx, belum.length ? 'TUTUP_PAKSA_SESI' : 'TUTUP_SESI', 'Meja', s.meja_no, belum.length ? belum.length + ' pesanan belum lunas' : '', 'ditutup', alasan);
  return ok_(null, 'Sesi meja ' + s.meja_no + ' ditutup.');
}

// =====================================================================
// 25. STATUS PESANAN (kasir & dapur), panggil nomor, batal
// =====================================================================
const ALUR_STATUS = { baru: ['diproses', 'siap', 'selesai'], diproses: ['siap', 'selesai', 'baru'], siap: ['selesai', 'diproses'], selesai: ['siap'] };
function apiPesananStatus_(ctx, d) {
  const id = str_(d.id, 40), ke = str_(d.st, 20);
  const r = findRow_('Pesanan', 'id', id, 600);
  if (!r) return fail_('Pesanan tidak ditemukan.', 'NOTFOUND');
  const dari = String(r.status_pesanan);
  if (dari === ke) return ok_(null);
  if (dari === 'batal') return fail_('Pesanan ini sudah dibatalkan.', 'BATAL');
  if ((ALUR_STATUS[dari] || []).indexOf(ke) === -1) return fail_('Perubahan status tidak diizinkan.', 'ALUR');
  if (ctx.user.role === 'dapur' && ke === 'selesai' && dari !== 'siap') return fail_('Tandai siap dulu sebelum selesai.', 'ALUR');
  const riw = jparse_(r.riwayat, []) || []; riw.push({ s: ke, by: ctx.user.nama, at: Date.now() });
  const ch = { status_pesanan: ke, diperbarui: new Date(), riwayat: JSON.stringify(riw) };
  if (ke === 'siap') ch.waktu_siap = new Date();
  patch_('Pesanan', r._r, id, ch);
  if (ke === 'siap') setPanggil_(r);
  bump_('live', 'trx');
  return ok_(null);
}
function setPanggil_(r) {
  const p = { id: String(r.id), np: String(r.no_panggil), mn: String(r.meja_no), at: Date.now() };
  cache_().put('panggil_last', JSON.stringify(p), 21600);
}
function apiPesananPanggil_(ctx, d) {
  const r = findRow_('Pesanan', 'id', str_(d.id, 40), 600);
  if (!r) return fail_('Pesanan tidak ditemukan.', 'NOTFOUND');
  setPanggil_(r); bump_('live');
  return ok_(null, 'Nomor ' + r.no_panggil + ' dipanggil.');
}
function kembalikanStok_(orderId) {
  const it = itemsOf_(orderId), menuT = tbl_('Menu', true), qty = {};
  it.forEach(function (i) { qty[String(i.menu_id)] = (qty[String(i.menu_id)] || 0) + int_(i.qty); });
  let ubah = false;
  Object.keys(qty).forEach(function (mid) {
    const m = menuT.rows.filter(function (x) { return String(x.id) === mid; })[0];
    if (m && m.stok_porsi !== '' && m.stok_porsi !== null) { patch_('Menu', m._r, mid, { stok_porsi: int_(m.stok_porsi) + qty[mid], diperbarui: new Date() }); ubah = true; }
  });
  if (ubah) bump_('menu');
}
function batalkanTrxPending_(orderId, alasan) {
  const ref = [];
  tail_('Transaksi', 1000).rows.filter(function (t) { return String(t.pesanan_id) === orderId && String(t.status) === 'pending'; }).forEach(function (t) {
    patch_('Transaksi', t._r, String(t.id), { status: 'dibatalkan', diperbarui: new Date(), catatan: alasan });
    if (GATEWAY[String(t.metode)] && t.ref_gateway) ref.push(String(t.ref_gateway));
  });
  if (ref.length) _AFTER.push(function () { ref.forEach(mtExpire_); });
}
function apiPesananBatal_(ctx, d) {
  const id = str_(d.id, 40), alasan = str_(d.alasan, 200);
  if (alasan.length < 3) return fail_('Alasan pembatalan wajib diisi.', 'ALASAN');
  const r = findRow_('Pesanan', 'id', id, 600);
  if (!r) return fail_('Pesanan tidak ditemukan.', 'NOTFOUND');
  const st = String(r.status_pesanan), sb = String(r.status_bayar);
  if (st === 'batal') return fail_('Pesanan sudah dibatalkan.', 'BATAL');
  if ((st === 'siap' || st === 'selesai') && !d.konfirmasi) return fail_('Pesanan sudah ' + (st === 'siap' ? 'siap disajikan' : 'selesai') + '. Yakin tetap dibatalkan?', 'KONFIRMASI');
  if (st === 'baru') kembalikanStok_(id);
  batalkanTrxPending_(id, 'Pesanan dibatalkan');
  const riw = jparse_(r.riwayat, []) || []; riw.push({ s: 'batal', by: ctx.user.nama, at: Date.now() });
  const sbBaru = sb === 'lunas' ? 'refund' : 'batal';
  patch_('Pesanan', r._r, id, { status_pesanan: 'batal', status_bayar: sbBaru, alasan_batal: alasan, diperbarui: new Date(), riwayat: JSON.stringify(riw) });
  bump_('live', 'trx');
  logAktivitas_(ctx, 'BATAL_PESANAN', 'Pesanan', id, { status: st, bayar: sb, total: int_(r.total) }, { status: 'batal', bayar: sbBaru }, alasan);
  return ok_(null, sbBaru === 'refund' ? 'Pesanan dibatalkan. Pesanan ini sudah dibayar — lakukan pengembalian dana.' : 'Pesanan dibatalkan.');
}

// =====================================================================
// 26. PESANAN MANUAL (kasir) & DISKON MANUAL (dengan batas & persetujuan)
// =====================================================================
function apiPesananManual_(ctx, d) {
  let sesiId = '', mejaId = '', mejaNo = 'Bawa Pulang';
  if (d.mejaId) {
    const m = findRow_('Meja', 'id', str_(d.mejaId, 40));
    if (!m) return fail_('Meja tidak ditemukan.', 'MEJA');
    mejaId = String(m.id); mejaNo = String(m.nomor);
    let s = tail_('SesiMeja', 300).rows.filter(function (x) { return String(x.meja_id) === mejaId && String(x.status) === 'aktif'; })[0];
    if (!s) s = bukaSesi_(ctx, mejaId, { tamu: d.tamu });
    sesiId = String(s.id);
  }
  const o = buatPesanan_(ctx, { sesiId: sesiId, mejaId: mejaId, mejaNo: mejaNo, items: d.items, nama: d.nama, kontak: d.kontak, email: d.email, catatan: d.catatan, promo: d.promo, tamu: d.tamu, sumber: 'kasir' });
  const v = viewOrder_(o, o.items); delete v._r;
  return ok_(v, 'Pesanan ' + o.id + ' dibuat (antrean ' + o.no_panggil + ').');
}
function terapkanDiskon_(ctx, r, jumlah, alasan) {
  const set = settings_(), sub = int_(r.subtotal), dp = int_(r.diskon_promo);
  jumlah = Math.max(0, Math.min(int_(jumlah), sub - dp));
  const t = totals_(sub, dp, jumlah, set);
  batalkanTrxPending_(String(r.id), 'Total berubah (diskon)');
  const ch = { diskon_manual: jumlah, pajak: t.pajak, layanan: t.layanan, total: t.total, diperbarui: new Date() };
  if (String(r.status_bayar) === 'menunggu') ch.status_bayar = 'belum';
  patch_('Pesanan', r._r, String(r.id), ch);
  bump_('live', 'trx');
  logAktivitas_(ctx, 'DISKON_MANUAL', 'Pesanan', r.id, { diskon: int_(r.diskon_manual), total: int_(r.total) }, { diskon: jumlah, total: t.total }, alasan);
  return t;
}
function apiPesananDiskon_(ctx, d) {
  const r = findRow_('Pesanan', 'id', str_(d.id, 40), 600);
  if (!r) return fail_('Pesanan tidak ditemukan.', 'NOTFOUND');
  if (String(r.status_bayar) === 'lunas' || String(r.status_pesanan) === 'batal') return fail_('Diskon tidak bisa diubah untuk pesanan yang sudah lunas/batal.', 'FINAL');
  const alasan = str_(d.alasan, 200); if (alasan.length < 3) return fail_('Alasan diskon wajib diisi.', 'ALASAN');
  const base = int_(r.subtotal) - int_(r.diskon_promo), tipe = d.tipe === 'persen' ? 'persen' : 'nominal', nilai = Math.max(0, num_(d.nilai));
  const jumlah = Math.min(base, tipe === 'persen' ? Math.round(base * Math.min(100, nilai) / 100) : Math.round(nilai));
  const set = settings_();
  if (ctx.user.role === 'kasir' && jumlah > 0) {
    const pct = base > 0 ? jumlah / base * 100 : 0;
    if (pct > num_(set.batas_diskon_kasir_persen) + 1e-9 || jumlah > int_(set.batas_diskon_kasir_nominal)) {
      append_('PersetujuanDiskon', [{ id: uid_('D'), pesanan_id: String(r.id), diminta_oleh: ctx.user.nama, tipe: tipe, nilai: nilai, jumlah: jumlah, alasan: alasan, status: 'menunggu', waktu: new Date() }]);
      bump_('live');
      logAktivitas_(ctx, 'MINTA_DISKON', 'Pesanan', r.id, '', rp_(jumlah), alasan);
      return ok_({ perluPersetujuan: true }, 'Diskon melebihi batas kasir. Permintaan dikirim ke Owner.');
    }
  }
  const t = terapkanDiskon_(ctx, r, jumlah, alasan);
  return ok_({ total: t.total }, jumlah ? 'Diskon ' + rp_(jumlah) + ' diterapkan.' : 'Diskon dihapus.');
}
function apiPersetujuanList_() {
  const rows = tbl_('PersetujuanDiskon').rows.slice(-200).reverse().map(function (a) {
    return { id: String(a.id), psn: String(a.pesanan_id), by: String(a.diminta_oleh), tipe: String(a.tipe), nilai: num_(a.nilai), jml: int_(a.jumlah), alasan: String(a.alasan || ''), st: String(a.status),
      oleh: String(a.diputuskan_oleh || ''), cat: String(a.catatan_putusan || ''), waktu: ts_(a.waktu), putus: ts_(a.diputuskan_pada) };
  });
  return ok_(rows);
}
function apiPersetujuanPutus_(ctx, d) {
  const a = findRow_('PersetujuanDiskon', 'id', str_(d.id, 40), 200);
  if (!a || String(a.status) !== 'menunggu') return fail_('Permintaan tidak ditemukan atau sudah diputuskan.', 'NOTFOUND');
  const setuju = !!d.setuju, cat = str_(d.catatan, 200);
  if (!setuju && cat.length < 3) return fail_('Isi alasan penolakan.', 'ALASAN');
  const r = findRow_('Pesanan', 'id', String(a.pesanan_id), 600);
  if (setuju) {
    if (!r || String(r.status_bayar) === 'lunas' || String(r.status_pesanan) === 'batal') return fail_('Pesanan sudah lunas/batal, diskon tidak bisa diterapkan.', 'FINAL');
    terapkanDiskon_(ctx, r, int_(a.jumlah), 'Disetujui: ' + String(a.alasan));
  }
  patch_('PersetujuanDiskon', a._r, String(a.id), { status: setuju ? 'disetujui' : 'ditolak', diputuskan_oleh: ctx.user.nama, catatan_putusan: cat, diputuskan_pada: new Date() });
  bump_('live');
  logAktivitas_(ctx, setuju ? 'SETUJUI_DISKON' : 'TOLAK_DISKON', 'Pesanan', a.pesanan_id, '', rp_(a.jumlah), cat || String(a.alasan));
  return ok_(null, setuju ? 'Diskon disetujui dan diterapkan.' : 'Permintaan diskon ditolak.');
}

// =====================================================================
// 27. PEMBAYARAN DI KASIR & VERIFIKASI BUKTI
// =====================================================================
function apiBayarKasir_(ctx, d) {
  const id = str_(d.id, 40), metode = ['tunai', 'debit', 'kredit', 'qris_kasir'].indexOf(d.metode) > -1 ? d.metode : 'tunai';
  const r = findRow_('Pesanan', 'id', id, 600);
  if (!r) return fail_('Pesanan tidak ditemukan.', 'NOTFOUND');
  if (String(r.status_pesanan) === 'batal') return fail_('Pesanan sudah dibatalkan.', 'BATAL');
  if (String(r.status_bayar) === 'lunas') return fail_('Pesanan sudah lunas.', 'LUNAS');
  if (tail_('PersetujuanDiskon', 200).rows.some(function (a) { return String(a.pesanan_id) === id && String(a.status) === 'menunggu'; })) return fail_('Masih ada permintaan diskon yang menunggu persetujuan Owner.', 'APRV');
  const total = int_(r.total), terima = metode === 'tunai' ? int_(d.diterima, total) : total;
  if (terima < total) return fail_('Uang diterima kurang dari total ' + rp_(total) + '.', 'KURANG');
  batalkanTrxPending_(id, 'Dibayar di kasir');
  const trxId = 'T' + fmt_(Date.now(), 'yyMMddHHmmss') + acak_(4, '0123456789ABCDEF');
  append_('Transaksi', [{ id: trxId, pesanan_id: id, metode: metode, jumlah: total, status: 'berhasil', info: JSON.stringify({ diterima: terima, kembali: terima - total }), diverifikasi_oleh: ctx.user.nama, waktu: new Date(), diperbarui: new Date() }]);
  const riw = jparse_(r.riwayat, []) || []; riw.push({ s: 'lunas', by: ctx.user.nama, at: Date.now() });
  patch_('Pesanan', r._r, id, { status_bayar: 'lunas', metode_bayar: metode, kasir: ctx.user.nama, diperbarui: new Date(), riwayat: JSON.stringify(riw) });
  bump_('live', 'trx');
  if (r.email) { const oid = id; _AFTER.push(function () { antreStruk_(oid, null); }); }
  return ok_({ kembali: terima - total, trx: trxId }, 'Pembayaran ' + (LABEL_METODE[metode] || metode) + ' diterima.' + (terima > total ? ' Kembalian ' + rp_(terima - total) + '.' : ''));
}
function apiBayarVerifikasi_(ctx, d) {
  const t = findRow_('Transaksi', 'id', str_(d.trxId, 40), 1500);
  if (!t || ['verifikasi', 'pending', 'tinjau'].indexOf(String(t.status)) === -1) return fail_('Transaksi tidak ditemukan atau sudah diproses.', 'NOTFOUND');
  const setuju = !!d.setuju, alasan = str_(d.alasan, 200);
  if (!setuju && alasan.length < 3) return fail_('Isi alasan penolakan.', 'ALASAN');
  if (setuju) {
    markLunas_(String(t.id), ctx.user.nama, ctx);
    logAktivitas_(ctx, 'VERIFIKASI_BAYAR', 'Transaksi', t.id, String(t.status), 'berhasil', 'Pesanan ' + t.pesanan_id + ' • ' + rp_(t.jumlah));
    return ok_(null, 'Pembayaran dikonfirmasi lunas.');
  }
  patch_('Transaksi', t._r, String(t.id), { status: 'ditolak', diverifikasi_oleh: ctx.user.nama, diperbarui: new Date(), catatan: alasan });
  const p = findRow_('Pesanan', 'id', String(t.pesanan_id), 600);
  if (p && String(p.status_bayar) !== 'lunas') patch_('Pesanan', p._r, String(p.id), { status_bayar: 'belum', diperbarui: new Date() });
  bump_('live');
  logAktivitas_(ctx, 'TOLAK_BAYAR', 'Transaksi', t.id, String(t.status), 'ditolak', alasan);
  return ok_(null, 'Pembayaran ditolak. Pelanggan diminta membayar ulang.');
}
function apiBuktiLihat_(ctx, d) {
  const t = findRow_('Transaksi', 'id', str_(d.trxId, 40), 1500);
  if (!t || !t.bukti_id) return fail_('Bukti tidak ditemukan.', 'NOTFOUND');
  const blob = DriveApp.getFileById(String(t.bukti_id)).getBlob();
  return ok_({ type: blob.getContentType(), b64: Utilities.base64Encode(blob.getBytes()) });
}
function apiBantuanSelesai_(ctx, d) {
  const list = (CacheX.get('bantuan') || []).filter(function (b) { return b.id !== d.id; });
  CacheX.put('bantuan', list, 3600); bump_('live');
  return ok_(null);
}
function apiMenuKetersediaan_(ctx, d) {
  const m = findRow_('Menu', 'id', str_(d.id, 40));
  if (!m) return fail_('Menu tidak ditemukan.', 'NOTFOUND');
  const ada = !!d.tersedia, ch = { tersedia: ada ? 'Y' : 'N', diperbarui: new Date() };
  if (ada && m.stok_porsi !== '' && int_(m.stok_porsi) <= 0 && d.stok !== undefined) ch.stok_porsi = Math.max(0, int_(d.stok));
  else if (ada && m.stok_porsi !== '' && int_(m.stok_porsi) <= 0) ch.stok_porsi = '';
  patch_('Menu', m._r, String(m.id), ch);
  bump_('menu');
  logAktivitas_(ctx, 'KETERSEDIAAN_MENU', 'Menu', m.nama, yes_(m.tersedia) ? 'Tersedia' : 'Habis', ada ? 'Tersedia' : 'Habis', '');
  return ok_(null, '"' + m.nama + '" ditandai ' + (ada ? 'tersedia' : 'habis') + '.');
}

// =====================================================================
// 28. DASHBOARD & LAPORAN (Admin/Owner)
// =====================================================================
function periodeData_(a, b) {
  const P = tbl_('Pesanan').rows.filter(function (p) { const t = ts_(p.dibuat); return t >= a && t < b; });
  const ids = {}; P.forEach(function (p) { ids[String(p.id)] = []; });
  if (P.length) tbl_('PesananItem').rows.forEach(function (i) { const k = String(i.pesanan_id); if (ids[k]) ids[k].push(i); });
  return P.map(function (p) { const v = viewOrder_(p, ids[String(p.id)]); delete v._r; return v; });
}
function agregat_(orders, dari, sampai) {
  const hari = {}, metode = {}, jam = [], menu = {}, kasir = {};
  for (let h = 0; h < 24; h++) jam.push(0);
  if (dari && sampai) { for (let t = awalHari_(dari); t <= awalHari_(sampai); t += 86400e3) hari[fmt_(t + 3600e3, 'yyyy-MM-dd')] = { p: 0, n: 0 }; }
  const R = { pendapatan: 0, pesanan: 0, lunas: 0, batal: 0, diskon: 0, pajak: 0, belum: 0 };
  orders.forEach(function (o) {
    const d = fmt_(o.dib, 'yyyy-MM-dd'); if (!hari[d]) hari[d] = { p: 0, n: 0 };
    if (o.st === 'batal') { R.batal++; return; }
    R.pesanan++; hari[d].n++; jam[Number(fmt_(o.dib, 'H'))]++;
    if (o.sb === 'lunas') {
      R.lunas++; R.pendapatan += o.tot; hari[d].p += o.tot; R.diskon += o.dp + o.dm; R.pajak += o.pjk;
      metode[o.met || 'lainnya'] = (metode[o.met || 'lainnya'] || 0) + o.tot;
      if (o.kasir) kasir[o.kasir] = (kasir[o.kasir] || 0) + o.tot;
    } else R.belum++;
    o.items.forEach(function (i) { menu[i.n] = (menu[i.n] || 0) + i.q; });
  });
  R.rata = R.lunas ? Math.round(R.pendapatan / R.lunas) : 0;
  return { ringkas: R, hari: Object.keys(hari).sort().map(function (k) { return { t: k, p: hari[k].p, n: hari[k].n }; }), metode: metode, jam: jam, kasir: kasir,
    menu: Object.keys(menu).map(function (k) { return [k, menu[k]]; }).sort(function (a, b) { return b[1] - a[1]; }).slice(0, 10) };
}
function gabungRekap_(ag, r) {                                      // hari yang datanya sudah diarsipkan
  const R = ag.ringkas, p = int_(r.pendapatan), n = int_(r.jumlah_pesanan), t = tglStr_(r.tanggal);
  R.pendapatan += p; R.pesanan += n; R.lunas += int_(r.transaksi_berhasil); R.batal += int_(r.batal); R.diskon += int_(r.diskon); R.pajak += int_(r.pajak);
  R.rata = R.lunas ? Math.round(R.pendapatan / R.lunas) : 0;
  const h = ag.hari.filter(function (x) { return x.t === t; })[0]; if (h) { h.p += p; h.n += n; } else ag.hari.push({ t: t, p: p, n: n });
  const pm = jparse_(r.per_metode, {}) || {}; Object.keys(pm).forEach(function (k) { ag.metode[k] = (ag.metode[k] || 0) + int_(pm[k]); });
  (jparse_(r.per_jam, []) || []).forEach(function (v, i) { if (i < 24) ag.jam[i] += int_(v); });
}
function tglOk_(s) { s = str_(s, 10); return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : ''; }
function laporanData_(dari, sampai, fresh) {
  const key = 'lap_' + dari + '_' + sampai + '_' + ver_('trx');
  let out = fresh ? null : CacheX.get(key);
  if (out) return out;
  const a = awalHari_(dari), b = awalHari_(sampai) + 86400e3;
  const orders = periodeData_(a, b), ag = agregat_(orders, dari, sampai), ada = {};
  orders.forEach(function (o) { ada[fmt_(o.dib, 'yyyy-MM-dd')] = 1; });
  let arsip = 0;
  tbl_('RekapHarian').rows.forEach(function (r) { const t = tglStr_(r.tanggal); if (t >= dari && t <= sampai && !ada[t]) { gabungRekap_(ag, r); arsip++; } });
  ag.hari.sort(function (x, y) { return x.t < y.t ? -1 : 1; });
  const rows = orders.sort(function (x, y) { return y.dib - x.dib; }).map(function (o) {
    return [o.id, o.dib, o.mn, o.nama, o.kasir, o.met, o.tot, o.st, o.sb, o.items.map(function (i) { return i.q + '× ' + i.n; }).join(', '), o.dp + o.dm, o.pjk, o.src, o.np];
  });
  const mutasi = tbl_('StokMutasi').rows.filter(function (m) { const t = ts_(m.waktu); return t >= a && t < b; }).reverse()
    .map(function (m) { return [String(m.id), ts_(m.waktu), String(m.bahan_nama), String(m.tipe), num_(m.qty), num_(m.stok_sesudah), String(m.keterangan || ''), String(m.oleh || '')]; });
  out = { dari: dari, sampai: sampai, ag: ag, rows: rows, mutasi: mutasi, arsip: arsip };
  CacheX.put(key, out, 600);
  return out;
}
function apiLaporan_(ctx, d) {
  let dari = tglOk_(d.dari) || hariIni_(), sampai = tglOk_(d.sampai) || dari;
  if (sampai < dari) { const x = dari; dari = sampai; sampai = x; }
  if ((awalHari_(sampai) - awalHari_(dari)) / 86400e3 > 370) return fail_('Rentang laporan maksimal 1 tahun.', 'RANGE');
  return ok_(laporanData_(dari, sampai, !!d._fresh));
}
function apiDashboard_(ctx, d) {
  const L = live_(), t0 = awalHari_(hariIni_()), today = L.orders.filter(function (o) { return o.dib >= t0; });
  const ag = agregat_(today, hariIni_(), hariIni_());
  const dari7 = fmt_(t0 - 6 * 86400e3 + 3600e3, 'yyyy-MM-dd'), lap = laporanData_(dari7, hariIni_(), false);
  const bahan = tbl_('StokBahan').rows.filter(function (b) { return String(b.status || 'aktif') === 'aktif' && num_(b.stok) <= num_(b.stok_minimum); })
    .map(function (b) { return { id: String(b.id), nama: String(b.nama), stok: num_(b.stok), min: num_(b.stok_minimum), satuan: String(b.satuan || '') }; });
  const menuTipis = tbl_('Menu').rows.filter(function (m) { return String(m.status) === 'aktif' && m.stok_porsi !== '' && m.stok_porsi !== null && int_(m.stok_porsi) <= 3; })
    .map(function (m) { return { id: String(m.id), nama: String(m.nama), stok: int_(m.stok_porsi), satuan: 'porsi', menu: true }; });
  const terbaru = today.filter(function (o) { return o.sb === 'lunas'; }).sort(function (a, b) { return b.upd - a.upd; }).slice(0, 6)
    .map(function (o) { return { id: o.id, np: o.np, mn: o.mn, met: o.met, tot: o.tot, upd: o.upd }; });
  return ok_({ kpi: { pendapatan: ag.ringkas.pendapatan, pesanan: ag.ringkas.pesanan, lunas: ag.ringkas.lunas, rata: ag.ringkas.rata, laris: ag.menu[0] || null,
      tipis: bahan.length + menuTipis.length, diproses: today.filter(function (o) { return o.st === 'baru' || o.st === 'diproses'; }).length, belum: ag.ringkas.belum },
    hari: lap.ag.hari, metode: ag.metode, metode7: lap.ag.metode, jam: lap.ag.jam, menu7: lap.ag.menu.slice(0, 5), tipis: bahan.concat(menuTipis).slice(0, 8), terbaru: terbaru,
    aprv: L.aprv.length });
}
function apiLaporanPdf_(ctx, d) {
  let dari = tglOk_(d.dari) || hariIni_(), sampai = tglOk_(d.sampai) || dari;
  if (sampai < dari) { const x = dari; dari = sampai; sampai = x; }
  const lap = laporanData_(dari, sampai, false), set = settings_(), R = lap.ag.ringkas, jenis = d.jenis || 'transaksi';
  const th = function (a) { return '<tr>' + a.map(function (x) { return '<th style="text-align:left;background:#f3f4f6;padding:6px;font-size:10px;text-transform:uppercase">' + x + '</th>'; }).join('') + '</tr>'; };
  const td = function (a) { return '<tr>' + a.map(function (x, i) { return '<td style="padding:5px 6px;border-bottom:1px solid #e5e7eb;font-size:10px' + (typeof x === 'number' ? ';text-align:right' : '') + '">' + (typeof x === 'number' && i > 0 ? rp_(x) : esc_(x)) + '</td>'; }).join('') + '</tr>'; };
  let tabel = '';
  const fr = d.filter || {};
  if (jenis === 'stok') tabel = th(['Waktu', 'Bahan', 'Jenis', 'Qty', 'Stok akhir', 'Keterangan', 'Oleh']) + lap.mutasi.map(function (m) { return '<tr>' + [fmt_(m[1], 'dd/MM HH:mm'), m[2], m[3], m[4], m[5], m[6], m[7]].map(function (x) { return '<td style="padding:5px 6px;border-bottom:1px solid #e5e7eb;font-size:10px">' + esc_(x) + '</td>'; }).join('') + '</tr>'; }).join('');
  else {
    const rows = lap.rows.filter(function (r) {
      if (fr.metode && r[5] !== fr.metode) return false;
      if (fr.kasir && r[4] !== fr.kasir) return false;
      if (fr.status && statusLap_(r) !== fr.status) return false;
      if (fr.produk && String(r[9]).toLowerCase().indexOf(String(fr.produk).toLowerCase()) === -1) return false;
      return true;
    });
    tabel = th(['Waktu', 'No. Pesanan', 'Meja', 'Item', 'Kasir', 'Metode', 'Status', 'Total']) + rows.slice(0, 1500).map(function (r) {
      return '<tr>' + [fmt_(r[1], 'dd/MM HH:mm'), r[0], r[2], r[9], r[4], LABEL_METODE[r[5]] || r[5] || '-', statusLap_(r)].map(function (x) { return '<td style="padding:5px 6px;border-bottom:1px solid #e5e7eb;font-size:10px">' + esc_(x) + '</td>'; }).join('') + '<td style="padding:5px 6px;border-bottom:1px solid #e5e7eb;font-size:10px;text-align:right">' + rp_(r[6]) + '</td></tr>';
    }).join('');
  }
  const kotak = function (l, v) { return '<td style="padding:10px;border:1px solid #e5e7eb;border-radius:8px"><div style="font-size:10px;color:#6b7280">' + l + '</div><div style="font-size:15px;font-weight:bold">' + v + '</div></td>'; };
  const html = '<html><head><meta charset="utf-8"></head><body style="font-family:Arial,sans-serif;color:#1f2937;padding:24px">' +
    '<h2 style="margin:0">' + esc_(set.nama_aplikasi) + ' — Laporan ' + (jenis === 'stok' ? 'Stok' : 'Penjualan') + '</h2><div style="color:#6b7280;margin-bottom:12px">Periode ' + dari + ' s.d. ' + sampai + ' • dicetak ' + fmt_(Date.now(), 'dd MMM yyyy HH:mm') + '</div>' +
    '<table style="width:100%;border-spacing:8px"><tr>' + kotak('Pendapatan', rp_(R.pendapatan)) + kotak('Pesanan', R.pesanan) + kotak('Transaksi berhasil', R.lunas) + kotak('Rata-rata', rp_(R.rata)) + kotak('Dibatalkan', R.batal) + '</tr></table>' +
    '<table style="width:100%;border-collapse:collapse;margin-top:12px">' + tabel + '</table></body></html>';
  const blob = Utilities.newBlob(html, 'text/html', 'laporan.html').getAs('application/pdf');
  logAktivitas_(ctx, 'EKSPOR_LAPORAN', 'Laporan', jenis, '', 'PDF ' + dari + '..' + sampai, '');
  return ok_({ nama: 'Laporan-' + jenis + '-' + dari + '_' + sampai + '.pdf', b64: Utilities.base64Encode(blob.getBytes()) });
}
function statusLap_(r) { return r[7] === 'batal' ? 'dibatalkan' : r[8] === 'lunas' ? 'berhasil' : r[8] === 'refund' ? 'dibatalkan' : (r[8] === 'menunggu' || r[8] === 'verifikasi') ? 'pending' : r[8] === 'belum' ? 'pending' : 'gagal'; }
function apiCatatEkspor_(ctx, d) { logAktivitas_(ctx, 'EKSPOR_LAPORAN', 'Laporan', str_(d.jenis, 30), '', str_(d.ket, 120), ''); return ok_(null); }

// =====================================================================
// 29. MASTER DATA — Menu, Kategori, Meja & QR, Promo, Price List
// =====================================================================
function fotoUrl_(u) {
  u = str_(u, 500); if (!u) return '';
  const m = u.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([A-Za-z0-9_-]{20,})/);
  return m ? 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w1000' : (/^https:\/\//.test(u) ? u : '');
}
function maxUrut_(rows) { return rows.reduce(function (a, r) { return Math.max(a, num_(r.urutan)); }, 0); }
function apiMenuAdminList_() {
  return ok_({
    kat: tbl_('Kategori').rows.sort(byUrut_).map(function (k) { return { id: String(k.id), nama: String(k.nama), urutan: num_(k.urutan), status: String(k.status || 'aktif') }; }),
    menu: tbl_('Menu').rows.sort(byUrut_).map(function (m) {
      return { id: String(m.id), kat: String(m.kategori_id), nama: String(m.nama), desk: String(m.deskripsi || ''), harga: int_(m.harga), coret: int_(m.harga_coret), foto: String(m.foto_url || ''),
        stok: m.stok_porsi === '' || m.stok_porsi === null ? '' : int_(m.stok_porsi), tersedia: yes_(m.tersedia), unggul: yes_(m.unggulan), opsi: String(m.opsi || ''), urutan: num_(m.urutan), status: String(m.status || 'aktif'), upd: ts_(m.diperbarui) };
    })
  });
}
function apiMenuSimpan_(ctx, d) {
  const nama = str_(d.nama, 80), harga = int_(d.harga, -1);
  if (nama.length < 2) return fail_('Nama menu minimal 2 huruf.');
  if (harga < 0) return fail_('Harga tidak valid.');
  const kat = findRow_('Kategori', 'id', str_(d.kat, 40)); if (!kat) return fail_('Pilih kategori yang valid.');
  const opsi = String(d.opsi || '').slice(0, 3000);
  if (opsi.trim() && !parseOpsi_(opsi).length) return fail_('Format opsi tidak terbaca. Contoh: "# Tingkat Pedas | wajib | 1" lalu baris "Level 1 | 0".');
  const stokRaw = d.stok === '' || d.stok === null || d.stok === undefined ? '' : Math.max(0, int_(d.stok));
  const obj = { kategori_id: String(kat.id), nama: nama, deskripsi: str_(d.desk, 400), harga: harga, harga_coret: Math.max(0, int_(d.coret)), foto_url: fotoUrl_(d.foto),
    stok_porsi: stokRaw, tersedia: d.tersedia === false ? 'N' : 'Y', unggulan: d.unggul ? 'Y' : 'N', opsi: opsi, status: d.status === 'arsip' ? 'arsip' : 'aktif', diperbarui: new Date() };
  if (d.id) {
    const m = findRow_('Menu', 'id', str_(d.id, 40)); if (!m) return fail_('Menu tidak ditemukan.');
    patch_('Menu', m._r, String(m.id), obj);
    if (int_(m.harga) !== harga) logAktivitas_(ctx, 'UBAH_HARGA', 'Menu', nama, rp_(m.harga), rp_(harga), str_(d.alasan, 200));
    else logAktivitas_(ctx, 'UBAH_MENU', 'Menu', nama, '', '', '');
    if (String(m.stok_porsi) !== String(stokRaw)) logAktivitas_(ctx, 'UBAH_STOK_MENU', 'Menu', nama, String(m.stok_porsi), String(stokRaw), '');
  } else {
    obj.id = uid_('M'); obj.urutan = maxUrut_(tbl_('Menu').rows) + 1;
    append_('Menu', [obj]);
    logAktivitas_(ctx, 'TAMBAH_MENU', 'Menu', nama, '', rp_(harga), '');
  }
  bump_('menu');
  return ok_({ id: obj.id || d.id }, 'Menu "' + nama + '" disimpan.');
}
function apiMenuArsip_(ctx, d) {
  const m = findRow_('Menu', 'id', str_(d.id, 40)); if (!m) return fail_('Menu tidak ditemukan.');
  patch_('Menu', m._r, String(m.id), { status: d.arsip ? 'arsip' : 'aktif', diperbarui: new Date() });
  bump_('menu');
  logAktivitas_(ctx, d.arsip ? 'ARSIP_MENU' : 'AKTIFKAN_MENU', 'Menu', m.nama, '', '', '');
  return ok_(null, d.arsip ? 'Menu diarsipkan (tidak tampil ke pelanggan).' : 'Menu diaktifkan kembali.');
}
// ---- Hapus permanen master data (Admin). Riwayat pesanan & laporan tidak terpengaruh
//      karena item pesanan menyimpan salinan nama & harga.
function idFotoDrive_(u) { const m = String(u || '').match(/drive\.google\.com\/thumbnail\?id=([A-Za-z0-9_-]{10,})/); return m ? m[1] : ''; }
// Foto hanya dibuang ke sampah bila berada di folder foto app & tidak dipakai item lain
function buangFoto_(urls, sisaRows) {
  const dipakai = {}; (sisaRows || []).forEach(function (r) { const id = idFotoDrive_(r.foto_url); if (id) dipakai[id] = 1; });
  const ids = urls.map(idFotoDrive_).filter(function (id) { return id && !dipakai[id]; });
  if (!ids.length) return;
  const folder = prop_('FOLDER_MENU');
  _AFTER.push(function () {
    ids.forEach(function (id) {
      try { const f = DriveApp.getFileById(id), p = f.getParents(); let milikApp = false; while (p.hasNext()) if (p.next().getId() === folder) milikApp = true; if (milikApp) f.setTrashed(true); } catch (e) { }
    });
  });
}
function hapusMaster_(ctx, sheet, d, label, aksi) {
  const ids = (Array.isArray(d.ids) ? d.ids : [d.id]).map(function (x) { return str_(x, 40); }).filter(String).slice(0, 300);
  if (!ids.length) return fail_('Pilih ' + label + ' yang akan dihapus.', 'KOSONG');
  const want = {}; ids.forEach(function (x) { want[x] = 1; });
  const all = tbl_(sheet, true).rows, kena = all.filter(function (r) { return want[String(r.id)]; });
  if (!kena.length) return fail_(label[0].toUpperCase() + label.slice(1) + ' tidak ditemukan (mungkin sudah dihapus).', 'NOTFOUND');
  buangBaris_(sheet, function (r) { return want[String(r.id)]; });
  buangFoto_(kena.map(function (r) { return r.foto_url; }), all.filter(function (r) { return !want[String(r.id)]; }));
  bump_('menu', 'live');
  const nama = kena.map(function (r) { return String(r.nama); });
  logAktivitas_(ctx, aksi, sheet, kena.length === 1 ? String(kena[0].id) : kena.length + ' item',
    kena.length === 1 ? { nama: nama[0], harga: int_(kena[0].harga) } : nama.join(', '), 'dihapus permanen', str_(d.alasan, 200));
  return ok_({ jumlah: kena.length }, kena.length === 1 ? '"' + nama[0] + '" dihapus.' : kena.length + ' ' + label + ' dihapus.');
}
function apiMenuHapus_(ctx, d) { return hapusMaster_(ctx, 'Menu', d, 'menu', 'HAPUS_MENU'); }
function apiPricelistHapus_(ctx, d) { return hapusMaster_(ctx, 'PriceList', d, 'item price list', 'HAPUS_PRICELIST'); }
// Kategori: menu di dalamnya wajib dipindahkan dulu ke kategori lain
function apiKategoriHapus_(ctx, d) {
  const id = str_(d.id, 40), kat = tbl_('Kategori', true).rows, k = kat.filter(function (x) { return String(x.id) === id; })[0];
  if (!k) return fail_('Kategori tidak ditemukan.', 'NOTFOUND');
  if (kat.length <= 1) return fail_('Minimal harus ada 1 kategori.', 'TERAKHIR');
  const isi = tbl_('Menu', true).rows.filter(function (m) { return String(m.kategori_id) === id; });
  let ke = null;
  if (isi.length) {
    ke = kat.filter(function (x) { return String(x.id) === String(d.pindahKe || '') && String(x.id) !== id; })[0];
    if (!ke) return fail_('Kategori "' + k.nama + '" masih berisi ' + isi.length + ' menu. Pilih kategori tujuan untuk memindahkan menunya.', 'ADA_MENU');
    isi.forEach(function (m) { patch_('Menu', m._r, String(m.id), { kategori_id: String(ke.id), diperbarui: new Date() }); });
  }
  buangBaris_('Kategori', function (r) { return String(r.id) === id; });
  bump_('menu', 'live');
  logAktivitas_(ctx, 'HAPUS_KATEGORI', 'Kategori', id, { nama: String(k.nama), menu: isi.length }, ke ? isi.length + ' menu dipindah ke ' + ke.nama : 'dihapus permanen', str_(d.alasan, 200));
  return ok_({ dipindah: isi.length }, 'Kategori "' + k.nama + '" dihapus' + (ke ? '; ' + isi.length + ' menu dipindah ke "' + ke.nama + '".' : '.'));
}
function apiUrut_(sheet, scope) {
  return function (ctx, d) {
    const ids = (d.ids || []).map(String), t = tbl_(sheet, true).rows;
    ids.forEach(function (id, i) { const r = t.filter(function (x) { return String(x.id) === id; })[0]; if (r && num_(r.urutan) !== i + 1) patch_(sheet, r._r, id, { urutan: i + 1 }); });
    bump_(scope);
    return ok_(null, 'Urutan disimpan.');
  };
}
function apiKategoriSimpan_(ctx, d) {
  const nama = str_(d.nama, 40); if (nama.length < 2) return fail_('Nama kategori minimal 2 huruf.');
  const rows = tbl_('Kategori').rows;
  if (rows.some(function (k) { return String(k.nama).toLowerCase() === nama.toLowerCase() && String(k.id) !== String(d.id || ''); })) return fail_('Kategori "' + nama + '" sudah ada.');
  if (d.id) { const k = findRow_('Kategori', 'id', str_(d.id, 40)); if (!k) return fail_('Kategori tidak ditemukan.'); patch_('Kategori', k._r, String(k.id), { nama: nama, status: d.status === 'nonaktif' ? 'nonaktif' : 'aktif' }); }
  else append_('Kategori', [{ id: uid_('K'), nama: nama, urutan: maxUrut_(rows) + 1, status: 'aktif' }]);
  bump_('menu');
  return ok_(null, 'Kategori disimpan.');
}
function apiMejaList_() {
  const set = settings_();
  return ok_({ url: String(set.url_frontend || ''), meja: tbl_('Meja').rows.map(function (m) { return { id: String(m.id), no: String(m.nomor), kap: int_(m.kapasitas), kode: String(m.kode_qr), aktif: yes_(m.aktif), cat: String(m.catatan || '') }; })
    .sort(function (a, b) { return a.no.localeCompare(b.no, 'id', { numeric: true }); }) });
}
function kodeQr_() { return acak_(10, 'abcdefghjkmnpqrstuvwxyz23456789'); }
function apiMejaSimpan_(ctx, d) {
  const no = str_(d.no, 12); if (!no) return fail_('Nomor meja wajib diisi.');
  const rows = tbl_('Meja').rows;
  if (rows.some(function (m) { return String(m.nomor).toLowerCase() === no.toLowerCase() && String(m.id) !== String(d.id || ''); })) return fail_('Meja ' + no + ' sudah ada.');
  const obj = { nomor: no, kapasitas: Math.max(1, int_(d.kap, 4)), aktif: d.aktif === false ? 'N' : 'Y', catatan: str_(d.cat, 100) };
  if (d.id) { const m = findRow_('Meja', 'id', str_(d.id, 40)); if (!m) return fail_('Meja tidak ditemukan.'); patch_('Meja', m._r, String(m.id), obj); logAktivitas_(ctx, 'UBAH_MEJA', 'Meja', no, '', '', ''); }
  else { obj.id = uid_('T'); obj.kode_qr = kodeQr_(); obj.status_meja = 'tersedia'; append_('Meja', [obj]); logAktivitas_(ctx, 'TAMBAH_MEJA', 'Meja', no, '', '', ''); }
  bump_('live');
  return ok_(null, 'Meja ' + no + ' disimpan.');
}
function apiMejaRotasi_(ctx, d) {
  const m = findRow_('Meja', 'id', str_(d.id, 40)); if (!m) return fail_('Meja tidak ditemukan.');
  patch_('Meja', m._r, String(m.id), { kode_qr: kodeQr_() });
  bump_('live');
  logAktivitas_(ctx, 'GANTI_QR_MEJA', 'Meja', m.nomor, 'QR lama', 'QR baru', str_(d.alasan, 200));
  return ok_(null, 'QR meja ' + m.nomor + ' diganti. Cetak & tempel QR baru — QR lama tidak berlaku lagi.');
}
function apiPromoList_() {
  return ok_(tbl_('Promo').rows.map(function (p) {
    return { id: String(p.id), kode: String(p.kode), nama: String(p.nama || ''), tipe: String(p.tipe || 'persen'), nilai: num_(p.nilai), min: int_(p.min_belanja), maks: int_(p.maks_diskon),
      mulai: ts_(p.mulai) ? fmt_(ts_(p.mulai), 'yyyy-MM-dd') : '', selesai: ts_(p.selesai) ? fmt_(ts_(p.selesai), 'yyyy-MM-dd') : '', kuota: int_(p.kuota), terpakai: int_(p.terpakai),
      banner: String(p.banner_url || ''), tampil: yes_(p.tampil), status: String(p.status || 'aktif') };
  }));
}
function apiPromoSimpan_(ctx, d) {
  const kode = str_(d.kode, 30).toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (kode.length < 3) return fail_('Kode promo minimal 3 karakter (huruf/angka).');
  const rows = tbl_('Promo').rows;
  if (rows.some(function (p) { return String(p.kode).toUpperCase() === kode && String(p.id) !== String(d.id || ''); })) return fail_('Kode "' + kode + '" sudah dipakai.');
  const tipe = d.tipe === 'nominal' ? 'nominal' : 'persen', nilai = Math.max(0, num_(d.nilai));
  if (!nilai || (tipe === 'persen' && nilai > 100)) return fail_('Nilai diskon tidak valid.');
  const obj = { kode: kode, nama: str_(d.nama, 80), tipe: tipe, nilai: nilai, min_belanja: Math.max(0, int_(d.min)), maks_diskon: Math.max(0, int_(d.maks)),
    mulai: tglOk_(d.mulai) ? new Date(awalHari_(tglOk_(d.mulai))) : '', selesai: tglOk_(d.selesai) ? new Date(awalHari_(tglOk_(d.selesai))) : '',
    kuota: Math.max(0, int_(d.kuota)), banner_url: fotoUrl_(d.banner), tampil: d.tampil ? 'Y' : 'N', status: d.status === 'nonaktif' ? 'nonaktif' : 'aktif' };
  if (d.id) { const p = findRow_('Promo', 'id', str_(d.id, 40)); if (!p) return fail_('Promo tidak ditemukan.'); patch_('Promo', p._r, String(p.id), obj); }
  else { obj.id = uid_('PR'); obj.terpakai = 0; append_('Promo', [obj]); }
  logAktivitas_(ctx, d.id ? 'UBAH_PROMO' : 'TAMBAH_PROMO', 'Promo', kode, '', (tipe === 'persen' ? nilai + '%' : rp_(nilai)), '');
  bump_('menu');
  return ok_(null, 'Promo ' + kode + ' disimpan.');
}
function apiPriceListAdmin_() {
  return ok_(tbl_('PriceList').rows.sort(byUrut_).map(function (p) {
    return { id: String(p.id), grup: String(p.grup || ''), nama: String(p.nama), desk: String(p.deskripsi || ''), harga: int_(p.harga), coret: int_(p.harga_coret), satuan: String(p.satuan || ''),
      foto: String(p.foto_url || ''), unggul: yes_(p.unggulan), urutan: num_(p.urutan), status: String(p.status || 'aktif') };
  }));
}
function apiPriceListSimpan_(ctx, d) {
  const nama = str_(d.nama, 80), grup = str_(d.grup, 40) || 'Layanan';
  if (nama.length < 2) return fail_('Nama layanan minimal 2 huruf.');
  const harga = int_(d.harga, -1); if (harga < 0) return fail_('Harga tidak valid.');
  const obj = { grup: grup, nama: nama, deskripsi: str_(d.desk, 300), harga: harga, harga_coret: Math.max(0, int_(d.coret)), satuan: str_(d.satuan, 30), foto_url: fotoUrl_(d.foto), unggulan: d.unggul ? 'Y' : 'N', status: d.status === 'arsip' ? 'arsip' : 'aktif' };
  if (d.id) {
    const p = findRow_('PriceList', 'id', str_(d.id, 40)); if (!p) return fail_('Item tidak ditemukan.');
    patch_('PriceList', p._r, String(p.id), obj);
    if (int_(p.harga) !== harga) logAktivitas_(ctx, 'UBAH_HARGA', 'PriceList', nama, rp_(p.harga), rp_(harga), '');
  } else { obj.id = uid_('PL'); obj.urutan = maxUrut_(tbl_('PriceList').rows) + 1; append_('PriceList', [obj]); logAktivitas_(ctx, 'TAMBAH_PRICELIST', 'PriceList', nama, '', rp_(harga), ''); }
  bump_('menu');
  return ok_(null, '"' + nama + '" disimpan.');
}

// =====================================================================
// 30. PENGGUNA (akun staf) — sandi hanya di Script Properties
// =====================================================================
function apiPenggunaList_() {
  return ok_(tbl_('Pengguna').rows.map(function (u) {
    return { id: String(u.id), nama: String(u.nama), username: String(u.username), peran: String(u.peran), stok: yes_(u.izin_stok), status: String(u.status), wajibGanti: yes_(u.wajib_ganti),
      kunci: ts_(u.terkunci_sampai) > Date.now() ? ts_(u.terkunci_sampai) : 0, login: ts_(u.login_terakhir) };
  }));
}
function adminAktifLain_(exceptId) { return tbl_('Pengguna').rows.some(function (u) { return String(u.id) !== String(exceptId) && String(u.peran) === 'admin' && String(u.status) === 'aktif'; }); }
function apiPenggunaSimpan_(ctx, d) {
  const nama = str_(d.nama, 60), uname = str_(d.username, 30).toLowerCase(), peran = ['admin', 'kasir', 'dapur'].indexOf(d.peran) > -1 ? d.peran : '';
  if (nama.length < 2) return fail_('Nama minimal 2 huruf.');
  if (!/^[a-z0-9._-]{3,30}$/.test(uname) || uname === 'darurat') return fail_('Username 3–30 karakter: huruf kecil, angka, titik, minus.');
  if (!peran) return fail_('Pilih peran: Admin, Kasir, atau Kitchen/Barista.');
  const rows = tbl_('Pengguna').rows;
  if (rows.some(function (u) { return String(u.username).toLowerCase() === uname && String(u.id) !== String(d.id || ''); })) return fail_('Username "' + uname + '" sudah dipakai.');
  const status = d.status === 'nonaktif' ? 'nonaktif' : 'aktif';
  const obj = { nama: nama, username: uname, peran: peran, izin_stok: d.stok ? 'Y' : 'N', status: status };
  let sementara = '';
  if (d.id) {
    const u = findRow_('Pengguna', 'id', str_(d.id, 40)); if (!u) return fail_('Pengguna tidak ditemukan.');
    if (String(u.peran) === 'admin' && (peran !== 'admin' || status !== 'aktif') && !adminAktifLain_(u.id)) return fail_('Harus ada minimal satu Admin aktif.');
    patch_('Pengguna', u._r, String(u.id), obj);
    if (String(u.peran) !== peran || status !== 'aktif') revokeAll_(String(u.id));
    logAktivitas_(ctx, 'UBAH_PENGGUNA', 'Pengguna', uname, { peran: u.peran, status: u.status }, { peran: peran, status: status }, '');
  } else {
    obj.id = uid_('U'); obj.dibuat = new Date(); obj.login_gagal = 0;
    const p = String(d.sandi || '');
    if (p && !sandiKuat_(p)) return fail_('Kata sandi minimal 8 karakter dan memuat huruf serta angka.');
    sementara = p ? '' : sandiAcak_(10);
    obj.wajib_ganti = 'Y';
    append_('Pengguna', [obj]);
    setSandi_(obj.id, p || sementara);
    logAktivitas_(ctx, 'TAMBAH_PENGGUNA', 'Pengguna', uname, '', peran, '');
  }
  bump_('usr');
  return ok_({ sandiSementara: sementara }, 'Akun ' + uname + ' disimpan.' + (sementara ? ' Catat kata sandi sementara — hanya tampil sekali.' : ''));
}
function apiPenggunaReset_(ctx, d) {
  const u = findRow_('Pengguna', 'id', str_(d.id, 40)); if (!u) return fail_('Pengguna tidak ditemukan.');
  const p = sandiAcak_(10);
  setSandi_(String(u.id), p);
  patch_('Pengguna', u._r, String(u.id), { wajib_ganti: 'Y', login_gagal: 0, terkunci_sampai: '' });
  revokeAll_(String(u.id)); bump_('usr');
  logAktivitas_(ctx, 'RESET_SANDI', 'Pengguna', u.username, '', '', '');
  return ok_({ sandiSementara: p }, 'Kata sandi ' + u.username + ' direset. Berikan kata sandi sementara ini — wajib diganti saat masuk.');
}

// =====================================================================
// 31. STOK BAHAN — master, mutasi masuk/keluar/koreksi, riwayat
// =====================================================================
function apiStokList_() {
  return ok_(tbl_('StokBahan').rows.map(function (b) { return { id: String(b.id), nama: String(b.nama), satuan: String(b.satuan || ''), stok: num_(b.stok), min: num_(b.stok_minimum), status: String(b.status || 'aktif'), upd: ts_(b.diperbarui) }; })
    .sort(function (a, b) { return a.nama.localeCompare(b.nama); }));
}
function apiStokSimpan_(ctx, d) {
  const nama = str_(d.nama, 60); if (nama.length < 2) return fail_('Nama bahan minimal 2 huruf.');
  const rows = tbl_('StokBahan').rows;
  if (rows.some(function (b) { return String(b.nama).toLowerCase() === nama.toLowerCase() && String(b.id) !== String(d.id || ''); })) return fail_('Bahan "' + nama + '" sudah ada.');
  const obj = { nama: nama, satuan: str_(d.satuan, 20) || 'pcs', stok_minimum: Math.max(0, num_(d.min)), status: d.status === 'nonaktif' ? 'nonaktif' : 'aktif', diperbarui: new Date() };
  if (d.id) { const b = findRow_('StokBahan', 'id', str_(d.id, 40)); if (!b) return fail_('Bahan tidak ditemukan.'); patch_('StokBahan', b._r, String(b.id), obj); }
  else {
    obj.id = uid_('B'); obj.stok = Math.max(0, num_(d.stok)); append_('StokBahan', [obj]);
    if (obj.stok) append_('StokMutasi', [{ id: uid_('SM'), bahan_id: obj.id, bahan_nama: nama, tipe: 'masuk', qty: obj.stok, stok_sesudah: obj.stok, keterangan: 'Stok awal', oleh: ctx.user.nama, waktu: new Date() }]);
  }
  logAktivitas_(ctx, d.id ? 'UBAH_BAHAN' : 'TAMBAH_BAHAN', 'StokBahan', nama, '', '', '');
  bump_('trx');
  return ok_(null, 'Bahan "' + nama + '" disimpan.');
}
function apiStokMutasi_(ctx, d) {
  const tipe = ['masuk', 'keluar', 'koreksi'].indexOf(d.tipe) > -1 ? d.tipe : '';
  if (!tipe) return fail_('Pilih jenis mutasi.');
  if (tipe === 'koreksi' && ctx.user.role !== 'admin') return fail_('Koreksi stok hanya untuk Admin/Owner.', 'FORBIDDEN');
  const b = findRow_('StokBahan', 'id', str_(d.bahanId, 40)); if (!b) return fail_('Bahan tidak ditemukan.');
  const qty = num_(d.qty), ket = str_(d.ket, 200);
  if (tipe !== 'koreksi' && !(qty > 0)) return fail_('Jumlah harus lebih dari 0.');
  if (tipe === 'koreksi' && (qty < 0 || ket.length < 3)) return fail_('Koreksi butuh stok akhir yang benar dan alasan.');
  const lama = num_(b.stok);
  const baru = tipe === 'masuk' ? lama + qty : tipe === 'keluar' ? lama - qty : qty;
  if (baru < 0) return fail_('Stok tidak cukup (tersisa ' + lama + ' ' + (b.satuan || '') + ').');
  patch_('StokBahan', b._r, String(b.id), { stok: baru, diperbarui: new Date() });
  append_('StokMutasi', [{ id: uid_('SM'), bahan_id: String(b.id), bahan_nama: String(b.nama), tipe: tipe, qty: tipe === 'koreksi' ? baru - lama : qty, stok_sesudah: baru, keterangan: ket, oleh: ctx.user.nama, waktu: new Date() }]);
  logAktivitas_(ctx, 'STOK_' + tipe.toUpperCase(), 'StokBahan', b.nama, lama, baru, ket);
  bump_('trx');
  return ok_({ stok: baru }, 'Stok ' + b.nama + ' sekarang ' + baru + ' ' + (b.satuan || '') + '.');
}
function apiStokRiwayat_(ctx, d) {
  const dari = tglOk_(d.dari), sampai = tglOk_(d.sampai);
  const a = dari ? awalHari_(dari) : 0, b = sampai ? awalHari_(sampai) + 86400e3 : Date.now() + 86400e3;
  return ok_(tbl_('StokMutasi').rows.filter(function (m) { const t = ts_(m.waktu); return t >= a && t < b; }).slice(-1500).reverse()
    .map(function (m) { return { id: String(m.id), waktu: ts_(m.waktu), bahan: String(m.bahan_nama), tipe: String(m.tipe), qty: num_(m.qty), akhir: num_(m.stok_sesudah), ket: String(m.keterangan || ''), oleh: String(m.oleh || '') }; }));
}

// =====================================================================
// 32. ACTIVITY LOG (hanya baca)
// =====================================================================
function apiLogList_(ctx, d) {
  const dari = tglOk_(d.dari), sampai = tglOk_(d.sampai), q = str_(d.q, 60).toLowerCase(), aksi = str_(d.aksi, 40), user = str_(d.user, 60);
  const a = dari ? awalHari_(dari) : 0, b = sampai ? awalHari_(sampai) + 86400e3 : Date.now() + 86400e3;
  const rows = tail_('ActivityLog', 5000).rows.filter(function (l) {
    const t = ts_(l.waktu); if (t < a || t >= b) return false;
    if (aksi && String(l.aksi) !== aksi) return false;
    if (user && String(l.pengguna) !== user) return false;
    if (q && [l.entitas, l.entitas_id, l.nilai_lama, l.nilai_baru, l.alasan, l.aksi].join(' ').toLowerCase().indexOf(q) === -1) return false;
    return true;
  }).reverse().slice(0, 2000).map(function (l) { return { waktu: ts_(l.waktu), user: String(l.pengguna), peran: String(l.peran), aksi: String(l.aksi), ent: String(l.entitas), eid: String(l.entitas_id), lama: String(l.nilai_lama), baru: String(l.nilai_baru), alasan: String(l.alasan) }; });
  return ok_(rows);
}

// =====================================================================
// 33. PENGATURAN & RAHASIA (Midtrans server key → Script Properties)
// =====================================================================
const RAHASIA_DASHBOARD = {
  MIDTRANS_SERVER_KEY: { pola: /^(SB-)?Mid-server-[A-Za-z0-9_-]{8,}$/, pesan: 'Server Key Midtrans biasanya diawali "SB-Mid-server-" (sandbox) atau "Mid-server-" (production).', maks: 120 }
};
function rahasiaStatus_() { const k = prop_('MIDTRANS_SERVER_KEY'); return { midtrans: { ada: !!k, samar: samarkan_(k), mode: settings_().midtrans_mode } }; }
function apiPengaturanGet_() {
  const s = settings_(true), out = {};
  Object.keys(SETTING_DEFAULT).forEach(function (k) { out[k] = s[k]; });
  return ok_({ set: out, rahasia: rahasiaStatus_(), metodeTersedia: metodeTersedia_(s), versi: APP_VERSION });
}
const HEX = /^#[0-9a-fA-F]{6}$/;
function normSetting_(k, v) {
  v = str_(v, k === 'pricelist_info' || k === 'struk_footer' || k === 'alamat' || k === 'sambutan_subjudul' ? 300 : 200);
  const yn = ['sambutan_aktif', 'harga_termasuk_pajak', 'pin_meja_aktif', 'multi_pelanggan_per_meja', 'tahan_dapur_sampai_lunas', 'struk_tampil_logo', 'pricelist_tampil_menu', 'email_ringkasan_harian'];
  if (yn.indexOf(k) > -1) return yes_(v) ? 'Y' : 'N';
  if (k === 'warna_primer' || k === 'warna_aksen') { if (!HEX.test(v)) err_('Warna harus format hex, contoh #C2410C.'); return v.toUpperCase(); }
  const rng = { pajak_persen: [0, 100], layanan_persen: [0, 100], batas_diskon_kasir_persen: [0, 100], batas_diskon_kasir_nominal: [0, 1e9], ttl_sesi_menit: [0, 1440], maks_perangkat_per_sesi: [0, 50], ambang_waktu_tunggu_menit: [1, 240], batas_bayar_menit: [5, 120] };
  if (rng[k]) { const n = num_(v, NaN); if (isNaN(n) || n < rng[k][0] || n > rng[k][1]) err_('Nilai "' + k + '" harus antara ' + rng[k][0] + ' dan ' + rng[k][1] + '.'); return String(n); }
  if (k === 'struk_kertas') return v === '58' ? '58' : '80';
  if (k === 'midtrans_mode') return v === 'production' ? 'production' : 'sandbox';
  if (k === 'metode_aktif') { const ok = ['kasir', 'transfer', 'qris_statis', 'qris', 'gopay', 'shopeepay', 'va_bca', 'va_bni', 'va_bri']; return v.split(',').map(function (s) { return s.trim(); }).filter(function (s) { return ok.indexOf(s) > -1; }).join(','); }
  if (k === 'email_owner') { if (v && !emailOf_(v)) err_('Email Owner tidak valid.'); return v.toLowerCase(); }
  if (k === 'url_frontend') { if (v && !/^https:\/\/[^\s]+$/.test(v)) err_('Alamat situs harus diawali https://'); return v.replace(/\/+$/, ''); }
  if (k === 'logo_url' || k === 'logo_thumb_url' || k === 'qris_statis_url' || k === 'sambutan_gambar_url') return fotoUrl_(v).replace(/sz=w1000$/, k === 'sambutan_gambar_url' ? 'sz=w1400' : 'sz=w1000') || v.slice(0, 300);
  return v;
}
function apiPengaturanSimpan_(ctx, d) {
  const nilai = d.nilai || {}, set = settings_(true), t = tbl_('Pengaturan', true), lama = {}, baru = {}, tambah = [];
  Object.keys(nilai).forEach(function (k) {
    if (!SETTING_DEFAULT.hasOwnProperty(k)) return;
    const v = normSetting_(k, nilai[k]);
    if (String(set[k]) === v) return;
    lama[k] = set[k]; baru[k] = v;
    const r = t.rows.filter(function (x) { return String(x.kunci) === k; })[0];
    if (r) patch_('Pengaturan', r._r, k, { nilai: v }); else tambah.push({ kunci: k, nilai: v, keterangan: SETTING_KET[k] || '' });
  });
  if (tambah.length) append_('Pengaturan', tambah);
  if (!Object.keys(baru).length) return ok_(null, 'Tidak ada perubahan.');
  bump_('menu', 'live'); _SET = null;
  logAktivitas_(ctx, 'UBAH_PENGATURAN', 'Pengaturan', Object.keys(baru).join(', '), lama, baru, '');
  return ok_({ set: settings_(true) }, 'Pengaturan disimpan.');
}
function apiRahasiaSimpan_(ctx, d) {
  const k = String(d.kunci || ''), aturan = RAHASIA_DASHBOARD[k];
  if (!aturan) return fail_('Kunci tidak diizinkan.', 'FORBIDDEN');
  if (d.nilai === '__HAPUS__') delProp_(k);
  else {
    const v = String(d.nilai || '').trim();
    if (!v) return fail_('Nilai kosong — tidak ada yang diubah.');
    if (aturan.pola && !aturan.pola.test(v)) return fail_(aturan.pesan || 'Format tidak valid.');
    setProp_(k, v.slice(0, aturan.maks || 500));
  }
  bump_('menu');
  logAktivitas_(ctx, 'UBAH_RAHASIA', 'Rahasia', k, '', d.nilai === '__HAPUS__' ? 'dihapus' : 'diperbarui', '');
  return ok_(rahasiaStatus_(), d.nilai === '__HAPUS__' ? 'Server Key dihapus. Pembayaran otomatis dimatikan.' : 'Server Key tersimpan aman di Script Properties.');
}
function apiGatewayTes_() {
  if (!prop_('MIDTRANS_SERVER_KEY')) return fail_('Server Key Midtrans belum diisi.');
  const j = mtStatus_('cafeflow-tes-' + Date.now());
  const sc = String(j.status_code || '');
  if (sc === '401') return fail_('Server Key ditolak Midtrans. Periksa key dan mode (sandbox/production).', 'GW');
  if (sc === '404' || sc === '200' || sc === '201') return ok_({ mode: settings_().midtrans_mode }, 'Terhubung ke Midtrans (' + settings_().midtrans_mode + ').');
  return fail_('Respons tidak dikenal dari Midtrans: ' + (j.status_message || sc || 'kosong'), 'GW');
}

// =====================================================================
// 34. UNGGAH GAMBAR (menu, logo, banner, QRIS statis) → Google Drive
// =====================================================================
function apiUpload_(ctx, d) {
  const f = d.file || {}, jenis = ['menu', 'pricelist', 'logo', 'logo_thumb', 'banner', 'qris', 'sambutan'].indexOf(d.jenis) > -1 ? d.jenis : 'menu';
  const type = String(f.type || ''), b64 = String(f.b64 || '');
  if (!/^image\/(jpeg|png|webp)$/.test(type)) return fail_('Gambar harus JPG, PNG, atau WebP.');
  if (!b64 || b64.length > 2000000) return fail_('Ukuran gambar terlalu besar (maks. ±1,5 MB setelah dikompres).');
  const folderId = jenis === 'menu' || jenis === 'pricelist' ? prop_('FOLDER_MENU') : prop_('FOLDER_BRANDING');
  const file = DriveApp.getFolderById(folderId).createFile(Utilities.newBlob(Utilities.base64Decode(b64), type, jenis + '-' + Date.now() + '.' + type.split('/')[1]));
  let publik = true;
  try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { publik = false; }
  const sz = jenis === 'logo_thumb' ? 128 : jenis === 'logo' ? 512 : jenis === 'sambutan' ? 1400 : 1000;
  return ok_({ id: file.getId(), url: 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w' + sz, publik: publik },
    publik ? 'Gambar diunggah.' : 'Gambar diunggah, tetapi Google Workspace Anda melarang berbagi publik — gambar mungkin tidak tampil ke pelanggan.');
}

// =====================================================================
// 35. SISTEM — status performa, segarkan cache, arsip data lama
// =====================================================================
function apiSistemStatus_() {
  const c = cache_(), props = PROPS.getProperties(), keys = Object.keys(props);
  const size = keys.reduce(function (a, k) { return a + k.length + String(props[k]).length; }, 0);
  const trig = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  const rows = {}; ['Pesanan', 'PesananItem', 'Transaksi', 'ActivityLog', 'StokMutasi'].forEach(function (n) { try { rows[n] = Math.max(0, sh_(n).getLastRow() - 1); } catch (e) { rows[n] = -1; } });
  const sel = ss_().getSheets().reduce(function (a, s) { return a + s.getMaxRows() * s.getMaxColumns(); }, 0);
  return ok_({ versi: APP_VERSION, warm: jparse_(c.get('warm_last'), null), bootHangat: !!CacheX.get('boot_' + ver_('menu')), liveHangat: !!CacheX.get('live_' + ver_('live')),
    trigger: trig, keepWarm: prop_('KEEP_WARM', 'on'), propsKB: Math.round(size / 102.4) / 10, propsJumlah: keys.length, antreanEmail: (CacheX.get('nq') || []).length,
    kuotaEmail: MailApp.getRemainingDailyQuota(), baris: rows, sel: sel, gateway: !!prop_('MIDTRANS_SERVER_KEY'), arsip: prop_('ARSIP_SPREADSHEET_ID') ? 'ada' : '' });
}
function apiSegarkan_(ctx) { bump_('live', 'menu', 'usr', 'adm', 'trx'); _SET = null; _LIVE = null; warmCaches_('setup'); return ok_(null, 'Data dimuat ulang dari Google Sheets.'); }
function apiArsip_(ctx, d) {
  const bulan = Math.max(2, int_(d.bulan, 3));
  const res = arsipkanData_(bulan);
  logAktivitas_(ctx, 'ARSIP_DATA', 'Sistem', '', '', res.ringkas, 'Data lebih lama dari ' + bulan + ' bulan');
  return ok_(res, res.ringkas);
}

// =====================================================================
// 35b. HAPUS PESANAN (khusus Admin/Owner) — satu per satu atau massal per periode.
//      Data dihapus permanen dari Pesanan, PesananItem, Transaksi, PersetujuanDiskon.
//      Jejak tetap ada di ActivityLog; hapus massal membuat cadangan spreadsheet dulu.
// =====================================================================
// Hapus baris yang cocok. Sedikit kelompok baris → deleteRows; banyak → tulis ulang sisa data.
function buangBaris_(name, cocok) {
  const s = sh_(name), v = s.getDataRange().getValues(), head = v[0].map(String), hit = [], kena = {};
  for (let i = 1; i < v.length; i++) { if (v[i].join('') === '') continue; if (cocok(rowObj_(head, v[i]))) { hit.push(i + 1); kena[i + 1] = 1; } }
  delete _TBL[name];
  if (!hit.length) return 0;
  const grp = []; hit.forEach(function (r) { const g = grp[grp.length - 1]; if (g && g[0] + g[1] === r) g[1]++; else grp.push([r, 1]); });
  if (grp.length <= 25 && s.getMaxRows() - hit.length > 1) {
    for (let k = grp.length - 1; k >= 0; k--) s.deleteRows(grp[k][0], grp[k][1]);
  } else {
    const tetap = [];
    for (let i = 1; i < v.length; i++) if (!kena[i + 1] && v[i].join('') !== '') tetap.push(v[i].map(cell_));
    s.getRange(2, 1, v.length - 1, head.length).clearContent();
    if (tetap.length) s.getRange(2, 1, tetap.length, head.length).setValues(tetap);
  }
  return hit.length;
}
function ringkasPesanan_(rows) {
  const r = { jumlah: rows.length, lunas: 0, nominal: 0, aktif: 0, batal: 0, contoh: [] };
  rows.forEach(function (p) {
    const st = String(p.status_pesanan), sb = String(p.status_bayar);
    if (sb === 'lunas') { r.lunas++; r.nominal += int_(p.total); }
    if (st === 'batal') r.batal++; else if (st !== 'selesai') r.aktif++;
    if (r.contoh.length < 8) r.contoh.push(String(p.no_panggil || p.id) + (p.meja_no ? ' (Meja ' + p.meja_no + ')' : ''));
  });
  return r;
}
// Inti penghapusan — dipanggil di dalam lock
function hapusPesanan_(rows) {
  const set = {}, tanggal = {}, ref = [], bukti = [];
  rows.forEach(function (p) {
    const id = String(p.id); set[id] = 1;
    if (String(p.status_pesanan) === 'baru') kembalikanStok_(id);     // sama seperti batal: stok pesanan yang belum diproses dikembalikan
    const t = ts_(p.dibuat); if (t) tanggal[fmt_(t, 'yyyy-MM-dd')] = 1;
  });
  tbl_('Transaksi', true).rows.forEach(function (t) {
    if (!set[String(t.pesanan_id)]) return;
    if (String(t.status) === 'pending' && GATEWAY[String(t.metode)] && t.ref_gateway) ref.push(String(t.ref_gateway));
    if (t.bukti_id) bukti.push(String(t.bukti_id));
  });
  const baris = {
    Pesanan: buangBaris_('Pesanan', function (o) { return set[String(o.id)]; }),
    PesananItem: buangBaris_('PesananItem', function (o) { return set[String(o.pesanan_id)]; }),
    Transaksi: buangBaris_('Transaksi', function (o) { return set[String(o.pesanan_id)]; }),
    PersetujuanDiskon: buangBaris_('PersetujuanDiskon', function (o) { return set[String(o.pesanan_id)]; })
  };
  // Rekap hari-hari lalu yang sudah tersimpan dihitung ulang agar laporan & arsip tetap cocok
  const ada = {}; tbl_('RekapHarian', true).rows.forEach(function (r) { ada[tglStr_(r.tanggal)] = 1; });
  Object.keys(tanggal).forEach(function (t) { if (t !== hariIni_() && ada[t]) rekapTanggal_(t); });
  bump_('live', 'trx', 'adm');
  if (ref.length || bukti.length) _AFTER.push(function () {
    ref.forEach(function (x) { try { mtExpire_(x); } catch (e) { } });
    bukti.forEach(function (fid) { try { DriveApp.getFileById(fid).setTrashed(true); } catch (e) { } });
  });
  return baris;
}
function cekKonfirmasiHapus_(d) {
  const alasan = str_(d.alasan, 200);
  if (alasan.length < 3) return { gagal: fail_('Alasan penghapusan wajib diisi.', 'ALASAN') };
  if (String(d.konfirmasi || '').trim().toUpperCase() !== 'HAPUS') return { gagal: fail_('Ketik HAPUS untuk mengonfirmasi.', 'KONFIRMASI') };
  return { alasan: alasan };
}
// Hapus satu/beberapa pesanan terpilih (maks. 100) — rute write (dibungkus lock oleh dispatcher)
function apiPesananHapus_(ctx, d) {
  const k = cekKonfirmasiHapus_(d); if (k.gagal) return k.gagal;
  const ids = (Array.isArray(d.ids) ? d.ids : [d.id]).map(function (x) { return str_(x, 40); }).filter(String).slice(0, 100);
  if (!ids.length) return fail_('Pilih pesanan yang akan dihapus.', 'KOSONG');
  const want = {}; ids.forEach(function (x) { want[x] = 1; });
  const rows = tbl_('Pesanan', true).rows.filter(function (p) { return want[String(p.id)]; });
  if (!rows.length) return fail_('Pesanan tidak ditemukan (mungkin sudah dihapus atau diarsipkan).', 'NOTFOUND');
  const R = ringkasPesanan_(rows);
  const item = {}; rows.forEach(function (p) { item[String(p.id)] = itemsOf_(String(p.id)).map(function (i) { return int_(i.qty) + '× ' + i.nama; }).join(', '); });
  const baris = hapusPesanan_(rows);
  rows.forEach(function (p) {
    logAktivitas_(ctx, 'HAPUS_PESANAN', 'Pesanan', String(p.id),
      { no: String(p.no_panggil), meja: String(p.meja_no || ''), total: int_(p.total), status: String(p.status_pesanan), bayar: String(p.status_bayar), item: item[String(p.id)] }, 'dihapus permanen', k.alasan);
  });
  return ok_({ jumlah: R.jumlah, lunas: R.lunas, nominal: R.nominal, baris: baris },
    R.jumlah + ' pesanan dihapus' + (R.lunas ? ' (termasuk ' + R.lunas + ' lunas, ' + rp_(R.nominal) + ' keluar dari laporan)' : '') + '.');
}
// Hapus massal per periode — dryRun dulu; jalankan = cadangan spreadsheet → hapus di dalam lock
const JENIS_HAPUS = {
  batal: { label: 'Pesanan dibatalkan', cocok: function (p) { return String(p.status_pesanan) === 'batal'; } },
  belum: { label: 'Pesanan belum/tidak lunas', cocok: function (p) { return String(p.status_bayar) !== 'lunas'; } },
  semua: { label: 'Semua pesanan', cocok: function () { return true; } }
};
function apiPesananHapusMassal_(ctx, d) {
  const dari = str_(d.dari, 10), sampai = str_(d.sampai, 10), J = JENIS_HAPUS[d.jenis];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dari) || !/^\d{4}-\d{2}-\d{2}$/.test(sampai) || dari > sampai) return fail_('Periode tidak valid.', 'PERIODE');
  if (!J) return fail_('Jenis data tidak dikenal.', 'JENIS');
  const a = awalHari_(dari), b = awalHari_(sampai) + 86400e3;
  const pilih = function () { return tbl_('Pesanan', true).rows.filter(function (p) { const t = ts_(p.dibuat); return t >= a && t < b && J.cocok(p); }); };
  if (d.dryRun) { const R = ringkasPesanan_(pilih()); R.label = J.label; return ok_(R, R.jumlah ? R.jumlah + ' pesanan akan dihapus.' : 'Tidak ada pesanan yang cocok.'); }
  const k = cekKonfirmasiHapus_(d); if (k.gagal) return k.gagal;
  if (!pilih().length) return ok_({ jumlah: 0 }, 'Tidak ada pesanan yang cocok.');
  let cadangan = '';
  try {
    const f = DriveApp.getFileById(prop_('SPREADSHEET_ID')).makeCopy('Sebelum hapus pesanan ' + fmt_(Date.now(), 'yyyy-MM-dd HHmm'), DriveApp.getFolderById(prop_('FOLDER_BACKUP')));
    cadangan = f.getName();
  } catch (e) { return fail_('Cadangan otomatis gagal dibuat, penghapusan dibatalkan: ' + e.message, 'BACKUP'); }
  const out = withLock_(function () {
    const rows = pilih(), R = ringkasPesanan_(rows);
    if (!rows.length) return { R: R, baris: {} };
    const baris = hapusPesanan_(rows);
    logAktivitas_(ctx, 'HAPUS_PESANAN_MASSAL', 'Pesanan', '', { periode: dari + ' s.d. ' + sampai, jenis: J.label, jumlah: R.jumlah, lunas: R.lunas, nominal: R.nominal },
      rows.map(function (p) { return String(p.no_panggil || p.id); }).slice(0, 60).join(', ') + (rows.length > 60 ? ' …' : ''), k.alasan);
    return { R: R, baris: baris };
  });
  return ok_({ jumlah: out.R.jumlah, lunas: out.R.lunas, nominal: out.R.nominal, baris: out.baris, cadangan: cadangan },
    out.R.jumlah + ' pesanan dihapus. Cadangan sebelum hapus tersimpan di folder Backup.');
}

// =====================================================================
// 36. IMPORT / MIGRASI DATABASE — aman diulang, dry-run, delta sync
//     Sumber hanya DIBACA. Baca berdasarkan nama header. Upsert kunci alami.
// =====================================================================
function normHead_(h) { return String(h).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, ''); }
const ALIAS_IMPORT = {
  Menu: { nama_menu: 'nama', menu: 'nama', name: 'nama', produk: 'nama', item: 'nama', price: 'harga', harga_jual: 'harga', category: 'kategori', kategori_menu: 'kategori', description: 'deskripsi', keterangan: 'deskripsi', photo: 'foto_url', foto: 'foto_url', gambar: 'foto_url', image: 'foto_url', stok: 'stok_porsi', stock: 'stok_porsi', harga_normal: 'harga_coret' },
  PriceList: { layanan: 'nama', nama_layanan: 'nama', name: 'nama', group: 'grup', jenis: 'grup', kategori: 'grup', price: 'harga', unit: 'satuan', keterangan: 'deskripsi', foto: 'foto_url', gambar: 'foto_url' },
  Meja: { no_meja: 'nomor', meja: 'nomor', table: 'nomor', no: 'nomor', kode: 'kode_qr', kapasitas_kursi: 'kapasitas' },
  StokBahan: { bahan: 'nama', nama_bahan: 'nama', stock: 'stok', minimum: 'stok_minimum', min: 'stok_minimum', unit: 'satuan' },
  Pelanggan: { telepon: 'kontak', hp: 'kontak', wa: 'kontak', no_hp: 'kontak', whatsapp: 'kontak', no_wa: 'kontak', name: 'nama' },
  Promo: { code: 'kode', kode_promo: 'kode', diskon: 'nilai' }
};
const SUMBER_SHEET = { Kategori: ['Kategori', 'Category'], Menu: ['Menu', 'Produk', 'Daftar Menu', 'Products'], PriceList: ['PriceList', 'Price List', 'Layanan', 'Steam'], Meja: ['Meja', 'Tables'],
  StokBahan: ['StokBahan', 'Stok', 'Bahan'], Promo: ['Promo', 'Voucher'], Pelanggan: ['Pelanggan', 'Customer', 'Customers'], Pengaturan: ['Pengaturan', 'Settings'],
  Pesanan: ['Pesanan'], PesananItem: ['PesananItem'], Transaksi: ['Transaksi'], StokMutasi: ['StokMutasi'], ActivityLog: ['ActivityLog'], RekapHarian: ['RekapHarian'] };
function bacaRows_(values, target) {
  if (!values || values.length < 1) return [];
  const al = ALIAS_IMPORT[target] || {}, h = values[0].map(function (x) { const n = normHead_(x); return al[n] || n; });
  return values.slice(1).filter(function (r) { return r.join('') !== ''; }).map(function (r) { const o = {}; h.forEach(function (k, i) { if (k && o[k] === undefined) o[k] = r[i]; }); return o; });
}
function bukaSumber_(idOrUrl) {
  const m = String(idOrUrl || '').match(/\/d\/([A-Za-z0-9_-]{20,})/), id = m ? m[1] : String(idOrUrl || '').trim();
  if (!id) err_('Tempel URL atau ID spreadsheet lama.');
  if (id === prop_('SPREADSHEET_ID')) err_('Itu spreadsheet app ini. Tempel spreadsheet app LAMA.');
  try { return SpreadsheetApp.openById(id); } catch (e) { err_('Spreadsheet tidak bisa dibuka. Pastikan ID benar & milik/dibagikan ke akun pemilik app ini.'); }
}
// plan = { target, key(o), rows[], updatable[], maxFields?, onlyIf?(targetObj), sortBy? }
function upsertPlan_(plan, dryRun) {
  const sh = sh_(plan.target), values = sh.getDataRange().getValues(), h = values[0].map(String), index = {};
  for (let r = 1; r < values.length; r++) { const o = rowObj_(h, values[r]); const k = plan.key(o); if (k) index[k] = r; }
  const res = { sumber: plan.rows.length, ditambah: 0, diperbarui: 0, dilewati: 0 }, baru = [], seen = {};
  plan.rows.forEach(function (src) {
    const k = plan.key(src);
    if (!k || seen[k]) { res.dilewati++; return; } seen[k] = true;
    if (index[k] !== undefined) {
      const row = values[index[k]];
      if (plan.onlyIf && !plan.onlyIf(rowObj_(h, row))) { res.dilewati++; return; }
      let changed = false;
      (plan.updatable || []).forEach(function (f) {
        const i = h.indexOf(f); if (i === -1 || src[f] === undefined || src[f] === '') return;
        let v = src[f];
        if ((plan.maxFields || []).indexOf(f) > -1) v = Math.max(num_(row[i]), num_(v));
        if (String(row[i]) !== String(v instanceof Date ? row[i] : v) && !(row[i] instanceof Date && ts_(row[i]) === ts_(v))) { row[i] = v; changed = true; }
      });
      if (changed) res.diperbarui++; else res.dilewati++;
    } else { baru.push(h.map(function (f) { return src[f] !== undefined ? src[f] : ''; })); res.ditambah++; }
  });
  if (!dryRun && (res.diperbarui || baru.length)) {
    let all = values.concat(baru);
    if (plan.sortBy && baru.length) { const si = h.indexOf(plan.sortBy); all = [values[0]].concat(all.slice(1).sort(function (a, b) { return ts_(a[si]) - ts_(b[si]); })); }
    pastiMuat_(sh, plan.target, h, all.length, h.length);
    sh.getRange(1, 1, all.length, h.length).setValues(all.map(function (r) { return r.map(cell_); }));
    delete _TBL[plan.target];
  }
  return res;
}
function low_(s) { return String(s === undefined || s === null ? '' : s).trim().toLowerCase(); }
function planImport_(target, src, ctxI) {
  const ow = ctxI.overwrite, W = ctxI.warnings;
  if (target === 'Kategori') {
    return { target: target, key: function (o) { return low_(o.nama); }, updatable: ow ? ['urutan', 'status'] : [],
      rows: src.filter(function (o) { return str_(o.nama, 40); }).map(function (o, i) { return { id: uid_('K'), nama: str_(o.nama, 40), urutan: num_(o.urutan, 100 + i), status: o.status || 'aktif' }; }) };
  }
  if (target === 'Menu') {
    return { target: target, key: function (o) { return low_(o.nama); }, updatable: ow ? ['kategori_id', 'deskripsi', 'harga', 'harga_coret', 'foto_url', 'stok_porsi', 'tersedia', 'unggulan', 'opsi', 'urutan', 'status'] : [],
      rows: src.map(function (o, i) {
        const kn = low_(o.kategori || ctxI.srcKat[String(o.kategori_id)] || '');
        const kid = ctxI.katByName[kn || 'lainnya'] || ctxI.katByName['lainnya'] || '';
        if (!ctxI.katByName[kn] && kn) W.push('Kategori "' + kn + '" untuk menu "' + o.nama + '" tidak ada — dimasukkan ke "Lainnya".');
        return { id: uid_('M'), kategori_id: kid, nama: str_(o.nama, 80), deskripsi: str_(o.deskripsi, 400), harga: int_(o.harga), harga_coret: int_(o.harga_coret), foto_url: fotoUrl_(o.foto_url),
          stok_porsi: o.stok_porsi === '' || o.stok_porsi === undefined ? '' : int_(o.stok_porsi), tersedia: o.tersedia === undefined || o.tersedia === '' ? 'Y' : (yes_(o.tersedia) ? 'Y' : 'N'),
          unggulan: yes_(o.unggulan) ? 'Y' : 'N', opsi: String(o.opsi || ''), urutan: num_(o.urutan, i + 1), status: o.status || 'aktif', diperbarui: new Date() };
      }) };
  }
  if (target === 'PriceList') {
    return { target: target, key: function (o) { return low_(o.grup) + '|' + low_(o.nama); }, updatable: ow ? ['deskripsi', 'harga', 'harga_coret', 'satuan', 'foto_url', 'unggulan', 'urutan', 'status'] : [],
      rows: src.map(function (o, i) { return { id: uid_('PL'), grup: str_(o.grup, 40) || 'Layanan', nama: str_(o.nama, 80), deskripsi: str_(o.deskripsi, 300), harga: int_(o.harga), harga_coret: int_(o.harga_coret), satuan: str_(o.satuan, 30), foto_url: fotoUrl_(o.foto_url), unggulan: yes_(o.unggulan) ? 'Y' : 'N', urutan: num_(o.urutan, i + 1), status: o.status || 'aktif' }; }) };
  }
  if (target === 'Meja') {
    return { target: target, key: function (o) { return low_(o.nomor); }, updatable: ow ? ['kapasitas', 'aktif', 'kode_qr', 'catatan'] : [],
      rows: src.map(function (o) { return { id: uid_('T'), nomor: str_(o.nomor, 12), kapasitas: int_(o.kapasitas, 4), kode_qr: str_(o.kode_qr, 40) || kodeQr_(), status_meja: 'tersedia', aktif: o.aktif === undefined || o.aktif === '' ? 'Y' : (yes_(o.aktif) ? 'Y' : 'N'), catatan: str_(o.catatan, 100) }; }) };
  }
  if (target === 'StokBahan') {
    return { target: target, key: function (o) { return low_(o.nama); }, updatable: ow ? ['satuan', 'stok_minimum', 'status'] : [],
      rows: src.map(function (o) { return { id: uid_('B'), nama: str_(o.nama, 60), satuan: str_(o.satuan, 20) || 'pcs', stok: num_(o.stok), stok_minimum: num_(o.stok_minimum), status: o.status || 'aktif', diperbarui: new Date() }; }) };
  }
  if (target === 'Promo') {
    return { target: target, key: function (o) { return String(o.kode || '').toUpperCase(); }, updatable: ['terpakai'].concat(ow ? ['nama', 'tipe', 'nilai', 'min_belanja', 'maks_diskon', 'mulai', 'selesai', 'kuota', 'status'] : []), maxFields: ['terpakai'],
      rows: src.map(function (o) { return { id: uid_('PR'), kode: String(o.kode || '').toUpperCase(), nama: str_(o.nama, 80), tipe: o.tipe === 'nominal' ? 'nominal' : 'persen', nilai: num_(o.nilai), min_belanja: int_(o.min_belanja), maks_diskon: int_(o.maks_diskon), mulai: o.mulai || '', selesai: o.selesai || '', kuota: int_(o.kuota), terpakai: int_(o.terpakai), banner_url: fotoUrl_(o.banner_url), tampil: yes_(o.tampil) ? 'Y' : 'N', status: o.status || 'aktif' }; }) };
  }
  if (target === 'Pelanggan') {
    return { target: target, key: function (o) { return waOf_(o.kontak) || low_(o.email); }, updatable: ['jumlah_pesanan', 'total_belanja'].concat(ow ? ['nama', 'email'] : []), maxFields: ['jumlah_pesanan', 'total_belanja'],
      rows: src.map(function (o) { return { id: o.id || uid_('P'), nama: str_(o.nama, 60), kontak: waOf_(o.kontak), email: emailOf_(o.email), jumlah_pesanan: int_(o.jumlah_pesanan), total_belanja: int_(o.total_belanja), pertama: o.pertama || '', terakhir: o.terakhir || '' }; }) };
  }
  const RIWAYAT = { Pesanan: ['status_pesanan', 'status_bayar', 'metode_bayar', 'diperbarui', 'waktu_siap', 'alasan_batal', 'riwayat', 'kasir'], Transaksi: ['status', 'diperbarui', 'diverifikasi_oleh', 'catatan'] };
  if (['Pesanan', 'PesananItem', 'Transaksi', 'StokMutasi', 'ActivityLog'].indexOf(target) > -1) {
    return { target: target, key: function (o) { return String(o.id || ''); }, updatable: RIWAYAT[target] || [], sortBy: target === 'ActivityLog' ? 'waktu' : null,
      onlyIf: target === 'Pesanan' ? function (t) { return String(t.status_bayar) !== 'lunas' || ['selesai', 'batal'].indexOf(String(t.status_pesanan)) === -1; } : target === 'Transaksi' ? function (t) { return ['pending', 'verifikasi'].indexOf(String(t.status)) > -1; } : null,
      rows: src.map(function (o) { if (target === 'Pesanan') o.kontak = waOf_(o.kontak); return o; }) };
  }
  if (target === 'RekapHarian') return { target: target, key: function (o) { return String(o.tanggal instanceof Date ? fmt_(ts_(o.tanggal), 'yyyy-MM-dd') : o.tanggal || ''); }, updatable: [], rows: src };
  return null;
}
const URUT_IMPORT = ['Kategori', 'Menu', 'PriceList', 'Meja', 'StokBahan', 'Promo', 'Pelanggan', 'Pengaturan', 'Pesanan', 'PesananItem', 'Transaksi', 'StokMutasi', 'RekapHarian', 'ActivityLog'];
function jalankanImport_(sumberRows, pilihan, dryRun, overwrite) {
  const report = {}, warnings = [];
  const katT = tbl_('Kategori', true).rows, katByName = {};
  katT.forEach(function (k) { katByName[low_(k.nama)] = String(k.id); });
  const srcKat = {}; (sumberRows.Kategori || []).forEach(function (k) { srcKat[String(k.id)] = String(k.nama); });
  const ctxI = { overwrite: overwrite, warnings: warnings, katByName: katByName, srcKat: srcKat };
  if (pilihan.indexOf('Menu') > -1 && sumberRows.Menu) {
    const perlu = {};
    sumberRows.Menu.forEach(function (o) { const n = String(o.kategori || srcKat[String(o.kategori_id)] || '').trim(); if (n && !katByName[low_(n)]) perlu[low_(n)] = n; });
    if (!katByName['lainnya'] && sumberRows.Menu.some(function (o) { return !String(o.kategori || srcKat[String(o.kategori_id)] || '').trim(); })) perlu['lainnya'] = 'Lainnya';
    const tambahan = Object.keys(perlu).map(function (k) { return { nama: perlu[k] }; });
    if (tambahan.length) {
      sumberRows.Kategori = (sumberRows.Kategori || []).concat(tambahan);
      if (pilihan.indexOf('Kategori') === -1) pilihan = ['Kategori'].concat(pilihan);
    }
  }
  URUT_IMPORT.forEach(function (target) {
    if (pilihan.indexOf(target) === -1) return;
    const src = sumberRows[target];
    if (!src) { report[target] = { sumber: 0, ditambah: 0, diperbarui: 0, dilewati: 0, catatan: 'sheet tidak ada di sumber' }; return; }
    if (target === 'Pengaturan') { report[target] = importPengaturan_(src, dryRun, overwrite); return; }
    const plan = planImport_(target, src, ctxI);
    const dup = {}; let nd = 0; plan.rows.forEach(function (r) { const k = plan.key(r); if (k && dup[k]) nd++; dup[k] = 1; });
    if (nd && target !== 'Kategori') warnings.push(target + ': ' + nd + ' baris ganda di sumber (dilewati).');
    report[target] = upsertPlan_(plan, dryRun);
    if (target === 'Kategori') {
      if (dryRun) plan.rows.forEach(function (r) { const n = low_(r.nama); if (n && !katByName[n]) katByName[n] = r.id; });
      else tbl_('Kategori', true).rows.forEach(function (k) { katByName[low_(k.nama)] = String(k.id); });
    }
  });
  return { report: report, warnings: warnings };
}
function importPengaturan_(src, dryRun, overwrite) {
  const set = settings_(true), t = tbl_('Pengaturan', true), res = { sumber: src.length, ditambah: 0, diperbarui: 0, dilewati: 0 };
  src.forEach(function (o) {
    const k = String(o.kunci || '').trim();
    if (!SETTING_DEFAULT.hasOwnProperty(k) || o.nilai === '' || o.nilai === undefined) { res.dilewati++; return; }
    const cur = String(set[k] || ''), seed = String(SETTING_DEFAULT[k]);
    if (!overwrite && cur !== '' && cur !== seed) { res.dilewati++; return; }
    let v; try { v = normSetting_(k, o.nilai); } catch (e) { res.dilewati++; return; }
    if (v === cur) { res.dilewati++; return; }
    if (!dryRun) { const r = t.rows.filter(function (x) { return String(x.kunci) === k; })[0]; if (r) patch_('Pengaturan', r._r, k, { nilai: v }); else append_('Pengaturan', [{ kunci: k, nilai: v, keterangan: SETTING_KET[k] || '' }]); }
    res.diperbarui++;
  });
  return res;
}
function apiImport_(ctx, d) {
  const ss = bukaSumber_(d.sumber), pilihan = (d.sheets || []).filter(function (s) { return URUT_IMPORT.indexOf(s) > -1; });
  if (!pilihan.length) return fail_('Pilih minimal satu data untuk diimpor.');
  const sumberRows = {};
  pilihan.concat(['Kategori']).forEach(function (target) {
    const names = SUMBER_SHEET[target] || [target];
    for (let i = 0; i < names.length; i++) { const s = ss.getSheetByName(names[i]); if (s) { sumberRows[target] = bacaRows_(s.getDataRange().getValues(), target); break; } }
  });
  const run = function () { return jalankanImport_(sumberRows, pilihan.slice(), !!d.dryRun, !!d.overwrite); };
  const out = d.dryRun ? run() : withLock_(run);
  out.sumber = { nama: ss.getName(), id: ss.getId() }; out.dryRun = !!d.dryRun;
  out.warnings.push('Akun staf & kata sandi tidak ikut diimpor — buat ulang di menu Pengguna.');
  if (!d.dryRun) { bump_('live', 'menu', 'usr', 'adm', 'trx'); logAktivitas_(ctx, 'IMPORT_RUN', 'Import', ss.getName(), '', JSON.stringify(out.report).slice(0, 400), ''); }
  return ok_(out, d.dryRun ? 'Pindai selesai — belum ada data yang ditulis.' : 'Import selesai.');
}
function apiImportCsv_(ctx, d) {
  const target = ['Menu', 'PriceList', 'Meja', 'StokBahan', 'Pelanggan'].indexOf(d.jenis) > -1 ? d.jenis : '';
  if (!target) return fail_('Jenis CSV tidak dikenal.');
  const raw = Array.isArray(d.rows) ? d.rows.slice(0, 3000) : [];
  if (raw.length < 2) return fail_('CSV kosong atau hanya berisi judul kolom.');
  const sumberRows = {}; sumberRows[target] = bacaRows_(raw, target);
  const run = function () { return jalankanImport_(sumberRows, [target], !!d.dryRun, !!d.overwrite); };
  const out = d.dryRun ? run() : withLock_(run);
  out.dryRun = !!d.dryRun;
  if (!d.dryRun) { bump_('live', 'menu', 'adm', 'trx'); logAktivitas_(ctx, 'IMPORT_CSV', 'Import', target, '', JSON.stringify(out.report).slice(0, 300), ''); }
  return ok_(out, d.dryRun ? 'Pindai CSV selesai.' : 'Import CSV selesai.');
}

// =====================================================================
// 37. WARMUP 3 LAPIS, TRIGGER PERIODIK, REKAP, BACKUP, ARSIP
// =====================================================================
function tglStr_(v) { return v instanceof Date ? fmt_(v.getTime(), 'yyyy-MM-dd') : String(v || '').slice(0, 10); }
function warmCaches_(scope) {
  const c = cache_(), flag = 'warm_' + scope;
  if (scope !== 'setup' && c.get(flag)) return 'skip';
  c.put(flag, '1', scope === 'tick' ? 50 : 60);
  try { settings_(); apiBoot_(); live_(); if (scope !== 'pub') usersMap_(); }
  catch (e) { if (!(e instanceof AppErr)) logError_('warm', e); return 'gagal'; }
  c.put('warm_last', JSON.stringify({ at: new Date().toISOString(), scope: scope }), 21600);
  return 'ok';
}
// Trigger 1 menit: hangatkan cache, kirim email antrean, cek bayar gateway, akhiri sesi lupa ditutup
function keepWarm() {
  try {
    migrasiData_();
    warmCaches_('tick');
    if (cache_().get('nq')) drainAntrean_(25);
    cekGatewayPending_();
    kedaluwarsakanSesi_();
  } catch (e) { if (!(e instanceof AppErr)) logError_('keepWarm', e); }
}
function cekGatewayPending_() {
  if (!prop_('MIDTRANS_SERVER_KEY')) return;
  const c = cache_(), now = Date.now();
  live_().trx.filter(function (t) { return t.st === 'pending' && GATEWAY[t.met] && t.ref && now - t.waktu > 20000 && now - t.waktu < 6 * 3600e3; }).slice(0, 5).forEach(function (t) {
    if (c.get('ck_' + t.id)) return; c.put('ck_' + t.id, '1', 50);
    try { prosesStatusGateway_(t, mtStatus_(t.ref)); } catch (e) { logError_('cekGateway', e); }
  });
}
function kedaluwarsakanSesi_() {
  const ttl = num_(settings_().ttl_sesi_menit, 180) * 60000; if (!(ttl > 0)) return;
  const habis = live_().meja.filter(function (m) { return m.sesi && (m.sesi.akt || m.sesi.dibuka) + ttl < Date.now(); });
  if (!habis.length) return;
  withLock_(function () {
    habis.forEach(function (m) {
      const s = findRow_('SesiMeja', 'id', m.sesi.id, 300);
      if (!s || String(s.status) !== 'aktif' || ts_(s.aktivitas_terakhir || s.dibuka_pada) + ttl >= Date.now()) return;
      patch_('SesiMeja', s._r, m.sesi.id, { status: 'kedaluwarsa', ditutup_oleh: 'Sistem', ditutup_pada: new Date(), alasan_tutup: 'Tidak ada aktivitas' });
      const mj = findRow_('Meja', 'id', m.id); if (mj) patch_('Meja', mj._r, m.id, { status_meja: 'tersedia' });
      logAktivitas_({ user: { nama: 'Sistem' } }, 'SESI_KEDALUWARSA', 'Meja', m.no, '', '', 'Tidak ada aktivitas ' + Math.round(ttl / 60000) + ' menit');
    });
    bump_('live');
  });
}
function rekapTanggal_(tgl) {
  const a = awalHari_(tgl), ag = agregat_(periodeData_(a, a + 86400e3), tgl, tgl), R = ag.ringkas;
  const row = { tanggal: tgl, jumlah_pesanan: R.pesanan, transaksi_berhasil: R.lunas, pendapatan: R.pendapatan, diskon: R.diskon, pajak: R.pajak, batal: R.batal,
    per_metode: JSON.stringify(ag.metode), per_jam: JSON.stringify(ag.jam), menu_terlaris: JSON.stringify(ag.menu.slice(0, 5)), dibuat: new Date() };
  const r = tbl_('RekapHarian', true).rows.filter(function (x) { return tglStr_(x.tanggal) === tgl; })[0];
  if (r) patch_('RekapHarian', r._r, null, row); else append_('RekapHarian', [row]);
  return ag;
}
// Trigger harian ±23:45 — simpan rekap hari ini (+ kemarin bila belum ada), kirim ringkasan ke Owner
function rekapHarian() {
  let ag = null;
  withLock_(function () {
    const kemarin = fmt_(Date.now() - 86400e3, 'yyyy-MM-dd');
    if (!tbl_('RekapHarian', true).rows.some(function (x) { return tglStr_(x.tanggal) === kemarin; })) rekapTanggal_(kemarin);
    ag = rekapTanggal_(hariIni_());
  });
  const set = settings_();
  if (yes_(set.email_ringkasan_harian) && set.email_owner && ag) {
    const R = ag.ringkas;
    const tipis = tbl_('StokBahan').rows.filter(function (b) { return num_(b.stok) <= num_(b.stok_minimum); }).map(function (b) { return esc_(b.nama) + ' (' + num_(b.stok) + ' ' + esc_(b.satuan) + ')'; });
    kirimEmail_({ to: set.email_owner, subject: 'Ringkasan ' + set.nama_aplikasi + ' ' + hariIni_(),
      html: '<div style="font-family:Arial,sans-serif;color:#1f2937"><h2 style="margin:0 0 8px">' + esc_(set.nama_aplikasi) + ' — ' + hariIni_() + '</h2>' +
        '<p>Pendapatan: <b style="color:#15803d">' + rp_(R.pendapatan) + '</b><br>Pesanan: <b>' + R.pesanan + '</b> (lunas ' + R.lunas + ', batal ' + R.batal + ')<br>Rata-rata transaksi: ' + rp_(R.rata) + '</p>' +
        '<p>Menu terlaris: ' + (ag.menu.slice(0, 5).map(function (m) { return esc_(m[0]) + ' (' + m[1] + ')'; }).join(', ') || '-') + '</p>' +
        '<p>Stok menipis: ' + (tipis.join(', ') || 'tidak ada') + '</p></div>' });
  }
}
// Trigger harian ±03:00 — salin spreadsheet ke folder Backup, simpan 30 terakhir
function backupHarian() {
  try {
    const folder = DriveApp.getFolderById(prop_('FOLDER_BACKUP'));
    DriveApp.getFileById(prop_('SPREADSHEET_ID')).makeCopy('Backup CafeFlow ' + fmt_(Date.now(), 'yyyy-MM-dd HHmm'), folder);
    const files = [], it = folder.getFiles();
    while (it.hasNext()) files.push(it.next());
    files.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); }).slice(30).forEach(function (f) { f.setTrashed(true); });
  } catch (e) { logError_('backupHarian', e); }
}
// Pindahkan data lebih lama dari N bulan ke spreadsheet arsip (laporan lama tetap dari RekapHarian)
function arsipkanData_(bulan) {
  const now = new Date(), y = Number(fmt_(now.getTime(), 'yyyy')), m = Number(fmt_(now.getTime(), 'M'));
  let ty = y, tm = m - bulan; while (tm < 1) { tm += 12; ty--; }
  const cutoff = Date.parse(ty + '-' + pad_(tm, 2) + '-01T00:00:00+07:00');
  return withLock_(function () {
    const P = tbl_('Pesanan', true).rows, hari = {};
    P.forEach(function (p) { const t = ts_(p.dibuat); if (t && t < cutoff) hari[fmt_(t, 'yyyy-MM-dd')] = 1; });
    const sudah = {}; tbl_('RekapHarian', true).rows.forEach(function (r) { sudah[tglStr_(r.tanggal)] = 1; });
    Object.keys(hari).forEach(function (t) { if (!sudah[t]) rekapTanggal_(t); });
    const pindah = {};
    P.forEach(function (p) { if (ts_(p.dibuat) < cutoff) pindah[String(p.id)] = 1; });   // per tanggal utuh (rekap hari itu sudah tersimpan)
    let arsip = null;
    const ambilArsip = function () {
      if (arsip) return arsip;
      const id = prop_('ARSIP_SPREADSHEET_ID');
      try { if (id) arsip = SpreadsheetApp.openById(id); } catch (e) { arsip = null; }
      if (!arsip) { arsip = SpreadsheetApp.create('🗄️ Arsip — CafeFlow'); try { DriveApp.getFileById(arsip.getId()).moveTo(DriveApp.getFolderById(prop_('DRIVE_ROOT_FOLDER_ID'))); } catch (e) { } setProp_('ARSIP_SPREADSHEET_ID', arsip.getId()); }
      return arsip;
    };
    const aturan = { Pesanan: function (o) { return pindah[String(o.id)]; }, PesananItem: function (o) { return pindah[String(o.pesanan_id)]; }, Transaksi: function (o) { return pindah[String(o.pesanan_id)]; },
      StokMutasi: function (o) { return ts_(o.waktu) < cutoff; }, ActivityLog: function (o) { return ts_(o.waktu) < cutoff; },
      SesiMeja: function (o) { return String(o.status) !== 'aktif' && ts_(o.dibuka_pada) < cutoff; }, PersetujuanDiskon: function (o) { return String(o.status) !== 'menunggu' && ts_(o.waktu) < cutoff; } };
    const hasil = {};
    Object.keys(aturan).forEach(function (name) {
      const s = sh_(name), v = s.getDataRange().getValues(), head = v[0].map(String);
      const lama = [], tetap = [];
      v.slice(1).forEach(function (r) { if (r.join('') === '') return; (aturan[name](rowObj_(head, r)) ? lama : tetap).push(r.map(cell_)); });
      hasil[name] = lama.length;
      if (!lama.length) return;
      const A = ambilArsip(); let as = A.getSheetByName(name);
      if (!as) { as = A.insertSheet(name); pastiMuat_(as, name, head, 1, head.length); as.getRange(1, 1, 1, head.length).setValues([head]); }
      pastiMuat_(as, name, head, as.getLastRow() + lama.length, head.length);
      as.getRange(as.getLastRow() + 1, 1, lama.length, head.length).setValues(lama);
      s.getRange(2, 1, Math.max(1, v.length - 1), head.length).clearContent();
      if (tetap.length) s.getRange(2, 1, tetap.length, head.length).setValues(tetap);
      delete _TBL[name];
    });
    bump_('live', 'trx', 'adm');
    const ringkas = Object.keys(hasil).filter(function (k) { return hasil[k]; }).map(function (k) { return k + ': ' + hasil[k]; }).join(', ') || 'Tidak ada data yang perlu diarsipkan.';
    return { cutoff: fmt_(cutoff, 'yyyy-MM-dd'), hasil: hasil, ringkas: ringkas === 'Tidak ada data yang perlu diarsipkan.' ? ringkas : 'Dipindahkan ke arsip — ' + ringkas };
  });
}

// =====================================================================
// 38. SETUP — idempoten (aman dijalankan ulang, tidak menimpa data/rahasia)
// =====================================================================
function folder_(id) { try { return id ? DriveApp.getFolderById(id) : null; } catch (e) { return null; } }
function setupRahasia_() {
  secret_();
  if (!prop_('EMERGENCY_PASS_HASH')) {
    const sandi = sandiAcak_(16), salt = Utilities.getUuid();
    setProps_({ EMERGENCY_USER: 'darurat', EMERGENCY_SALT: salt, EMERGENCY_PASS_HASH: hashPass_(sandi, salt) });
    Logger.log('🔐 AKSES DARURAT (catat sekarang — hanya tampil sekali, ganti setelah login pertama)');
    Logger.log('   Nama pengguna : darurat');
    Logger.log('   Kata sandi    : ' + sandi);
  }
}
function setupAppEnvironment() {
  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  try {
    Logger.log('🚀 Setup CafeFlow v' + APP_VERSION + ' dimulai...');
    // 1) Folder Drive
    let root = folder_(prop_('DRIVE_ROOT_FOLDER_ID'));
    if (!root) { root = DriveApp.createFolder('📁 CafeFlow'); Logger.log('✅ Folder root dibuat: ' + root.getUrl()); }
    const sub = { FOLDER_MENU: '🍽️ Foto Menu & Layanan', FOLDER_BRANDING: '🎨 Branding (logo, banner, QRIS)', FOLDER_BUKTI: '🧾 Bukti Transfer (PRIVAT)', FOLDER_LAPORAN: '📊 Laporan', FOLDER_BACKUP: '💾 Backup Harian' };
    const ids = { DRIVE_ROOT_FOLDER_ID: root.getId() };
    Object.keys(sub).forEach(function (k) { let f = folder_(prop_(k)); if (!f) f = root.createFolder(sub[k]); ids[k] = f.getId(); });
    // 2) Spreadsheet database
    let ss = null; try { if (prop_('SPREADSHEET_ID')) ss = SpreadsheetApp.openById(prop_('SPREADSHEET_ID')); } catch (e) { ss = null; }
    if (!ss) { ss = SpreadsheetApp.create('🗃️ Database — CafeFlow'); DriveApp.getFileById(ss.getId()).moveTo(root); Logger.log('✅ Spreadsheet dibuat: ' + ss.getUrl()); }
    ss.setSpreadsheetTimeZone(TZ);
    ids.SPREADSHEET_ID = ss.getId();
    setProps_(ids); _SS = ss;
    // 3) Sheet + header (kolom yang hilang ditambahkan di kanan, tidak ada yang dihapus)
    const baru = {};
    Object.keys(SCHEMA).forEach(function (name) {
      let s = ss.getSheetByName(name);
      if (!s) { s = ss.insertSheet(name); pastiMuat_(s, name, SCHEMA[name], 1, SCHEMA[name].length); s.getRange(1, 1, 1, SCHEMA[name].length).setValues([SCHEMA[name]]); baru[name] = 1; }
      else {
        const head = s.getRange(1, 1, 1, Math.max(1, s.getLastColumn())).getValues()[0].map(String);
        const kurang = SCHEMA[name].filter(function (h) { return head.indexOf(h) === -1; });
        if (kurang.length) { pastiMuat_(s, name, head, 1, head.filter(String).length + kurang.length); s.getRange(1, head.filter(String).length + 1, 1, kurang.length).setValues([kurang]); Logger.log('➕ ' + name + ': kolom baru ' + kurang.join(', ')); }
      }
      const head = s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0].map(String);
      s.setFrozenRows(1);
      s.getRange(1, 1, 1, head.length).setFontWeight('bold').setBackground('#FFF1E6').setFontColor('#9A3412');
      (TEXT_COLS[name] || []).forEach(function (c) { const j = head.indexOf(c); if (j > -1) s.getRange(2, j + 1, Math.max(1, s.getMaxRows() - 1), 1).setNumberFormat('@'); });
      _SH[name] = s; delete _HEAD[name];
    });
    ss.getSheets().forEach(function (s) { if (!SCHEMA[s.getName()] && s.getLastRow() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s); });
    // 4) Pengaturan default (hanya kunci yang belum ada)
    const adaSet = {}; tbl_('Pengaturan', true).rows.forEach(function (r) { adaSet[String(r.kunci)] = 1; });
    const tambahSet = Object.keys(SETTING_DEFAULT).filter(function (k) { return !adaSet[k]; }).map(function (k) { return { kunci: k, nilai: SETTING_DEFAULT[k], keterangan: SETTING_KET[k] || '' }; });
    if (tambahSet.length) append_('Pengaturan', tambahSet);
    // 5) Data contoh — hanya untuk sheet yang baru dibuat
    seedData_(baru);
    // 6) Akun staf awal
    if (!tbl_('Pengguna', true).rows.some(function (u) { return String(u.peran) === 'admin'; })) {
      Logger.log('👤 AKUN STAF AWAL (catat sekarang — kata sandi sementara, wajib diganti saat login pertama):');
      [['owner', 'Owner', 'admin'], ['kasir', 'Kasir 1', 'kasir'], ['dapur', 'Kitchen & Bar', 'dapur']].forEach(function (a) {
        if (tbl_('Pengguna', true).rows.some(function (u) { return String(u.username) === a[0]; })) return;
        const id = uid_('U'), p = sandiAcak_(10);
        append_('Pengguna', [{ id: id, nama: a[1], username: a[0], peran: a[2], izin_stok: a[2] === 'kasir' ? 'Y' : 'N', status: 'aktif', wajib_ganti: 'Y', login_gagal: 0, dibuat: new Date() }]);
        setSandi_(id, p);
        Logger.log('   ' + a[2].toUpperCase() + ' → username: ' + a[0] + ' | kata sandi: ' + p);
      });
    }
    // 7) Rahasia internal (tidak ditimpa bila sudah ada)
    setupRahasia_();
    try { migrasiData_(); } catch (e) { Logger.log('⚠️ Migrasi data: ' + e.message); }
    // 8) Catatan ID (Kelas B, baca-saja) di sheet AppConfig
    const cfg = sh_('AppConfig'); cfg.getRange(2, 1, Math.max(1, cfg.getMaxRows() - 1), 3).clearContent();
    const catat = [['APP_VERSION', APP_VERSION, 'Versi backend'], ['SPREADSHEET_ID', ids.SPREADSHEET_ID, 'Database (sumber kebenaran: Script Properties)'], ['DRIVE_ROOT_FOLDER_ID', ids.DRIVE_ROOT_FOLDER_ID, 'Folder root'],
      ['FOLDER_MENU', ids.FOLDER_MENU, 'Foto menu (publik)'], ['FOLDER_BRANDING', ids.FOLDER_BRANDING, 'Logo/banner (publik)'], ['FOLDER_BUKTI', ids.FOLDER_BUKTI, 'Bukti transfer (privat)'],
      ['FOLDER_BACKUP', ids.FOLDER_BACKUP, 'Backup harian'], ['DIPERBARUI', new Date().toISOString(), 'Setup terakhir'], ['CATATAN', 'Rahasia (sandi, Server Key) TIDAK disimpan di sini', 'Lihat Script Properties']];
    cfg.getRange(2, 1, catat.length, 3).setValues(catat);
    // 9) Trigger + hangatkan cache
    installTriggers();
    bump_('live', 'menu', 'usr', 'adm', 'trx'); _SET = null; _LIVE = null;
    Logger.log('🔥 Warmup: ' + warmCaches_('setup'));
    Logger.log('');
    Logger.log('✅ SETUP SELESAI');
    Logger.log('   Spreadsheet : ' + ss.getUrl());
    Logger.log('   Folder Drive: ' + root.getUrl());
    Logger.log('   Langkah berikut: Deploy → New deployment → Web app (Execute as: Me, Access: Anyone) lalu salin URL /exec ke js/config.js');
  } finally { lock.releaseLock(); }
}
function seedData_(baru) {
  if (baru.Kategori && baru.Menu) {
    const kat = ['Main Course', 'Appetizer', 'Dessert', 'Side Dishes', 'Beverages', 'Kids'].map(function (n, i) { return { id: 'K' + (i + 1), nama: n, urutan: i + 1, status: 'aktif' }; });
    append_('Kategori', kat);
    const pedas = '# Tingkat Kepedasan | wajib | 1\nLevel 0 – Gurih Original | 0 | Ramah anak\nLevel 1 – Pedas Sedang | 0 | Sentuhan cabai bubuk\nLevel 2 – Ekstra Pedas | 3000 | Minyak cabai rawit spesial';
    const kopi = '# Takaran Gula | wajib | 1\nNormal | 0\nKurang Manis | 0\nTanpa Gula | 0\n# Tambahan | opsional | 2\nExtra Shot Espresso | 5000\nGanti Oat Milk | 7000';
    const M = [
      ['K1', 'Nasi Goreng Kampung', 'Nasi goreng bumbu rempah, telur mata sapi, kerupuk, dan acar segar.', 35000, 0, '', 1, pedas],
      ['K1', 'Mie Goreng Spesial Pedas', 'Mie goreng ala dapur kami dengan sayuran dan ayam suwir.', 32000, 0, 0, 0, pedas],
      ['K1', 'Chicken Katsu Curry', 'Ayam katsu renyah dengan saus kari Jepang dan nasi hangat.', 45000, 0, '', 1, ''],
      ['K1', 'Beef Rice Bowl', 'Irisan daging sapi teriyaki di atas nasi, telur onsen, dan wijen.', 48000, 0, '', 0, ''],
      ['K2', 'Japanese Chicken Gyoza', 'Pangsit ayam renyah isi daging cincang, daun bawang, dan jahe, dengan saus ponzu.', 38000, 45000, 18, 1, pedas + '\n# Tambahan / Topping | opsional | 3\nEkstra Saus Ponzu | 4000 | 1 porsi cocolan\nTaburan Wijen Panggang | 2000\nEkstra Chili Oil Krispi | 5000'],
      ['K2', 'Tahu Cabe Garam', 'Tahu sutra goreng dengan bawang putih dan cabai garam.', 22000, 0, '', 0, ''],
      ['K2', 'Kentang Goreng Truffle', 'Kentang goreng tebal dengan minyak truffle dan parmesan.', 28000, 0, '', 0, ''],
      ['K3', 'Croissant Butter Spesial', 'Croissant mentega Prancis, renyah di luar lembut di dalam.', 25000, 0, 19, 1, ''],
      ['K3', 'Rainbow Mini Cupcake', 'Cupcake mini lembut dengan krim warna-warni.', 18000, 0, 11, 0, ''],
      ['K3', 'Pisang Bakar Cokelat Keju', 'Pisang bakar dengan saus cokelat dan parutan keju.', 24000, 28000, '', 0, ''],
      ['K4', 'Telur Mata Sapi', 'Tambahan telur mata sapi.', 6000, 0, '', 0, ''],
      ['K4', 'Nasi Putih', 'Nasi putih hangat.', 6000, 0, '', 0, ''],
      ['K5', 'Es Kopi Susu Gula Aren', 'Espresso, susu segar, dan gula aren asli.', 22000, 0, '', 1, kopi],
      ['K5', 'Americano', 'Double shot espresso dan air panas/dingin.', 20000, 0, '', 0, '# Penyajian | wajib | 1\nPanas | 0\nDingin | 0'],
      ['K5', 'Matcha Latte', 'Matcha Jepang premium dengan susu segar.', 28000, 32000, '', 1, kopi],
      ['K5', 'Strawberry Float Cream', 'Soda stroberi dengan es krim vanila.', 27000, 0, 56, 0, ''],
      ['K5', 'Teh Tarik', 'Teh susu khas, ditarik hingga berbusa.', 18000, 0, '', 0, ''],
      ['K6', 'Healthy Kids Platter', 'Nugget ayam, kentang smiley, brokoli, dan jagung manis.', 35000, 0, 16, 0, ''],
      ['K6', 'Mango Cereal Milk', 'Susu sereal dengan potongan mangga segar.', 22000, 0, '', 0, '']
    ];
    append_('Menu', M.map(function (m, i) {
      return { id: 'M' + pad_(i + 1, 3), kategori_id: m[0], nama: m[1], deskripsi: m[2], harga: m[3], harga_coret: m[4], foto_url: '', stok_porsi: m[5], tersedia: m[5] === 0 ? 'N' : 'Y', unggulan: m[6] ? 'Y' : 'N', opsi: m[7], urutan: i + 1, status: 'aktif', diperbarui: new Date() };
    }));
    Logger.log('🍽️ Data contoh menu dibuat (' + M.length + ' menu). Ubah/hapus lewat dashboard Admin.');
  }
  if (baru.PriceList) {
    const P = [
      ['Steam Motor', 'Motor Kecil (≤ 125cc)', 'Cuci bodi, mesin, dan semir ban.', 15000, 0, 'per unit', 1],
      ['Steam Motor', 'Motor Besar (150–250cc)', 'Cuci menyeluruh termasuk rantai.', 20000, 0, 'per unit', 0],
      ['Steam Motor', 'Motor Sport / Moge', 'Perawatan detail untuk motor sport & moge.', 30000, 0, 'per unit', 0],
      ['Steam Mobil', 'City Car / Sedan', 'Cuci eksterior, interior vakum, semir ban.', 45000, 0, 'per unit', 1],
      ['Steam Mobil', 'MPV / SUV', 'Cuci eksterior & interior untuk mobil keluarga.', 55000, 0, 'per unit', 0],
      ['Steam Mobil', 'Double Cabin / Pick-up', 'Termasuk bak belakang.', 60000, 0, 'per unit', 0],
      ['Perawatan Tambahan', 'Cuci Bodi + Wax', 'Lapisan wax untuk kilap tahan lama.', 35000, 0, 'per unit', 0],
      ['Perawatan Tambahan', 'Vacuum & Parfum Interior', 'Vakum karpet, jok, dan pengharum.', 25000, 0, 'per unit', 0],
      ['Perawatan Tambahan', 'Poles Lampu', 'Lampu kusam kembali jernih.', 50000, 60000, 'per pasang', 1],
      ['Perawatan Tambahan', 'Semir Ban', 'Ban hitam mengkilap.', 10000, 0, 'per unit', 0]
    ];
    append_('PriceList', P.map(function (p, i) { return { id: 'PL' + pad_(i + 1, 3), grup: p[0], nama: p[1], deskripsi: p[2], harga: p[3], harga_coret: p[4], satuan: p[5], foto_url: '', unggulan: p[6] ? 'Y' : 'N', urutan: i + 1, status: 'aktif' }; }));
  }
  if (baru.Meja) {
    const rows = []; for (let i = 1; i <= 15; i++) rows.push({ id: 'T' + pad_(i, 2), nomor: pad_(i, 2), kapasitas: i % 5 === 0 ? 6 : i % 3 === 0 ? 2 : 4, kode_qr: kodeQr_(), status_meja: 'tersedia', aktif: 'Y', catatan: '' });
    append_('Meja', rows);
  }
  if (baru.StokBahan) {
    const B = [['Biji Kopi Arabika', 'gram', 5000, 1000], ['Susu Segar', 'liter', 20, 5], ['Gula Aren Cair', 'liter', 1.5, 2], ['Bubuk Matcha', 'gram', 400, 150], ['Tepung Terigu', 'kg', 10, 3],
      ['Telur Ayam', 'butir', 60, 30], ['Cup Plastik 16oz', 'pcs', 300, 100], ['Sabun Steam', 'liter', 4, 5], ['Wax Kendaraan', 'kaleng', 6, 2]];
    append_('StokBahan', B.map(function (b, i) { return { id: 'B' + pad_(i + 1, 3), nama: b[0], satuan: b[1], stok: b[2], stok_minimum: b[3], status: 'aktif', diperbarui: new Date() }; }));
  }
  if (baru.Promo) {
    append_('Promo', [
      { id: 'PR001', kode: 'HEMAT15', nama: 'Hemat 15% belanja min. 100rb', tipe: 'persen', nilai: 15, min_belanja: 100000, maks_diskon: 50000, mulai: '', selesai: '', kuota: 0, terpakai: 0, banner_url: '', tampil: 'Y', status: 'aktif' },
      { id: 'PR002', kode: 'KOPIPAGI', nama: 'Potongan 5rb untuk kopi pagi', tipe: 'nominal', nilai: 5000, min_belanja: 25000, maks_diskon: 0, mulai: '', selesai: '', kuota: 100, terpakai: 0, banner_url: '', tampil: 'N', status: 'aktif' }
    ]);
  }
}
function installTriggers() {
  const kelola = { keepWarm: 1, rekapHarian: 1, backupHarian: 1 };
  ScriptApp.getProjectTriggers().forEach(function (t) { if (kelola[t.getHandlerFunction()]) ScriptApp.deleteTrigger(t); });
  if (prop_('KEEP_WARM', 'on') !== 'off') ScriptApp.newTrigger('keepWarm').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('rekapHarian').timeBased().everyDays(1).atHour(23).nearMinute(45).create();
  ScriptApp.newTrigger('backupHarian').timeBased().everyDays(1).atHour(3).create();
  Logger.log('⏰ Trigger aktif: ' + ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); }).join(', '));
}

// =====================================================================
// 39. FUNGSI EDITOR (jalankan manual dari dropdown Apps Script)
// =====================================================================
function matikanKeepWarm() { setProp_('KEEP_WARM', 'off'); installTriggers(); Logger.log('🧊 keepWarm dimatikan (hemat kuota trigger). Cek bayar otomatis tetap jalan saat pelanggan membuka halaman.'); }
function nyalakanKeepWarm() { setProp_('KEEP_WARM', 'on'); installTriggers(); Logger.log('🔥 keepWarm dinyalakan.'); }
function cekPerforma() {
  const s = apiSistemStatus_().data;
  Logger.log('Versi ' + s.versi + ' | boot ' + (s.bootHangat ? 'HANGAT' : 'dingin') + ' | live ' + (s.liveHangat ? 'HANGAT' : 'dingin') + ' | keepWarm ' + s.keepWarm);
  Logger.log('Trigger: ' + s.trigger.join(', ') + ' | Script Properties ' + s.propsKB + ' KB (' + s.propsJumlah + ' kunci) | antrean email ' + s.antreanEmail);
  Logger.log('Baris data: ' + JSON.stringify(s.baris) + ' | total sel spreadsheet ±' + s.sel + ' dari 10 juta');
}
function resetAksesDarurat() {
  const p = sandiAcak_(16), salt = Utilities.getUuid();
  setProps_({ EMERGENCY_USER: 'darurat', EMERGENCY_SALT: salt, EMERGENCY_PASS_HASH: hashPass_(p, salt) });
  delProp_('DARURAT_KUNCI_SAMPAI'); revokeAll_('darurat');
  Logger.log('🔐 Akses darurat baru → username: darurat | kata sandi: ' + p);
}
function resetSandiOwner() {
  const u = tbl_('Pengguna', true).rows.filter(function (x) { return String(x.peran) === 'admin'; })[0];
  if (!u) { Logger.log('Tidak ada akun admin. Jalankan setupAppEnvironment().'); return; }
  const p = sandiAcak_(10); setSandi_(String(u.id), p);
  patch_('Pengguna', u._r, String(u.id), { wajib_ganti: 'Y', login_gagal: 0, terkunci_sampai: '', status: 'aktif' });
  revokeAll_(String(u.id)); bump_('usr');
  Logger.log('🔑 ' + u.username + ' → kata sandi sementara: ' + p);
}
function rotasiSecretSesi() { setProp_('SESSION_SECRET', acak_(64)); Logger.log('✅ SESSION_SECRET dirotasi — semua staf harus login ulang & link pesanan lama pelanggan tidak berlaku.'); }
function arsipkanDataLama() { Logger.log(JSON.stringify(arsipkanData_(3))); }
function tesKoneksiMidtrans() { Logger.log(JSON.stringify(apiGatewayTes_())); }

// =====================================================================
// 40. TABEL RUTE (aksi → peran → fungsi)
// =====================================================================
const RA = ['admin'], RK = ['admin', 'kasir'], RKD = ['admin', 'kasir', 'dapur'];
const ROUTES = {
  'ping': { roles: null, fn: function () { return ok_({ pong: true }); } },
  'batch': { roles: null, fn: apiBatch_ },
  'drain': { roles: null, fn: function () { return ok_(drainAntrean_(20)); } },
  'pub.boot': { roles: null, fn: apiBoot_ },
  'antrean.data': { roles: null, fn: apiAntrean_ },
  'meja.masuk': { roles: null, fn: apiMejaMasuk_ },
  'meja.status': { roles: null, fn: apiStatusMeja_ },
  'meja.panggilPelayan': { roles: null, fn: apiPanggilPelayan_ },
  'promo.cek': { roles: null, fn: apiPromoCek_ },
  'pesanan.buat': { roles: null, fn: apiPesananBuat_ },
  'pesanan.lihat': { roles: null, fn: apiPesananLihat_ },
  'bayar.buat': { roles: null, fn: apiBayarBuat_ },
  'bayar.bukti': { roles: null, fn: apiBayarBukti_ },
  'bayar.cek': { roles: null, fn: apiBayarCek_ },
  'struk.pdf': { roles: null, fn: apiStrukPdf_ },
  'struk.email': { roles: null, fn: apiStrukEmail_ },
  'auth.login': { roles: null, fn: apiLogin_ },
  'auth.me': { roles: RKD, fn: apiMe_ },
  'auth.logout': { roles: RKD, fn: apiLogout_ },
  'auth.gantiSandi': { roles: RKD, fn: apiGantiSandi_ },
  'staf.live': { roles: RKD, fn: apiStafLive_ },
  'meja.buka': { roles: RK, fn: apiMejaBuka_, write: true },
  'meja.tutup': { roles: RK, fn: apiMejaTutup_, write: true },
  'pesanan.status': { roles: RKD, fn: apiPesananStatus_, write: true },
  'pesanan.panggil': { roles: RKD, fn: apiPesananPanggil_ },
  'pesanan.batal': { roles: RK, fn: apiPesananBatal_, write: true },
  'pesanan.hapus': { roles: RA, fn: apiPesananHapus_, write: true },
  'pesanan.hapusMassal': { roles: RA, fn: apiPesananHapusMassal_ },
  'pesanan.manual': { roles: RK, fn: apiPesananManual_, write: true },
  'pesanan.diskon': { roles: RK, fn: apiPesananDiskon_, write: true },
  'bayar.kasir': { roles: RK, fn: apiBayarKasir_, write: true },
  'bayar.verifikasi': { roles: RK, fn: apiBayarVerifikasi_, write: true },
  'bukti.lihat': { roles: RK, fn: apiBuktiLihat_ },
  'bantuan.selesai': { roles: RK, fn: apiBantuanSelesai_ },
  'menu.ketersediaan': { roles: RKD, fn: apiMenuKetersediaan_, write: true },
  'stok.list': { roles: RA, stok: true, fn: apiStokList_ },
  'stok.mutasi': { roles: RA, stok: true, fn: apiStokMutasi_, write: true },
  'stok.riwayat': { roles: RA, stok: true, fn: apiStokRiwayat_ },
  'stok.simpan': { roles: RA, fn: apiStokSimpan_, write: true },
  'admin.dashboard': { roles: RA, fn: apiDashboard_ },
  'laporan.data': { roles: RA, fn: apiLaporan_ },
  'laporan.pdf': { roles: RA, fn: apiLaporanPdf_ },
  'laporan.catatEkspor': { roles: RA, fn: apiCatatEkspor_ },
  'menu.adminList': { roles: RA, fn: apiMenuAdminList_ },
  'menu.simpan': { roles: RA, fn: apiMenuSimpan_, write: true },
  'menu.arsip': { roles: RA, fn: apiMenuArsip_, write: true },
  'menu.hapus': { roles: RA, fn: apiMenuHapus_, write: true },
  'kategori.hapus': { roles: RA, fn: apiKategoriHapus_, write: true },
  'pricelist.hapus': { roles: RA, fn: apiPricelistHapus_, write: true },
  'menu.urut': { roles: RA, fn: apiUrut_('Menu', 'menu'), write: true },
  'kategori.simpan': { roles: RA, fn: apiKategoriSimpan_, write: true },
  'kategori.urut': { roles: RA, fn: apiUrut_('Kategori', 'menu'), write: true },
  'meja.list': { roles: RA, fn: apiMejaList_ },
  'meja.simpan': { roles: RA, fn: apiMejaSimpan_, write: true },
  'meja.rotasiQr': { roles: RA, fn: apiMejaRotasi_, write: true },
  'promo.list': { roles: RA, fn: apiPromoList_ },
  'promo.simpan': { roles: RA, fn: apiPromoSimpan_, write: true },
  'pricelist.adminList': { roles: RA, fn: apiPriceListAdmin_ },
  'pricelist.simpan': { roles: RA, fn: apiPriceListSimpan_, write: true },
  'pricelist.urut': { roles: RA, fn: apiUrut_('PriceList', 'menu'), write: true },
  'pengguna.list': { roles: RA, fn: apiPenggunaList_ },
  'pengguna.simpan': { roles: RA, fn: apiPenggunaSimpan_, write: true },
  'pengguna.reset': { roles: RA, fn: apiPenggunaReset_, write: true },
  'persetujuan.list': { roles: RA, fn: apiPersetujuanList_ },
  'persetujuan.putus': { roles: RA, fn: apiPersetujuanPutus_, write: true },
  'log.list': { roles: RA, fn: apiLogList_ },
  'pengaturan.get': { roles: RA, fn: apiPengaturanGet_ },
  'pengaturan.simpan': { roles: RA, fn: apiPengaturanSimpan_, write: true },
  'rahasia.simpan': { roles: RA, fn: apiRahasiaSimpan_, write: true },
  'gateway.tes': { roles: RA, fn: apiGatewayTes_ },
  'upload.gambar': { roles: RA, fn: apiUpload_ },
  'sistem.status': { roles: RA, fn: apiSistemStatus_ },
  'sistem.segarkan': { roles: RA, fn: apiSegarkan_ },
  'sistem.arsip': { roles: RA, fn: apiArsip_ },
  'import.jalankan': { roles: RA, fn: apiImport_ },
  'import.csv': { roles: RA, fn: apiImportCsv_ }
};

// =====================================================================
// MIGRASI DATA sekali jalan per versi — berjalan otomatis pada permintaan
// pertama setelah Kode.gs baru di-deploy. Aman diulang (dicatat di VERSI_DATA).
// =====================================================================
function verNum_(v) { const p = String(v || '0').split('.'); return (+p[0] || 0) * 1e6 + (+p[1] || 0) * 1e3 + (+p[2] || 0); }
const MIGRASI = [
  // v1.0.2 — permintaan owner: harga menu tanpa PPN (bisa diaktifkan lagi di Pengaturan → Pajak & Struk)
  { v: '1.0.2', fn: function () {
    if (num_(settings_(true).pajak_persen) === 0) return;
    apiPengaturanSimpan_({ user: { nama: 'Sistem (pembaruan v1.0.2)', role: 'sistem' } }, { nilai: { pajak_persen: '0' } });
  } }
];
function migrasiData_() {
  if (prop_('VERSI_DATA') === APP_VERSION || !prop_('SPREADSHEET_ID')) return;
  withLock_(function () {
    const kini = PROPS.getProperty('VERSI_DATA') || '1.0.0';
    if (kini === APP_VERSION) return;
    MIGRASI.forEach(function (m) {
      if (verNum_(kini) < verNum_(m.v) && verNum_(m.v) <= verNum_(APP_VERSION)) { try { m.fn(); } catch (e) { logError_('migrasi ' + m.v, e); } }
    });
    if (verNum_(kini) < verNum_(APP_VERSION)) setProp_('VERSI_DATA', APP_VERSION);
  });
}

;return {prop_: prop_, setProp_: setProp_, setProps_: setProps_, delProp_: delProp_, AppErr: AppErr, err_: err_, ok_: ok_, fail_: fail_, jsonOut_: jsonOut_, num_: num_, int_: int_, str_: str_, yes_: yes_, ts_: ts_, now_: now_, fmt_: fmt_, hariIni_: hariIni_, awalHari_: awalHari_, pad_: pad_, rp_: rp_, esc_: esc_, jparse_: jparse_, uid_: uid_, waOf_: waOf_, emailOf_: emailOf_, acak_: acak_, sandiAcak_: sandiAcak_, hashPass_: hashPass_, samaAman_: samaAman_, samarkan_: samarkan_, hexOf_: hexOf_, secret_: secret_, hmac_: hmac_, signToken_: signToken_, readToken_: readToken_, revokeAll_: revokeAll_, revAt_: revAt_, kunciPesanan_: kunciPesanan_, redaksi_: redaksi_, cache_: cache_, vers_: vers_, ver_: ver_, bump_: bump_, ss_: ss_, sh_: sh_, headOf_: headOf_, rowObj_: rowObj_, tbl_: tbl_, tail_: tail_, safeCell_: safeCell_, cell_: cell_, pastiMuat_: pastiMuat_, append_: append_, patch_: patch_, findRow_: findRow_, withLock_: withLock_, settings_: settings_, logAktivitas_: logAktivitas_, logError_: logError_, antreEmail_: antreEmail_, simpanAntrean_: simpanAntrean_, drainAntrean_: drainAntrean_, kirimEmail_: kirimEmail_, doGet: doGet, doPost: doPost, errRes_: errRes_, dispatch_: dispatch_, runRoute_: runRoute_, apiBatch_: apiBatch_, usersMap_: usersMap_, authUser_: authUser_, meOf_: meOf_, tokenStaf_: tokenStaf_, setSandi_: setSandi_, cekSandi_: cekSandi_, sandiKuat_: sandiKuat_, apiLogin_: apiLogin_, loginDarurat_: loginDarurat_, apiMe_: apiMe_, apiLogout_: apiLogout_, apiGantiSandi_: apiGantiSandi_, metodeTersedia_: metodeTersedia_, parseOpsi_: parseOpsi_, menuPub_: menuPub_, byUrut_: byUrut_, buildBoot_: buildBoot_, apiBoot_: apiBoot_, mejaTok_: mejaTok_, sesiAktif_: sesiAktif_, apiMejaMasuk_: apiMejaMasuk_, apiPanggilPelayan_: apiPanggilPelayan_, cekPromo_: cekPromo_, totals_: totals_, hitung_: hitung_, ringkasHitung_: ringkasHitung_, apiPromoCek_: apiPromoCek_, nextNo_: nextNo_, buatPesanan_: buatPesanan_, upsertPelanggan_: upsertPelanggan_, apiPesananBuat_: apiPesananBuat_, viewOrder_: viewOrder_, trxView_: trxView_, custOrder_: custOrder_, orderAkses_: orderAkses_, itemsOf_: itemsOf_, trxOf_: trxOf_, apiStatusMeja_: apiStatusMeja_, apiPesananLihat_: apiPesananLihat_, mtBase_: mtBase_, mtHeaders_: mtHeaders_, mtWaktu_: mtWaktu_, mtCharge_: mtCharge_, mtStatus_: mtStatus_, mtExpire_: mtExpire_, apiBayarBuat_: apiBayarBuat_, apiBayarBukti_: apiBayarBukti_, apiBayarCek_: apiBayarCek_, prosesStatusGateway_: prosesStatusGateway_, markLunas_: markLunas_, midtransWebhook_: midtransWebhook_, strukHtml_: strukHtml_, apiStrukPdf_: apiStrukPdf_, antreStruk_: antreStruk_, apiStrukEmail_: apiStrukEmail_, apiAntrean_: apiAntrean_, buildLive_: buildLive_, live_: live_, apiStafLive_: apiStafLive_, pin4_: pin4_, bukaSesi_: bukaSesi_, apiMejaBuka_: apiMejaBuka_, apiMejaTutup_: apiMejaTutup_, apiPesananStatus_: apiPesananStatus_, setPanggil_: setPanggil_, apiPesananPanggil_: apiPesananPanggil_, kembalikanStok_: kembalikanStok_, batalkanTrxPending_: batalkanTrxPending_, apiPesananBatal_: apiPesananBatal_, apiPesananManual_: apiPesananManual_, terapkanDiskon_: terapkanDiskon_, apiPesananDiskon_: apiPesananDiskon_, apiPersetujuanList_: apiPersetujuanList_, apiPersetujuanPutus_: apiPersetujuanPutus_, apiBayarKasir_: apiBayarKasir_, apiBayarVerifikasi_: apiBayarVerifikasi_, apiBuktiLihat_: apiBuktiLihat_, apiBantuanSelesai_: apiBantuanSelesai_, apiMenuKetersediaan_: apiMenuKetersediaan_, periodeData_: periodeData_, agregat_: agregat_, gabungRekap_: gabungRekap_, tglOk_: tglOk_, laporanData_: laporanData_, apiLaporan_: apiLaporan_, apiDashboard_: apiDashboard_, apiLaporanPdf_: apiLaporanPdf_, statusLap_: statusLap_, apiCatatEkspor_: apiCatatEkspor_, fotoUrl_: fotoUrl_, maxUrut_: maxUrut_, apiMenuAdminList_: apiMenuAdminList_, apiMenuSimpan_: apiMenuSimpan_, apiMenuArsip_: apiMenuArsip_, idFotoDrive_: idFotoDrive_, buangFoto_: buangFoto_, hapusMaster_: hapusMaster_, apiMenuHapus_: apiMenuHapus_, apiPricelistHapus_: apiPricelistHapus_, apiKategoriHapus_: apiKategoriHapus_, apiUrut_: apiUrut_, apiKategoriSimpan_: apiKategoriSimpan_, apiMejaList_: apiMejaList_, kodeQr_: kodeQr_, apiMejaSimpan_: apiMejaSimpan_, apiMejaRotasi_: apiMejaRotasi_, apiPromoList_: apiPromoList_, apiPromoSimpan_: apiPromoSimpan_, apiPriceListAdmin_: apiPriceListAdmin_, apiPriceListSimpan_: apiPriceListSimpan_, apiPenggunaList_: apiPenggunaList_, adminAktifLain_: adminAktifLain_, apiPenggunaSimpan_: apiPenggunaSimpan_, apiPenggunaReset_: apiPenggunaReset_, apiStokList_: apiStokList_, apiStokSimpan_: apiStokSimpan_, apiStokMutasi_: apiStokMutasi_, apiStokRiwayat_: apiStokRiwayat_, apiLogList_: apiLogList_, rahasiaStatus_: rahasiaStatus_, apiPengaturanGet_: apiPengaturanGet_, normSetting_: normSetting_, apiPengaturanSimpan_: apiPengaturanSimpan_, apiRahasiaSimpan_: apiRahasiaSimpan_, apiGatewayTes_: apiGatewayTes_, apiUpload_: apiUpload_, apiSistemStatus_: apiSistemStatus_, apiSegarkan_: apiSegarkan_, apiArsip_: apiArsip_, buangBaris_: buangBaris_, ringkasPesanan_: ringkasPesanan_, hapusPesanan_: hapusPesanan_, cekKonfirmasiHapus_: cekKonfirmasiHapus_, apiPesananHapus_: apiPesananHapus_, apiPesananHapusMassal_: apiPesananHapusMassal_, normHead_: normHead_, bacaRows_: bacaRows_, bukaSumber_: bukaSumber_, upsertPlan_: upsertPlan_, low_: low_, planImport_: planImport_, jalankanImport_: jalankanImport_, importPengaturan_: importPengaturan_, apiImport_: apiImport_, apiImportCsv_: apiImportCsv_, tglStr_: tglStr_, warmCaches_: warmCaches_, keepWarm: keepWarm, cekGatewayPending_: cekGatewayPending_, kedaluwarsakanSesi_: kedaluwarsakanSesi_, rekapTanggal_: rekapTanggal_, rekapHarian: rekapHarian, backupHarian: backupHarian, arsipkanData_: arsipkanData_, folder_: folder_, setupRahasia_: setupRahasia_, setupAppEnvironment: setupAppEnvironment, seedData_: seedData_, installTriggers: installTriggers, matikanKeepWarm: matikanKeepWarm, nyalakanKeepWarm: nyalakanKeepWarm, cekPerforma: cekPerforma, resetAksesDarurat: resetAksesDarurat, resetSandiOwner: resetSandiOwner, rotasiSecretSesi: rotasiSecretSesi, arsipkanDataLama: arsipkanDataLama, tesKoneksiMidtrans: tesKoneksiMidtrans, verNum_: verNum_, migrasiData_: migrasiData_};
};
