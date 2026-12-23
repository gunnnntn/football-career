/* FCLife — life stages, choice events, NPC memory/dialogue, naming, rating
   display, retirement projection for Football Career.
   Plain JS, no dependencies, offline. Browser: window.FCLife.
   Node/tests: module.exports guard at the bottom.
   Text placeholders in events: {name} {city} {club} {friend} {rival}
   {coach} {partner} {father} {mother} — fill with renderText(). */
(function (root) {
  'use strict';

  /* ---------- small utils ---------- */
  function mulberry32(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function pick(rng, arr) { return arr[Math.floor((rng || Math.random)() * arr.length) % arr.length]; }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

  var STAT_KEYS = ['teknik', 'kecepatan', 'fisik', 'mental', 'fokus', 'kesehatan',
    'sekolah', 'hubungan', 'keluarga', 'kepercayaan', 'reputasi', 'uang'];

  /* ---------- life stages: gradual unlocks, nothing all at once ----------
     paceMinutes = share of the ~6h marathon career (blueprint pacing). */
  var STAGES = [
    { id: 'baby',    label: 'Bayi',          age: [0, 2],   paceMinutes: 10,
      unlocks: ['cerita', 'keluarga'],
      objective: 'Kenali dunia dan bola pertamamu.',
      nextMilestone: 'Bisa jalan, lalu lari mengejar bola.' },
    { id: 'toddler', label: 'Balita',        age: [3, 5],   paceMinutes: 15,
      unlocks: ['main-bebas', 'keepsake'],
      objective: 'Main sebebasnya; kaki dan keberanian tumbuh.',
      nextMilestone: 'Masuk sekolah dasar.' },
    { id: 'primary', label: 'Sekolah Dasar', age: [6, 11],  paceMinutes: 25,
      unlocks: ['sekolah', 'tim-sekolah', 'teman', 'rival', 'statistik-dasar'],
      objective: 'Seimbangkan sekolah dan bola; bakat mulai terlihat.',
      nextMilestone: 'SMP dan seleksi akademi pertama.' },
    { id: 'junior',  label: 'SMP',           age: [12, 14], paceMinutes: 35,
      unlocks: ['scout', 'trial', 'posisi', 'media-sosial'],
      objective: 'Hadapi scout, trial, dan pertumbuhan badan yang tak rata.',
      nextMilestone: 'SMA / akademi serius.' },
    { id: 'senior',  label: 'SMA',           age: [15, 17], paceMinutes: 40,
      unlocks: ['akademi', 'agen', 'pasangan', 'kontrak-muda', 'timnas-muda'],
      objective: 'Buktikan diri di akademi tanpa mengorbankan masa depan.',
      nextMilestone: 'Kontrak profesional pertama.' },
    { id: 'academy', label: 'Akademi',       age: [16, 19], paceMinutes: 40,
      unlocks: ['latihan-pro', 'pinjaman', 'rumor-transfer', 'sponsor-kecil'],
      objective: 'Naik dari akademi ke tim utama — atau cari jalan memutar.',
      nextMilestone: 'Debut senior.' },
    { id: 'debut',   label: 'Debut',         age: [17, 21], paceMinutes: 30,
      unlocks: ['pertandingan-senior', 'wawancara', 'hierarki-tim'],
      objective: 'Bertahan di menit-menit pertama sepak bola senior.',
      nextMilestone: 'Jadi pemain reguler.' },
    { id: 'pro',     label: 'Profesional',   age: [20, 27], paceMinutes: 90,
      unlocks: ['transfer', 'kontrak-penuh', 'keluarga-sendiri', 'investasi', 'timnas'],
      objective: 'Bangun karier, uang, dan keluarga dengan kepala dingin.',
      nextMilestone: 'Puncak karier dan trofi.' },
    { id: 'peak',    label: 'Puncak',        age: [26, 32], paceMinutes: 60,
      unlocks: ['kapten', 'penghargaan', 'rekor', 'amal'],
      objective: 'Menangkan yang besar; jaga badan dan nama baik.',
      nextMilestone: 'Transisi jadi pemain senior.' },
    { id: 'veteran', label: 'Veteran',       age: [31, 45], paceMinutes: 30,
      unlocks: ['mentor', 'lisensi-pelatih', 'perpisahan'],
      objective: 'Pimpin yang muda, atur menit main, siapkan hidup berikutnya.',
      nextMilestone: 'Pertandingan perpisahan.' },
    { id: 'retired', label: 'Pensiun',       age: [32, 99], paceMinutes: 15,
      unlocks: ['legacy', 'pundit', 'pelatih', 'akademi-sendiri'],
      objective: 'Warisanmu hidup lebih lama dari karier bermainmu.',
      nextMilestone: 'Anak/generasi berikutnya memulai.' }
  ];
  var STAGE_INDEX = {};
  STAGES.forEach(function (s, i) { STAGE_INDEX[s.id] = i; });

  function stageById(id) { return STAGES[STAGE_INDEX[id]] || null; }
  function stageForAge(age) {
    if (age >= 32) return stageById('veteran'); // retired is a state, not an age
    for (var i = STAGES.length - 2; i >= 0; i--) {
      if (age >= STAGES[i].age[0]) return STAGES[i];
    }
    return STAGES[0];
  }
  function unlocksForStage(stageId) {
    var upto = STAGE_INDEX[stageId], out = [];
    if (upto == null) return out;
    for (var i = 0; i <= upto; i++) out = out.concat(STAGES[i].unlocks);
    return out;
  }
  function isUnlocked(stageId, feature) {
    return unlocksForStage(stageId).indexOf(feature) !== -1;
  }
  /* Age/stage stat caps on ONE global scale (88+ = world class).
     Performance stats (teknik/kecepatan/fisik/mental/fokus/kepercayaan/
     reputasi) cannot be maxed as a child: a baby choice is not senior
     proof. Speed is allowed highest young (it peaks ~20-24); strength
     and mental/tactical understanding mature later (mid/late 20s, mental
     sustaining into the early 30s). Social/health/school stats may run
     higher earlier -- they do not feed OVR directly. Caps are ceilings
     for GAINS: a legacy save above cap is not pulled down, it just
     cannot grow further until the stage catches up. */
  var PERF_KEYS = ['teknik','kecepatan','fisik','mental','fokus','kepercayaan','reputasi'];
  var STAT_STAGE_CAPS = {
    baby:    { teknik:30, kecepatan:36, fisik:30, mental:36, fokus:32, kepercayaan:28, reputasi:10, kesehatan:85, sekolah:30, hubungan:80, keluarga:90 },
    toddler: { teknik:38, kecepatan:44, fisik:38, mental:42, fokus:38, kepercayaan:34, reputasi:14, kesehatan:88, sekolah:40, hubungan:84, keluarga:92 },
    primary: { teknik:44, kecepatan:52, fisik:44, mental:46, fokus:44, kepercayaan:40, reputasi:24, kesehatan:92, sekolah:80, hubungan:88, keluarga:94 },
    junior:  { teknik:53, kecepatan:62, fisik:53, mental:54, fokus:52, kepercayaan:48, reputasi:34, kesehatan:94, sekolah:88, hubungan:90, keluarga:95 },
    senior:  { teknik:59, kecepatan:68, fisik:59, mental:60, fokus:58, kepercayaan:54, reputasi:42, kesehatan:96, sekolah:94, hubungan:92, keluarga:96 },
    academy: { teknik:63, kecepatan:72, fisik:63, mental:64, fokus:62, kepercayaan:58, reputasi:48, kesehatan:97, sekolah:96, hubungan:94, keluarga:97 },
    debut:   { teknik:68, kecepatan:76, fisik:67, mental:68, fokus:67, kepercayaan:63, reputasi:56, kesehatan:98, sekolah:97, hubungan:95, keluarga:98 },
    pro:     { teknik:84, kecepatan:88, fisik:84, mental:84, fokus:84, kepercayaan:82, reputasi:84, kesehatan:99, sekolah:98, hubungan:97, keluarga:99 },
    peak:    { teknik:93, kecepatan:92, fisik:91, mental:93, fokus:92, kepercayaan:92, reputasi:96, kesehatan:99, sekolah:99, hubungan:98, keluarga:99 },
    veteran: { teknik:90, kecepatan:84, fisik:86, mental:94, fokus:92, kepercayaan:92, reputasi:97, kesehatan:96, sekolah:99, hubungan:98, keluarga:99 },
    retired: { teknik:84, kecepatan:72, fisik:78, mental:94, fokus:90, kepercayaan:90, reputasi:98, kesehatan:94, sekolah:99, hubungan:99, keluarga:100 }
  };
  function statCapFor(stageId, key) {
    if (key === 'uang') return 9999;
    var caps = STAT_STAGE_CAPS[stageId] || STAT_STAGE_CAPS.pro;
    return caps[key] != null ? caps[key] : 100;
  }
  /* Diminishing returns: full value far from the cap, fading to zero at
     it. This is the anti-inflation core -- grinding the same choice
     cannot push a debutant to 99. */
  function diminishingFactor(current, cap) {
    var headroom = cap - current;
    if (headroom <= 0) return 0;
    return Math.pow(clamp(headroom / 16, 0, 1), 0.7);
  }
  /* One childhood event represents months-to-years of development, so
     authored fx (+3..+5) is scaled up pre-debut; the stage cap +
     diminishing returns still bind, so exhaustive grinding stops at
     the debut ceiling instead of 99. Adult events are single-season
     moments: no multiplier. */
  var STAGE_GROWTH = { baby:1.7, toddler:1.8, primary:2.1, junior:2.0,
    senior:1.7, academy:1.5, debut:1.25, pro:1, peak:0.85, veteran:0.6, retired:0.5 };
  function stageForState(state, age) {
    if (state && (state.retired || state.status === 'retired')) return stageById('retired');
    return stageForAge(age != null ? age : (state && state.age));
  }
  /* School-system labels are culture-specific; SMP/SMA is Indonesian. */
  var STAGE_LABELS_INTL = {
    baby:'Baby', toddler:'Toddler', primary:'Primary School', junior:'Junior High',
    senior:'High School', academy:'Academy', debut:'Senior Debut', pro:'Professional',
    peak:'Peak Years', veteran:'Veteran', retired:'Retired'
  };
  function stageLabel(stageId, country) {
    var st = stageById(stageId);
    if (!st) return stageId;
    if (!country || /indonesia/i.test(country)) return st.label;
    return STAGE_LABELS_INTL[stageId] || st.label;
  }

  /* ---------- choice events (>=80) ----------
     ev(id, stage, category, title, text, npcRole|null,
        [[label, fx, flag?, reply?], ...], opts?)
     opts: { truth:0-100 (rumour), requires:'flag', excludes:'flag' }
     Every choice MUST carry a non-empty fx object (enforced by tests). */
  function ev(id, stage, category, title, text, npc, choices, opts) {
    var e = {
      id: id, stage: stage, category: category, title: title, text: text,
      npc: npc || null,
      choices: choices.map(function (c, i) {
        return { id: id + '-' + (i + 1), label: c[0], fx: c[1] || {},
                 flag: c[2] || null, reply: c[3] || null };
      })
    };
    if (opts) { for (var k in opts) e[k] = opts[k]; }
    return e;
  }

  var EVENTS = [
  /* ===== BABY (5) ===== */
  ev('baby-first-kick','baby','keluarga','Tendangan Pertama',
    'Di lantai ruang tamu di {city}, bola kain kecil menggelinding ke kakimu. Kamu menendangnya — dan tertawa paling keras.',
    'ibu',[
    ['Tendang lagi, lagi, lagi',{teknik:3,mental:2},'sukaBola','“Baru bisa duduk udah nendang-nendang aja kerjaannya.”'],
    ['Pegang bolanya erat-erat',{fokus:2,keluarga:2},'bolaKesayangan','“Itu bola jangan sampai hilang ya, Nak.”'],
    ['Merangkak mengejar bola ke mana pun',{kecepatan:3,fisik:2},null,'“Aduh, itu anak ngejar bola kayak ngejar utang.”']]),
  ev('baby-parents-shift','baby','pengorbanan-ortu','Lembur Ayah',
    '{father} mengambil giliran malam ekstra minggu ini. Uangnya untuk susu, popok, dan tabungan kecil atas namamu.',
    'ayah',[
    ['Tidur nyenyak, biar Ayah tenang kerja',{kesehatan:3,keluarga:3},'ayahLembur','“Tidur yang nyenyak. Ayah yang mikirin sisanya.”'],
    ['Rewel semalaman, minta digendong',{keluarga:2,kesehatan:-1},null,'“Iya iya, sini. Ayah belum tidur juga ini.”']]),
  ev('baby-first-steps','baby','tumbuh','Langkah Pertama ke Bola',
    'Langkah pertamamu bukan ke pelukan — tapi ke bola plastik di pojok ruangan. Semua orang di rumah berteriak.',
    'ibu',[
    ['Jalan terus sampai dapat bolanya',{fisik:3,mental:3},'langkahKeBola','“Ya ampun, jalannya ke bola, bukan ke Ibu!”'],
    ['Jatuh, nangis, lalu coba lagi',{mental:4,fisik:1},'pantangMenyerah','“Jatuh itu biasa. Bangunnya itu yang penting.”']]),
  ev('baby-health-check','baby','kesehatan','Timbang Badan',
    'Di posyandu, petugas bilang pertumbuhanmu bagus. {mother} mencatat angkanya di buku kecil dengan bangga.',
    'ibu',[
    ['Makan lahap apa pun yang disuapkan',{fisik:3,kesehatan:3},'nafsuMakanBagus','“Pinter makannya. Badannya jadi kuat nanti.”'],
    ['Pilih-pilih, hanya mau yang manis',{kesehatan:1,mental:1},null,'“Yang manis-manis terus, kayak bapaknya.”']]),
  ev('baby-tv-match','baby','bola','Suara Stadion dari TV',
    'Tetangga menyalakan TV keras-keras: pertandingan besar. Sorak penonton membuatmu berhenti menangis dan menatap layar.',
    'ayah',[
    ['Tatap layar sampai tertidur',{fokus:3,mental:1},'dengarStadion','“Denger sorakan langsung diem. Anak bola ini.”'],
    ['Ikut berteriak setiap penonton bersorak',{mental:2,hubungan:2},null,'“Suara kamu ngalahin komentator, Nak.”']]),

  /* ===== TODDLER (6) ===== */
  ev('toddler-plastic-ball','toddler','bola','Bola Plastik Warung',
    'Bola plastik bergaris dari warung jadi harta karunmu. Di gang sempit {city}, tembok adalah gawang dan lawanmu.',
    null,[
    ['Tendang ke tembok seratus kali',{teknik:4,fokus:2},'latihanTembok',null],
    ['Ajak anak gang main bareng',{hubungan:4,teknik:2},'mainBareng',null],
    ['Simpan bolanya, takut pecah',{fokus:2,mental:-1},null,null]]),
  ev('toddler-barefoot','toddler','tumbuh','Nyeker di Lapangan Tanah',
    'Anak-anak besar main di lapangan tanah. Kamu ikut nyeker; kerikil kecil menusuk telapak kaki.',
    'teman',[
    ['Terus main, kaki lama-lama kebal',{fisik:3,mental:3,kecepatan:2},'kakiKebal','“Wih, kecil-kecil berani nyeker di sini.”'],
    ['Minta pulang ambil sandal',{kesehatan:2,teknik:1},null,'“Sandal dulu sana, nanti balik lagi ya.”']]),
  ev('toddler-first-boots','toddler','pengorbanan-ortu','Sepatu Kecil dari Pasar',
    '{mother} pulang membawa sepatu bola anak bekas yang masih bagus. Dia bilang itu dari sisa uang belanja yang dia kumpulkan diam-diam.',
    'ibu',[
    ['Pakai terus, bahkan di dalam rumah',{teknik:3,keluarga:3},'sepatuPertama','“Dipakai tidur juga? Ya ampun, Nak.”'],
    ['Jaga baik-baik, lap setiap habis main',{fokus:3,keluarga:2},'jagaBarang','“Pinter, barang dijaga. Nanti awet.”']]),
  ev('toddler-older-kids','toddler','bola','Ikut Anak Besar',
    'Anak-anak yang jauh lebih besar membiarkanmu ikut, asal jadi penjaga gawang dadakan dari sandal.',
    'rival',[
    ['Berani hadapi tendangan mereka',{mental:4,fisik:2,kecepatan:2},'beraniBola','“Kecil gitu berani nahan tendanganku. Oke juga.”'],
    ['Minta main di depan saja',{teknik:3,hubungan:1},null,'“Maunya di depan terus. Dasar penyerang.”']]),
  ev('toddler-fall','toddler','kesehatan','Jatuh Pertama yang Sakit',
    'Kamu tersandung dan lututmu lecet berdarah sedikit. Tangismu kencang, tapi bola masih di dekat kakimu.',
    'ibu',[
    ['Bangun dan lanjut main setelah diobati',{mental:4,kesehatan:1},'bangkitLagi','“Sakitnya sebentar, beraninya lama. Bagus.”'],
    ['Minta digendong pulang',{keluarga:3,mental:-1},null,'“Sini Ibu gendong. Besok main lagi ya.”']]),
  ev('toddler-father-play','toddler','keluarga','Ayah Jadi Kiper',
    'Sepulang kerja, {father} jongkok di depan pintu jadi kiper. Badannya pegal, tapi dia tidak pernah menolak.',
    'ayah',[
    ['Tendang sekeras-kerasnya',{teknik:3,fisik:2},null,'“Waduh, tendangannya makin keras aja.”'],
    ['Coba tipu Ayah dengan gerakan palsu',{teknik:4,fokus:2},'sukaMengecoh','“Kena tipu Ayah. Siapa yang ngajarin itu?”']]),

  /* ===== PRIMARY (9) ===== */
  ev('primary-teacher','primary','sekolah','Guru dan Bola di Bawah Meja',
    'Bu Guru menemukan bola kecil di bawah mejamu. Kelas menahan tawa; kamu menahan napas.',
    null,[
    ['Minta maaf dan janji fokus di kelas',{sekolah:4,mental:2},'disiplinSekolah',null],
    ['Bilang itu untuk latihan istirahat',{hubungan:2,sekolah:-1},null,null],
    ['Diam saja, muka merah',{mental:1,sekolah:1},null,null]]),
  ev('primary-exam-vs-match','primary','sekolah','Ujian atau Final Antar-Kelas',
    'Final antar-kelas bentrok dengan belajar untuk ujian besok. {friend} sudah menyiapkan spanduk kecil.',
    'teman',[
    ['Belajar dulu, main dengan kepala tenang',{sekolah:5,mental:3},'seimbang','“Kamu belajar dulu aja, aku jagain posisi kamu.”'],
    ['Main habis-habisan, belajar kebut semalam',{teknik:3,sekolah:-2,kesehatan:-1},null,'“Gila kamu. Tapi finalnya seru sih.”'],
    ['Minta izin guru untuk jadwal ulang',{sekolah:3,hubungan:2},null,'“Berani ngomong ke guru. Salut.”']]),
  ev('primary-keepsake-boots','primary','keepsake','Sepatu yang Kekecilan',
    'Sepatu bola pertamamu sudah kekecilan dan jebol di ujung. {mother} mau membuangnya.',
    'ibu',[
    ['Simpan di kotak kenangan',{keluarga:3,mental:2},'simpanSepatu','“Disimpan ya. Itu sepatu perjuangan kita.”'],
    ['Berikan ke anak tetangga yang butuh',{hubungan:4,keluarga:1},'berbagi','“Baik banget anak Ibu. Rezeki nggak akan tertukar.”']]),
  ev('primary-village-cup','primary','bola','Turnamen Antar-Gang',
    'Turnamen antar-gang hadiahnya es teh dan gengsi. {rival} dari gang sebelah menatapmu seperti final dunia.',
    'rival',[
    ['Main untuk tim, umpan ke yang kosong',{teknik:3,hubungan:3,kecepatan:2},'mainTim','“Kamu ngumpan? Aku kira bakal nendang sendiri.”'],
    ['Coba solo melewati semua orang',{teknik:4,mental:1,hubungan:-1},null,'“Sok jago. Tapi… memang jago sih.”']]),
  ev('primary-friend-rival','primary','npc','Teman dan Saingan',
    '{friend} selalu mengumpan padamu; {rival} selalu ingin membuktikan dia lebih baik. Keduanya membuatmu berkembang.',
    'teman',[
    ['Latihan tambahan bareng {friend}',{teknik:4,hubungan:3,kecepatan:2,fisik:2},'latihanBareng','“Gas. Sampai magrib juga ayo.”'],
    ['Tantang {rival} adu penalti tiap sore',{teknik:3,mental:3},'aduPenalti','“Jangan nangis kalau kalah terus ya.”']]),
  ev('primary-scout-school','primary','scout','Orang Asing di Pinggir Lapangan',
    'Seorang pria membawa buku catatan menonton pertandingan sekolahmu dari awal sampai akhir. Dia mencatat sesuatu setiap kamu menyentuh bola.',
    null,[
    ['Main seperti biasa, jangan grogi',{mental:4,teknik:2},'dilihatScout',null],
    ['Pamer skill berlebihan',{teknik:2,mental:-2},null,null],
    ['Tanya siapa dia setelah pertandingan',{hubungan:3,mental:2},'beraniTanya',null]]),
  ev('primary-parents-transport','primary','pengorbanan-ortu','Ongkos ke Lapangan Jauh',
    'Latihan tim kecamatan jauh dari rumah. {father} menawarkan mengantar naik motor sebelum berangkat kerja, padahal tidurnya kurang.',
    'ayah',[
    ['Terima, dan berjanji tidak menyia-nyiakan',{keluarga:4,mental:3},'janjiKeAyah','“Ayah antar. Kamu yang berjuang di lapangan.”'],
    ['Naik angkot sendiri biar Ayah istirahat',{mental:3,keluarga:2,uang:-1},'mandiri','“Udah berani sendiri. Ayah bangga, tapi hati-hati.”']]),
  ev('primary-height-teasing','primary','mental','Diejek Paling Kecil',
    'Di tim, kamu yang paling kecil. Beberapa anak mengejek; pertumbuhan memang belum berpihak padamu.',
    'rival',[
    ['Jawab dengan kecepatan dan kelincahan',{kecepatan:4,mental:3},'kecilLincah','“Oke oke, kecil-kecil susah ditangkap.”'],
    ['Diam dan latihan lebih keras diam-diam',{teknik:3,mental:2,fokus:2},'kerjaDiam',null],
    ['Balas mengejek lebih pedas',{hubungan:-3,mental:1},null,'“Mulutmu juga nggak kalah kecil-kecil cabe.”']]),
  ev('primary-growth-spurt','primary','tumbuh','Badan Berubah, Kaki Kaku',
    'Tiba-tiba badanmu memanjang beberapa sentimeter. Sentuhan pertamamu jadi kaku, seperti kaki orang lain.',
    'pelatih',[
    ['Latihan koordinasi pelan-pelan',{teknik:3,fisik:3},'adaptasiTumbuh','“Sabar. Badan baru, perlu kenalan lagi sama bola.”'],
    ['Paksa main seperti dulu',{teknik:-1,kesehatan:-2,mental:1},null,'“Jangan dipaksa. Cedera itu mahal.”']]),

  /* ===== JUNIOR (10) ===== */
  ev('junior-trial-invite','junior','trial','Undangan Seleksi',
    'Surat undangan seleksi akademi {club} sampai ke sekolah. {mother} membacanya tiga kali.',
    'ibu',[
    ['Siapkan diri seminggu penuh',{teknik:3,fokus:3,kesehatan:1,kecepatan:2,fisik:2},'siapTrial','“Ibu doakan. Kamu yang usaha di lapangan.”'],
    ['Santai saja, bakat yang bicara',{mental:2,fokus:-2},null,'“Santai boleh, meremehkan jangan.”']]),
  ev('junior-scout-reject','junior','scout','Ditolak, Disuruh Kembali',
    'Scout bilang: “Belum sekarang. Perbaiki kaki lemahmu, kembali tahun depan.” Kata-katanya menempel di kepala.',
    'pelatih',[
    ['Latihan kaki lemah tiap hari',{teknik:5,mental:3},'kakiLemah','“Penolakan itu bahan bakar kalau kamu mau.”'],
    ['Cari akademi yang lebih kecil dulu',{mental:2,hubungan:2},'jalanMemutar','“Jalan memutar tetap jalan. Gas.”'],
    ['Menyalahkan scout dan berhenti sebulan',{mental:-3,teknik:-2},null,'“Berhenti sebulan itu keputusanmu. Pikirkan lagi.”']]),
  ev('junior-scholarship-school','junior','sekolah','Beasiswa vs Nilai Rapor',
    'Akademi menawarkan beasiswa, tapi sekolah memperingatkan nilaimu turun. Dua-duanya penting, kata {father}.',
    'ayah',[
    ['Buat jadwal ketat: belajar lalu latihan',{sekolah:4,fokus:3,teknik:2},'jadwalKetat','“Nah. Bola jalan, sekolah jalan. Ayah tenang.”'],
    ['Fokus bola, sekolah seperlunya',{teknik:4,sekolah:-4},null,'“Ayah nggak melarang. Tapi pikir masa depanmu.”']]),
  ev('junior-rival-position','junior','npc','Posisi yang Sama',
    '{rival} masuk akademi yang sama dan mengincar posisimu. Di latihan, setiap duel terasa personal.',
    'rival',[
    ['Bersaing sehat, belajar dari dia',{teknik:3,mental:3,hubungan:1},'sainganSehat','“Jangan kira aku bakal ngalah, ya.”'],
    ['Main kotor saat duel dengannya',{hubungan:-4,kepercayaan:-2,fisik:2},null,'“Mainmu kotor. Pelatih juga lihat itu.”']]),
  ev('junior-strict-coach','junior','pelatih','Pelatih yang Tidak Pernah Memuji',
    '{coach} hanya bicara saat kamu salah. Pemain lain bilang itu tandanya dia peduli. Kamu belum yakin.',
    'pelatih',[
    ['Dengarkan, catat, perbaiki',{kepercayaan:4,teknik:3},'dengarPelatih','“Bagus. Sekali dengar langsung berubah.”'],
    ['Minta pindah kelompok latihan',{kepercayaan:-3,mental:1},null,'“Lari dari kritik? Di senior lebih keras.”']]),
  ev('junior-ankle','junior','cedera','Engkel Bengkak',
    'Engkelmu terkilir seminggu sebelum seleksi tahap akhir. Dokter bilang istirahat; hatimu bilang jangan.',
    null,[
    ['Istirahat dan rehabilitasi benar',{kesehatan:5,mental:2},'rehabBenar',null],
    ['Paksa main dengan perban ketat',{kesehatan:-5,mental:2,teknik:-1},'paksaCedera',null]]),
  ev('junior-parents-sell','junior','pengorbanan-ortu','Motor Ayah Dijual',
    'Untuk biaya asrama akademi, {father} menjual motornya diam-diam dan mulai naik angkot ke tempat kerja.',
    'ayah',[
    ['Berjanji dalam hati untuk membalasnya',{keluarga:5,mental:4},'utangBudi','“Jangan pikirkan motornya. Pikirkan belajarmu.”'],
    ['Minta berhenti akademi biar tidak membebani',{keluarga:2,mental:-2},null,'“Berhenti bukan cara membalas. Berjuang itu caranya.”']]),
  ev('junior-crush','junior','hubungan','Pesan Pertama',
    'Seseorang di sekolah mengirim pesan: “Tadi mainnya bagus.” Jantungmu berdegup lebih kencang dari saat penalti.',
    null,[
    ['Balas sopan, tetap fokus latihan',{hubungan:3,fokus:2},'sopanFokus',null],
    ['Begadang chatting sampai larut',{hubungan:3,kesehatan:-3,fokus:-2},null,null]]),
  ev('junior-viral-clip','junior','media','Klip 12 Detik',
    'Klip golmu menyebar di grup chat sekolah. Komentar pujian datang, juga komentar yang meremehkan.',
    'teman',[
    ['Baca yang baik, abaikan yang jahat',{reputasi:3,mental:3},'tahanMedia','“Klipmu viral, bro. Tetap membumi ya.”'],
    ['Balas setiap komentar negatif',{reputasi:-2,mental:-2,fokus:-2},null,'“Udah, jangan diladeni. Capek sendiri.”']]),
  ev('junior-homesick','junior','mental','Rindu Rumah di Asrama',
    'Malam pertama di asrama akademi, kamu menangis diam-diam. Makanan rumah terbayang terus.',
    'teman',[
    ['Telepon rumah, lalu tidur',{keluarga:3,mental:2},'teleponRumah','“Sama, aku juga kangen. Tapi kita di sini buat mimpi.”'],
    ['Latihan ekstra sampai lelah',{teknik:3,kesehatan:-1,mental:1},null,'“Latihan terus. Badanmu bukan robot, woy.”']]),

  /* ===== SENIOR / SMA (10) ===== */
  ev('senior-academy-release','senior','akademi','Dilepas Akademi Besar',
    'Akademi besar melepasmu: “Fisikmu belum cukup.” Dunia terasa runtuh di ruang pertemuan kecil itu.',
    'pelatih',[
    ['Minta rekomendasi ke klub lebih kecil',{mental:4,hubungan:3},'comebackMulai','“Kamu belum selesai. Buktikan di tempat lain.”'],
    ['Berhenti semusim untuk sekolah penuh',{sekolah:5,teknik:-3},'jedaSekolah','“Pintu bola nggak selalu tertutup. Tapi jangan lama-lama.”'],
    ['Marah dan bakar jembatan',{reputasi:-3,mental:-2},null,'“Emosi sesaat bisa menutup pintu selamanya.”']]),
  ev('senior-comeback','senior','akademi','Bangkit di Klub Kecil',
    'Di klub kecil, lapangan becek dan penonton sedikit — tapi kamu main tiap minggu dan berkembang pesat.',
    'teman',[
    ['Nikmati menit bermain, bangun lagi',{teknik:4,mental:4,kepercayaan:3},'bangkit','“Di sini kamu hidup lagi. Kelihatan banget.”'],
    ['Terus membandingkan dengan akademi lama',{mental:-3,fokus:-2},null,'“Udah, yang lalu biar lalu. Fokus sini.”']]),
  ev('senior-contract-fail','senior','kontrak','Kontrak Gagal di Meja Negosiasi',
    'Kontrak muda batal karena klausul kecil yang tidak disepakati. Agenmu bilang sabar; orang tuamu cemas.',
    'ayah',[
    ['Sabar, main bagus, tawaran lain datang',{mental:3,kepercayaan:2},'sabarKontrak','“Rezeki nggak lari. Yang penting kamu sehat.”'],
    ['Terima tawaran apa adanya di tempat lain',{uang:2,mental:-1},null,'“Pikir matang-matang sebelum tanda tangan.”']]),
  ev('senior-meet-partner','senior','hubungan','Bertemu Seseorang',
    'Di acara sekolah, kamu berkenalan dengan {partner}. Obrolannya nyambung — bukan cuma soal bola.',
    'pasangan',[
    ['Kenalan pelan-pelan, jujur soal jadwal latihan',{hubungan:4,fokus:2},'kenalPasangan','“Aku ngerti jadwalmu. Asal jangan hilang kabar.”'],
    ['Sembunyikan jadwal padatmu',{hubungan:2,fokus:-2},null,'“Kamu sibuk banget ya? Jujur aja dari awal.”']]),
  ev('senior-first-wage','senior','uang','Uang Saku Pertama yang Serius',
    'Tunjangan akademi pertamamu cair. Jumlahnya kecil, tapi ini uang hasil keringatmu sendiri.',
    'ibu',[
    ['Kirim sebagian ke rumah',{keluarga:5,uang:-1,mental:3},'kirimRumah','“Uangmu simpan juga buat kamu, Nak.”'],
    ['Beli sepatu dan perlengkapan terbaik',{teknik:3,uang:-2},null,'“Sepatunya bagus. Dipakai yang benar ya.”'],
    ['Traktir teman-teman asrama',{hubungan:4,uang:-2},null,'“Anak Ibu royal. Jangan lupa nabung.”']]),
  ev('senior-first-interview','senior','media','Wawancara Pertama',
    'Media lokal mewawancaraimu. Pertanyaannya sederhana, tapi tanganmu berkeringat memegang mikrofon.',
    null,[
    ['Jawab jujur dan rendah hati',{reputasi:4,mental:2},'rendahHati',null],
    ['Sesumbar akan jadi bintang dunia',{reputasi:2,mental:-1},'sesumbar',null]]),
  ev('senior-burnout','senior','mental','Lelah yang Bukan di Kaki',
    'Latihan, sekolah, ekspektasi. Suatu pagi kamu menatap sepatu dan tidak ingin memakainya.',
    'pasangan',[
    ['Cerita ke orang terdekat dan istirahat',{kesehatan:4,mental:4,hubungan:2},'beraniCerita','“Makasih udah cerita. Kamu nggak harus kuat terus.”'],
    ['Pendam dan paksa terus',{mental:-4,kesehatan:-2},null,'“Kamu kelihatan capek banget. Serius, cerita aja.”']]),
  ev('senior-loan-offer','senior','karier','Tawaran Pinjaman',
    'Klub divisi bawah menawarkan pinjaman semusim: menit bermain nyata, jauh dari rumah.',
    'pelatih',[
    ['Ambil, menit bermain adalah guru terbaik',{teknik:4,fisik:3,mental:2,kecepatan:2},'ambilPinjaman','“Di sana kamu belajar sepak bola orang dewasa.”'],
    ['Bertahan dan rebut tempat di sini',{kepercayaan:2,mental:2},null,'“Berani juga. Tapi menit main jangan sampai nol.”']]),
  ev('senior-rumour-low','senior','rumor','Rumor yang Hampir Pasti Bohong',
    'Akun gosip bola bilang klub raksasa mengincarmu. Tidak ada yang menghubungimu. Teman-teman sudah heboh duluan.',
    'teman',[
    ['Diam dan fokus latihan',{fokus:4,mental:2},'abaikanRumor','“Rumor doang itu. Biarin aja.”'],
    ['Ikut heboh di media sosial',{reputasi:1,fokus:-3},null,'“Woy, jangan ikut-ikutan. Nanti malu sendiri.”']],{truth:10}),
  ev('senior-national-youth','senior','timnas','Panggilan Timnas Muda / Dua Negara',
    'Federasi memanggilmu untuk seleksi usia muda. Kalau kamu punya darah dua negara, pilihan ini terasa lebih berat.',
    'ayah',[
    ['Terima dengan bangga, belajar dari senior',{reputasi:4,teknik:3,mental:2},'timnasMuda','“Bawa nama keluarga dan negara baik-baik.”'],
    ['Tunda keputusan, fokus klub dulu',{fokus:3,mental:1},null,'“Keputusan besar memang jangan buru-buru.”']]),

  /* ===== ACADEMY (10) ===== */
  ev('academy-position-change','academy','karier','Pindah Posisi',
    '{coach} ingin memindahkan posisimu. Posisi baru terasa asing, tapi dia melihat sesuatu yang belum kamu lihat.',
    'pelatih',[
    ['Percaya proses, pelajari posisi baru',{teknik:4,kepercayaan:4},'pindahPosisi','“Percaya saya. Di posisi ini kamu bisa meledak.”'],
    ['Bersikeras di posisi lama',{kepercayaan:-3,teknik:1},null,'“Keras kepala itu bagus di duel, bukan di ruang taktik.”']]),
  ev('academy-setpiece','academy','hierarki','Siapa Ambil Penalti?',
    'Penalti di laga akademi. Eksekutor utama ragu-ragu; kamu yang paling tenang di latihan minggu ini.',
    'rival',[
    ['Maju ambil tanggung jawab',{mental:4,kepercayaan:3},'ambilPenalti','“Berani juga kamu. Oke, kali ini kamu.”'],
    ['Serahkan ke senior',{hubungan:2,mental:1},null,'“Nggak apa-apa. Giliranmu akan datang.”']]),
  ev('academy-release-warning','academy','akademi','Peringatan Terakhir',
    'Evaluasi tengah musim: namamu di zona merah. Tiga bulan untuk membuktikan diri.',
    'pelatih',[
    ['Latihan ekstra + jaga tidur dan makan',{teknik:4,kesehatan:3,fokus:3,kecepatan:2,fisik:2},'lolosEvaluasi','“Ini baru respon pemain profesional.”'],
    ['Cari klub cadangan diam-diam',{mental:1,fokus:-2},null,'“Fokusmu pecah. Itu kelihatan di lapangan.”']]),
  ev('academy-comeback-release','academy','akademi','Jalan Pulang yang Panjang',
    'Setelah dilepas, klub kecil memberimu panggung. Scout klub lamamu mulai datang menonton lagi.',
    'teman',[
    ['Main tanpa dendam, hanya bukti',{mental:4,teknik:3,reputasi:2},'buktiTanpaDendam','“Mainmu tenang banget sekarang. Beda.”'],
    ['Main dengan api dendam tiap laga',{mental:1,kesehatan:-1,teknik:2},null,'“Dendam itu bahan bakar kotor. Hati-hati.”']],{requires:'comebackMulai'}),
  ev('academy-injury-scare','academy','cedera','Bunyi di Lutut',
    'Lututmu berbunyi saat berputar. Hasil pindai menunggu dua hari yang terasa dua tahun.',
    'pasangan',[
    ['Jalani rehabilitasi disiplin penuh',{kesehatan:5,mental:3},'rehabLutut','“Aku temenin rehabnya. Pelan-pelan aja.”'],
    ['Sembunyikan nyeri dari tim medis',{kesehatan:-6,kepercayaan:-2},null,'“Jangan bohong soal badanmu. Serius.”']]),
  ev('academy-agent','academy','kontrak','Agen Mendekat',
    'Seorang agen menjanjikan Eropa, mobil, dan ketenaran — sebelum kamu debut senior.',
    'ayah',[
    ['Minta semua tertulis dan bawa orang tua',{mental:3,uang:1},'agenHatiHati','“Bagus. Jangan tanda tangan apa pun sendirian.”'],
    ['Terbuai janji manisnya',{reputasi:1,fokus:-3},null,'“Janji itu murah, Nak. Bukti yang mahal.”']]),
  ev('academy-sponsor','academy','uang','Sponsor Sepatu Kecil',
    'Merek lokal menawarkan sepatu gratis plus uang kecil untuk unggahan media sosial.',
    null,[
    ['Terima, unggah dengan wajar',{uang:3,reputasi:2},'sponsorKecil',null],
    ['Tolak, fokus bola dulu',{fokus:3,reputasi:1},null,null]]),
  ev('academy-captain-rival','academy','npc','Kapten atau Saingan',
    'Ban kapten tim akademi kosong. {rival} dan kamu kandidat terkuat; ruang ganti menunggu.',
    'rival',[
    ['Dukung siapa pun yang dipilih, pimpin dengan contoh',{hubungan:4,kepercayaan:3},'jiwaKapten','“Kalau kamu kapten, aku tetap ngejar posisimu.”'],
    ['Kampanye diam-diam ke teman-teman',{hubungan:-2,reputasi:1},null,'“Kampanye segala. Di lapangan aja buktiin.”']]),
  ev('academy-final-exam','academy','sekolah','Ujian Akhir dan Laga Penentu',
    'Ujian akhir sekolah dan laga penentu akademi di minggu yang sama. Tidur jadi barang mewah.',
    'ibu',[
    ['Atur jadwal, minta bantuan guru dan pelatih',{sekolah:4,mental:3,kesehatan:1},'aturJadwal','“Ibu bangga kamu nggak menyerah di dua-duanya.”'],
    ['Korbankan salah satu sepenuhnya',{teknik:2,sekolah:-3},null,'“Pikirkan cadangan masa depanmu juga, Nak.”']]),
  ev('academy-trial-abroad','academy','trial','Trial di Luar Negeri',
    'Trial dua minggu di luar negeri: bahasa asing, makanan asing, tempo latihan jauh lebih cepat. Izin kerja juga belum tentu mudah.',
    'pelatih',[
    ['Berangkat, belajar bahasa tiap malam',{teknik:4,mental:4,hubungan:1,kecepatan:2},'trialLuar','“Berani keluar zona nyaman. Itu modal besar.”'],
    ['Tolak, bangun karier dari rumah dulu',{fokus:2,mental:1},null,'“Nggak salah. Tapi pintu nggak selalu terbuka dua kali.”']]),

  /* ===== DEBUT (8) ===== */
  ev('debut-nerves','debut','pertandingan','Malam Sebelum Debut',
    'Namamu masuk skuad senior {club}. Tidurmu gelisah; sepatu sudah kamu siapkan tiga kali.',
    'pasangan',[
    ['Visualisasi peranmu, tidur lebih awal',{mental:4,fokus:3},'siapDebut','“Besok hari besarmu. Aku di tribun ya.”'],
    ['Begadang menonton video lawan',{teknik:2,kesehatan:-2},null,'“Tidur woy. Lawannya nggak akan lari.”']]),
  ev('debut-family-stands','debut','keluarga','Keluarga di Tribun',
    '{father} dan {mother} duduk di tribun dengan baju terbaik mereka. Ayah yang dulu menjual motor kini menangis diam-diam.',
    'ayah',[
    ['Lambaikan tangan sebelum kick-off',{keluarga:5,mental:3},'keluargaTribun','“Ayah bangga. Main yang lepas ya.”'],
    ['Fokus penuh, temui mereka setelah laga',{fokus:4,keluarga:2},null,'“Fokus dulu. Kami tunggu di luar.”']]),
  ev('debut-media','debut','media','Mikrofon Setelah Debut',
    'Wartawan menanyakan perasaan debutmu. Jawabanmu akan dikutip di mana-mana.',
    null,[
    ['Syukuri tim dan keluarga, tetap membumi',{reputasi:4,hubungan:2},'debutMembumi',null],
    ['Bilang ini baru permulaan kejayaanmu',{reputasi:2,mental:1},'debutPede',null]]),
  ev('debut-penalty-hierarchy','debut','hierarki','Penalti di Menit Akhir',
    'Penalti menit 89. Eksekutor utama sudah diganti; kapten menatapmu. Stadion menahan napas.',
    'pelatih',[
    ['Ambil bola dan tanggung jawabnya',{mental:5,kepercayaan:4},'penaltiDebut','“Itu keberanian yang saya cari.”'],
    ['Berikan ke pemain senior',{hubungan:2,kepercayaan:1},null,'“Keputusan aman. Nggak salah.”']]),
  ev('debut-mistake-boos','debut','mental','Kesalahan dan Sorakan',
    'Umpanmu dipotong dan jadi gol lawan. Sebagian suporter menyoraki. Kepalamu panas.',
    'teman',[
    ['Minta bola lagi di serangan berikutnya',{mental:5,kepercayaan:3},'bangkitDebut','“Itu dia. Nggak sembunyi setelah salah.”'],
    ['Bermain aman sisa laga',{mental:-1,fokus:1},null,'“Aman boleh, tapi jangan hilang dari permainan.”']]),
  ev('debut-shirt-keepsake','debut','keepsake','Jersey Debut',
    'Jersey debutmu basah keringat. Petugas perlengkapan bertanya mau disimpan atau ditukar.',
    'ibu',[
    ['Simpan dan bingkai untuk orang tua',{keluarga:5,mental:2},'jerseyDebut','“Dibingkai ya. Di ruang tamu, biar semua lihat.”'],
    ['Tukar dengan idola di tim lawan',{hubungan:3,reputasi:1},null,'“Dapat jersey idolanya. Senang banget pasti.”']]),
  ev('debut-partner-support','debut','hubungan','Yang Menunggu di Luar Stadion',
    '{partner} menunggumu di luar stadion dengan makanan kesukaanmu, apa pun hasil debutnya.',
    'pasangan',[
    ['Rayakan sederhana berdua',{hubungan:5,kesehatan:2},'rayakanBerdua','“Debut selesai. Sekarang makan yang benar.”'],
    ['Langsung pulang latihan lagi',{teknik:2,hubungan:-2},null,'“Sekali-sekali rayakan pencapaianmu, bisa?”']]),
  ev('debut-rumour','debut','rumor','Rumor Setelah Satu Laga Bagus',
    'Satu laga bagus dan rumor transfer sudah muncul. Agenmu bilang belum ada tawaran resmi.',
    'teman',[
    ['Tertawa dan lanjut latihan',{fokus:4,mental:2},'rumorDebutAbaikan','“Satu laga doang udah dirumorin. Kocak.”'],
    ['Minta agen menaikkan gajimu sekarang',{uang:2,kepercayaan:-2},null,'“Sabar. Buktiin dulu semusim.”']],{truth:25}),

  /* ===== PRO (10) ===== */
  ev('pro-rumour-half','pro','rumor','Rumor Setengah Benar',
    'Klub besar memang menanyakanmu ke agen, tapi belum ada tawaran. Media menulis seolah sudah resmi.',
    'pasangan',[
    ['Jujur ke klub saat ini, tetap profesional',{kepercayaan:4,reputasi:2},'rumorJujur','“Jujur itu bikin semua pihak tenang.”'],
    ['Bermain mata dengan media',{reputasi:2,kepercayaan:-3},null,'“Hati-hati, klubmu juga membaca berita.”']],{truth:50}),
  ev('pro-rumour-serious','pro','rumor','Tawaran yang Benar-Benar Ada',
    'Kali ini nyata: tawaran resmi masuk, gaji berlipat, tapi menit bermain belum tentu. {partner} ikut memikirkan kota barunya.',
    'pasangan',[
    ['Timbang menit bermain, bukan cuma gaji',{mental:3,fokus:3,hubungan:2},'timbangTransfer','“Kita putuskan bareng. Kariermu, hidup kita.”'],
    ['Ambil gaji terbesar, urusan main belakangan',{uang:6,fokus:-2},null,'“Uangnya besar, tapi kamu bahagia nggak di bangku cadangan?”']],{truth:85}),
  ev('pro-contract-renewal','pro','kontrak','Perpanjangan Kontrak',
    'Klub menawarkan perpanjangan dengan klausul pelepasan tinggi. Negosiasi berjalan alot.',
    null,[
    ['Negosiasi wajar, jaga hubungan baik',{uang:4,kepercayaan:3},'kontrakWajar',null],
    ['Ancam mogok latihan',{uang:2,kepercayaan:-5,reputasi:-2},null,null]]),
  ev('pro-house-parents','pro','uang','Rumah untuk Orang Tua',
    'Gajimu kini cukup untuk membelikan rumah sederhana untuk {father} dan {mother} di {city}.',
    'ibu',[
    ['Belikan rumah dan lunasi utang keluarga',{keluarga:6,uang:-4,mental:3},'rumahOrtu','“Nak… ini terlalu banyak. Ibu nggak bisa berkata-kata.”'],
    ['Tunda, kumpulkan dulu untuk investasi',{uang:3,keluarga:1},null,'“Nggak apa-apa. Yang penting kamu aman dulu.”']]),
  ev('pro-lifestyle','pro','uang','Mobil atau Investasi',
    'Teman setim memamerkan mobil baru. Penasihat keuangan menyarankan investasi dan dana pensiun sejak sekarang.',
    'teman',[
    ['Investasi dulu, gaya belakangan',{uang:5,mental:2},'investasiDini','“Pinter. Karier bola itu pendek, bro.”'],
    ['Beli mobil impian, kamu pantas',{uang:-4,reputasi:2,mental:1},null,'“Mobilnya keren sih. Cicilannya juga keren.”']]),
  ev('pro-long-injury','pro','cedera','Cedera Panjang',
    'Cedera membuatmu absen berbulan-bulan. Tribun terasa jauh; rehabilitasi terasa lebih jauh.',
    'pasangan',[
    ['Rehab disiplin, belajar taktik dari tribun',{kesehatan:5,teknik:2,mental:3},'rehabPanjang','“Kamu akan kembali lebih pintar. Percaya prosesnya.”'],
    ['Terburu-buru kembali sebelum siap',{kesehatan:-6,mental:-1},null,'“Jangan. Kambuh itu lebih lama lagi.”']]),
  ev('pro-mental-health','pro','mental','Kepala yang Penuh',
    'Tekanan, jadwal padat, komentar kejam. Psikolog klub menawarkan sesi rahasia.',
    null,[
    ['Ambil sesi, jaga kesehatan mental',{mental:5,kesehatan:3},'jagaMental',null],
    ['Tolak, takut dianggap lemah',{mental:-3},null,null]]),
  ev('pro-marriage','pro','hubungan','Lamaran',
    'Setelah bertahun-tahun bersama, kamu dan {partner} membicarakan pernikahan. Jadwal musim harus diatur.',
    'pasangan',[
    ['Rencanakan sederhana dan hangat',{hubungan:6,keluarga:4,mental:2},'menikah','“Nggak perlu mewah. Yang penting kita.”'],
    ['Tunda terus demi karier',{hubungan:-3,fokus:2},null,'“Karier penting. Tapi kita juga, kan?”']]),
  ev('pro-coach-system','pro','pelatih','Sistem Pelatih Baru',
    'Pelatih baru menuntut pressing tanpa henti dan umpan satu sentuhan. Gaya lamamu harus berubah.',
    'pelatih',[
    ['Adaptasi penuh, belajar peran baru',{teknik:4,kepercayaan:4,fisik:2},'adaptasiSistem','“Pemain pintar itu yang bisa berubah.”'],
    ['Main dengan caramu sendiri',{kepercayaan:-4,teknik:1},null,'“Di tim saya, sistem di atas ego.”']]),
  ev('pro-medical-screening','pro','kesehatan','Pemeriksaan Jantung dan Kepala',
    'Pemeriksaan jantung, gegar otak, dan tes anti-doping rutin. Hasilnya menentukan izin bermainmu.',
    null,[
    ['Jalani semua dengan jujur dan teliti',{kesehatan:4,kepercayaan:2},'medisJujur',null],
    ['Anggap remeh, yang penting main',{kesehatan:-2,mental:1},null,null]]),

  /* ===== PEAK (8) ===== */
  ev('peak-big-transfer','peak','transfer','Keputusan Terbesar',
    'Klub raksasa datang dengan tawaran yang mengubah hidup — dan tekanan yang mengubah segalanya.',
    'pasangan',[
    ['Pindah demi trofi dan tantangan',{reputasi:5,uang:5,mental:2},'transferBesar','“Kita siap. Kota baru, tantangan baru.”'],
    ['Bertahan jadi legenda di klub ini',{hubungan:5,kepercayaan:4,reputasi:3},'setiaKlub','“Bertahan juga keputusan berani. Aku dukung.”']],{truth:90}),
  ev('peak-captaincy','peak','hierarki','Ban Kapten',
    'Ruang ganti memilihmu jadi kapten. {rival} yang dulu sainganmu kini orang pertama yang menjabat tanganmu.',
    'rival',[
    ['Pimpin dengan contoh dan dengarkan semua',{hubungan:5,kepercayaan:4,mental:2},'kapten','“Dulu kita rebutan posisi. Sekarang aku di belakangmu.”'],
    ['Pimpin dengan teriakan dan jarak',{hubungan:-2,kepercayaan:1},null,'“Kapten galak. Lihat saja ruang ganti tahan berapa lama.”']]),
  ev('peak-award','peak','penghargaan','Penghargaan dan Rekor',
    'Namamu masuk daftar penghargaan pemain terbaik. Rekor klub tinggal satu gol lagi.',
    'teman',[
    ['Ucapkan terima kasih ke tim dan keluarga',{reputasi:5,hubungan:3},'penghargaan','“Dari gang sempit sampai sini. Gila sih perjalananmu.”'],
    ['Fokus rekor pribadi di laga berikutnya',{reputasi:3,fokus:-1,teknik:2},null,'“Rekornya dekat. Jangan sampai ego mengalahkan tim.”']]),
  ev('peak-media-pressure','peak','media','Sorotan yang Tidak Pernah Mati',
    'Setiap gerakmu jadi berita. Keluarga mulai terganggu privasinya.',
    'pasangan',[
    ['Batasi media, lindungi keluarga',{keluarga:4,mental:3,reputasi:1},'lindungiKeluarga','“Makasih. Rumah harus tetap jadi rumah.”'],
    ['Nikmati semua sorotan',{reputasi:3,keluarga:-2},null,'“Terkenal itu capek juga, ternyata.”']]),
  ev('peak-hometown-mural','peak','legacy','Mural di Kampung Halaman',
    'Warga {city} melukis mural wajahmu di tembok dekat lapangan masa kecilmu.',
    'ayah',[
    ['Pulang dan main bareng anak-anak gang',{hubungan:5,keluarga:3,reputasi:3},'muralKampung','“Dulu kamu main di tanah ini. Sekarang wajahmu di temboknya.”'],
    ['Kirim donasi lapangan tanpa pulang',{uang:-2,reputasi:2,hubungan:1},null,'“Donasinya sampai. Tapi anak-anak nanyain kamu.”']]),
  ev('peak-family-transfer','peak','hubungan','Keluarga Ikut Memutuskan',
    'Tawaran dari negara jauh datang. Anak dan {partner} harus pindah sekolah dan bahasa.',
    'pasangan',[
    ['Putuskan bersama, dengarkan semua',{hubungan:5,mental:3},'keputusanKeluarga','“Keputusan sebesar ini memang harus bareng.”'],
    ['Putuskan sendiri demi karier',{uang:3,hubungan:-4},null,'“Kariermu memang. Tapi hidup kita juga berubah.”']],{truth:70}),
  ev('peak-burnout','peak','mental','Jenuh di Puncak',
    'Trofi ada, uang ada, tapi semangat latihan menurun. Kamu merindukan rasa lapar masa akademi.',
    'teman',[
    ['Cari target baru dan istirahat cukup',{mental:5,kesehatan:3},'targetBaru','“Lapar lagi ya. Itu yang bikin kamu berbahaya.”'],
    ['Jalani saja, gaji tetap jalan',{mental:-3,kepercayaan:-2},null,'“Hati-hati, pelatih bisa mencium yang setengah hati.”']]),
  ev('peak-rival-respect','peak','npc','Saingan Jadi Kawan',
    '{rival} mengumumkan pensiun. Kalian bersaing sejak kecil; kini dia mengundangmu ke laga perpisahannya.',
    'rival',[
    ['Datang dan beri penghormatan tulus',{hubungan:5,mental:2},'hormatRival','“Tanpa kamu, aku nggak akan sejauh ini. Makasih.”'],
    ['Kirim pesan singkat saja',{hubungan:1},null,'“Singkat banget. Tapi ya, kamu memang begitu.”']]),

  /* ===== VETERAN (7) ===== */
  ev('veteran-mentor','veteran','mentor','Menit Berkurang, Peran Bertambah',
    'Pemain muda mengambil menit bermainmu. Pelatih memintamu membimbingnya.',
    'pelatih',[
    ['Jadi mentor tulus untuk penggantimu',{hubungan:5,kepercayaan:4,mental:2},'mentor','“Itu warisan yang tidak tercatat di statistik.”'],
    ['Dingin dan menjaga jarak',{hubungan:-3,mental:-1},null,'“Ruang ganti memperhatikan sikapmu.”']]),
  ev('veteran-short-contract','veteran','kontrak','Kontrak Pendek',
    'Klub hanya menawarkan kontrak setahun dengan gaji turun. Klub kecil menawarkan dua tahun dan peran utama.',
    null,[
    ['Pilih menit bermain dan peran jelas',{kepercayaan:3,mental:2,uang:1},'kontrakBijak',null],
    ['Bertahan demi nama besar klub',{reputasi:2,uang:2,mental:-1},null,null]]),
  ev('veteran-body','veteran','kesehatan','Badan Minta Diatur',
    'Pemulihan kini butuh dua kali lebih lama. Staf medis menyusun program khusus untukmu.',
    'pasangan',[
    ['Ikuti program, tidur dan makan disiplin',{kesehatan:5,mental:2},'jagaBadanVeteran','“Disiplinmu itu yang bikin kariermu panjang.”'],
    ['Latihan seperti umur 25 terus',{kesehatan:-4,fisik:1},null,'“Badanmu sudah bicara. Dengarkan dia.”']]),
  ev('veteran-youngster','veteran','hierarki','Anak Muda Mengambil Tempatmu',
    'Di laga besar, namamu di bangku cadangan. Anak 19 tahun bermain di posisimu dan tampil bagus.',
    'teman',[
    ['Tepuk tangan paling keras untuknya',{hubungan:4,mental:3},'lapangDada','“Kelas. Nggak semua veteran bisa begitu.”'],
    ['Diam dan pulang lebih dulu',{hubungan:-3,mental:-2},null,'“Woy, jangan begitu. Dia lihat kamu sebagai panutan.”']]),
  ev('veteran-farewell-rumour','veteran','rumor','Rumor Pensiun',
    'Media berspekulasi musim ini yang terakhir bagimu. Kamu sendiri belum memutuskan.',
    'pasangan',[
    ['Jawab jujur: keputusan setelah musim selesai',{reputasi:3,mental:2},'rumorPensiunJujur','“Keputusanmu, waktumu. Aku ikut.”'],
    ['Bantah keras padahal ragu',{reputasi:1,mental:-2},null,'“Jangan bantah yang belum kamu yakini.”']],{truth:40}),
  ev('veteran-coaching-badge','veteran','legacy','Lisensi Kepelatihan',
    'Kursus lisensi pelatih dibuka untuk pemain senior. Jadwalnya bentrok dengan hari libur keluarga.',
    'pasangan',[
    ['Ambil lisensi, siapkan hidup berikutnya',{mental:3,hubungan:1,fokus:2},'lisensiPelatih','“Bagus. Masa depan disiapkan dari sekarang.”'],
    ['Nanti saja setelah pensiun',{hubungan:2,mental:1},null,'“Nanti itu sering jadi nggak pernah, lho.”']]),
  ev('veteran-legacy-naming','veteran','legacy','Namamu di Akademi Kampung',
    'Akademi kecil di {city} ingin memakai namamu dan membuka beasiswa untuk anak kurang mampu.',
    'ayah',[
    ['Setujui dan danai beasiswanya',{uang:-3,reputasi:5,keluarga:3},'akademiNama','“Dari anak gang jadi nama akademi. Ayah bangga sekali.”'],
    ['Setujui nama saja, tanpa dana',{reputasi:2},null,'“Namanya saja sudah berarti buat mereka.”']]),

  /* ===== RETIRED (6) ===== */
  ev('retired-farewell-match','retired','perpisahan','Pertandingan Perpisahan',
    'Stadion penuh untuk laga perpisahanmu. {friend} dan {rival} datang; keluarga di barisan depan.',
    'teman',[
    ['Main lepas dan nikmati setiap menit',{mental:5,hubungan:4,reputasi:3},'lagaPerpisahan','“Satu laga lagi. Kayak dulu di gang, ya.”'],
    ['Menangis di tengah lapangan, biar saja',{mental:4,hubungan:3},null,'“Nangis aja. Semua orang di sini juga nangis.”']]),
  ev('retired-guard-honour','retired','perpisahan','Guard of Honour',
    'Dua tim membentuk barisan kehormatan. Klub mengumumkan nomor punggungmu dipensiunkan.',
    'pelatih',[
    ['Jalan pelan, salami semua orang',{reputasi:5,hubungan:4},'guardHonour','“Nomor itu milikmu selamanya sekarang.”'],
    ['Tunjuk tribun keluarga lebih dulu',{keluarga:5,reputasi:3},null,'“Mereka yang paling pantas dapat tepuk tangan.”']]),
  ev('retired-next-path','retired','legacy','Setelah Peluit Terakhir',
    'Tawaran datang: pundit TV, pelatih akademi, atau membangun akademimu sendiri di {city}.',
    'pasangan',[
    ['Latih anak-anak di akademi kampung',{hubungan:5,mental:3},'jalurPelatih','“Kamu memang paling hidup di lapangan latihan.”'],
    ['Jadi pundit, tetap dekat dengan permainan',{reputasi:4,uang:3},'jalurPundit','“Komentarmu jujur. Penonton akan suka.”'],
    ['Fokus keluarga dulu setahun penuh',{keluarga:6,kesehatan:3},'jalurKeluarga','“Akhirnya. Kita yang jadi prioritas.”']]),
  ev('retired-child-football','retired','keluarga','Anakmu dan Bola Plastik',
    'Anakmu menendang bola plastik di ruang tamu — persis seperti kamu dulu. Dia menatapmu minta diajari.',
    'pasangan',[
    ['Ajari dengan gembira, tanpa tekanan',{keluarga:6,hubungan:3},'anakMainBola','“Lihat dia. Buah jatuh nggak jauh dari pohonnya.”'],
    ['Biarkan dia memilih jalannya sendiri',{keluarga:4,mental:2},null,'“Itu keputusan paling bijak.”']]),
  ev('retired-street-name','retired','legacy','Nama Jalan di Kampung',
    'Pemerintah kota menamai jalan kecil dekat lapangan masa kecilmu dengan namamu.',
    'ibu',[
    ['Datang bersama keluarga besar',{keluarga:5,reputasi:4},'namaJalan','“Jalan atas namamu, Nak. Ibu masih nggak percaya.”'],
    ['Minta lapangan anak-anak diperbaiki sekalian',{hubungan:5,reputasi:3,uang:-1},null,'“Itu baru peresmian yang berguna.”']]),
  ev('retired-reflection','retired','legacy','Melihat ke Belakang',
    'Di rumah, kotak kenangan terbuka: sepatu kecil, jersey debut, foto keluarga di tribun. Perjalanan panjang dari bayi di {city}.',
    'ayah',[
    ['Tulis cerita kariermu untuk generasi berikut',{mental:4,reputasi:3,keluarga:2},'tulisCerita','“Ceritakan semuanya. Termasuk yang pahit.”'],
    ['Simpan rapat, cukup keluarga yang tahu',{keluarga:4,mental:2},null,'“Yang penting kita tahu perjuangannya.”']])
  ];

  var EVENT_BY_ID = {};
  var EVENTS_BY_STAGE = {}; /* pre-indexed: no full scan per pick */
  EVENTS.forEach(function (e) {
    EVENT_BY_ID[e.id] = e;
    (EVENTS_BY_STAGE[e.stage] = EVENTS_BY_STAGE[e.stage] || []).push(e);
  });

  function partnerMet(state) {
    var f = (state && state.flags) || {};
    return !!(f.ketemuPasangan || f.kenalPasangan || f.meetPartner || f.menikah);
  }
  function eventEligible(e, state) {
    var flags = (state && state.flags) || {};
    if (e.requires && !flags[e.requires]) return false;
    if (e.excludes && flags[e.excludes]) return false;
    return true;
  }
  function eventsForStage(stageId, state) {
    return (EVENTS_BY_STAGE[stageId] || []).filter(function (e) {
      return eventEligible(e, state);
    });
  }
  /* Reachability audit (hub/stage gating). Hubs typically call one stage
     per season (debut<20, pro<28, peak<35, veteran, retired), so an
     event is only reachable if its stage is called AND its flag gate can
     be opened before that stage ends. Two gates used to be dead ends:
       - pasangan events: the only meet event lives in 'senior', which a
         debut-first hub never calls -> every partner event was gated
         forever. Fix: the meet event carries over into debut/pro.
       - academy-comeback-release requires comebackMulai from a 'senior'
         event. Fix: that release event carries over into 'academy'.
       - 'retired' events need state.retired (see stageForState);
         age alone never selects retired, by design.
     carryoverEvents() implements both fixes inside pickEvent. */
  function carryoverEvents(state, stageId) {
    var out = [], idx = STAGE_INDEX[stageId];
    var seen = (state && state.seen && !Array.isArray(state.seen)) ? state.seen : {};
    if (!partnerMet(state) && idx >= STAGE_INDEX.debut && idx <= STAGE_INDEX.peak
        && seen['senior-meet-partner'] == null) {
      out.push(EVENT_BY_ID['senior-meet-partner']);
    }
    if (stageId === 'academy' && !(state && state.flags && state.flags.comebackMulai)
        && seen['senior-academy-release'] == null) {
      out.push(EVENT_BY_ID['senior-academy-release']);
    }
    return out.filter(Boolean);
  }
  function auditReachability() {
    var flagSetters = {};
    EVENTS.forEach(function (e) {
      e.choices.forEach(function (c) { if (c.flag) flagSetters[c.flag] = e.id; });
    });
    return EVENTS.map(function (e) {
      var gate = e.requires || null;
      return { id: e.id, stage: e.stage, requires: gate,
        gateSetBy: gate ? (flagSetters[gate] || null) : null,
        reachable: !gate || !!flagSetters[gate],
        carryover: e.id === 'senior-meet-partner' || e.id === 'senior-academy-release' };
    });
  }
  function eventCounts() {
    var out = { total: EVENTS.length, byStage: {}, byCategory: {} };
    STAGES.forEach(function (s) { out.byStage[s.id] = 0; });
    EVENTS.forEach(function (e) {
      out.byStage[e.stage]++;
      out.byCategory[e.category] = (out.byCategory[e.category] || 0) + 1;
    });
    return out;
  }
  /* Cooldown pick: unseen first, then least-recently-seen; never the same
     event twice in a row when an alternative exists. state.seen = {id:turn}. */
  function pickEvent(state, stageId, rng) {
    state = state || {};
    if (state.retired || state.status === 'retired') stageId = 'retired';
    stageId = stageId || state.stage || 'baby';
    var pool = eventsForStage(stageId, state).concat(carryoverEvents(state, stageId));
    /* partner events only after meeting the partner; the meet event
       itself (incl. its debut/pro carryover) is always allowed. */
    if (!partnerMet(state)) {
      var gated = pool.filter(function(e){ return e.npc !== 'pasangan' || /meet|ketemu/i.test(e.id); });
      if (gated.length) pool = gated;
    }
    if (!pool.length) return null;
    var seen = (state.seen && !Array.isArray(state.seen)) ? state.seen : {}, turn = state.turn || 0;
    var fresh = pool.filter(function (e) { return seen[e.id] == null; });
    var candidates = fresh.length ? fresh : pool.slice().sort(function (a, b) {
      return (seen[a.id] || 0) - (seen[b.id] || 0);
    }).slice(0, Math.max(2, Math.ceil(pool.length / 2)));
    if (candidates.length > 1 && state.lastEventId) {
      var filtered = candidates.filter(function (e) { return e.id !== state.lastEventId; });
      if (filtered.length) candidates = filtered;
    }
    var chosen = pick(rng, candidates);
    state.seen = seen; state.turn = turn + 1; seen[chosen.id] = state.turn;
    state.lastEventId = chosen.id;
    return chosen;
  }
  /* Overlapping stage ages (senior 15-17 / academy 16-19 / debut 17-21,
     pro 20-27 / peak 26-32 / veteran 31+) mean a single-stage hub skips
     most events. pickEventForAge pools every stage whose age range
     covers the player, so all of them stay reachable. */
  function pickEventForAge(state, age, rng) {
    state = state || {};
    if (state.retired || state.status === 'retired') return pickEvent(state, 'retired', rng);
    var stages = STAGES.filter(function (st) {
      return st.id !== 'retired' && age >= st.age[0] && age <= st.age[1];
    });
    if (!stages.length) return pickEvent(state, stageForAge(age).id, rng);
    var pool = [];
    stages.forEach(function (st) { pool = pool.concat(eventsForStage(st.id, state)); });
    pool = pool.concat(carryoverEvents(state, stages[stages.length - 1].id));
    if (!partnerMet(state)) {
      var gated = pool.filter(function (e) { return e.npc !== 'pasangan' || /meet|ketemu/i.test(e.id); });
      if (gated.length) pool = gated;
    }
    if (!pool.length) return null;
    var seen = (state.seen && !Array.isArray(state.seen)) ? state.seen : {};
    var fresh = pool.filter(function (e) { return seen[e.id] == null; });
    var candidates = fresh.length ? fresh : pool.slice().sort(function (a, b) {
      return (seen[a.id] || 0) - (seen[b.id] || 0);
    }).slice(0, Math.max(2, Math.ceil(pool.length / 2)));
    if (candidates.length > 1 && state.lastEventId) {
      var filtered = candidates.filter(function (e) { return e.id !== state.lastEventId; });
      if (filtered.length) candidates = filtered;
    }
    var chosen = pick(rng, candidates);
    state.seen = seen; state.turn = (state.turn || 0) + 1; seen[chosen.id] = state.turn;
    state.lastEventId = chosen.id;
    return chosen;
  }
  /* Starting stats are a small child's, not a 40-everywhere academy
     player: performance starts low and must be earned stage by stage. */
  function defaultStats() {
    return { teknik: 24, kecepatan: 30, fisik: 24, mental: 30, fokus: 28,
      kesehatan: 70, sekolah: 38, hubungan: 55, keluarga: 65,
      kepercayaan: 28, reputasi: 5, uang: 5 };
  }
  /* Culture context: event text is written in Indonesian (the game's
     language) but its everyday props used to be Indonesia-only for every
     birth country. When ctx.country is not Indonesia, known props are
     swapped for local equivalents; placeholders {transport} {market}
     {streetFood} {currency} {school} also resolve from the culture. */
  var CULTURE_CONTEXTS = {
    Indonesia:   { transport:'angkot', market:'warung', streetFood:'es teh', currency:'rupiah', school:'sekolah', alley:'gang', hometown:'kampung halaman', clinic:'posyandu', vehicle:'motor' },
    England:     { transport:'bus kota', market:'toko di sudut jalan', streetFood:'minuman dingin', currency:'pound', school:'sekolah', alley:'jalan kecil perumahan', hometown:'kota asal', clinic:'klinik anak', vehicle:'mobil keluarga' },
    Netherlands: { transport:'tram', market:'toko kelontong', streetFood:'minuman dingin', currency:'euro', school:'sekolah', alley:'jalan kecil', hometown:'kota asal', clinic:'klinik anak', vehicle:'sepeda keluarga' },
    Spain:       { transport:'bus kota', market:'toko kelontong', streetFood:'minuman dingin', currency:'euro', school:'sekolah', alley:'jalan kecil', hometown:'kota asal', clinic:'klinik anak', vehicle:'mobil keluarga' },
    Brazil:      { transport:'bus kota', market:'warung kecil', streetFood:'jus buah dingin', currency:'real', school:'sekolah', alley:'jalan kecil favela', hometown:'kota asal', clinic:'klinik anak', vehicle:'motor' },
    Japan:       { transport:'kereta lokal', market:'konbini', streetFood:'teh dingin kemasan', currency:'yen', school:'sekolah', alley:'jalan kecil', hometown:'kota asal', clinic:'klinik anak', vehicle:'sepeda keluarga' },
    Nigeria:     { transport:'bus kota', market:'kios pinggir jalan', streetFood:'minuman dingin', currency:'naira', school:'sekolah', alley:'jalan tanah', hometown:'kota asal', clinic:'klinik anak', vehicle:'motor' },
    Germany:     { transport:'tram', market:'toko kelontong', streetFood:'minuman dingin', currency:'euro', school:'sekolah', alley:'jalan kecil', hometown:'kota asal', clinic:'klinik anak', vehicle:'mobil keluarga' },
    France:      { transport:'bus kota', market:'toko kelontong', streetFood:'minuman dingin', currency:'euro', school:'sekolah', alley:'jalan kecil', hometown:'kota asal', clinic:'klinik anak', vehicle:'mobil keluarga' },
    Argentina:   { transport:'bus kota', market:'kios pinggir jalan', streetFood:'minuman dingin', currency:'peso', school:'sekolah', alley:'jalan kecil barrio', hometown:'kota asal', clinic:'klinik anak', vehicle:'motor' },
    Morocco:     { transport:'bus kota', market:'souk kecil', streetFood:'jus jeruk', currency:'dirham', school:'sekolah', alley:'derb sempit', hometown:'kota asal', clinic:'klinik anak', vehicle:'motor' },
    Iceland:     { transport:'bus kota', market:'toko kelontong', streetFood:'minuman dingin', currency:'krona', school:'sekolah', alley:'jalan kecil', hometown:'kota asal', clinic:'klinik anak', vehicle:'mobil keluarga' }
  };
  var GENERIC_CULTURE = { transport:'bus kota', market:'toko kecil', streetFood:'minuman dingin',
    currency:'mata uang lokal', school:'sekolah', alley:'jalan kecil', hometown:'kota asal',
    clinic:'klinik anak', vehicle:'kendaraan keluarga' };
  function cultureContext(country) {
    if (!country) return CULTURE_CONTEXTS.Indonesia;
    if (CULTURE_CONTEXTS[country]) return CULTURE_CONTEXTS[country];
    var keys = Object.keys(CULTURE_CONTEXTS);
    for (var i = 0; i < keys.length; i++) {
      if (keys[i].toLowerCase() === String(country).toLowerCase()) return CULTURE_CONTEXTS[keys[i]];
    }
    return GENERIC_CULTURE; /* unknown country: neutral, not Indonesia */
  }
  var ID_PROP_SWAPS = [
    [/posyandu/gi, 'clinic'], [/warung/gi, 'market'], [/angkot/gi, 'transport'],
    [/es teh/gi, 'streetFood'], [/kampung halaman/gi, 'hometown'],
    [/antar-gang/gi, 'antar-alley'], [/anak gang/gi, 'anak alley'],
    [/\bgang\b/gi, 'alley'], [/sampai magrib/gi, 'sampai matahari terbenam'],
    [/Motor Ayah/g, 'Vehicle Ayah'], [/motornya/g, 'vehicle-nya'], [/\bmotor\b/gi, 'vehicle']
  ];
  function renderText(text, ctx) {
    ctx = ctx || {};
    var culture = cultureContext(ctx.country || ctx.culture);
    var merged = {};
    Object.keys(culture).forEach(function (k) { merged[k] = culture[k]; });
    Object.keys(ctx).forEach(function (k) { merged[k] = ctx[k]; });
    var out = String(text || '').replace(/\{(\w+)\}/g, function (m, k) {
      return merged[k] != null ? merged[k] : m;
    });
    var isIndonesia = !ctx.country && !ctx.culture
      || /indonesia/i.test(ctx.country || ctx.culture || '');
    if (!isIndonesia) {
      ID_PROP_SWAPS.forEach(function (swap) {
        var val = swap[1] === 'antar-alley' ? 'antar-' + culture.alley
          : swap[1] === 'anak alley' ? 'anak ' + culture.alley
          : swap[1] === 'Vehicle Ayah' ? culture.vehicle.charAt(0).toUpperCase() + culture.vehicle.slice(1) + ' Ayah'
          : swap[1] === 'vehicle-nya' ? culture.vehicle + 'nya'
          : culture[swap[1]] || swap[1];
        out = out.replace(swap[0], val);
      });
    }
    return out;
  }
  /* Apply a choice: stats clamped (uang may go negative = debt pressure),
     flag recorded, NPC memory updated. Returns a result summary. */
  function applyChoice(state, eventId, choiceId) {
    var e = EVENT_BY_ID[eventId];
    if (!e) throw new Error('unknown event: ' + eventId);
    var choice = null;
    e.choices.forEach(function (c) { if (c.id === choiceId) choice = c; });
    if (!choice) throw new Error('unknown choice: ' + choiceId);
    state.stats = state.stats || defaultStats();
    state.flags = state.flags || {};
    var applyKey = eventId + '@' + (state.turn || 0);
    if (state._lastAppliedKey === applyKey && state._lastAppliedChoice === choiceId) {
      return { event: e, choice: choice, fx: {}, flag: choice.flag, reply: choice.reply,
               npc: e.npc, npcDelta: 0, stats: state.stats, flags: state.flags, duplicate: true };
    }
    state._lastAppliedKey = applyKey; state._lastAppliedChoice = choiceId;
    state.turn = (state.turn || 0) + 1;
    if (e.npc === 'pasangan' && state.npcs && state.npcs.pasangan) state.npcs.pasangan.met = true;
    if (choice.flag && /pasangan|partner/i.test(choice.flag)) state.flags.ketemuPasangan = true;
    /* Gains shrink as a stat nears its stage cap and stop at the cap;
       losses stay full-strength. result.fx is the EFFECTIVE change so
       the UI never promises +5 and delivers +0.4; fxRaw keeps the
       authored value. Stage comes from the event (carryover events keep
       their own stage cap) unless state.stage is ahead of it. */
    var stageId = e.stage;
    if (state.stage && STAGE_INDEX[state.stage] > STAGE_INDEX[stageId]) stageId = state.stage;
    if (state.retired || state.status === 'retired') stageId = 'retired';
    var effectiveFx = {};
    Object.keys(choice.fx).forEach(function (k) {
      var cur = state.stats[k] == null ? defaultStats()[k] : state.stats[k];
      var raw = choice.fx[k];
      if (k === 'uang') {
        state.stats[k] = clamp(cur + raw, -50, 9999);
        effectiveFx[k] = Math.round((state.stats[k] - cur) * 10) / 10;
        return;
      }
      var cap = statCapFor(stageId, k);
      var growth = PERF_KEYS.indexOf(k) !== -1 ? (STAGE_GROWTH[stageId] || 1) : 1;
      var delta = raw > 0 ? raw * growth * diminishingFactor(cur, cap) : raw;
      var next = clamp(cur + delta, 0, Math.max(cap, cur)); /* never pull a legacy save down */
      if (raw > 0) next = Math.min(next, Math.max(cap, cur));
      state.stats[k] = Math.round(next * 10) / 10;
      effectiveFx[k] = Math.round((state.stats[k] - cur) * 10) / 10;
    });
    if (choice.flag) state.flags[choice.flag] = true;
    var npcDelta = 0;
    if (e.npc && state.npcs && state.npcs[e.npc]) {
      npcDelta = (choice.fx.hubungan || 0) + (choice.fx.keluarga || 0) +
                 (choice.fx.kepercayaan || 0);
      remember(state.npcs[e.npc], choice.flag || e.id, npcDelta);
    }
    return { event: e, choice: choice, fx: effectiveFx, fxRaw: choice.fx,
             flag: choice.flag, reply: choice.reply, npc: e.npc,
             npcDelta: npcDelta, stage: stageId,
             stats: state.stats, flags: state.flags };
  }
  function rumourTruthLabel(truth) {
    var t = clamp(Number(truth) || 0, 0, 100);
    if (t < 20) return { truth: t, label: 'hampir pasti bohong', level: 0 };
    if (t < 45) return { truth: t, label: 'gosip lemah', level: 1 };
    if (t < 65) return { truth: t, label: 'setengah benar', level: 2 };
    if (t < 85) return { truth: t, label: 'serius, ada kontak nyata', level: 3 };
    return { truth: t, label: 'hampir pasti, tawaran resmi', level: 4 };
  }

  /* ---------- NPCs: consistent people with memory ----------
     Roles: ayah, ibu, teman, rival, pelatih, pasangan.
     memory: {flags:{}, affection, trust, respect, recentLines:[]}       */
  var NPC_ROLES = ['ayah', 'ibu', 'teman', 'rival', 'pelatih', 'pasangan'];
  var PERSONALITIES = ['hangat', 'tegas', 'lucu', 'ambisius', 'pendiam', 'setia'];
  function makeNPC(role, name, personality, met) {
    return { role: role, name: name || role, personality: personality || 'hangat',
             met: met !== false,
             memory: { flags: {}, affection: 50, trust: 50, respect: 50,
                       recentLines: [], talks: 0 } };
  }
  function createNPCs(names, rng) {
    names = names || {};
    var out = {};
    NPC_ROLES.forEach(function (role, i) {
      var alias = { ayah: names.father, ibu: names.mother, teman: names.friend, pelatih: names.coach, pasangan: names.partner };
      out[role] = makeNPC(role, names[role] || alias[role],
        names[role + 'Personality'] || PERSONALITIES[i % PERSONALITIES.length],
        role !== 'pasangan'); // partner is met later (senior stage)
    });
    if (rng) NPC_ROLES.forEach(function (r) {
      out[r].memory.affection = 45 + Math.floor(rng() * 20);
    });
    return out;
  }
  function remember(npc, flag, delta) {
    if (!npc) return npc;
    npc.memory = npc.memory || { flags: {}, affection: 50, trust: 50, respect: 50, recentLines: [], talks: 0 };
    if (flag) npc.memory.flags[flag] = (npc.memory.flags[flag] || 0) + 1;
    var d = clamp(Number(delta) || 0, -15, 15);
    npc.memory.affection = clamp(npc.memory.affection + d, 0, 100);
    npc.memory.trust = clamp(npc.memory.trust + Math.round(d / 2), 0, 100);
    npc.memory.respect = clamp(npc.memory.respect + Math.round(d / 2), 0, 100);
    return npc;
  }
  function npcRemembers(npc, flag) {
    return !!(npc && npc.memory && npc.memory.flags && npc.memory.flags[flag]);
  }

  /* Dialogue: Indonesian slang by age band + personality + mood, with a
     cooldown ring so lines do not repeat back-to-back. Context:
     {age, mood:'senang|sedih|tegang|netral', topic}                      */
  var LINES = {
    ayah: {
      senang: ['Ayah bangga, Nak. Serius ini.', 'Nah, itu baru anak Ayah.', 'Kerja kerasmu kelihatan hasilnya.'],
      sedih: ['Nggak apa-apa jatuh. Yang penting bangun.', 'Ayah di sini. Cerita aja pelan-pelan.', 'Hari buruk bukan karier buruk.'],
      tegang: ['Tarik napas. Kepala dingin, kaki jalan.', 'Fokus ke tugasmu, bukan ke penonton.', 'Satu momen at a time, Nak.'],
      netral: ['Sudah makan? Badan itu modalmu.', 'Jangan lupa istirahat, jangan sok kuat.', 'Ayah doakan dari rumah.'] },
    ibu: {
      senang: ['Ya ampun, Ibu sampai nangis lihatnya.', 'Anak Ibu memang hebat.', 'Nanti Ibu masakin kesukaanmu ya.'],
      sedih: ['Sini, Ibu temenin. Nggak usah ditahan.', 'Sakitnya sebentar, Nak. Ibu tahu kamu kuat.', 'Istirahat dulu, dunia nggak lari.'],
      tegang: ['Ibu deg-degan di tribun, tapi Ibu percaya.', 'Main yang lepas, jangan takut salah.', 'Doa Ibu nggak pernah putus.'],
      netral: ['Jaga kesehatan ya, jangan begadang.', 'Telepon Ibu kalau ada apa-apa.', 'Makan yang benar, jangan cuma mie.'] },
    teman: {
      senang: ['Gila sih itu tadi, bro!', 'Gas terus, jangan kasih kendor!', 'Traktir dong, bintang baru nih.'],
      sedih: ['Santai, gue di sini. Cerita aja.', 'Hari ini jelek, besok balas.', 'Nggak usah dipendam sendiri, woy.'],
      tegang: ['Tenang, main kayak latihan aja.', 'Gue jagain belakangmu, maju aja.', 'Satu gol lagi, kita bisa.'],
      netral: ['Latihan tambahan sore ini, gas?', 'Jangan lupa tidur, muka lu capek.', 'Kopi dulu sebelum latihan?'] },
    rival: {
      senang: ['Oke, kali ini kamu yang menang. Kali ini.', 'Mainmu bagus. Aku akui itu.', 'Jangan santai, aku ngejar terus.'],
      sedih: ['Jangan nangis di depanku. Bangkit sana.', 'Kalau kamu menyerah, kemenanganku nggak ada artinya.', 'Cedera itu musuh kita berdua. Cepat sembuh.'],
      tegang: ['Di lapangan kita musuh. Di luar, terserah.', 'Jangan kira aku bakal ngalah.', 'Aku tahu kelemahanmu, hati-hati.'],
      netral: ['Latihan lagi? Aku juga.', 'Posisimu belum aman, ingat itu.', 'Sampai ketemu di pertandingan.'] },
    pelatih: {
      senang: ['Itu standar yang saya mau. Pertahankan.', 'Bagus. Sekarang naikkan lagi levelnya.', 'Kerja bagus. Jangan cepat puas.'],
      sedih: ['Kepala tegak. Evaluasi, bukan meratap.', 'Kesalahan itu data. Pakai untuk belajar.', 'Saya tetap percaya sama kamu. Buktikan.'],
      tegang: ['Disiplin posisi. Jangan terpancing.', 'Komunikasi! Lapangan itu bukan perpustakaan.', 'Tekan saat pemicunya datang, bukan asal lari.'],
      netral: ['Tidur cukup, makan benar, datang tepat waktu.', 'Tonton rekaman pertandinganmu semalam.', 'Kaki lemahmu masih PR.'] },
    pasangan: {
      senang: ['Aku bangga banget sama kamu.', 'Rayakan yuk, sederhana aja.', 'Semua capekmu terbayar ya.'],
      sedih: ['Sini, cerita. Aku dengerin.', 'Kamu nggak harus kuat terus di depan aku.', 'Istirahat dulu. Aku yang urus sisanya.'],
      tegang: ['Aku di tribun. Main lepas aja.', 'Deg-degan sih, tapi aku percaya kamu.', 'Fokus ya, habis ini kita makan enak.'],
      netral: ['Jangan lupa kabarin kalau sudah sampai.', 'Jadwalmu padat, tapi kita atur waktu ya.', 'Sudah minum air yang cukup?'] }
  };
  var AGE_OPENERS = {
    anak: ['', 'Eh, ', 'Wah, '],
    remaja: ['', 'Bro, ', 'Eh serius, ', 'Gila sih, '],
    dewasa: ['', 'Dengar ya, ', 'Serius ini, '],
    veteran: ['', 'Dulu waktu muda, ', 'Percaya deh, ']
  };
  var PERSONALITY_TAILS = {
    hangat: ['', ' Semangat ya.', ' Kami semua dukung kamu.'],
    tegas: ['', ' Nggak ada alasan.', ' Disiplin itu kuncinya.'],
    lucu: ['', ' Jangan sampai masuk meme ya.', ' Santai kayak di pantai.'],
    ambisius: ['', ' Target berikutnya lebih tinggi.', ' Jangan berhenti di sini.'],
    pendiam: ['', ' Itu saja.', ' Kamu paham maksudku.'],
    setia: ['', ' Aku selalu di pihakmu.', ' Apa pun hasilnya, kita hadapi bareng.']
  };
  var DIALOGUE_CACHE = {}; /* lazy: combo tables built on first use */
  function ageBand(age) {
    if (age == null || age < 12) return 'anak';
    if (age < 20) return 'remaja';
    if (age < 34) return 'dewasa';
    return 'veteran';
  }
  function dialogue(npc, context, rng) {
    context = context || {};
    var role = (npc && npc.role) || 'teman';
    var mood = LINES[role] && LINES[role][context.mood] ? context.mood : 'netral';
    var base = (LINES[role] || LINES.teman)[mood];
    var band = ageBand(context.age);
    var personality = (npc && npc.personality) || 'hangat';
    var tails = PERSONALITY_TAILS[personality] || PERSONALITY_TAILS.hangat;
    var cacheKey = role + '|' + mood + '|' + band + '|' + personality;
    var combos = DIALOGUE_CACHE[cacheKey];
    if (!combos) {
      combos = [];
      base.forEach(function (line) {
        AGE_OPENERS[band].forEach(function (op) {
          tails.forEach(function (tail) {
            var text = (op && line.charAt(0) === line.charAt(0).toUpperCase() && op.trim().slice(-1) === ',')
              ? op + line.charAt(0).toLowerCase() + line.slice(1) + tail
              : op + line + tail;
            combos.push(text);
          });
        });
      });
      DIALOGUE_CACHE[cacheKey] = combos;
    }
    var recent = (npc && npc.memory && npc.memory.recentLines) || [];
    var fresh = combos.filter(function (c) { return recent.indexOf(c) === -1; });
    var chosen = pick(rng, fresh.length ? fresh : combos);
    if (npc) {
      npc.memory = npc.memory || { flags: {}, affection: 50, trust: 50, respect: 50, recentLines: [], talks: 0 };
      npc.memory.recentLines = (npc.memory.recentLines || []).concat([chosen]).slice(-8);
      npc.memory.talks = (npc.memory.talks || 0) + 1;
    }
    return { speaker: (npc && npc.name) || role, role: role, mood: mood,
             ageBand: band, personality: personality, text: chosen };
  }

  /* ---------- ancestry naming ----------
     Parents' origins first; child's name follows birth country + father/
     mother origin (diaspora logic). Pools are plausible, not exhaustive. */
  var NAME_POOLS = {
    Indonesia: { male: ['Bima','Rizky','Fajar','Dimas','Galih','Bagas','Yoga','Ilham','Raka','Andika'],
      female: ['Sinta','Ayu','Dewi','Rina','Putri','Intan','Maya','Sari','Laras','Nadia'],
      family: ['Pratama','Saputra','Nugroho','Hidayat','Ramadhan','Wijaya','Kusuma','Firmansyah','Utama','Pangestu'] },
    England: { male: ['Oliver','Harry','Jack','George','Alfie','Charlie','Leo','Archie','Freddie','Arthur'],
      female: ['Amelia','Isla','Olivia','Ava','Sophia','Grace','Freya','Ivy','Ella','Mia'],
      family: ['Smith','Jones','Taylor','Brown','Williams','Wilson','Johnson','Davies','Robinson','Wright'] },
    Netherlands: { male: ['Daan','Sem','Lucas','Finn','Milan','Luuk','Bram','Jesse','Tim','Stijn'],
      female: ['Emma','Tess','Sophie','Julia','Mila','Zoë','Eva','Lotte','Fleur','Noor'],
      family: ['de Jong','Jansen','de Vries','van den Berg','Bakker','Visser','Smit','Meijer','de Boer','Mulder'] },
    Spain: { male: ['Hugo','Mateo','Lucas','Leo','Manuel','Pablo','Alejandro','Álvaro','Adrián','David'],
      female: ['Lucía','Sofía','Martina','María','Julia','Valeria','Emma','Carmen','Alba','Daniela'],
      family: ['García','Rodríguez','González','Fernández','López','Martínez','Sánchez','Pérez','Gómez','Martín'] },
    Brazil: { male: ['Miguel','Arthur','Gael','Heitor','Theo','Davi','Bernardo','Gabriel','Rafael','Lucas'],
      female: ['Alice','Sophia','Helena','Valentina','Laura','Isabella','Manuela','Júlia','Heloísa','Luiza'],
      family: ['Silva','Santos','Oliveira','Souza','Rodrigues','Ferreira','Alves','Pereira','Lima','Gomes'] },
    Japan: { male: ['Haruto','Sota','Ren','Yuto','Hinata','Sora','Riku','Kaito','Yuki','Daiki'],
      female: ['Himari','Aoi','Mei','Yui','Hina','Sakura','Rin','Akari','Yuna','Mio'],
      family: ['Sato','Suzuki','Takahashi','Tanaka','Watanabe','Ito','Yamamoto','Nakamura','Kobayashi','Kato'] },
    Nigeria: { male: ['Chinedu','Emeka','Tunde','Segun','Ibrahim','Yusuf','Chukwuemeka','Femi','Kayode','Obinna'],
      female: ['Adaeze','Chiamaka','Funke','Blessing','Aisha','Ngozi','Yetunde','Halima','Kemi','Folake'],
      family: ['Okafor','Adebayo','Eze','Balogun','Ibrahim','Ogunleye','Nwosu','Adeyemi','Okonkwo','Bello'] },
    Germany: { male: ['Noah','Matteo','Elias','Finn','Leon','Paul','Jonas','Lukas','Felix','Maximilian'],
      female: ['Emilia','Mia','Hannah','Sophia','Emma','Lina','Ella','Mila','Lea','Marie'],
      family: ['Müller','Schmidt','Schneider','Fischer','Weber','Meyer','Wagner','Becker','Hoffmann','Schulz'] },
    France: { male: ['Gabriel','Léo','Raphaël','Louis','Maël','Noah','Jules','Adam','Arthur','Lucas'],
      female: ['Jade','Louise','Emma','Ambre','Alice','Rose','Anna','Alba','Romy','Lina'],
      family: ['Martin','Bernard','Dubois','Thomas','Robert','Richard','Petit','Durand','Leroy','Moreau'] },
    Argentina: { male: ['Mateo','Benjamín','Santiago','Thiago','Lautaro','Joaquín','Felipe','Valentino','Bautista','Dante'],
      female: ['Sofía','Valentina','Isabella','Catalina','Emma','Martina','Olivia','Delfina','Julia','Renata'],
      family: ['González','Rodríguez','Gómez','Fernández','López','Martínez','Pérez','García','Sánchez','Romero'] },
    Morocco: { male: ['Youssef','Omar','Adam','Rayan','Amine','Mehdi','Sofiane','Bilal','Hamza','Anas'],
      female: ['Fatima','Maryam','Salma','Khadija','Yasmine','Imane','Sara','Nour','Hiba','Aya'],
      family: ['Benali','El Amrani','Haddad','Benjelloun','El Fassi','Alaoui','Berrada','Tazi','Idrissi','Chraibi'] },
    Iceland: { male: ['Jón','Sigurður','Guðmundur','Gunnar','Ólafur','Einar','Kristján','Magnús','Stefán','Jóhann'],
      female: ['Anna','María','Sigríður','Guðrún','Kristín','Helga','Ingibjörg','Jóhanna','Þuríður','Elín'],
      family: ['Jónsson','Sigurðsson','Guðmundsson','Gunnarsson','Ólafsson','Einarsdóttir','Jónsdóttir','Sigurðardóttir','Guðmundsdóttir','Gunnarsdóttir'] },
    International: { male: ['Alex','Sam','Leo','Max','Noah','Adam','Lucas','Elias','Ryan','David'],
      female: ['Anna','Mia','Emma','Sofia','Lena','Nora','Eva','Lina','Maya','Sara'],
      family: ['Novak','Khan','Ali','Costa','Rossi','Kim','Park','Haddad','Silva','Meyer'] }
  };
  function ancestryName(input, rng) {
    input = input || {};
    rng = rng || Math.random;
    var birth = NAME_POOLS[input.birthCountry] ? input.birthCountry : 'International';
    var father = NAME_POOLS[input.fatherOrigin] ? input.fatherOrigin : birth;
    var mother = NAME_POOLS[input.motherOrigin] ? input.motherOrigin : birth;
    var sex = input.sex === 'female' ? 'female' : 'male';
    // Given name: 50% birth country, 25% father, 25% mother.
    var roll = rng();
    var givenOrigin = roll < 0.5 ? birth : (roll < 0.75 ? father : mother);
    var first = pick(rng, NAME_POOLS[givenOrigin][sex]);
    // Surname: mostly father; mixed families sometimes hyphenate.
    var last, surnameOrigin = father;
    var roll2 = rng();
    if (father !== mother && roll2 < 0.25) {
      last = pick(rng, NAME_POOLS[father].family) + '-' + pick(rng, NAME_POOLS[mother].family);
      surnameOrigin = father + '+' + mother;
    } else if (roll2 < 0.15) {
      last = pick(rng, NAME_POOLS[mother].family); surnameOrigin = mother;
    } else {
      last = pick(rng, NAME_POOLS[father].family);
    }
    var mixed = father !== birth || mother !== birth;
    return { first: first, last: last, full: first + ' ' + last,
             givenOrigin: givenOrigin, surnameOrigin: surnameOrigin,
             note: mixed
               ? 'Nama mengikuti asal orang tua (' + father + '/' + mother + ') dan negara lahir (' + birth + ').'
               : 'Nama mengikuti negara lahir (' + birth + ').' };
  }

  /* ---------- global rating display ----------
     One world scale anchored to elite players (88+ = world class).
     provenCap: dominating a weak league proves readiness to step up,
     it does not make a world-class rating. leagueStrength 0..100.     */
  function provenCap(leagueStrength) {
    var s = clamp(Number(leagueStrength) == null || isNaN(leagueStrength) ? 50 : leagueStrength, 0, 100);
    return clamp(Math.round(34 + 0.65 * s), 48, 97); // shared proof cap with career/db
  }
  function ratingDisplay(rating, potential, leagueStrength) {
    var r = clamp(Math.round(Number(rating) || 0), 0, 99);
    var tiers = [
      [91, 'Generasional', '#ffd700'], [88, 'Elite dunia', '#22e07a'],
      [85, 'Kelas Eropa', '#22e07a'], [80, 'Bintang liga', '#7ee787'],
      [73, 'Reguler liga top', '#3d8bff'], [65, 'Liga menengah', '#3d8bff'],
      [55, 'Liga kecil / prospek senior', '#93a5bd'],
      [40, 'Prospek akademi', '#93a5bd'], [0, 'Anak / awal akademi', '#93a5bd']
    ];
    var tier = tiers[tiers.length - 1];
    for (var i = 0; i < tiers.length; i++) { if (r >= tiers[i][0]) { tier = tiers[i]; break; } }
    var cap = provenCap(leagueStrength);
    return {
      value: r, potential: potential == null ? null : clamp(Math.round(potential), r, 99),
      tier: tier[1], color: tier[2], provenCap: cap,
      cappedByLeague: r >= cap - 2,
      label: r + ' · ' + tier[1],
      note: 'Skala dunia: 88+ elite. Batas pembuktian ligamu ±' + cap +
        ' — mendominasi lawan lemah membuktikan siap naik tingkat, bukan kelas dunia.'
    };
  }

  /* ---------- retirement projection (not capped at 38) ----------
     state: {age, position:'GK|DF|MF|FW', injuries:0.., professionalism:0-100,
             level: rating, flags}                                       */
  function retirementProjection(state) {
    state = state || {};
    var age = Number(state.age) || 25;
    var pos = String(state.position || 'MF').toUpperCase();
    var base = pos === 'GK' ? 39 : pos === 'DF' ? 36 : pos === 'MF' ? 35 : 34;
    var injuries = clamp(Number(state.injuries) || 0, 0, 12);
    var pro = clamp(Number(state.professionalism) == null || isNaN(state.professionalism) ? 60 : state.professionalism, 0, 100);
    var level = clamp(Number(state.level) || 65, 30, 99);
    var centre = base - injuries * 0.7 + (pro - 60) / 12 + (level - 70) / 15;
    var low = Math.max(age + 1, Math.round(centre - 2));
    var high = Math.max(low + 1, Math.round(centre + 2));
    var legacy = [];
    if (state.flags && state.flags.lisensiPelatih) legacy.push('pelatih');
    if (level >= 80) legacy.push('pundit', 'duta klub');
    if (state.flags && state.flags.akademiNama) legacy.push('akademi atas namamu');
    if (!legacy.length) legacy.push('pelatih akademi', 'mentor pemain muda');
    return {
      estimatedAge: Math.round(centre), range: [low, high],
      yearsLeft: Math.max(0, Math.round(centre) - age),
      legacyPaths: legacy,
      text: 'Proyeksi pensiun sekitar umur ' + Math.round(centre) +
        ' (rentang ' + low + '–' + high + '), bukan batas kaku 38. ' +
        (pos === 'GK' ? 'Kiper elite bisa bermain melewati 40. ' : '') +
        (injuries >= 4 ? 'Riwayat cedera menarik proyeksi lebih awal; jaga badanmu. ' : '') +
        (pro >= 80 ? 'Profesionalisme tinggi memperpanjang kariermu. ' : '') +
        'Setelah peluit terakhir: ' + legacy.join(', ') +
        ', plus laga perpisahan dan warisan di kampung halaman.'
    };
  }

  var FCLife = {
    STAGES: STAGES, EVENTS: EVENTS, STAT_KEYS: STAT_KEYS,
    NPC_ROLES: NPC_ROLES, PERSONALITIES: PERSONALITIES,
    NAME_POOLS: NAME_POOLS,
    mulberry32: mulberry32, stageById: stageById, stageForAge: stageForAge,
    stageForState: stageForState, stageLabel: stageLabel,
    unlocksForStage: unlocksForStage, isUnlocked: isUnlocked,
    STAT_STAGE_CAPS: STAT_STAGE_CAPS, PERF_KEYS: PERF_KEYS,
    statCapFor: statCapFor, diminishingFactor: diminishingFactor, STAGE_GROWTH: STAGE_GROWTH,
    CULTURE_CONTEXTS: CULTURE_CONTEXTS, cultureContext: cultureContext,
    eventsForStage: eventsForStage, eventCounts: eventCounts,
    auditReachability: auditReachability, partnerMet: partnerMet,
    pickEvent: pickEvent, pickEventForAge: pickEventForAge,
    applyChoice: applyChoice, defaultStats: defaultStats,
    renderText: renderText, rumourTruthLabel: rumourTruthLabel,
    createNPCs: createNPCs, makeNPC: makeNPC, remember: remember,
    npcRemembers: npcRemembers, dialogue: dialogue, ageBand: ageBand,
    ancestryName: ancestryName, ratingDisplay: ratingDisplay,
    provenCap: provenCap, retirementProjection: retirementProjection
  };
  root.FCLife = FCLife;
  if (typeof module !== 'undefined' && module.exports) module.exports = FCLife;
})(typeof window !== 'undefined' ? window : globalThis);
