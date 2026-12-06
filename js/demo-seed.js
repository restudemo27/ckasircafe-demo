/* =====================================================================
   CafeFlow DEMO — pengisi data contoh.
   Semua data dibuat lewat API server yang sama dengan web asli (bukan
   ditulis langsung ke tabel), dengan jam "mundur" agar riwayat 7 hari,
   grafik, dan laporan langsung terisi. Tanggal selalu relatif ke hari ini.
   ===================================================================== */
(function (root) {
  'use strict';
  const PASS = 'demo1234';
  const AKUN = { owner: ['demo.owner', 'Owner Demo'], kasir: ['demo.kasir', 'Kasir Demo'], dapur: ['demo.dapur', 'Barista Demo'] };
  const NAMA = ['Rina', 'Budi', 'Sari', 'Andi', 'Dewi', 'Rizky', 'Putri', 'Fajar', 'Nadia', 'Yoga', 'Intan', 'Hendra', 'Maya', 'Agus', 'Lestari', 'Bayu', 'Citra', 'Dimas', 'Eka', 'Gilang', 'Tari', 'Wahyu', 'Salsa', 'Rafi'];
  const CATATAN = ['Es sedikit ya', 'Tanpa bawang', 'Pedasnya dipisah', 'Gulanya sedikit', 'Dibungkus 1 porsi'];
  const JAM = [10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21], WJAM = [3, 5, 9, 10, 7, 4, 4, 5, 8, 10, 8, 4];
  const METODE = ['tunai', 'qris_kasir', 'debit', 'kredit', 'qris', 'va_bca', 'transfer'], WMET = [38, 22, 12, 4, 14, 4, 6];
  const WIB = 7 * 3600e3, MNT = 60000, JAM_MS = 3600e3, HARI_MS = 86400e3;
  // PNG 1×1 untuk bukti transfer bila canvas tidak tersedia
  const PNG_KECIL = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

  function seed(R, opt) {
    opt = opt || {};
    const BUKTI = opt.buktiB64 || PNG_KECIL;
    const rnd = mulberry32(opt.seed || 20261206);
    const pick = a => a[Math.floor(rnd() * a.length)];
    const wpick = (a, w) => { let r = rnd() * w.reduce((x, y) => x + y, 0); for (let i = 0; i < a.length; i++) { r -= w[i]; if (r < 0) return a[i]; } return a[a.length - 1]; };
    const ok = (r, apa) => { if (!r || !r.ok) throw new Error('Data demo gagal dibuat (' + apa + '): ' + (r && r.error ? r.error.pesan : 'tanpa respons')); return r.data; };
    const awalHari = ms => Math.floor((ms + WIB) / HARI_MS) * HARI_MS - WIB;
    const nowMs = Date.now(), hari0 = awalHari(nowMs);
    const at = ms => { R.clockOffset = Math.min(ms, nowMs) - Date.now(); };

    R.reset();
    return R.batch(function () {
      // ---------- 1. Pasang aplikasi (seolah 7 hari lalu) ----------
      at(hari0 - 7 * HARI_MS + 8 * JAM_MS);
      R.exec('setupAppEnvironment');
      const pw = {};
      R.logs.forEach(l => { const m = l.match(/username: (\w+) \| kata sandi: (\S+)/); if (m) pw[m[1]] = m[2]; });
      const tok = {};
      ['owner', 'kasir', 'dapur'].forEach(u => {
        const t = ok(R.call('auth.login', { username: u, password: pw[u] }), 'login ' + u).token;
        tok[u] = ok(R.call('auth.gantiSandi', { lama: pw[u], baru: PASS }, t), 'sandi ' + u).token;
      });
      // akun demo (owner diubah terakhir karena sesinya ikut diperbarui)
      R.rows('Pengguna').sort((a, b) => (a.username === 'owner') - (b.username === 'owner')).forEach(u => {
        const n = AKUN[u.username]; if (!n) return;
        ok(R.call('pengguna.simpan', { id: u.id, nama: n[1], username: n[0], peran: u.peran, status: 'aktif', stok: u.peran !== 'dapur' }, tok.owner), 'akun ' + n[0]);
      });
      const login = u => ok(R.call('auth.login', { username: u, password: PASS }), 'login ' + u).token;
      const masukStaf = () => { tok.owner = login('demo.owner'); tok.kasir = login('demo.kasir'); };   // token staf berlaku 12 jam
      masukStaf();

      ok(R.call('pengaturan.simpan', { nilai: {
        tagline: 'Cafe & Car Wash', alamat: 'Jl. Contoh Demo No. 1, Kota Anda', telepon: '0800-1234-5678', jam_buka: '10.00 - 22.00 WIB',
        metode_aktif: 'kasir,transfer,qris,va_bca,va_bni,va_bri', bank_nama: 'Bank Contoh', bank_rekening: '0001234567', bank_atas_nama: 'CafeFlow Demo',
        pin_meja_aktif: 'N', ttl_sesi_menit: '0', email_ringkasan_harian: 'N'
      } }, tok.owner), 'pengaturan');
      // Kunci Midtrans PALSU — hanya untuk Midtrans tiruan di browser
      ok(R.call('rahasia.simpan', { kunci: 'MIDTRANS_SERVER_KEY', nilai: 'SB-Mid-server-DEMO-BUKAN-KUNCI-ASLI' }, tok.owner), 'midtrans tiruan');

      const boot = ok(R.call('pub.boot'), 'katalog');
      const menus = boot.menu.filter(m => m.ada && m.stok === null);
      const wMenu = menus.map(m => (m.unggul ? 3 : 1));
      const meja = R.rows('Meja');
      const mejaNo = no => meja.filter(m => m.nomor === no)[0];
      const bahan = R.rows('StokBahan');

      // ---------- helper ----------
      const opsiAcak = m => { const o = []; (m.opsi || []).forEach(g => { if (g.wajib) o.push(pick(g.pilihan).id); else if (rnd() < 0.3) o.push(pick(g.pilihan).id); }); return o; };
      const itemsAcak = () => {
        const n = wpick([1, 2, 3, 4], [30, 38, 22, 10]), sudah = {}, it = [];
        for (let i = 0; i < n; i++) { const m = wpick(menus, wMenu); if (sudah[m.id]) continue; sudah[m.id] = 1; it.push({ m: m.id, q: wpick([1, 2, 3], [70, 25, 5]), o: opsiAcak(m), c: rnd() < 0.12 ? pick(CATATAN) : '' }); }
        return it;
      };
      const aktif = () => { const s = {}; R.rows('SesiMeja').forEach(x => { if (x.status === 'aktif') s[x.meja_id] = 1; }); return s; };
      const bukaMeja = id => { if (!aktif()[id]) ok(R.call('meja.buka', { mejaId: id }, tok.kasir), 'buka meja'); };
      const tutupSemua = () => Object.keys(aktif()).forEach(id => { if (!R.call('meja.tutup', { mejaId: id }, tok.kasir).ok) R.call('meja.tutup', { mejaId: id, paksa: true, alasan: 'Tutup akhir hari' }, tok.kasir); });
      let dev = 0;
      const masuk = m => { bukaMeja(m.id); return ok(R.call('meja.masuk', { kode: m.kode_qr, dev: 'demo-hp-' + (++dev) }), 'scan QR').t; };
      const pesanQR = (m, items, nama, extra) => ok(R.call('pesanan.buat', Object.assign({ t: masuk(m), items: items, nama: nama }, extra || {})), 'pesan lewat QR');
      const pesanKasir = (m, items, nama) => ok(R.call('pesanan.manual', { mejaId: m.id, items: items, nama: nama }, tok.kasir), 'pesanan kasir');
      const totalOf = id => Number((R.rows('Pesanan').filter(p => p.id === id)[0] || {}).total || 0);
      const lunasiGateway = () => { const S = R.state(); Object.keys(S.mt).forEach(k => { if (S.mt[k].transaction_status === 'pending') S.mt[k].transaction_status = 'settlement'; }); R.touch(); };
      function bayar(o, met) {
        if (met === 'transfer') {
          ok(R.call('bayar.buat', { id: o.id, k: o.k, metode: 'transfer' }), 'transfer');
          ok(R.call('bayar.bukti', { id: o.id, k: o.k, file: { type: 'image/png', b64: BUKTI } }), 'bukti');
        } else if (met === 'qris' || /^va_/.test(met)) {
          ok(R.call('bayar.buat', { id: o.id, k: o.k, metode: met }), met);
        } else {
          const tot = totalOf(o.id);
          ok(R.call('bayar.kasir', { id: o.id, metode: met, diterima: met === 'tunai' ? Math.ceil(tot / 10000) * 10000 + (rnd() < 0.3 ? 10000 : 0) : 0 }, tok.kasir), 'bayar ' + met);
        }
      }
      function selesaikanBayar(o, met) {
        if (met === 'transfer') { const t = R.rows('Transaksi').filter(x => x.pesanan_id === o.id && x.metode === 'transfer').pop(); ok(R.call('bayar.verifikasi', { trxId: t.id, setuju: true }, tok.kasir), 'verifikasi'); }
        else if (met === 'qris' || /^va_/.test(met)) { lunasiGateway(); ok(R.call('bayar.cek', { id: o.id, k: o.k }), 'cek bayar'); }
      }
      // Satu pesanan = beberapa kejadian berurutan waktu
      function jadwalPesanan(ev, tm, batasMs) {
        const st = {}, lewatQR = rnd() < 0.65, batal = rnd() < 0.07;
        const met = lewatQR ? wpick(METODE, WMET) : wpick(METODE.slice(0, 4), WMET.slice(0, 4));
        const m = pick(meja.slice(0, 15)), nama = pick(NAMA), items = itemsAcak();
        const cap = t => Math.min(t, batasMs);
        ev.push({ t: tm, f: () => { st.o = lewatQR ? pesanQR(m, items, nama) : pesanKasir(m, items, nama); } });
        if (batal) { ev.push({ t: cap(tm + 3 * MNT), f: () => ok(R.call('pesanan.batal', { id: st.o.id, alasan: pick(['Pelanggan batal', 'Salah input menu', 'Menu habis']) }, tok.kasir), 'batal') }); return; }
        const tb = cap(tm + (2 + rnd() * 6) * MNT);
        ev.push({ t: tb, f: () => bayar(st.o, met) });
        if (met === 'transfer' || met === 'qris' || /^va_/.test(met)) ev.push({ t: cap(tb + (1 + rnd() * 3) * MNT), f: () => selesaikanBayar(st.o, met) });
        ev.push({ t: cap(tm + (14 + rnd() * 18) * MNT), f: () => ok(R.call('pesanan.status', { id: st.o.id, st: 'selesai' }, tok.kasir), 'selesai') });
      }
      const jalankan = ev => ev.sort((a, b) => a.t - b.t).forEach(e => { at(e.t); e.f(); });

      // ---------- 2. Riwayat 6 hari ke belakang ----------
      for (let h = 6; h >= 1; h--) {
        const d0 = hari0 - h * HARI_MS, dow = new Date(d0 + WIB).getUTCDay(), ev = [];
        const n = 9 + Math.floor(rnd() * 5) + (dow === 0 || dow === 6 ? 4 : 0);
        ev.push({ t: d0 + 9 * JAM_MS, f: masukStaf }, { t: d0 + 15 * JAM_MS, f: masukStaf });
        if (h % 2 === 0) ev.push({ t: d0 + 9 * JAM_MS + 20 * MNT, f: () => bahan.slice(0, 3).forEach(b => ok(R.call('stok.mutasi', { bahanId: b.id, tipe: 'masuk', qty: 1000 + Math.round(rnd() * 2000), ket: 'Belanja pagi' }, tok.owner), 'stok masuk')) });
        if (h === 3) ev.push({ t: d0 + 21 * JAM_MS, f: () => ok(R.call('stok.mutasi', { bahanId: bahan[1].id, tipe: 'keluar', qty: 500, ket: 'Pemakaian dapur' }, tok.kasir), 'stok keluar') });
        for (let i = 0; i < n; i++) jadwalPesanan(ev, d0 + wpick(JAM, WJAM) * JAM_MS + Math.floor(rnd() * JAM_MS), d0 + 22 * JAM_MS);
        ev.push({ t: d0 + 22 * JAM_MS + 10 * MNT, f: tutupSemua });
        jalankan(ev);
      }

      // ---------- 3. Hari ini: pesanan yang sudah selesai ----------
      const buka = hari0 + 10 * JAM_MS, ujung = nowMs - 30 * MNT;
      at(Math.max(hari0 + 9 * JAM_MS, nowMs - 11 * JAM_MS)); masukStaf();
      if (ujung - buka > 20 * MNT) {
        const ev = [], n = Math.min(14, Math.max(2, Math.floor((ujung - buka) / JAM_MS * 1.4)));
        for (let i = 0; i < n; i++) jadwalPesanan(ev, buka + Math.floor(rnd() * (ujung - buka)), nowMs - 25 * MNT);
        jalankan(ev);
      }
      at(nowMs - 24 * MNT); tutupSemua();

      // ---------- 4. Hari ini: pesanan yang sedang berjalan ----------
      const it2 = () => itemsAcak().slice(0, 2);
      at(nowMs - 22 * MNT); const o3 = pesanQR(mejaNo('03'), it2(), 'Dimas');
      at(nowMs - 21 * MNT); bayar(o3, 'tunai');
      at(nowMs - 16 * MNT); ok(R.call('pesanan.status', { id: o3.id, st: 'diproses' }, tok.kasir), 'proses');
      at(nowMs - 14 * MNT); const o2 = pesanQR(mejaNo('02'), it2(), 'Salsa');
      at(nowMs - 13 * MNT); bayar(o2, 'qris_kasir');
      at(nowMs - 11 * MNT); ok(R.call('pesanan.status', { id: o2.id, st: 'diproses' }, tok.kasir), 'proses');
      at(nowMs - 10 * MNT); const o5 = pesanKasir(mejaNo('05'), itemsAcak(), 'Hendra');
      at(nowMs - 9 * MNT); ok(R.call('pesanan.diskon', { id: o5.id, tipe: 'persen', nilai: 25, alasan: 'Pelanggan langganan, ulang tahun' }, tok.kasir), 'minta diskon');
      at(nowMs - 7 * MNT); const o4 = pesanQR(mejaNo('04'), it2(), 'Intan');
      at(nowMs - 6 * MNT); bayar(o4, 'transfer');
      at(nowMs - 4 * MNT); ok(R.call('pesanan.status', { id: o3.id, st: 'siap' }, tok.kasir), 'siap');
      at(nowMs - 3 * MNT); const t1 = masuk(mejaNo('01')); const o1 = ok(R.call('pesanan.buat', { t: t1, items: it2(), nama: 'Rina', catatan: 'Mejanya dekat jendela' }), 'pesan meja 01');
      at(nowMs - 2 * MNT); const o6 = pesanQR(mejaNo('06'), it2(), 'Bayu'); bayar(o6, 'qris');   // menunggu pembayaran QRIS (lunasi lewat panel demo)
      at(nowMs - 1 * MNT); R.call('meja.panggilPelayan', { t: t1 });
      bukaMeja(mejaNo('07').id);                                                                   // meja kosong untuk dicoba pengunjung

      R.clockOffset = 0;
      const ringkas = { pesanan: R.rows('Pesanan').length, transaksi: R.rows('Transaksi').length, dibuat: nowMs };
      R.meta.set('seed', JSON.stringify(Object.assign({ v: opt.versi || '' }, ringkas)));
      return ringkas;
    });
  }
  root.CFDemoSeed = { seed: seed, PASS: PASS, AKUN: AKUN };
})(typeof window !== 'undefined' ? window : globalThis);
