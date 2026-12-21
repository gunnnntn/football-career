# Gun-unslop follow-up — toast & label grup DOT (2026-12-22)

Scope: layar match DOT 360px (portrait + landscape). Skor sebelumnya 21/24.

## Temuan (before/)
1. Toast peristiwa (`.dotevent`) overlay absolut di tengah atas lapangan:
   menutup kotak penalti atas + label kiper selama 3 detik, teks 2 baris.
   Terukur: toast y=115 h=46, lapangan mulai y=109 → tumpang tindih.
2. Label grup taktik digambar di centroid grup ±46px tanpa anti-tabrakan:
   di kotak penalti rapat label menimpa dot + label nama
   ("2 PENYERANG • PRESSING DEPAN" tertutup dot/Nugroho), font efektif
   ±6,5px di HP 360 — nyaris tak terbaca.
3. Badge REPLAY ganda: satu di canvas kiri-atas (tertutup toast), satu HTML
   kanan-bawah. Emoji sebagai ikon di label peristiwa.

## Perbaikan
- Toast jadi strip tetap di atas lapangan, ruang 36px dipesan permanen
  (visibility, bukan display) → tidak menutup dot, tidak membuat layout
  melompat. Terukur after: toast h=36, gap ke lapangan 6px, overlap=false.
- `drawGroupLabel` anti-tabrakan: 35 kandidat posisi di sekitar grup,
  skor = tumpang tindih dot pemain + label nama + label grup lain + jarak;
  label bergeser keluar kerumunan dengan garis penunjuk putus-putus bila
  jauh. Font 12→16px canvas, tinggi pill 20→26.
- Rect label nama diteruskan sebagai rintangan label grup; label nama di
  tepi lapangan kini geser menyamping saat mentok clamp.
- Badge REPLAY canvas dihapus (tinggal badge HTML). Emoji label peristiwa
  dihapus, teks saja.

## Verify
- Screenshot before/after 360px: `before/toast-label-360.png`,
  `after/toast-label-360.png`, `after/live-360.png`,
  `after/landscape-360.png`, `after/fulltime-360.png`.
- Playtest headless: key match portrait→landscape→portrait→fulltime 90',
  skor 1–0, kembali ke hub, 0 error konsol/halaman.
- Tes lama semua lolos: db 79, life, career 21, match, regression 32
  (exit 0 semua). Detector gun-unslop: file >1MB dilewati, 0 hit.
- Aturan tetap utuh: dot biru solid vs merah solid tanpa pola jersey,
  garis kontekstual per grup saja, penjelasan taktik live, Israel tetap
  tidak ada di database.

## Skor: 21/24 → 22/24
Naik karena dua friksi terbesar layar DOT (toast menutup permainan, label
taktik tak terbaca di momen paling penting) beres dengan bukti terukur.
Sisa jujur: label nama masih rapat saat 10+ pemain menumpuk di satu kotak
(landscape), strip toast kosong menyisakan celah 42px di atas lapangan.
