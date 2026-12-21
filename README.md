# Karier Bola — v3 database

Private offline football-career game for Gun. Open `index.html` in a browser; no build step, server, CDN, or external assets are required.

## Included

- `index.html` — playable offline game from baby through professional career, retirement, and legacy.
- Database v3 (25-agent expansion) — 220 countries/football nations, 339 leagues, 4,746 clubs, 40,660 player records (951 real-seed players + 39,709 labelled generated squad fillers), 185 competitions, 119 academy prospects, 219 national teams, national pools, and youth/academy players. AS Monaco is labelled home Monaco (MC) playing in France's Ligue 1; league sizes show catalog coverage honestly; 2026 snapshot players age/regenerate via advanceSnapshot.
- `src/db-v3-catalog.json` + `src/db-v3-extras.json` + `tools/build-db-v3.mjs` — curated real country/league/club catalog, real players/academy/competitions/club metadata/league rules/name pools, and reproducible database build.
- `TACTICS-RESEARCH.md` — tactical movement/positioning research (web + social) and applied DOT model.
- `OVR-RESEARCH.md` — OVR/age-curve/position-weight/league-scaling research and applied design.
- `BLUEPRINT-NOTES.md` — full design/blueprint notes and locked rules.
- `football-v1-preview-1.jpg` … `football-v1-preview-4.jpg` — QA previews.

## Locked rules represented in v1

- Choose birth country and custom name; family, birthplace, body, talent, position, and local club are randomized from country/ancestry profiles.
- Names follow birth country plus father's/mother's origins; diaspora/mixed-family names are plausible rather than random.
- Modern dark stadium UI; no newspaper/beige template and no illustrated people in matches.
- Season play is match-by-match: every match where you are a starter shows the DOT tactical match (settings: all-starter / key only / important moments / full sim, speed, full-screen or inline, portrait/landscape, auto-pause decisions, pause on goal, name labels, auto-continue non-starter summaries). DOT results count in season stats/standings; mid-season save resumes at the exact next match.
- Match players are numbered red/blue tactical dots with visible short names, vertical pitch by default with horizontal toggle, realistic role zones, opponent counter-attacks, coach quick-release instructions, automatic play, and 3-second important decisions.
- Ratings use one global world scale derived from current attributes, age/stage, and league proof. A young Indonesian player is rated like a youth player, not inflated to the league ceiling; the ceiling is only the maximum rating that can be proven at that stage/league.
- Career length is not capped at 38; retirement/legacy depend on position, body, injuries, professionalism, level, and choices.
- UI must not overlap; bottom navigation has safe scroll padding.

## Honest scope

Generated filler players are not real people and are labelled in data and UI. Catalog club stadium/capacity/strength metadata is approximate; exact real squads for every club are not claimed.

## Stats vs strategi (aturan Gun, 2026-12-22)

Stats pemain harus bekerja semaksimal mungkin di lapangan DOT, tapi kemenangan tetap terutama ditentukan strategi.

- **Pace/acceleration**: kecepatan dot + akselerasi nyata (velocity integration). Pace 92 vs 48 = top speed beda >30%, terlihat jelas, tidak teleport. Bawa bola: dribbling menentukan berapa pace yang tersisa. Stamina/endurance: pemain capek melambat, drain tergantung endurance.
- **Duel 1v1**: defending+physical+pace bek vs dribbling+physical+composure pembawa bola (`duelProbability`), dipakai di pressing, carry, dan keputusan dribble user.
- **Passing**: akurasi operan term orde-pertama untuk intersep; vision memengaruhi pilihan target; kontrol penerima (dribbling) ikut menentukan. Lane ditutup defending+mental+reach pace bek.
- **Shooting**: xG + on-target share dari shooting/composure; kiper dari gkReflex/gkHandling/gkPositioning (turunan defending/physical/mental), termasuk penalti.
- **Heading/physical**: duel udara corner — heading+physical penyerang vs marker + GK.
- **Mental/composure**: first touch, tempo lepas bola, keputusan.
- Semua stats dibaca lewat `effectiveAttr` (kelelahan menumpulkan fisik dulu, mental terakhir).

Bukti simulasi massal headless (60 laga/skenario, sisi ditukar untuk menetralkan asimetri merah/biru, 2026-12-22):
- Stats saja (q80 vs q72, formasi+coach sama): 1,72 poin/laga, gol 1,82–1,35.
- Strategi saja (q72 4-2-3-1 possession vs q72 4-3-3 long-ball): 2,18 poin/laga, gol 1,95–0,90.
- Upset (q72 strategi bagus vs q80 strategi buruk): tim rata-rata menang 53,3%, 1,85 poin/laga, gol 2,15–1,20.
Kesimpulan terukur: beda stats wajar berpengaruh nyata, tapi strategi yang tepat menggeser hasil lebih besar dan bisa mengalahkan tim yang lebih kuat.

## Skema bertahan & menyerang (aturan Gun, 2026-12-22)

Bertahan per tim (`defence`): **man** (jaga orang — marker mengikuti
orangnya goal-side ke mana pun, bisa ditarik keluar posisi, stamina marker
terkuras), **zonal** (jaga ruang — blok kompak geser sebagai unit,
serah-terima antar zona), **hybrid** (jaga orang di zona sendiri, lepas di
luar zona). Ketinggian blok/pressing dari identitas pelatih (high press /
mid block / low block + pressing trigger).

Menyerang per tim (`attack`): **possession** (positional play),
**counter** (outlet tinggi, break cepat), **direct** (long ball ke target +
second ball), **wing-play** (overload sayap 3v2, cross/cutback),
**gegenpress** (rebut tinggi, serang sebelum blok reset), **false-nine**
(striker turun antar lini, winger jadi pelari kedalaman). Skema membengkokkan
angka pelatih + target DOT; stats tetap memutuskan duel di dalamnya.
Penjelasan taktik live menyebut skema serang + bertahan kedua tim.
Riset: `TACTICS-RESEARCH.md`.

Matriks simulasi massal (kualitas+formasi+coach dasar sama, sisi ditukar,
8–12 laga/sel, 2026-12-22; poin/laga tim penyerang):
- Possession dibunuh man marking (0,25; xGF 1,18) tapi membongkar hybrid
  (1,50; xGF 2,64).
- False nine menghukum man/zonal/hybrid (0,75 / 2,38 / 2,38) — striker
  turun menarik marker, pelari kedalaman menyerang ruangnya.
- Direct konsisten (1,63 / 2,13 / 1,75), wing play menghukum man (1,92)
  tapi tumpul lawan hybrid (0,92), counter menang lawan zonal (2,00)
  kalah lawan hybrid (0,63), gegenpress berisiko (0,13 lawan man,
  1,38 lawan hybrid, kebobolan tinggi karena garis tinggi).
Tidak ada kombinasi yang selalu menang; tiap skema punya counter-nya.
