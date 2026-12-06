# Test OCR Nyata — Nota TASIK JAYA

> **Tanggal test:** 6 Desember 2026
> **Foto:** `public/demo/tasik-jaya.jpg` (2160×3840, JPEG 1,5 MB) — nota tulisan tangan miring + watermark logo "TJ" di tengah + lipatan halaman menutupi sebagian kiri atas.
> **Engine:** Tesseract.js v6.0.1, bahasa `ind+eng`, dijalankan di Node (worker yang sama dengan yang dipakai aplikasi di browser).
> **Data benar (terverifikasi hitungannya, dibaca manual dari foto):** toko TASIK JAYA, tanggal 3/12/2026, 40×Cangkir SET Rp111.000 = 4.440.000, 50×Cangkir SET Rp78.000 = 3.900.000, 25×Cangkir SET Rp78.000 = 1.950.000, TOTAL Rp10.290.000.

## Kesimpulan (jujur)

**Tesseract.js MEMBACA teks CETAK dengan baik, tetapi GAGAL TOTAL membaca tulisan tangan kursif pada nota ini.**

- Header tercetak (nama toko, alamat, telepon) terbaca dengan confidence 82–97 setelah preprocessing.
- **Semua yang ditulis tangan — 3 baris item, qty, harga, jumlah, total, tanggal — TIDAK ADA SATU PUN yang terbaca benar** di semua varian preprocessing yang dicoba.
- Karena itu aplikasi TIDAK BOLEH mengarang angka dari teks sampah: parser (`lib/ocr.ts`) mengembalikan `needsManualEntry: true` untuk foto ini, dan staff wajib mengisi item/total secara manual lewat edit inline + pop-up "Cek Lagi". Perilaku ini diuji di `lib/__tests__/ocr-parse.test.ts` (teks mentah verbatim di bawah).

## Ringkasan semua run

| # | Preprocessing | Confidence keseluruhan | Hasil |
|---|---------------|------------------------|-------|
| 1 | Foto asli, tanpa preprocessing | 30 | Tidak terbaca sama sekali — teks sampah |
| 2 | Rotate −50° / −55° / −60° (arah salah) + grayscale + autocontrast + sharpen | 32 / 31 / 30 | Gagal — arah putar terbalik |
| 3 | Rotate +70° (sudah rata) + grayscale + autocontrast + sharpen, PSM 6 | 30 | Header tercetak sebagian terbaca, tulisan tangan gagal |
| 4 | #3 + crop ke area tabel | 57 | Header tercetak terbaca baik, tulisan tangan gagal |
| 5 | #4 + binarisasi (threshold) | 58 | Mirip #4 |
| 6 | #4 + upscale 1,5× + kontras 1,6 (**terbaik**) | 66 | Header hampir sempurna, tulisan tangan tetap gagal |
| 7 | #6 dengan PSM 6 | 66 | Sama dengan #6 |
| 8 | #6 dengan bahasa `eng` saja | 55 | Lebih buruk dari `ind+eng` |

Run terbaik (#6): 118 kata, rata-rata confidence kata 67.3, 49 kata ≥90, 39 kata <60.

Catatan sudut putar: foto asli miring ~55° dan teksnya baru rata setelah diputar **+70°** (PIL, berlawanan jarum jam). Di aplikasi, slider putar −180°..+180° mencakup sudut ini; tombol demo TASIK JAYA sudah menyetel putaran 70° + grayscale + sharpen sebagai titik awal.

## Penilaian per field (run terbaik #6)

| Field | Nilai benar | Hasil OCR | Verdict |
|-------|-------------|-----------|---------|
| Nama toko | TASIK JAYA | "roko" (baris atas terpotong crop); pada run #4: "TASIK JAYA Ff TEMA" (noise watermark) | Terbaca sebagian — perlu koreksi |
| Alamat | Psr. Mampang Prpt, Jl. Mampang Prapatan Raya No. 58, Mampang Prapatan, Jakarta Selatan, 12790 | "Alamat : Par, Mampang Prpt, Jl. Mampang Prapatan Raya No. SB, / Mampang Prapatan, Jakarta Selatan, 12790" | Sebagian besar benar; "No. 58" salah jadi "SB," |
| Telepon | 0821 2976 2986 - 0812 8488 2253 | "0821 2976 2086 . 0812 8488 22583" | **Salah**: satu digit (2086 vs 2986) + satu digit ekstra (22583 vs 2253). Pada run #4 telepon terbaca benar penuh |
| Tanggal | 3/12/2026 | Tidak terbaca sama sekali | GAGAL |
| Item 1 | 40× Cangkir SET (Merah?) Rp111.000 = 4.440.000 | "Pun EY row 24906" / "ea pe 9 D4" (sampah) | GAGAL |
| Item 2 | 50× Cangkir SET Pink Rp78.000 = 3.900.000 | Sampah, tidak ada angka yang cocok | GAGAL |
| Item 3 | 25× Cangkir SET Biru Tua Rp78.000 = 1.950.000 | Sampah, tidak ada angka yang cocok | GAGAL |
| Total | Rp10.290.000 | "/0 i 7 0 an" | GAGAL |
| Nomor nota | (kosong di foto) | Tidak ada | — |

**Varian baris 1 ("Merah?") PALING RAGU** — bahkan dibaca manual dari foto pun variannya tidak pasti. Parser menandai baris item dengan confidence kata rendah sebagai `lowConfidence` + catatan "varian barang belum pasti — periksa manual", dan TIDAK menebak varian sebagai fakta.

## Kata dengan confidence tertinggi (header tercetak, run #6)

Kata-kata ini terbaca dengan confidence ≥90 dan hampir semuanya benar: Perabotan 93.8, Peralatan 95.7, Rumah 96.0, Tangga 95.7, Elektronik 91.6, Alamat 87.6, Mampang 96.3, Prapatan 96.5, Raya 94.3, Jakarta 96.6, Selatan 96.2, 12790 95.6, Telp 93.2, 0821 92.3, 2976 94.7, 0812 95.4, 8488 94.9, TOTAL 96.4 (labelnya saja — nilainya gagal).

Kata-kata sampah dari area tulisan tangan (confidence <60, contoh): "Pu" 20.8, "Rab" 9.2, "bada" 13.5, "PA" 0.0, "ama" 4.6, "kasa" 2.0, "EY" 0.1, "row" 0.1, "D4" 21.9, "6Cualj" 12.1, "ods" 18.2, "BA" 22.4, "Fy" 10.5, "Te" 44.7.

## Teks mentah OCR (verbatim)

### Run #6 — terbaik (rotate +70°, crop, upscale 1,5×, kontras, ind+eng, confidence 66)

```
roko Perabotan . Peralatan Rumah Tangga . Elektronik KASIR Pu Rab bada PA ama kasa aa Maa APA
Alamat : Par, Mampang Prpt, Jl. Mampang Prapatan Raya No. SB,
A | Mampang Prapatan, Jakarta Selatan, 12790 TUAN MS cation EA : ;
No. Telp : 0821 2976 2086 . 0812 8488 22583 TOKO SR
SD | | Pun EY row 24906 7 aN |
ea pe 9 D4
PE R H A T I A N || / Tanda Terima Hormat Kami, TOTAL /0 i 7 0 an
Parang Sudah dibelj tidak bisa | 4
" lukar aq, dikembalikan, ONGKIR / pp
6Cualj ada Perjanjian Sebelumnya
( ) ) SISA |
i ods & BA Fy
YE Te
```

### Run #1 — foto asli tanpa preprocessing (confidence 30)

```
CGA rs A Vv re
EAT TA fy
AA RAR PENA MY AAN AAA as EA
0 gall ¥ FS y v3 HARTY
A a
a A a "ai VET
Lr a RL VR
{iio sud eve oy Ort Ap A er,
PO Barry oA MAL
ia 23 5% 2 A Ta Kh 1,
| Rin Ahad Tort Gy YY « PA
TAT RA AL SE AMS AB, 7%
fe Port ied wo oo ae hd Ol
A a DANA
AIBN A oa PEN RAaNA a
es a Aa
io, A |
“Bins ow a AY oz
yak kai Fo en BHT 72%, er 57 Oe! pir
atm TI EYE
Ce de 1 na
Mot ; 4 4 Rhos
RE cote Banggar ME Cpe 2
Be Arr of BAT
Coit el RC ba wv Grrrl pa
i ga Ara MEP 4 Gi yd] Cn
sre JY Pei T hg 2 2 Ms
A Dale Ra ’, dy Ape Ar apa,
Ler (Aare ATA
3 1 aa 7g 7 oY ap
Re Le rl al oR HY. og Ee, AA BA MB
2 dm Sata 5 17 dr
ERR ET or TAR a HE nea
’ lL HH KB PA ina Laks
DA Tt Ee ne (he, of af FPL RA ANA ”.
: : aka Ra Ro ; : go A HN Papan Z, vi Sor 7
Go an a phi ER Pn Bi
BE ae A Ts TEA
a ARR : 5 AS ¢ A Site 3 ir
RE. 2 BA AG « hrs AE ig 2
a Rs le Ee Re 7 Up
; POC as. / Pe” ie re
Oe en" vhs Si vr
PY is) RGA bla FB
Tr sr AE ERAT se
oy HAN Ens RRP
53 25 ;
(se) RAE : nd Me OE
si obits, “wd SIP Feige, ee
A Ba Aa ee Sana
ar ye LSE 5
» Nia ator AH
= A be ME er 7
(9) 0 . eA 7, ni ’
- RAHA So :
- ya 4 aa 7 10
Ek io Bld 7 eS A 3
- Hari 7’ rs Fi Pr
SE Pa AK Ga pra
oi Tia 15352 FAH aa
® ae 58 < He i gp BERAS, oF
co A 4 3991 aa Li 5
® 5 Oo 5 Ox BX 92) para, fF
2 > - bd ~~ <2 2 es = 4 .
= Sang Sapa Lin
Se = Cc be 373% ren Tp
* RS mat? ep : vi
an — [= 9 Lani = > . “A 4 Pa
Ou yA Ra SrA, Pre A
P3 = » 2 © Cat Va 3 %
SS” > 2723S AAI
23 = » 2.227, a me oe:
Ld = AG” ”, ¢
4% z 2% 2% A. :
es x > = 2 2 - ¢
cz 4 Tee» Ho :
x CO ow # yi
nm 3 Ad © — = >
J SS? Ie z r=
Plas d ’ ”
ra SED 227% a
va © > A$ 1A Ras 7
» By re
» z25% 2 3
lB 2 :
Op S Cow» .
a Se 5 . Sa — > +4 CS ge
Eo 2 z 27 3 wm
3 is
3 5
2 ln) 2%
-— Po
» 2
[+] =
> F
2 L
2 :
yA
D NJ °
-, »
-— & >
hi z .
o
3
D
z 22
5 GG
2 23 2
-
- | \ —~\ O Zz :
i &) add
5 0 Te En TR
w = 3B EL)
- . :
[4 2 y % : Bl 1:
ni Ya BEE Yt
Z\\ BE aE
a) ha . * . .
c C 2 EF 1 8
> Ao © EL $
Sw 4 ”
D
: - 3 >
wr
f -
```

## Validasi silang

Parser (`parseReceiptText`) pada teks run #6 menghasilkan: **0 item, total `undefined`, tanggal `undefined`** → `needsManualEntry: true` + peringatan "Tidak ada baris item yang berhasil dibaca — isi item secara manual." dan "Total nota tidak terbaca — isi total secara manual."

Validasi silang (`crossValidateReceipt`) **tidak bisa berjalan bermakna** pada hasil ini (tidak ada baris untuk diperiksa) — dan itu disengaja: lebih baik 0 baris daripada baris karangan. Parser juga menolak total 0 dari artefak "/0" dan menolak item harga < Rp100 (artefak "£2 4" → 2×2=4 sempat lolos sebelum aturan ini ditambahkan; lihat riwayat perbaikan di bawah).

Pada teks TASIK JAYA versi bersih (bertitik DAN tanpa titik — seolah OCR membaca sempurna), parser menghasilkan 3 item + total 10.290.000 dan **lolos validasi silang** (40×111.000=4.440.000, 50×78.000=3.900.000, 25×78.000=1.950.000, Σ=10.290.000). Diuji di `lib/__tests__/ocr-parse.test.ts`.

## Temuan teknis selama test (berdampak ke implementasi)

1. **Tesseract.js v6 hanya mengembalikan `text` bila argumen `output` tidak diisi.** `data.words` / `data.lines` / `data.blocks` kosong. Confidence per kata/baris hanya didapat dengan `worker.recognize(image, {}, { text: true, blocks: true })` lalu membaca `blocks[].paragraphs[].lines[].words[]`. `lib/ocr.ts` (`runOcr` + `blocksToLines`) sudah memakai cara ini.
2. **PSM default (3) lebih baik dari PSM 6** untuk nota ini; `eng` saja lebih buruk dari `ind+eng`.
3. **Preprocessing yang paling membantu:** rotate sampai rata + crop ke area nota + upscale + kontras. Binarisasi (threshold) tidak membantu tulisan tangan.
4. **Tulisan tangan kursif adalah batas kemampuan Tesseract** (model LSTM dilatih untuk teks cetak). OCR yang lebih baik untuk nota tulis tangan butuh engine lain (mis. layanan cloud berbayar atau model HTR khusus) — di luar scope: aplikasi mengandalkan koreksi manual staff + "Cek Lagi".
5. **Model bahasa pertama kali butuh internet** (~15 MB `ind.traineddata.gz` + `eng`, di-cache IndexedDB oleh tesseract.js). Worker/core dimuat dari CDN jsDelivr secara default.
6. **Bug parser yang ditemukan & diperbaiki selama test ini:**
   - Total 0 dari artefak "/0" → total kini wajib > 0.
   - Item karangan "fe Ba ? £2 4" (2×2=4) → harga/jumlah < Rp100 kini ditolak.
   - Nomor nota "TELP" dari "No. Telp" → label nomor nota kini harus eksplisit ("NOTA NO:", "Invoice", "No: …") atau diikuti angka.

## Yang belum diuji

- OCR di browser sungguhan (HP Android / Chrome desktop) — test di atas via Node dengan worker yang sama; alur UI (kamera → preprocessing canvas → OCR) belum diuji end-to-end di perangkat.
- Kecepatan OCR di HP (foto 2160×3840 + model ind+eng; di Node satu run ~20–60 detik).
- Perilaku offline penuh (model sudah ter-cache) — belum diuji.
