/* =====================================================================
   CafeFlow DEMO — penghubung tampilan ↔ server tiruan + panel "Akun & data demo".
   Semua permintaan ke server dialihkan ke Kode.gs yang berjalan di browser ini.
   ===================================================================== */
(function () {
  'use strict';
  const VERSI_DATA = '1.0.2-demo1';
  const URL_DEMO = (window.APP_CONFIG || {}).GAS_URL || '';
  const R = window.CFDemoGAS.create({ key: 'cfdemo' });
  const PASS = window.CFDemoSeed.PASS;
  const AKUN = [
    { u: 'demo.owner', peran: 'Owner / Admin', ket: 'Dashboard, laporan, menu, price list, meja & QR, pengaturan, hapus data' },
    { u: 'demo.kasir', peran: 'Kasir', ket: 'Pesanan masuk, meja & sesi, terima bayar, verifikasi transfer, diskon' },
    { u: 'demo.dapur', peran: 'Kitchen / Barista', ket: 'Papan dapur (menunggu → diproses → siap) & stok menu' }
  ];
  window.CFDEMO = { R: R, versi: VERSI_DATA };
  const tunda = ms => new Promise(r => setTimeout(r, ms));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const rupiah = n => 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');

  // ------------------------------------------------------------------
  // 1. Data demo: dibuat sekali, diperbarui otomatis bila sudah > 3 hari
  // ------------------------------------------------------------------
  function infoSeed() { try { return JSON.parse(R.meta.get('seed') || 'null'); } catch (e) { return null; } }
  function perluIsi() {
    const m = infoSeed();
    if (!m || m.v !== VERSI_DATA) return true;
    try { if (!R.state().props.SPREADSHEET_ID) return true; } catch (e) { return true; }
    return Date.now() - m.dibuat > 3 * 86400e3;
  }
  function gambarBukti() {   // ilustrasi bukti transfer — jelas bertanda CONTOH
    try {
      const c = document.createElement('canvas'); c.width = 360; c.height = 480;
      const g = c.getContext('2d');
      g.fillStyle = '#F4F5F7'; g.fillRect(0, 0, 360, 480);
      g.fillStyle = '#FFFFFF'; g.fillRect(24, 24, 312, 432);
      g.fillStyle = '#15803D'; g.beginPath(); g.arc(180, 92, 30, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#FFFFFF'; g.lineWidth = 6; g.beginPath(); g.moveTo(166, 92); g.lineTo(177, 103); g.lineTo(196, 82); g.stroke();
      g.fillStyle = '#1F2937'; g.textAlign = 'center'; g.font = '700 20px Arial'; g.fillText('Transfer Berhasil', 180, 156);
      g.font = '14px Arial'; g.fillStyle = '#6B7280';
      [['Ke', 'CafeFlow Demo'], ['Bank', 'Bank Contoh'], ['Rekening', '0001234567'], ['Berita', 'Pesanan meja']].forEach((r, i) => { g.textAlign = 'left'; g.fillText(r[0], 48, 210 + i * 34); g.textAlign = 'right'; g.fillStyle = '#1F2937'; g.fillText(r[1], 312, 210 + i * 34); g.fillStyle = '#6B7280'; });
      g.save(); g.translate(180, 380); g.rotate(-0.25); g.strokeStyle = '#DC2626'; g.lineWidth = 3; g.strokeRect(-110, -26, 220, 52); g.fillStyle = '#DC2626'; g.textAlign = 'center'; g.font = '800 26px Arial'; g.fillText('CONTOH • DEMO', 0, 9); g.restore();
      return c.toDataURL('image/png').split(',')[1];
    } catch (e) { return ''; }
  }
  function layarSiap(teks) {
    const el = document.createElement('div');
    el.className = 'demo-loading';
    el.innerHTML = '<div><div class="demo-spin"></div><b>' + esc(teks) + '</b><span>Membuat 7 hari data contoh di browser Anda…</span></div>';
    document.body.appendChild(el);
    return el;
  }
  function isiData() {
    const r = window.CFDemoSeed.seed(R, { versi: VERSI_DATA, buktiB64: gambarBukti() || undefined });
    try { ['token', 'me', 'boot', 'live'].forEach(k => localStorage.removeItem('cfd_' + k)); Object.keys(localStorage).filter(k => /^cfd_(cart_|sambut_|mt_|ord)/.test(k)).forEach(k => localStorage.removeItem(k)); } catch (e) { }
    return r;
  }
  const siap = new Promise(res => {
    if (!perluIsi()) return res();
    const ov = layarSiap('Menyiapkan data demo');
    setTimeout(() => { try { isiData(); } catch (e) { console.error(e); ov.innerHTML = '<div><b>Data demo gagal dibuat</b><span>' + esc(e.message) + '</span></div>'; return; } ov.remove(); res(); }, 40);
  });
  window.CFDEMO.siap = siap;

  // ------------------------------------------------------------------
  // 2. Alihkan panggilan server ke Kode.gs di browser
  // ------------------------------------------------------------------
  const balik = new Map();   // blob: → URL gambar asli (agar form yang menyimpan ulang tetap benar)
  function gantiUrlBerkas(t) {
    return t.replace(/https:\/\/drive\.google\.com\/thumbnail\?id=([A-Za-z0-9_-]+)(?:&sz=w\d+)?/g, (m, id) => { const u = R.fileUrl(id); if (!u) return m; if (!balik.has(u)) balik.set(u, m); return u; });
  }
  const kembalikanUrl = body => body.replace(/blob:[^"\\\s]+/g, m => balik.get(m) || m);
  function sesuaikan(body, teks) {
    let aksi = ''; try { aksi = JSON.parse(body || '{}').action || ''; } catch (e) { }
    if (['struk.email', 'import.jalankan', 'gateway.tes'].indexOf(aksi) === -1) return teks;
    try {
      const r = JSON.parse(teks);
      if (aksi === 'struk.email' && r.ok) r.msg = (r.msg || 'Struk dikirim.') + ' (Mode demo: email tidak benar-benar dikirim.)';
      if (aksi === 'import.jalankan' && !r.ok) r.error.pesan = 'Mode demo tidak bisa membuka Google Sheets. Coba "Import dari file CSV" di bawahnya.';
      if (aksi === 'gateway.tes' && r.ok) r.msg = 'Terhubung ke Midtrans TIRUAN (mode demo). Di web asli, ini menguji Server Key sungguhan.';
      return JSON.stringify(r);
    } catch (e) { return teks; }
  }
  const fetchAsli = window.fetch.bind(window);
  window.fetch = async function (input, init) {
    const url = typeof input === 'string' ? input : (input && input.url) || '';
    if (!URL_DEMO || url.indexOf(URL_DEMO) !== 0) return fetchAsli(input, init);
    await siap;
    await tunda(60 + Math.random() * 140);            // terasa seperti server sungguhan
    let teks;
    try {
      if (init && String(init.method || '').toUpperCase() === 'POST') teks = R.post(kembalikanUrl(String(init.body || '')));
      else { const q = {}; new URL(url).searchParams.forEach((v, k) => { q[k] = v; }); teks = R.get(q); }
    } catch (e) {
      console.error('[demo]', e);
      teks = JSON.stringify({ ok: false, error: { kode: 'DEMO', pesan: 'Kesalahan di server demo: ' + e.message } });
    }
    if (R.storageOk === false) teks = teks.replace(/^\{/, '{"demoPenuh":true,');
    teks = sesuaikan(init && init.body, gantiUrlBerkas(teks));
    return new Response(teks, { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  // ------------------------------------------------------------------
  // 3. Simulasi pembayaran otomatis (Midtrans tiruan)
  // ------------------------------------------------------------------
  function pending() {
    const mt = R.state().mt || {};
    return Object.keys(mt).map(k => mt[k]).filter(t => t.transaction_status === 'pending').sort((a, b) => (b.dibuat || 0) - (a.dibuat || 0));
  }
  function lunasi(ref) {
    const S = R.state(), t = S.mt[ref]; if (!t) return false;
    t.transaction_status = 'settlement'; t.settlement_time = new Date().toISOString(); R.touch(); R.save();
    R.script(A => { const x = A.live_().trx.filter(y => y.ref === ref)[0]; if (x) A.prosesStatusGateway_(x, A.mtStatus_(ref)); });
    return true;
  }
  window.CFDEMO.lunasi = lunasi;

  // ------------------------------------------------------------------
  // 4. PDF → halaman cetak (pilih "Simpan sebagai PDF")
  // ------------------------------------------------------------------
  function cetak(html, nama) {
    const f = document.createElement('iframe');
    f.setAttribute('aria-hidden', 'true'); f.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;opacity:0';
    f.srcdoc = html.replace('<!--CFDEMO-PDF-->', '');
    f.onload = () => { try { f.contentDocument.title = String(nama || 'dokumen').replace(/\.pdf$/i, ''); f.contentWindow.focus(); f.contentWindow.print(); } catch (e) { } setTimeout(() => f.remove(), 60000); };
    document.body.appendChild(f);
    if (window.CF && CF.toast) CF.toast('Mode demo: PDF dibuka sebagai halaman cetak — pilih "Simpan sebagai PDF".', 'info', 7000);
  }

  // ------------------------------------------------------------------
  // 5. Panel "Akun & data demo", tombol DEMO, masuk cepat
  // ------------------------------------------------------------------
  const halaman = /staff\.html/.test(location.pathname) ? 'staf' : /antrean\.html/.test(location.pathname) ? 'tv' : 'pelanggan';
  const base = location.pathname.replace(/[^/]*$/, '');
  function mejaInfo() {
    const sesi = {}; R.rows('SesiMeja').forEach(s => { if (s.status === 'aktif') sesi[s.meja_id] = s; });
    const isi = {}; R.rows('Pesanan').forEach(p => { if (p.sesi_id && ['selesai', 'batal'].indexOf(String(p.status_pesanan)) === -1) isi[p.meja_id] = (isi[p.meja_id] || 0) + 1; });
    return R.rows('Meja').map(m => ({ id: m.id, no: m.nomor, kode: m.kode_qr, aktif: !!sesi[m.id], pesanan: isi[m.id] || 0 }));
  }
  function panelHtml() {
    const meja = mejaInfo(), kosong = meja.filter(m => m.aktif && !m.pesanan);
    const coba = kosong[0] || meja.filter(m => m.no === '07')[0] || meja[0];
    const adaPesanan = meja.filter(m => m.aktif && m.pesanan && m !== coba);
    const urlMeja = m => base + 'index.html?m=' + encodeURIComponent(m.kode);
    const s = infoSeed() || {}, pend = pending(), mails = (R.state().mails || []).slice(0, 4);
    return '<div class="demo-panel">' +
      '<div class="banner warn"><b>Ini situs DEMO.</b>&nbsp;Semua data adalah contoh dan hanya tersimpan di browser ini, tidak terhubung ke cafe, database, atau pembayaran sungguhan. Jangan memasukkan data asli.</div>' +
      '<h3>Akun demo</h3><p class="small muted">Semua akun memakai sandi <span class="code">' + PASS + '</span></p>' +
      '<div class="demo-akun">' + AKUN.map(a => '<div class="demo-ak"><div><b>' + esc(a.peran) + '</b><span class="code">' + a.u + '</span><small>' + esc(a.ket) + '</small></div><a class="btn btn-sm btn-primary" href="' + base + 'staff.html?demo_login=' + a.u + '"' + (halaman === 'staf' ? '' : ' target="_blank" rel="noopener"') + '>Masuk</a></div>').join('') + '</div>' +
      '<h3>Coba sebagai pelanggan</h3>' +
      '<div class="demo-coba">' + (window.CFQR && coba ? '<div class="demo-qr">' + CFQR.svg(location.origin + urlMeja(coba), { border: 1 }) + '<small>Scan dengan HP<br>(data di HP terpisah)</small></div>' : '') +
      '<div class="demo-links"><a class="btn btn-secondary" href="' + urlMeja(coba) + '" target="_blank" rel="noopener">Buka QR Meja ' + esc(coba.no) + (coba.pesanan ? '' : ' (kosong)') + '</a>' +
      adaPesanan.slice(0, 3).map(m => '<a class="btn btn-ghost btn-sm" href="' + urlMeja(m) + '" target="_blank" rel="noopener">Meja ' + esc(m.no) + ' • ' + m.pesanan + ' pesanan</a>').join('') +
      '<a class="btn btn-secondary" href="' + base + 'index.html" target="_blank" rel="noopener">Buka QR Price List</a><a class="btn btn-secondary" href="' + base + 'antrean.html" target="_blank" rel="noopener">Layar Antrean TV</a></div></div>' +
      '<p class="help">Tips: buka halaman pelanggan dan halaman Kasir di dua tab berdampingan. Pesanan dari "HP pelanggan" muncul di kasir & dapur dalam beberapa detik.</p>' +
      '<h3>Simulasi pembayaran otomatis</h3><p class="small muted">QRIS & Virtual Account memakai Midtrans <b>tiruan</b>. Tekan tombol di bawah seolah pelanggan sudah membayar.</p>' +
      (pend.length ? '<div class="demo-bayar">' + pend.map(t => '<div class="demo-row"><span><b>' + esc(t.payment_type === 'qris' ? 'QRIS' : 'VA ' + String(t.bank || '').toUpperCase()) + '</b> • ' + rupiah(t.gross_amount) + '<small>' + esc(t.order_id) + '</small></span><button class="btn btn-sm btn-success" data-demo-lunas="' + esc(t.order_id) + '">Tandai sudah dibayar</button></div>').join('') + '</div>' : '<p class="small faint">Belum ada pembayaran QRIS/VA yang menunggu.</p>') +
      (mails.length ? '<h3>Email (simulasi, tidak terkirim)</h3><div class="demo-bayar">' + mails.map(m => '<div class="demo-row"><span>' + esc(m.subject) + '<small>ke ' + esc(m.to) + '</small></span></div>').join('') + '</div>' : '') +
      '<h3>Data demo</h3><div class="demo-row"><span>' + (s.pesanan ? 'Dibuat ' + new Date(s.dibuat).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) + ' • ' + R.rows('Pesanan').length + ' pesanan' : '') + '<small>Penyimpanan browser terpakai ±' + R.storageKB() + ' KB' + (R.storageOk === false || R.fileStoreOk === false ? ' • <b class="red">penuh — reset agar normal kembali</b>' : '') + '</small></span><button class="btn btn-sm btn-danger-o" data-demo-reset>Reset data demo</button></div>' +
      '<details class="demo-batas"><summary>Batasan mode demo</summary><ul>' +
      '<li>Data hanya tersimpan di browser ini. Perangkat atau browser lain menampilkan data awal sendiri.</li>' +
      '<li>Tidak terhubung ke Google Sheets, Drive, email, atau Midtrans. Pembayaran QRIS/VA hanya simulasi.</li>' +
      '<li>PDF (struk & laporan) dibuka sebagai halaman cetak — pilih "Simpan sebagai PDF".</li>' +
      '<li>Import dari Google Sheets tidak tersedia; Import CSV bisa dicoba.</li>' +
      '<li>Data dibuat ulang otomatis bila sudah lebih dari 3 hari, agar grafik selalu terisi.</li>' +
      '</ul></details></div>';
  }
  function bukaPanel() {
    if (!window.CF || !CF.modal) return;
    const m = CF.modal({ title: 'Mode Demo — Akun & data', size: 'lg', body: panelHtml(), foot: '<button class="btn btn-secondary" data-x>Tutup</button>' });
    m.el.addEventListener('click', async e => {
      const lb = e.target.closest('[data-demo-lunas]');
      if (lb) { lb.disabled = true; lunasi(lb.dataset.demoLunas); CF.toast('Pembayaran ditandai lunas (simulasi). Layar akan diperbarui sebentar lagi.', 'ok', 5000); m.$('.demo-panel').outerHTML = panelHtml(); if (CF.refreshLive) CF.refreshLive(); return; }
      if (e.target.closest('[data-demo-reset]')) {
        const yakin = CF.confirm ? await CF.confirm({ title: 'Reset data demo?', danger: true, ok: 'Reset', msg: 'Semua perubahan Anda di demo dihapus dan diganti data contoh baru. Anda perlu masuk lagi.' }) : window.confirm('Reset data demo?');
        if (!yakin) return;
        m.close(); const ov = layarSiap('Membuat ulang data demo');
        setTimeout(() => { try { isiData(); } catch (err) { console.error(err); } location.href = location.pathname + (halaman === 'pelanggan' ? location.search : ''); ov.remove(); }, 40);
      }
    });
  }
  window.CFDEMO.bukaPanel = bukaPanel;
  function pasangTab() {
    if (document.querySelector('.demo-tab')) return;
    const b = document.createElement('button');
    b.className = 'demo-tab'; b.type = 'button'; b.setAttribute('aria-label', 'Mode demo: akun & data demo');
    b.innerHTML = '<span>DEMO</span>';
    b.onclick = bukaPanel;
    document.body.appendChild(b);
  }
  // Kotak akun demo di bawah form login staf + masuk otomatis dari tautan panel
  function kartuLogin() {
    const f = document.getElementById('login-form');
    if (!f || f.querySelector('.demo-login')) return;
    const box = document.createElement('div');
    box.className = 'demo-login';
    box.innerHTML = '<div class="demo-login-h"><b>Akun demo</b><span>sandi <span class="code">' + PASS + '</span></span></div>' + AKUN.map(a => '<button type="button" class="demo-login-b" data-u="' + a.u + '"><b>' + esc(a.peran) + '</b><span class="code">' + a.u + '</span></button>').join('');
    f.appendChild(box);
    box.addEventListener('click', e => { const b = e.target.closest('[data-u]'); if (b) masukSebagai(b.dataset.u); });
    const auto = new URLSearchParams(location.search).get('demo_login');
    if (auto && AKUN.some(a => a.u === auto)) { history.replaceState(null, '', location.pathname); masukSebagai(auto); }
  }
  function masukSebagai(u) {
    const f = document.getElementById('login-form'); if (!f) return;
    const iu = f.querySelector('#lg-u'), ip = f.querySelector('#lg-p');
    iu.value = u; ip.value = PASS;
    if (f.requestSubmit) f.requestSubmit(); else f.querySelector('[type=submit]').click();
  }
  function demoLoginDiminta() {   // tautan "Masuk" dari panel saat sudah login akun lain → keluar dulu
    const auto = new URLSearchParams(location.search).get('demo_login');
    if (!auto || halaman !== 'staf') return;
    try { const me = JSON.parse(localStorage.getItem('cfd_me') || 'null'); if (me && me.username !== auto) { localStorage.removeItem('cfd_token'); localStorage.removeItem('cfd_me'); } } catch (e) { }
  }
  demoLoginDiminta();

  document.addEventListener('DOMContentLoaded', () => {
    if (window.CF && CF.download) {
      const dl = CF.download;
      CF.download = function (name, b64, mime) {
        if (mime === 'application/pdf') { try { const bin = atob(b64); if (bin.indexOf('<!--CFDEMO-PDF-->') === 0) return cetak(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))), name); } catch (e) { } }
        return dl.apply(this, arguments);
      };
    }
    pasangTab();
    const judul = () => { if (document.title.indexOf('[DEMO]') !== 0) document.title = '[DEMO] ' + document.title; };
    judul(); setInterval(judul, 1500);
    const tt = document.querySelector('title'); if (tt) new MutationObserver(judul).observe(tt, { childList: true, characterData: true, subtree: true });
    if (halaman === 'staf') { kartuLogin(); new MutationObserver(kartuLogin).observe(document.body, { childList: true, subtree: true }); }
    // tugas berkala server (sesi kedaluwarsa, cek pembayaran) selama halaman terbuka
    setInterval(() => { if (document.visibilityState === 'visible') siap.then(() => { try { R.exec('keepWarm'); } catch (e) { } }); }, 60000);
  });
})();
