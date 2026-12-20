# Changelog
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
