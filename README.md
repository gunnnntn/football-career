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
