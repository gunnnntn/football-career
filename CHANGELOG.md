# Changelog
## DOT perfect + tactical movement research (2026-12-21)
- Research (TACTICS-RESEARCH.md, web + social tactical breakdowns, patterns applied in own words): five vertical lanes, width/depth pinning, compact lines (~10-12m), pressing triggers + 5s counterpress, low/mid/high block by coach + score state, build-up 3-2 with split CBs/pivot/inverted fullback, fullback overlap/underlap/invert (only one goes), rest defence 3+2, striker pin vs false-9, third-man combinations, midfield rotation, final-third box occupation, set-piece zones (near/penalty/far/edge + rest defence 2+1, zonal six-yard + markers + outlets), sweeper GK, recovery runs, step-up offside trap.
- Engine: tacticalRoles per player, pressTrigger + shape metrics (length/width/line gap/rest defence/block) + live stats/events exposed in render state; new formations 4-1-4-1, 3-4-2-1, 4-2-2-2, 5-4-1; finishing recalibrated for the stronger shape (sim ~3.3 goals/match, offsides ~2/match, counter shots 22%).
- DOT UI (30 lacks): big score/clock scorebug with club crests/initials, formations, stadium/weather/referee/attendance, club colours+stripes with kit-clash away colours, clear ball with trail/shadow, label collision solver, striped textured pitch, live stats (possession/shots/on target/xG/pass accuracy/corners/fouls/offsides), momentum, live user rating + stamina, shape panel, commentary panel, timeline, half stats, event cards (goal/card/sub/offside), attack chevrons, carrier/pressing markers, KAMU tag, stamina arcs, yellow-card markers, shadows, smooth interpolated movement, zones/offside/heatmap toggles, goal replay (auto + manual), stadium audio cues + optional commentary voice, in-match settings, compact controls, walkout transition, true full view.
- Tests: match 16 (incl. tactical movement roles/triggers/shape), regression 27; headless browser playtest to minute 59 portrait + landscape/heatmap, screenshots football-dot-perfect.png + football-dot-landscape.png, no page errors (AudioContext autoplay notice only).
## Match-by-match season + DOT settings (2026-12-21)
- Season is now match-by-match: selection (starter/sub/unused/injured) is decided before each result; every starter match shows the DOT tactical match by default and the DOT scoreline/minutes/goals/assists are recorded into season stats, standings, form, coach trust and injury rolls. Sub/unused/injured matches resolve with a summary card. Mid-season save/resume keeps the exact pending match (seasonRun in career save).
- Gameplay settings (persisted): mode all-starter DOT / key matches only / important moments only (fast-forward between decisions) / full-season sim; DOT speed 1/2/4/8x; display full-screen/full view or inline; portrait/landscape; auto-pause decisions (3s) on/off; pause on goal; player name labels on/off; auto-continue non-starter summaries.
- DOT view: full comfortable view (native fullscreen + full overlay fallback), larger canvas, soft eye-comfortable pitch stripes, readable names with anti-collision label placement, all 22 players move automatically, pause/speed/orientation/fullscreen/skip controls, no horizontal overflow at 412px (autotest) and 360px settings screenshot.
- Match engine now credits assists (last completed pass before a goal).
- Tests: career 21 (incl. match-by-match starter/DOT/resume + injured accounting), match 15, regression 27; browser autotest 3 starter DOT matches resolved + summaries, overflow 0, no uncaught errors.
## Refine/detail pass (2026-12-21)
- OVR research applied (OVR-RESEARCH.md): position-weighted OVR, role peak ages (FW/wing ~25, CB 26-31, GK latest), attribute-family ageing, potential as ceiling, league strength changes proof/opportunity not OVR inflation. Early-stat inflation fixed: age/stage caps + diminishing returns in career, life, and the index life path; no 99 at debut (sim rating@20 p50 61.7, max 62.9).
- Database: AS Monaco labelled home MC / association FR (Ligue 1), invented Monaco national team removed (219 national teams), 16 cross-border clubs split home/association, honest leagueSize vs catalogCount/coverage (326/339 catalog-complete, 13 mismatches flagged not invented), 186 curated-approx club colour/stadium entries, generic stadiums/colours explicitly flagged, 2026 snapshot ageing/regeneration API (advanceSnapshot/regenIntake, labelled generated-regen youth). Israel not added per Gun.
- Match: commentary/decisions/coach labels in Indonesian, dot-label collision placement, offside from line/pass geometry, counters genuinely dangerous, coach-style balance simulated, accessible textual match state.
- Life/UI: unreachable events reachable, culture-parameterised context (not Indonesia-only), accessibility (focus-visible, contrast, reduced motion, 44px targets, aria-live, zoom allowed), database search debounce/idle render, club stadium/league-count and player snapshot-age shown.
- Tests: db 79, career 19, life 15, match suite, regression 27 checks pass. QA harness 36 PASS / 4 WARN / 2 FAIL (db vm load timeout under VM load; db loads and tests pass standalone).
## QA deep-fix pass (2026-12-21)
- 16-agent audit + own playtest; fixed save/import validation + XSS escaping, resume routing, life/debut farming, reroll persistence, QA-hook overwrite.
- Database: club strength no longer alphabetical, squad composition/GK share, nationality rating cap, random names (no surname pile-up), real players linked by clubId, search relevance + diacritic folding, duplicate competitions removed.
- Career: promotion/relegation from DB movement rules, contract expiry release, player impact on results, free-agent offers, stale/retired transfer guards, training focus/injury fixes, old-save defaults.
- Match: CB/DM/AM role mapping, personality scale, kickoff crash guard, penalty/card rates, dt substeps; key match runs to full time; horizontal pitch true rotation (text readable); decision scrolls into view.
- Life: NPC parent names wired, partner gating, duplicate-choice guard, hub life event once per season with full stat sync.
- Regression tests added: src/regression.test.mjs.
## v2 (2026-12-21)
- 5-agent expansion: database, career engine, match engine, life/story/UI, QA.
- Professional career after debut: seasons, standings, transfers, national team, retirement, legacy.
- Database search screen; key-match tactical dots; 89 life events.
- Balance tuning: elite growth ceiling, retirement longevity, match goals.
## v1 (2026-12-21)
- Baby→debut vertical slice, named dot match, 3-second decisions, autosave.
## v3 database 25-agent expansion (2026-12-21)
- Integrated 25 non-overlapping scopes (regions, players, academy, competitions, club metadata, league rules, name pools, balance, performance, QA).
- Expanded to 220 countries/football nations, 339 leagues, 4,746 clubs, 40,660 player records: 951 real-seed + 39,709 labelled generated fillers; 185 competitions; 119 academy prospects.
- Fixes from audits: unified proof cap, generated-rating/position balance, name-pool token bug, diacritic/token search with country names, slim autosave (fresh pro save ~16k chars vs ~368k), corrupt-save backup.
## v3 database (2026-12-21)
- Expanded to 185 countries/football nations, 208 leagues, 1,682 clubs, 24,311 player records.
- 365 real-seed players retained and labelled; 23,946 deterministic generated squad fillers labelled `generated-filler`.
- Full major-club squads, national-team pools, youth/academy players, lower-league coverage.
- Indexed career lookups so the larger database keeps season simulation fast.
- Database search shows real vs generated counts and labels every player.
