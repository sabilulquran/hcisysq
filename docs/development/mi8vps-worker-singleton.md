# OPS-MI8-SUP-002 — Satu worker, dijamin oleh kunci atomik

**Status:** ACCEPTED
**Tanggal:** 2026-12-07
**Berkaitan:** OPS-MI8-SUP-001 (worker dihentikan dengan KILL, bukan TERM), OPS-MI8-REL-001
(`mi8vps-hcis-release.md`), catatan rilis `production-release-verification-2026-12-04-3e3dace1.md`
**Lingkup:** `/data/local/mi8vps/sq-core-worker.sh`, `/data/local/mi8vps/start-services.sh`,
`scripts/mi8/release-mi8.sh`. Bukan perubahan aplikasi, bukan perubahan data.

## 1. Gejala

Sesudah rilis `hcis-4889dd05-20261203` (3 Des 2026 20:01 WIB) ada **dua** proses
`sq-core-worker.sh`: pid 23457 yang tercatat di pid file, dan pid 23426 yang tidak tercatat di mana
pun. Keduanya hidup berdampingan lebih dari sepuluh jam. Pembersihan manual pada 4 Des 06:48 WIB
menutup kejadiannya, tetapi tidak menutup penyebabnya — itulah yang dikerjakan dokumen ini.

Worker yatim itu memegang inode `sq-core-worker.sh` yang sudah terhapus, sehingga `service_pid()`
di dalamnya masih mencocokkan jalur rilis **lama**. Selama HCIS sehat tidak terasa, karena
`ensure()` memutuskan lewat probe HTTP, bukan lewat pola jalur. Bila HCIS pernah turun, kedua
worker akan meluncurkan ulang pada saat yang sama, satu di antaranya ke rilis yang sudah ditinggal.

## 2. Penyebab

Penjaga lama di `sq-core-worker.sh` adalah **baca-lalu-tulis**, dua langkah yang tidak atomik:

```sh
if [ -s "$PIDFILE" ]; then
  old=$(cat "$PIDFILE")
  ... && exit 0        # (1) baca
fi
echo $$ >"$PIDFILE"    # (2) tulis
```

Dua penyala worker berlomba melewati celah antara (1) dan (2):

| Penyala | Kapan | Apa yang dilakukannya |
|---|---|---|
| `release-mi8.sh` → `restart_worker` | tiap rilis | `kill -KILL` worker lama, `rm -f` pid file, nyalakan worker baru, `sleep 3` |
| `start-services.sh` (dari `boot-worker.sh`) | **tiap 120 detik**, selamanya | bila pid file tidak menunjuk proses hidup: `rm -f` pid file, nyalakan worker |

Jendelanya adalah 1–4 detik antara KILL dan pid file yang baru. Pada 3 Des, `start-services.sh`
kebetulan berjalan di dalam jendela itu: keduanya lulus langkah (1), keduanya menjalankan langkah
(2), dan yang menulis belakangan memiliki pid file. Yang satu lagi menjadi yatim permanen —
tak terlihat oleh pid file, tak tersentuh oleh `restart_worker` rilis berikutnya.

Peluangnya kira-kira 3/120 ≈ **2,5% per rilis**, dan jendela yang sama terbuka setiap kali worker
mati karena sebab apa pun.

## 3. Perbaikan

### 3.1 Worker menjamin dirinya tunggal (`sq-core-worker.sh`)

Blok `# BEGIN singleton` … `# END singleton`, dua bagian. `mkdir` adalah satu-satunya uji-dan-set
atomik yang dimiliki shell ini, tetapi `mkdir` saja tidak cukup: kunci yang ditinggalkan crash tetap
harus dipecahkan, dan **pemecahan itulah tempat pemenang kedua bisa muncul**. Karena itu ada bagian
kedua yang membuat hasilnya menyatu, interleaving mana pun yang menang di bagian pertama.

**Bagian pertama — mengambil kunci.**

- `acquire_singleton` — `mkdir "$STATE/sq-core-worker.lock"`, lalu tulis pid pemilik di dalamnya.
  Bila penulisan pid gagal (`/data` penuh atau read-only), kunci **dibongkar lagi**: kunci kosong
  yang tak seorang pun dapat pecahkan akan meninggalkan perangkat tanpa pengawas sama sekali.
- Kunci yang pemiliknya hidup dan benar-benar worker → `exit 0`.
- Kunci yang pemiliknya sudah tiada → `break_stale_lock`. Pemecahan memakai `mv`, lalu
  **memeriksa isi yang dipindahkannya**: bila pid di dalamnya bukan pemilik yang tadi dinilai mati,
  yang terpegang adalah kunci baru milik orang lain — kunci itu dikembalikan dan pemecahnya tidak
  mengambil apa pun. Tanpa pemeriksaan ini, A yang tertinggal sepersekian milidetik dapat
  memindahkan kunci hidup milik B lalu membuat kuncinya sendiri, dan keduanya berjalan.
  Pengembalian itu sendiri bersyarat: `mv` sebuah direktori ke atas direktori **kosong** berhasil,
  jadi pengembalian tanpa syarat akan menghapus kunci milik pihak yang baru datang di celah itu.
  Bila tempatnya sudah terisi, salinan yang dipindahkan dibuang — pemiliknya bukan lagi pemilik
  kunci dan akan mundur pada pemeriksaan berikutnya.
- Pembersihan sisa `*.stale.*` saat penyalaan hanya menyentuh **sisa milik sendiri**
  (`$LOCKDIR.stale.$$`). Glob atas semua sisa akan menghapus salinan pemecah lain yang sedang
  dalam perjalanan, dan salinan itu adalah satu-satunya catatan kunci yang sedang dipindahkannya.
- Kunci yang ada tetapi pid-nya belum tertulis adalah pemenang yang sedang menulis; penjaga
  menunggu. Tetapi menunggu selamanya juga salah: kunci kosong yang **tetap** kosong adalah puing
  dari crash di antara `mkdir` dan penulisan pid, dan puing itu harus bisa dipecahkan. Di atas
  20 detik, kunci kosong dianggap puing dan dibuang. Anggaran percobaannya 30 kali — harus lebih
  panjang dari ambang 20 detik itu, karena anggaran yang sama panjang tidak pernah sampai
  melewatinya dan penjaga menyerah tepat sebelum puing itu boleh dipecahkan.

**Bagian kedua — mempertahankan atau mundur.**

`hold_or_yield` dijalankan sekali tiap putaran, **di awal badan loop** sehingga tidak ada `continue`
yang dapat melewatinya. Ia menjawab satu pertanyaan: apakah kunci masih milik saya?

- masih milik saya → lanjut;
- milik worker lain yang hidup → **mundur, `exit 0`**;
- kuncinya hilang atau pemiliknya mati → ambil kembali. Bila pid gagal ditulis sesudah `mkdir`,
  kunci dibongkar lagi, sama seperti di `acquire_singleton`: kunci kosong yang tak dapat
  di-stempel ulang oleh pemiliknya sendiri adalah puing.

Inilah yang membatasi kerusakan ketika sebuah interleaving lolos: dua worker menjadi satu pada
pemeriksaan berikutnya, bukan berjam-jam tanpa terlihat seperti pada 3 Desember.

Batasnya adalah **pemeriksaan**, bukan putaran 15 detik. Satu putaran biasanya 15 detik, tetapi
putaran yang memuat backup jam 19 UTC beserta salinan luar-host (`timeout 1800`) atau pemeriksaan
restore mingguan dapat berjalan setengah jam. Karena itu `hold_or_yield` dipanggil sekali lagi
tepat sebelum kedua pekerjaan panjang itu: tanpa itu, worker kedua yang lolos justru akan
menjalankan backup **berdampingan** dengan worker yang sah dan baru mundur setengah jam kemudian.

`release_singleton` hanya melepas kunci milik sendiri; worker yang di-KILL sengaja meninggalkan
kuncinya. `stamp_pidfile` memasang ulang pid file, yang hanyalah label pada kunci.

### 3.2 Rilis menghentikan setiap worker, bukan hanya yang tercatat (`release-mi8.sh`)

`restart_worker` dulu hanya membaca pid file. Sekarang:

- `worker_pids()` membaca `/proc` langsung (`pgrep -f` tidak ada di perangkat ini) dan mengembalikan
  **setiap** worker hidup, termasuk yatim seperti pid 23426. Fungsinya diakhiri `return 0` dan itu
  menanggung beban: tanpa itu statusnya adalah status entri `/proc` terakhir yang diperiksa — hampir
  tidak pernah worker. Pipeline dan `for` menyembunyikan status itu, tetapi penugasan biasa
  `wp=$(worker_pids)` di bawah `set -eu` akan **menghentikan skrip rilis di tengah cutover**,
  sesudah launcher dipindah dan sebelum layanan di-restart, tanpa pesan apa pun; jalur rollback
  putus dengan cara yang sama. Pemanggil membaca keluarannya, tidak pernah statusnya. Keempat
  bentuk pemanggilan diuji, termasuk penugasan biasa yang hari ini tidak dipakai di mana pun.
- setiap worker dihentikan dengan KILL (OPS-MI8-SUP-001: tetap KILL, tidak pernah TERM);
- kunci dan sisa `*.stale.*` dibersihkan untuk pengganti. Ini **bukan** bukti bahwa tidak ada yang
  memiliki kunci — `start-services.sh` menyala tiap 120 detik dan dapat menyalakan worker sesudah
  pemindaian. Justru karena itu worker mengambil kembali kunci yang hilang dan mundur bila bukan
  pemiliknya (§3.1 bagian kedua), dan hitungan di bawah yang mengubah lomba yang kalah menjadi
  rilis yang gagal, bukan kesunyian.
- penghitungan **menunggu sampai angkanya tenang**, bukan menebak durasi: sampai 60 detik, berhenti
  begitu ada tepat satu worker yang juga disebut pid file. Penyala yang kalah masih membawa baris
  perintah worker sampai ia menyerah, dan worker kedua perlu satu pemeriksaan sendiri untuk mundur,
  sehingga keduanya ikut terhitung beberapa saat sesudah pengganti sebenarnya sudah berdiri. Sleep
  tetap yang meleset beberapa detik akan **menggagalkan rilis di tengah cutover** tanpa sebab.
- rilis menuntut **tepat satu** worker dan pid file yang menunjuk worker itu; bila tidak, rilis
  gagal. Fase `verify` mendapat pemeriksaan baru `exactly one worker`, dihitung dua kali dengan
  jeda 5 detik karena penyala yang baru sedetik hidup — atau pembungkus `setsid`/`nohup`-nya —
  juga membawa baris perintah worker dan akan terhitung sebagai worker kedua yang palsu.

Pola `sq-core-worker[.]sh` dipakai pada pemindaian `/proc` supaya `grep` tidak mencocokkan baris
perintahnya sendiri. Di dalam worker polanya tetap `sq-core-worker.sh` biasa, karena worker tidak
pernah memindai `/proc` — ia hanya membaca satu pid yang sudah diketahui.

### 3.3 Runner tidak lagi menghapus pid file (`start-services.sh`)

Lihat `mi8vps-worker-singleton.patch`. Dua perubahan: cari juga **proses** worker yang hidup, bukan
hanya pid file; dan jangan pernah `rm -f` pid file. Berkas ini hanya ada di perangkat — ia mengurus
seluruh SQ Suite, bukan HCIS saja — sehingga patch-nya disimpan di repositori ini sebagai catatan,
mengikuti pola `mi8vps-sq-core-production-backup.patch`.

Perlu dicatat: perbaikan 3.1 saja sudah menutup race. 3.2 dan 3.3 adalah lapis kedua dan ketiga,
yang menghilangkan jendela 15 detik ketika pid file hilang dan membuat kegagalan terlihat.

## 4. Bukti uji

`scripts/mi8/test-worker-singleton.sh` mengambil hanya blok singleton — dan, untuk satu kasus, blok
`worker_pids` dari `release-mi8.sh` — lalu menjalankannya di direktori buang: tidak menyentuh kunci,
pid file, log, atau layanan yang sebenarnya. Pelomba di dalam uji adalah salinan blok yang diberi
nama `sq-core-worker.sh`, supaya `/proc/<pid>/cmdline`-nya benar-benar cocok dengan yang dicari
penjaga — racenya nyata, bukan model.

Dijalankan di perangkat dengan `/system/bin/sh` (mksh), dihapus sesudahnya. `sh -n` lulus dan
**39/39 kasus lulus** (7 Des 2026, sesudah putaran review kedua):

| Kasus | Yang dibuktikan |
|---|---|
| kunci bebas diambil, pid pemilik tercatat | jalur normal |
| kunci milik worker hidup ditolak, pid pemiliknya tidak diubah | tidak ada worker kedua |
| kunci dengan pemilik yang sudah tiada dipecahkan lalu diambil | aman sesudah KILL dan crash |
| kunci dengan pid **hidup** yang bukan worker dipecahkan, dan pid itu terbukti masih hidup saat itu | aman sesudah reboot / pid terpakai ulang, dan bukan lolos karena pid-nya kebetulan mati |
| kunci tanpa pid ditunggu, bukan diterobos | pemenang yang sedang menulis tidak dirampok |
| kunci kosong yang lebih tua dari jendela penulisan **dipecahkan** | puing crash tidak membuat perangkat tanpa pengawas selamanya |
| kunci kosong yang baru saja dibuat tetap terpecahkan, sesudah menunggu ambangnya | anggaran percobaan lebih panjang dari ambang puing |
| `break_stale_lock` menolak kunci yang sudah berganti tangan dan mengembalikannya utuh | interleaving yang dulu menghasilkan dua pemenang |
| tempat yang sudah terisi mempertahankan kuncinya sendiri, salinan yang dipindahkan dibuang | pengembalian tidak menimpa kunci pihak yang datang di celah |
| penyalaan tidak menghapus salinan pemecah lain yang sedang dalam perjalanan | pembersihan sisa hanya menyentuh milik sendiri |
| pelepasan hanya oleh pemiliknya | tidak melepas kunci orang lain |
| pid file dipasang ulang sesudah dihapus | tahan terhadap penghapusan oleh pihak mana pun |
| **delapan penyalaan serentak → satu worker**, pid file menunjuk worker itu | race aslinya |
| **pemegang di-KILL lalu dua penyala berlomba → satu pengganti**, pemegang kunci = pemenang, kunci bebas saat ia keluar | skenario rilis 3 Des persis |
| `hold_or_yield`: pemilik lanjut; bukan pemilik mundur dengan keluar bersih dan kunci pemilik utuh; kunci yang hilang diambil kembali | penyatuan pada pemeriksaan berikutnya, dan mundurnya bukan sekadar "tidak mencetak apa-apa" |
| `worker_pids` selamat dari keempat bentuk pemanggilan di bawah `set -eu` | cutover dan rollback tidak putus di tengah |
| `read_cmdline` kembali dari pembacaan yang memblok (FIFO tanpa penulis) dalam batas 2 detik, dan membaca paling banyak 4096 byte dari sumber tanpa EOF (`/dev/zero`) | pemindaian `/proc` tidak lagi dapat menahan cutover atau verify (7 Des 2026: verify rilis `ba81c7d8` macet 10 menit di satu `tr <cmdline>`); dijalankan di perangkat 7 Des 2026, **42/42 lulus** |

Yang **tidak** diuji, dan diketahui sebagai batas:

- `restart_worker` dan fase `verify` secara utuh tidak dapat dijalankan di luar perangkat produksi,
  sehingga buktinya adalah pemasangan di §5 dan catatan verifikasi rilis, bukan uji otomatis.
- Cabang "pid gagal ditulis" (`/data` penuh atau read-only) tidak dapat disimulasikan di direktori
  buang; yang diuji hanyalah bahwa kunci dibongkar pada cabang yang sama di `acquire_singleton`.
- `worker_alive` mencocokkan **seluruh** baris perintah, sehingga proses lain yang kebetulan memuat
  nama berkas worker — penyala yang sedang kalah, pembungkus `setsid`/`nohup`, atau pid yang
  terpakai ulang — terbaca sebagai worker hidup. Akibat terburuknya adalah jeda tanpa pengawas
  sampai runner 120 detik berikutnya, bukan dua worker. Uji ini menolak berjalan bila baris
  perintahnya sendiri ikut cocok, karena kalau tidak, tiga kasus gagal karena alasan yang tidak ada
  hubungannya dengan kode.
- `lock_age` memakai jam dinding. Lompatan jam maju membuat kunci kosong yang baru terlihat tua
  (pemenang yang sedang menulis dapat diterobos, lalu disatukan lagi oleh `hold_or_yield`);
  lompatan mundur membuat puing tidak terpecahkan selama selisihnya.

## 5. Pemasangan di perangkat

Worker dan runner hanya hidup di perangkat; `release-mi8.sh` dipakai operator langsung dari
repositori. Urutannya, dengan backup lebih dulu dan jalur balik yang jelas:

1. `cp -p /data/local/mi8vps/sq-core-worker.sh /data/local/mi8vps/sq-core-worker.sh.pre-ops-mi8-sup-002`
   dan hal yang sama untuk `start-services.sh`.
2. Terapkan blok singleton ke skrip worker **yang sedang berjalan di perangkat**, bukan dengan
   menyalin `scripts/mi8/sq-core-worker.sh` apa adanya. Salinan di repositori adalah kandidat uji
   dan sudah menyimpang dari produksi (lihat §6). Penanda `# BEGIN singleton` … `# END singleton`
   hanya memuat definisi fungsinya; **pemanggilnya ada di luar penanda** dan harus ikut dipasang,
   kalau tidak blok itu tidak mengerjakan apa pun:
   `acquire_singleton || exit 0` dan `stamp_pidfile` sesudahnya (menggantikan penjaga
   baca-lalu-tulis yang lama), `release_singleton` di dalam trap TERM/INT, `hold_or_yield` dan
   `stamp_pidfile` di awal badan loop, serta `hold_or_yield` tepat sebelum blok backup dan sebelum
   blok pemeriksaan restore.
3. `/system/bin/sh -n` pada kedua berkas.
4. Hentikan setiap worker hidup dengan KILL, bersihkan kunci, nyalakan satu worker, lalu buktikan:
   tepat satu proses worker, pid file menunjuk proses itu, kunci dimiliki pid itu, dan HCIS tetap
   `200` di `:3301/health`, `:3201/`, serta `/api/health` publik.
5. Balik arah bila gagal: kembalikan kedua berkas `.pre-ops-mi8-sup-002`, KILL worker, nyalakan
   ulang.

Perubahan ini tidak menyentuh database dan tidak memerlukan migrasi, sehingga tidak ada backup
database yang wajib; tetapi tetap tidak dijalankan pada jam 19 UTC (jam backup).

## 6. Temuan sampingan: salinan repositori sudah menyimpang dari produksi

`scripts/mi8/sq-core-worker.sh` diimpor dulu sebagai salinan verbatim produksi, lalu dipakai sebagai
kandidat untuk OPS-MI8-KC-001 bagian B. Hari ini keduanya berbeda di dua arah:

- **Produksi lebih maju** pada inventaris layanan: `karir`, `karir-web`, `spmb`, `spmb-web`,
  `keluarga`, `keluarga-web`, `kirim-wa`, pemeriksaan D-DRIFT-1, dan jalur rilis Keycloak/Hub/Aset
  yang sekarang — tidak satu pun ada di salinan repositori.
- **Repositori lebih maju** pada `ensure`: blok `# BEGIN ensure` dengan `fail_limit`/`start_grace`
  (OPS-MI8-KC-001 bagian B, 14/14 lulus) **tidak ada di produksi**. Produksi masih memakai aturan
  `next_start` yang lama, yang dulu menghentikan Keycloak sesudah lonjakan jam dinding.

Akibatnya: menyalin berkas repositori ke perangkat akan **menghapus pengawasan empat aplikasi**.
Karena itu §5 langkah 2 menuntut penerapan per blok. Dua pekerjaan lanjutan yang belum dikerjakan
dan belum dijadwalkan:

1. impor ulang skrip produksi ke repositori supaya kandidatnya jujur, dengan blok-blok tetap
   ditandai agar `test-worker-ensure.sh` dan `test-worker-singleton.sh` tetap jalan;
2. putuskan apakah OPS-MI8-KC-001 bagian B jadi diterapkan ke produksi atau ditutup sebagai batal.
