# Survei validasi video BISINDO

Situs survei untuk HP. Orang Tuli dan pakar BISINDO menonton 120 video (40 kata, 3 rekaman acak per kata) dan menilai setiap isyarat: geser kiri untuk valid, geser kanan untuk tidak valid beserta alasannya.

- Survei: https://celi-07.github.io/bisindo-survey/
- Halaman peneliti: https://celi-07.github.io/bisindo-survey/admin.html

Situs ada di `docs/` dan tampil lewat GitHub Pages. Jawaban tersimpan di Google Sheet milik peneliti. Selama alamat di `docs/config.js` kosong, situs berjalan sebagai pratinjau dan tidak mengirim jawaban.

## Menyambungkan Google Sheet

1. Buat Google Sheet baru, lalu buka **Extensions > Apps Script**.
2. Hapus isi editor. Tempel seluruh isi `private/Code-siap-tempel.gs`, lalu simpan.
3. Pilih **Deploy > New deployment**, jenis **Web app**. Isi **Execute as: Me** dan **Who has access: Anyone**.
4. Tekan **Deploy**, izinkan akses, lalu salin alamat yang berakhiran `/exec`.
5. Isi alamat itu di `docs/config.js`, lalu commit dan push.

Setelah mengubah kode peserta atau sandi di `private/settings.json`, jalankan `python tools/build.py backend`, tempel ulang, lalu pilih **Deploy > Manage deployments > Edit > New version**. Alamatnya tetap sama.

## Memastikan penilai memang Tuli atau pakar

Tidak ada situs yang bisa membuktikan hal ini sendiri, jadi peneliti yang memutuskan berdasarkan beberapa bukti:

1. **Kode undangan.** Satu kode untuk satu orang yang dikenal peneliti atau komunitas.
2. **Profil.** Riwayat memakai BISINDO, daerah, komunitas, dan lembaga atau sertifikat untuk pakar.
3. **Tes isyarat.** Lima video di luar 120 video survei. Skornya hanya petunjuk, karena isyarat bisa berbeda di setiap daerah.
4. **Video perkenalan.** Nama, kota, dan angka acak dalam BISINDO, atau video call dengan peneliti.
5. **Keputusan peneliti.** Setujui atau tolak setiap orang di halaman peneliti.

**Unduh JSON yang disetujui** hanya berisi orang yang disetujui, tanpa uji coba.

## Pengembangan

Butuh Node, serta Python dengan ffmpeg atau `imageio-ffmpeg`. Folder `private/` berisi kode, sandi, dan kunci tes, dan tidak pernah masuk ke GitHub.

```
node tools/dev-server.mjs      # situs dan backend tiruan di http://127.0.0.1:8741
node tools/test-backend.mjs    # tes backend
python tools/build.py media    # ambil sampel (sekali saja) dan kompres video
python tools/build.py backend  # buat private/Code-siap-tempel.gs
```

Jangan hapus `docs/manifest.json` setelah survei dimulai, karena itu mengacak ulang daftar video.
