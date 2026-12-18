# Survei validasi video BISINDO

Situs survei untuk HP. Orang Tuli dan pakar BISINDO menonton 360 video: 40 kata, masing-masing 3 rekaman acak dari Jason, 3 dari Nicholas, dan 3 dari Ayman. Video dikelompokkan per kata, dan penilai tidak diberi tahu siapa yang memperagakan dan menilai setiap isyarat: geser kiri untuk valid, geser kanan untuk tidak valid beserta alasannya.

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
3. **Kontak.** Peneliti bisa menghubungi orangnya lewat WhatsApp atau email, misalnya untuk video call singkat.
4. **Keputusan peneliti.** Setujui atau tolak setiap orang di halaman peneliti.

**Unduh JSON yang disetujui** hanya berisi orang yang disetujui, tanpa uji coba.

## Pengembangan

Butuh Node, serta Python dengan ffmpeg atau `imageio-ffmpeg`. Folder `private/` berisi kode dan sandi, dan tidak pernah masuk ke GitHub.

```
node tools/dev-server.mjs      # situs dan backend tiruan di http://127.0.0.1:8741
node tools/test-backend.mjs    # tes backend
python tools/build.py media    # kompres video dan tulis docs/manifest.json
python tools/build.py add NAMA FOLDER  # tambah semua rekaman satu orang (satu folder per kata)
python tools/build.py backend  # buat private/Code-siap-tempel.gs
```

Daftar lengkap (siapa yang memperagakan dan file aslinya) ada di `private/sample.json`. Jangan hapus file itu setelah survei dimulai. Di hasil, setiap jawaban punya `file` seperti `Jason-Apa_043.mp4` atau `Nicholas-Apa/21.mp4`, dan `signer`.
