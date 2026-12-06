# CafeFlow — Situs DEMO

Situs ini adalah **salinan demo** CafeFlow (kasir cafe, pesan lewat QR meja, Price List car wash) untuk dicoba siapa saja.
Tampilannya sama dengan web asli, tetapi **terpisah total**: tidak terhubung ke Google Sheets, Google Drive, email, Midtrans, atau data cafe asli.
Semua "server" berjalan di dalam browser pengunjung, dan datanya hanya contoh.

---

## Akun demo

Semua akun memakai sandi **`demo1234`**. Di halaman login staf ada tombol **Masuk** untuk tiap akun.

| Peran | Username | Yang bisa dicoba |
|---|---|---|
| Owner / Admin | `demo.owner` | Dashboard & grafik, laporan + ekspor Excel/PDF, menu & kategori, Price List, meja & QR, promo, pengguna, persetujuan diskon, activity log, semua pengaturan (warna, logo, pop-up sambutan), hapus data |
| Kasir | `demo.kasir` | Pesanan masuk, buka/tutup sesi meja, terima bayar & kembalian, verifikasi bukti transfer, diskon, cetak struk |
| Kitchen / Barista | `demo.dapur` | Papan dapur (Menunggu → Diproses → Siap), stok/ketersediaan menu |

## Cara mencoba

1. Buka alamat demo. Halaman pertama adalah **Price List** dengan pop-up sambutan.
2. Klik tab hitam **DEMO** di tepi kanan layar → panel **Akun & data demo**. Dari panel itu Anda bisa:
   - masuk sebagai Owner, Kasir, atau Dapur;
   - membuka **QR Meja** (seolah pelanggan scan QR di meja), **QR Price List**, dan **Layar Antrean TV**;
   - **menandai pembayaran QRIS/VA sebagai lunas** (Midtrans tiruan);
   - **mereset** data demo.
3. Coba alur lengkap dengan dua tab berdampingan:
   - Tab 1: QR Meja 07 → pesan menu → pilih cara bayar.
   - Tab 2: masuk sebagai `demo.kasir` → pesanan muncul dalam beberapa detik → terima bayar → buka sebagai `demo.dapur` → proses → siap.
   - Tab 3: Layar Antrean TV menampilkan nomor yang dipanggil.
4. Data contoh sudah berisi riwayat 7 hari, pesanan yang sedang berjalan, 1 permintaan diskon menunggu persetujuan Owner, 1 bukti transfer menunggu verifikasi, dan 1 pembayaran QRIS yang menunggu.

---

## Cara memasang di GitHub Pages

> Buat **repository baru** khusus demo (misalnya `CafeFlow-Demo`), terpisah dari repository web asli.

### Langkah 1 — Siapkan folder
Ekstrak ZIP demo. Buka folder hasil ekstrak: baris teratas harus berisi `index.html`, `staff.html`, `antrean.html`, folder `css` dan `js`. **Folder inilah yang dikirim ke GitHub** — jangan naik atau masuk satu level.

### Langkah 2 — Buat repository
1. Buka https://github.com/new
2. Nama repository: `CafeFlow-Demo` → pilih **Public** → **jangan** centang "Add a README" → **Create repository**.

### Langkah 3A — Kirim lewat terminal (disarankan, sama seperti web asli)
Buka folder demo di File Explorer → klik kolom alamat → ketik `powershell` → Enter. Ketik `dir` dan pastikan terlihat `index.html`. Lalu jalankan **satu per satu**:

```bash
git init
git add .
git commit -m "CafeFlow demo"
git branch -M main
git remote add origin https://USERNAME@github.com/USERNAME/CafeFlow-Demo.git
git -c credential.helper= push -u origin main
```

Ganti `USERNAME` dengan username GitHub Anda. Saat diminta *Password*, tempel **Personal Access Token** (https://github.com/settings/tokens → *Generate new token (classic)* → centang **repo**). Layar memang tetap kosong saat token ditempel.

### Langkah 3B — Atau unggah lewat web (tanpa terminal)
1. Di halaman repository baru, klik **uploading an existing file**.
2. **Seret (drag)** seluruh **isi** folder demo — termasuk **folder** `css` dan `js` — ke area unggah. Jangan memakai tombol "choose your files", karena cara itu meratakan semua file dan situs akan tampil tanpa desain.
3. Klik **Commit changes**.
4. Pastikan di halaman repository terlihat folder `css` dan `js`. Bila file `.nojekyll` tidak ikut (file tersembunyi di Windows): **Add file → Create new file** → beri nama `.nojekyll` → biarkan kosong → **Commit changes**.

### Langkah 4 — Aktifkan Pages
**Settings → Pages** → Source: **Deploy from a branch** → Branch **main**, folder **/ (root)** → **Save**.
Tunggu 1–2 menit. Alamat demo: `https://USERNAME.github.io/CafeFlow-Demo/`

Halaman staf: `…/CafeFlow-Demo/staff.html` • Layar TV: `…/CafeFlow-Demo/antrean.html`

### Menjalankan di komputer sendiri (opsional)
Buka terminal di folder demo, jalankan `python -m http.server 8000`, lalu buka `http://localhost:8000` di Chrome atau Edge. (Membuka `index.html` dengan klik dua kali tidak akan berjalan.)

---

## Batasan demo

- **Data hanya tersimpan di browser tempat demo dibuka.** HP atau komputer lain menampilkan data awalnya sendiri. Membersihkan data browser = demo kembali ke awal.
- **Tidak terhubung** ke database, Google Drive, email, atau layanan pembayaran asli. QRIS & Virtual Account memakai **Midtrans tiruan** — tandai lunas lewat panel DEMO. Jangan membayar apa pun.
- **Email** (struk, ringkasan harian) tidak benar-benar dikirim.
- **PDF** (struk & laporan) dibuka sebagai halaman cetak — pilih **"Simpan sebagai PDF"**.
- **Import dari Google Sheets** tidak tersedia; **Import CSV** bisa dicoba.
- Foto yang diunggah disimpan di browser dan dibatasi ruang penyimpanan browser (±5 MB). Bila penuh, pakai **Reset data demo**.
- Data contoh dibuat ulang otomatis bila sudah lebih dari 3 hari, supaya grafik dan laporan selalu terisi.
- **Jangan memasukkan data asli** (nama pelanggan, nomor HP, rekening) ke demo.

Demo memakai sandi publik `demo1234` — aman karena tidak terhubung ke data atau akun asli mana pun.
