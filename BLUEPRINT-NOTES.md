# Football Career Blueprint Notes

Status: concept discussion only; Gun has not ordered a build yet. Private game for Gun only ("cuman untuk saya doang"), not for public release or bounty submission unless Gun later changes that. Gun intends it as an app to accompany Ramadan ("buat nemenin bulan puasa"); Ramadan 1448 H is expected around 8-9 February 2027 in Indonesia, pending official confirmation, so design for offline portrait phone play and low battery use. Gun corrected the session design: not short sessions; one long session/career of about 6 hours. Autosave still protects progress if he pauses, but content pacing must support a marathon sitting. No Ramadan reminders/notifications; Gun said he remembers himself.

## Locked direction from Gun
- Text-based football career journey, but not entirely text; important moments are visual.
- Player starts as a baby and grows gradually through childhood, school, academy, debut, peak, veteran, and retirement.
- Progression must not be instant and must not overload the player with everything at once; systems unlock by life stage.
- One career should support about 6 hours of play because football fans like depth.
- Consistent NPCs with personalities, memory, natural Indonesian slang where appropriate, and offline in-game dialogue logic.
- Relationship path: meeting, dating, marriage, children; partner affects mentality/focus and transfer decisions.

## Real football base data (Gun, 2026-12-21)
- Use real football base data: countries, federations, leagues/divisions, clubs, stadiums, coaches, players, national teams, domestic/continental/world competitions, promotion/relegation, transfers, contracts, injuries, retirements, and youth progression.
- Starting data should match real football; after the career begins, simulated results may diverge because of player choices.
- Real players age, move, decline, and retire across seasons; new generations enter.
- Gun first suggested slightly altered names/logos/jerseys (example: Erling Haaland -> "Esling Haaland"), then clarified the game is private for him only and chose exact real names instead: players, clubs, countries, and competitions display with their real names. Club crests and jerseys should be recreated as closely as practical for private use.
- Safety note: because this is private-only, exact real names/data are the blueprint direction. If Gun later wants public release or bounty submission, revisit licensing and switch to aliases/original crest-jersey designs before publishing.

## Character creation
- Player chooses starting country themselves (Gun chose this over fixed Indonesia or random country) and can customise their own name. After that, the rest is random and follows the birthplace/country context: birthplace/city, parents, siblings, family economy, language/culture, body/talent, dominant foot, natural position tendencies, local favourite club, school, youth football, local clubs/leagues, national-team path, and route abroad.

## Physical generation: all countries
- Every selectable country needs its own physical-generation profile: adult height distribution by sex/cohort, skin-tone variation, hair/eye variation, body-type tendencies, regional/ethnic diversity, migration/mixed-parent possibilities, and nutrition/health effects. Birthplace sets probabilities, never one fixed appearance.
- Parents are generated first or alongside the child so height, skin tone, hair, and facial/body tendencies are inherited plausibly; country/region data shapes the parent pool.
- Indonesia is only one example below; the same system applies to every country in the database.

### Example: Indonesia
- Adult male height should be generated around Indonesian population data, not a fixed number: all-adult average about 163 cm, younger cohorts around 166 cm at age 19. For a football career, centre potential near 166 cm with most outcomes roughly 158-175 cm and rare taller/shorter outliers; parents, nutrition, health, and training modify growth.
- Skin tone should vary: Indonesian samples commonly fall in Fitzpatrick III-V, with IV often most common. Game approximation: light-medium brown / sawo matang most often, with lighter and darker brown outcomes depending on family/region and sun exposure. Do not assign one uniform skin colour to a country.

## Birth year
- Gun chose random birth year from 2000 through the current year (2026 at design time): "Untuk lahir dari tahun 2000 sampe sekarang aja random." Each new career rolls a birth year in that range, so the football era, real-player ages, clubs, and competitions follow that starting year.

## Open decision
- Reroll rule for the random start: unlimited reroll, maximum three rerolls, or one random result and immediately play. Gun has not chosen yet.

## Football finances must match reality (Gun, 2026-12-21)
- Club finances follow real football by country, league, club size, and era/year: revenue, wage bill, transfer budget, debt/owner funding, sponsorship, ticket income, TV/broadcast money, prize money, academy costs, and financial rules where applicable.
- Transfer system uses realistic market values, transfer fees, release clauses, loan fees, sell-on clauses, agent fees, signing bonuses, contract length, wage structure, bonuses, image rights, and negotiation limits. Rich clubs can outbid poor clubs; small clubs must sell to survive.
- Player wages progress realistically: academy allowance, youth contract, first professional wage, squad-player wage, star wage, superstar wage, veteran decline. No sudden unrealistic riches.
- Money values change by birth/start year and season: 2000-era fees/wages are far below 2026 values; inflation and league growth continue during the career.
- Currencies and purchasing power differ by country; display local currency with conversion where useful.
- Financial consequences matter: overspending can force sales, embargoes, points deductions or administration where rules exist; relegation cuts income; European/continental qualification raises income; helping family, lifestyle, property, cars, charity and investments use realistic prices.

## Generational regeneration and academy data (Gun, 2026-12-21)
- If the player is born in a later year such as 2026, by adulthood the football world must have regenerated realistically: current stars age, decline, retire or become coaches/pundits; today's academy and youth players become the senior generation.
- Use real academy/youth-player data wherever available: club academy, age group, position, nationality, dominant foot, potential range, and progression path. Known wonderkids and academy prospects are seeded into the future simulation.
- Where real academy data is unavailable or incomplete, generate random youth prospects using club academy quality, country football strength, local population/culture, scouting network, facilities, and era. Random prospects must have plausible names for their country/region and varied potential; most do not become stars.
- Children of famous footballers may also enter football: e.g. children of Ronaldo, Messi and other stars can appear as academy prospects with inherited physical/technical tendencies, famous surname pressure, media attention, and comparison to their parent. This is probabilistic, not guaranteed: some become stars, some ordinary professionals, some quit or choose another path. Publicly known academy children use real identity where appropriate for this private game; unknown future children are simulated prospects rather than claimed facts.
- Every season new youth intakes arrive, older players retire, and national teams regenerate from academy/professional pools so a 2026-born career still has a living football world in the 2040s-2060s.

## Five approved additions + dynamic team hierarchy (Gun, 2026-12-21)
Gun approved adding these five:
1. Era/world events by birth year: technology, football culture, prices, media and daily life follow the years the player grows through.
2. Uneven physical growth: growth spurts, puberty, temporary coordination loss, late/early developers, changing speed/strength balance among peers.
3. Scouts and trials: scouts watch specific school/village/youth matches, invite trials, accept/reject/ask the player to return later.
4. Academy release and non-linear careers: the player can be released by a big academy, drop to smaller clubs/lower leagues, and climb back.
5. Real country/league rules: work permits, homegrown quotas, foreign-player limits, squad registration, youth rules and shirt-number rules differ by league/country.

Team hierarchy is dynamic and partly random, not fixed by position:
- Some hierarchy is real seniority/star status/coach trust; some is earned by skill and form.
- Penalty/free-kick/corner takers are chosen by relevant skill, composure, confidence, recent success/misses, seniority, coach instruction, match pressure, score/time, crowd, fatigue/injury and personality.
- A non-striker who is the best penalty taker can become the penalty taker. A striker who is normally good at penalties may refuse or be passed over in a match where his mentality/confidence is low.
- Players can volunteer, insist, defer, argue, or lose trust depending on outcome and dressing-room relationships. The same dynamic applies to captaincy, set pieces, penalty shootouts and late-game responsibility.

## Dual nationality / diaspora follows the real world (Gun, 2026-12-21)
- Citizenship is generated from real-world logic: birth country, parents' nationalities/birthplaces, grandparents, family migration history, residence, naturalisation, and each country's citizenship law. Some countries allow dual citizenship, some restrict it, some require choosing/renouncing at adulthood, and some grant citizenship by descent only for limited generations.
- Diaspora identity is simulated culturally as well as legally: language at home, family customs, food, religion/community where relevant, visits to ancestral country, media/fan pressure, and feeling between two homes.
- National-team eligibility follows FIFA-style rules for the era: holding nationality plus a genuine link through birth in the territory, a biological parent born there, a grandparent born there, or qualifying residence. Naturalisation/residence routes take years and cannot be instant.
- Youth/friendly appearances, official competitive caps, cap-tying, and one-time association switch rules matter. A player may be courted by two federations, delay choosing, choose one, or switch only if the rules at that time allow it.
- Club registration also uses nationality/passport status: EU/non-EU or local/foreign slots, work permits, homegrown status and league registration can change because of dual nationality.

## Additional approved life/career features (Gun: "Tambah tambah", 2026-12-21)
Priority five: parents' sacrifices; transfer rumours with truth levels; simultaneous matches affecting title/relegation races; records and awards; football rule/format changes over time.
Also added: first ball/boots as keepsakes; school/teachers/exams; era-appropriate commentary and media; medicals and contract negotiation failures; strange match events (floodlights, weather, postponements, pitch invasion); anti-doping, concussion, heart screening, mental health and burnout; family in the stands and child mascots; hometown mural/street/academy naming; farewell/testimonial match, guard of honour and retired shirt.

## Scope audit decisions (Gun, 2026-12-21)
Gun approved cutting/postponing: exact club crests/jerseys, detailed club accounting, and manager mode. Remaining audit fixes are to be applied by Muse:
- Tiered database depth instead of every country equally detailed.
- Real academy data for major academies/known prospects; plausible generated prospects elsewhere.
- Citizenship patterns plus specific rules for playable/diaspora-important countries.
- Visual moments are clean 2D pitch scenes, not full 3D matches.
- Relationship/family is important-events depth, not a second life simulator.
- Era database snapshots roughly every five years, simulation fills intervening seasons.
- Six-hour pacing budget: baby-primary school ~45 min, junior high-academy ~75 min, debut-peak ~3 hours, veteran-retirement ~45 min, with autosave.
- Star children: public academy identities where appropriate; otherwise simulated future prospects, not claimed facts.
- Failure careers remain playable with comeback routes through smaller clubs, lower leagues, new positions or new countries.
- Event/NPC text uses memory, variation and cooldowns to avoid repetition.
- Offline, lightweight phone performance and save/database size are hard constraints.
- Reroll rule fixed by Muse under Gun's instruction: maximum three rerolls of the random start.
- Club identity uses colours/initials/simple shirt patterns instead of exact crests/jerseys. Finances use realistic budgets/wage limits/transfer tiers/inflation/consequences, not detailed accounting. No manager mode in version one; retirement legacy/endings only.

## Visual direction correction: anti-AI-slop (Gun, 2026-12-21)
Gun rejected the first 2D mockup as very AI-slop: generic flat vector character, beige rounded cards, stock icons, symmetrical template UI. Do not use that direction.
Approved direction to explore: Indonesian football newspaper / matchday programme meets tactical chalkboard. Newsprint texture, black ink, deep pitch green, one red accent, asymmetric editorial grid, thin rules, condensed headline typography, mono data labels, halftone crowd, ink crosshatching, imperfect hand-drawn linework, specific tense moments. No cute vector, no rounded beige stat cards, no stock icon grid, no generic mobile buttons. Final UI text must be rendered by the app, never baked into generated art.
- Gun further corrected the visual: no illustrated people. Match moments use simple tactical dots (red vs blue) on a pitch diagram, with the player highlighted and numbered/labelled where needed.
- Dot movement and tactics must be realistic, not random wandering: formations and roles, build-up, pressing triggers, defensive block height, compactness, width/depth, rotations, overlaps/underlaps, third-man runs, counter-pressing, transitions, rest defence, offside line, marking, set-piece routines, substitutions, stamina, scoreline/time game state, coach instructions, opponent adaptation, and individual attributes/personality. The player's dot movement and choices must fit the team's tactical plan and the player's role.
- Match moments are watched as animated numbered red/blue dots moving according to the tactical phase, then pause at the player's decision point; after the choice, animation resumes and shows the consequence.
- Pitch orientation: vertical/portrait is Gun's preferred default; provide both vertical and horizontal pitch views with an in-game toggle, preserving the same tactical simulation and dot positions.
- Matches simulate automatically with animated tactical dots. Play pauses only when the player's character faces an important decision; routine actions continue automatically according to role, attributes, personality and coach instructions. After the player chooses, simulation resumes and shows consequences.
- Important in-match decisions have a 3-second timer. If Gun does not choose in time, the game randomly selects one of the presented decisions and play resumes.
- Opponents must not be easy: they press with triggers, intercept, tackle, protect central space, adapt to the player's habits, exploit weak flanks/full-backs pushed high, and launch fast counter-attacks after winning the ball. Difficulty scales by opponent quality, coach, form, fatigue, scoreline and competition level, without cheating attributes.
- Match audio: stadium crowd ambience that rises with danger, referee whistle, kick/pass sounds, gasps for chances, goal roar and celebrations, boos/whistles for fouls or away goals, chanting in big matches, and volume/mute controls. Audio intensity follows match state and stadium size.
- Player names must be visible beside the numbered dots during matches (short names, with tap for full detail), not hidden behind taps only.
- The character's match position is respected: a goalkeeper stays in goal/box and moves like a goalkeeper; defenders, midfielders and forwards stay in their tactical zones/roles unless the coach changes role/formation or a realistic game situation pulls them out temporarily.
- Coach tactical identities matter: one/two-touch quick-release possession, slow possession, direct counter-attack, gegenpressing, low block, long ball/target man, wing overloads, inverted full-backs, man-marking, zonal marking, etc. Coaches instruct players not to hold the ball too long where that is the system; holding it can draw pressure, break rhythm, anger the coach and reduce trust. The character must adapt when transferring between coaches/systems.
- Generated names must fit country/region and family ancestry. Parents are generated with nationalities/origins first; children's names follow birth country plus father's/mother's origin and diaspora culture. Example: an Indonesian-sounding name in England is plausible when a parent is Indonesian/diaspora, not as a random native English name. Apply to player family, NPCs, academy prospects and regenerated players.
- Gun rejected newspaper UI as ugly/lacking. Use modern dark football-game UI: near-black/navy stadium background, electric green accent, bold condensed headings, clean panels, stat bars, bottom navigation, clear match HUD. Simple and readable, not beige newspaper and not generic AI template.
- Player ratings use one global world scale anchored to real elite players. Small-league performance must not inflate rating easily: growth is weighted by league/club/opponent strength, minutes, age curve, potential, training quality, consistency and performance versus expectation. Dominating a weak league proves readiness for a step up, not world-class rating; big jumps require proving it against stronger opposition/competitions.
- Career length is not capped at 38. Retirement age depends on position, body, injuries, professionalism, level and choices: some end in their 20s/early 30s, elite durable players/GKs can play past 40. After playing career, legacy continues through farewell, honours, family/child, pundit/coach/academy paths in endings. UI journey must show current age/stage and next milestone, not a fixed 38-year limit.
- App UI must never overlap. QA every screen at narrow phone widths and larger text: no text over text, buttons over panels, names over dots unreadably, HUD over pitch/choices, or bottom navigation covering content. Use responsive layout, wrapping, scroll space and safe padding; inspect screenshots before delivery.

## Prototype v1 built (2026-12-21)
Playable offline prototype at `index.html` (single file, no external assets): character creation for 10 countries with ancestry-based naming (parents generated first; diaspora/mixed names follow father/mother origins), max 3 rerolls, life stages baby→academy with remembered choices, debut match with numbered named red/blue dots, vertical/horizontal pitch, 3-second personality-weighted decision timeout, stadium WebAudio, autosave/export/import. UI: modern dark stadium theme (Gun rejected newspaper/beige), player dashboard with rating/potential, objective card, journey progress, bottom navigation, anti-overlap responsive rules. Rating: one global world scale with league proven-cap (small leagues cannot inflate rating; growth weighted by league strength). Retirement not capped at 38. Honest limit: vertical slice ending at debut, not yet the full 6-hour/database-complete career.

## Prototype v2 built (2026-12-21, 5-agent parallel)
Database tiered seed (34 countries, 39 leagues, 167 clubs, 365 real players, 26 competitions, 46 academy prospects, 15 star-children, era snapshots), career engine (seasons/standings/transfers/loans/contracts/awards/national team/retirement/legacy), tactical dot match engine (named/numbered, coach identities, press/counter, 3s personality timeout, penalty hierarchy), 89 life events + NPC slang memory, QA harness. Integrated single-file offline index.html (~455KB): baby→debut→professional seasons hub, database search, key-match dot view, life events, autosave/export/import. Standards applied: no overlap, hierarchy/one-focus screens, limited palette, balance simulation, autosave/offline, accessibility labels, QA fix loop. Honest limits: curated seed not exhaustive DB, continental cups/work-permit rules not fully simulated, filler clubs pad thin leagues.

## Kartu gacha — meriah terkendali (Gun, 2026-12-24, aturan anti-AI-slop)
Detail kecil dirancang sebelum bangun; angka peluang TIDAK berubah (biasa 61,15% · langka 25% · epik 10,5% · legendaris 2,5% · mythic 0,75% · secret 0,1% — secret tetap tersembunyi dari daftar, peluangnya baru tampil sebagai catatan reveal sesudah didapat).
- Hierarki kartu (atas→bawah): rarity besar → peluang → bintang (biasa 1 … secret 6) → visual utama bola bercahaya → nama kemampuan → deskripsi → baris fisik/bakat/sinergi/efek → chip bonus → catatan reveal.
- Kemeriahan naik bertingkat, warna efek = warna rarity (disiplin, bukan pelangi): biasa polos; langka glow lembut; epik sinar pelan + 4 partikel; legendaris sinar + 8 partikel + kilau foil menyapu; mythic 14 partikel + permata sudut; secret hitam-emas paling heboh: sinar berputar, 22 partikel emas, foil, permata sudut, glow bernapas.
- Reveal: kartu pop-in berirama + bunyi chime naik bertingkat sesuai rarity; prefers-reduced-motion mematikan animasi. Teks tidak boleh overflow di HP 360px (overflow-wrap), teks penting tetap terbaca di tengah kemeriahan.
