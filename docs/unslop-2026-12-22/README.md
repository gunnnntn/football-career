# Unslop Football Career — 22 Des 2026 (Gun: "kaya jangan ai slop")

Skor UI /24: **15 → 20** (kekhususan 1→4: dari dashboard navy-neon generik
jadi papan skor siaran + kapur + rumput malam; jalur tugas/state/akses tetap).

Temuan before: panel navy + neon hijau, kartu rounded seragam + pill chips,
label tracked-caps di semua tempat, masthead meta "EDISI PRIBADI BUKAN UNTUK
DIJUAL", footer meta versi/database, emoji ikon (dadu, speaker, trofi, bola),
statistik live bentuk pill, tombol gradient.

Treat: palet rumput gelap/kapur/kuning siaran, radius kecil tegas, tombol
solid kuning papan skor, pilihan bernomor kotak kapur, chip kotak, bar
segmen kapur, scorebug garis kuning kiri + angka tabular, statistik live
strip tabel, settings baris garis rambut (bukan kartu-dalam-kartu), nav garis
kapur + indikator kuning, emoji → teks, copy meta dibuang. DOT biru-merah,
aturan main, database tidak diubah.

Screenshot HP 390×844: before/ + after/ (anak, pro, dot, settings).
Catatan jujur: hub pro di screenshot memakai save anak yang dipaksa debut
untuk QA, jadi chip masa bayi masih tampil di statbar — itu artefak harness,
bukan alur normal. Detector: index.html >1MB dilewati; src/ui.css legacy
fc- 8 hit (tracked-caps ×6, focus-outline-off dengan pengganti :focus-visible
= waived, touch-target 2px = .fc-sr-only). Emoji ikon di index.html: 0.
Test: life+regression 16/16 lolos.
