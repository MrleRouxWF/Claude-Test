# Beer 1000: notes for Claude

A PWA for a group of three friends logging beers toward 1,000 different beers in 2027 (practice run before
then). The README is the user-facing guide; this file is for working on the code.

## Status

- The app, schema and tests are complete and passing locally against a fake Supabase.
- **The Supabase project is live**: `beer-1000` (London, free plan); URL and publishable key in
  `public/app-config.json`. It was set up through the Supabase connector (MCP): it runs SQL but can’t change auth
  settings, so “Confirm email” was switched off by hand in the dashboard. This repo’s cloud environment couldn’t
  reach `*.supabase.co` or `api.supabase.com` (network policy).
- **Migrations `0001_init.sql` to `0004_link_typed_places.sql` are live** (0002 since 8 December 2026, 0003 and 0004
  since 9 December 2026, all through the connector, checked function by function against a local load). On a project
  without 0002 the app gets a 404 from `get_lists` and shows “Lists aren’t switched on yet” (`listsOff`); without
  0003, sharing and reading the group’s map places fail silently and everything else works; without 0004, a typed-in
  place is still listed once but never linked (0001’s `resolve_venue` ignores the map ref when the id is known).
- Use the publishable key (`sb_publishable_…`), never the legacy `anon` JWT: Supabase retires legacy keys at the end
  of 2026.
- Security Advisor’s “SECURITY DEFINER function executable” warnings are by design (each public function calls
  `private.require_member()`; `check_invite` is for sign-up). Never revoke them.
- Hosting: Netlify project `beer-1000` (`https://beer-1000.netlify.app`), linked to this repo: Netlify builds `main`
  on every push using `netlify.toml`, and by default pull requests get Deploy Previews (public links that use the live
  database). Each production deploy costs 15 of the team’s monthly credits. Don’t deploy by hand (the Netlify
  connector’s upload command) unless asked: the live site should always be `main`.
- In cloud sessions Node’s built-in `fetch` ignores the session proxy unless run with `NODE_USE_ENV_PROXY=1` (Node ≥
  22.21): `npm run setup:supabase` and the Netlify connector’s upload command both need it.

## Commands

```bash
npm run typecheck && npm test        # types + unit tests (fast, no services)
npm run db:start                      # local Postgres 16 on 127.0.0.1:54329 (preinstalled in the cloud image)
npm run test:db                       # schema/RLS/RPC tests + setup script against a mock Management API
npm run e2e                           # build + Playwright (global install, loaded via createRequire) vs fake backend
npm run e2e -- --shots                # also seeds a month of data, screenshots to tests/e2e/shots/ (git-ignored)
npm run fake-backend                  # stand-in Supabase on :54321 for `npm run dev`; invite code pint-of-best
```

Run all four checks before pushing. Look at the `--shots` screenshots after visual changes. Test databases (and the fake
backend) start the challenge 30 days after today, not on the migration’s 1 January 2027, so the practice-run paths are
tested whatever the date.

## Invariants (break these and the counts go wrong)

- **Beer identity** = `brewery_key|norm_text(name)`. `src/lib/normalize.ts` mirrors `private.norm_text`,
  `private.brewery_key` and `private.beer_key` in the migration exactly; change both together (tests/db compares them).
- **Writes only through SECURITY DEFINER functions** (`log_beer`, `update_log`, `delete_log`, `update_beer`,
  `merge_beers`, `update_venue`, `update_profile`, `update_settings`, `save_beer_list`, `delete_beer_list`,
  `save_map_places`). API roles get `select` only, and RLS limits reads to members. Sign-up is gated by a trigger on
  `auth.users` (invite code in `private.app_config` + member cap).
- **Log ids come from the phone** so retries can’t duplicate. Beer/venue details always travel with ids so things
  created offline still resolve (`resolve_beer`, `resolve_venue`).
- **Offline outbox** (`src/lib/sync.ts`): items carry `rev` (bumped per edit) and `created` (already on the server →
  send `update_log`). Photo paths change per revision (`<uid>/<id>-r<rev>.jpg`). An edit made during an upload is
  re-sent, never dropped. Deleting is online-only.
- **Beer lists never touch `public.beers`** (`0002`): an item becomes a beer only when someone logs it, so lists can’t
  change the count. Items are matched to beers by `beer_key`. Lists sync through their own RPC, `get_lists` (not
  `get_snapshot`, so `0001` stays untouched and a missing `0002` is detectable); a full snapshot must keep
  `lists`/`listsTime`. Saving replaces the whole list and needs signal; reading works offline.
- **Starter lists** (`src/data/starterLists.ts`, read by `src/lib/starter.ts`) live only in the app: ids
  `starter-<slug>`, read-only, never sent to `save_beer_list`. Lines are strict (`Brewery | Beer | Style | ABV`) and
  `tests/unit/starter.test.ts` checks every one: valid styles, no beer twice across lists, one spelling per brewery,
  alcohol-free beers carry an ABV. Written from general knowledge: leave ABV empty unless it’s well established.
- **Rules are applied by the app** from the `settings` row (`ruleCheck` in `stats.ts`); raw logs never change when
  rules do. Settings lock at `starts_at` (enforced in `update_settings`).
- **Stats are pure functions** of synced data + pending logs, in `settings.timezone` (Europe/London). A beer day runs
  04:00–04:00 local time (`beerDayKey`, correct on clock-change nights). The leaderboard ranks by first finds, which
  sum to the group total, then different beers, then pints’ worth. Drinking is shown in **pints’ worth** (volume ÷
  `PINT_ML`, 568 ml; `pints()`/`pintsText()` in `format.ts`) everywhere: tiles, charts, places, breweries, fun facts.
  The number of logs is still kept (`drinks`) but not shown.
- **Styles** (`src/lib/styles.ts`, 108 in nine families) are free text in the database (≤ 40 characters), so adding
  one needs no migration. A new style needs words in `STYLE_WORDS` (`lists.ts`) and a rule in `STYLE_RULES` (`off.ts`)
  placed before any broader rule that would catch it; tests check that every style’s own name maps to itself. Another
  name for the same style (NEIPA for Hazy IPA) is an entry in `STYLE_AKA`, shown in the list, never a second style;
  a sub-type that drinkers tell apart (Oat Cream IPA, Chocolate Stout) is a style of its own. Keep
  the nine families (the charts use them); cider is anything in the cider family (`isCider`). A phone on an older
  version shows a style it doesn’t know as no style in the form (the value is kept) and charts it under Strong &
  specialty until it reloads.
- **Ratings** are whole numbers 1–10 (`logs.rating`). The words for each (`src/lib/ratings.ts`) are the group’s own
  scale, agreed in their chat: keep them as written (only the apostrophes curly), and change them only when asked.
- **Pub auto-pick only when confident** (`rankCandidates`): within reach, and a clear margin over the runner-up, or
  you’re still where your last log was. Never override a place the user chose. Only for a beer from the last 4 hours
  (`beerIsRecent`): setting the time further back clears an automatic pick, and the sheet asks “Where were you?”.
- **The phone’s position only describes a log made where the phone is** (`phoneIsAt`, `choiceIsHere`): a beer from
  the last 4 hours at a place within `phoneReach` (150 m, or 1.5× the accuracy), or a typed-in place for a beer from
  the last 30 minutes. Only then is the position saved with the log, a typed-in place pinned there, and the lookup
  shared with the group. Home, No place and everything else save no position: a beer from last night logged from home
  must never save the home’s position. Edits keep the position the log was saved with.
- **Nearby places never depend on one server** (`fetchOsmPlaces` in `src/lib/venues.ts`). The free OpenStreetMap
  services are unreliable (late 2026: overpass-api.de turning most requests away with 502s), so sources are asked in
  turn (Overpass → Photon), the next one starts after a failure or 3 s, and the first good answer wins. A source that
  turned the query away (502/503/504, or no connection) is asked once more 2 s later; a 429 never is (asking again
  gets a phone blocked). An Overpass `remark` with “runtime error” is a failure, not “nothing nearby”. Photon gives
  the same OSM type/id, which is what venues match on. Private.coffee’s server (once overpass.kumi.systems) was
  dropped in December 2026 after only ever sending unreadable answers: don’t add a server that hasn’t been tried from
  a phone. Places found are kept on the phone for 90 days (`rememberPlaces`: places only, never the phone’s
  position, because a home’s location is never saved) and listed when every service fails. The e2e run mocks
  `/overpass/` and `/photon/`: this container can’t reach them.
- **The group’s map places** (`0003`, `public.map_places`): OpenStreetMap places only (type/id, name, kind, lat/lng,
  address, `seen_on` date). No user id, no time of day, never a phone’s position. A phone shares the places from its
  last lookup only after saving a *new* log where the phone is (`choiceIsHere`), once per lookup, never for Home or No
  place, so they never reveal more than the log itself (which keeps the same position). They are read
  (`map_places_near`) only when every map service fails, after the phone’s own memory, and merged with it. Both calls
  are best effort: no error is ever shown. `save_map_places` takes up to 100, skips bad items one by one, and drops
  places not seen for a year.
- **Finding a place away from the phone** (`src/lib/placeSearch.ts`) is asked only on a tap. A full UK postcode
  (`asPostcode`) goes to postcodes.io (`findPostcode`; free, no key, CORS), then the usual nearby lookup runs around
  it (400 m) with the same fallbacks; anything else is Photon’s search (`/api`, the same kinds, the phone’s position
  to 2 decimal places for ranking only). Results the group already has show as its venues; venues match on OSM
  type/id, so a place found by search never duplicates one. The e2e run mocks `api.postcodes.io` and Photon’s `/api`.
- **A place typed in by hand is linked to the map** (`typedPlaceMatches` in `venues.ts`, migration `0004`). A venue
  with no OSM link is shown in place of the map’s copy of it (`Candidate.link`, used in `rankCandidates` and
  `placeCandidates`) when the names match (`placeNameKey`: `normText` less a leading/trailing “the”) and the map’s
  copy is within `SAME_PLACE_M` (150 m) of the venue’s pin, closest pairs first, one to one. A venue with no pin is
  matched on its name only when no other group venue has that name and the map list holds exactly one place called
  that. Picking it sends the venue id plus the map ref (`venueRef`; `withLink` adds the link at save however the
  venue was picked), and `private.resolve_venue` links it: only an unlinked non-home venue, only while no other venue
  has that OSM id, only within 500 m of its pin; it takes the map’s position, its address if it had none and its kind
  if it was `other`, keeps its name, and never stops the log saving. There’s no merging of venues already duplicated.
- **Open Food Facts is asked only on a tap** (`src/lib/off.ts`): its limits are about 10 searches and 15 product
  reads a minute per IP, and its docs say search isn’t for search-as-you-type. `searchOff` keeps a per-phone log and
  stops at 9 a minute. What it returns only prefills the new-beer form (`kind: 'new'`, same `log_beer` path, no schema
  change); a result whose key matches a group beer picks that beer instead. Barcode photos are decoded on the phone:
  the built-in `BarcodeDetector` where it exists (Android Chrome), else ZXing’s wasm, loaded from this site on the
  first scan (never from its default CDN) and cached by the service worker. The e2e run mocks `openfoodfacts.org`.
- **On Android the camera opens inside the app** (`src/lib/camera.ts`, `src/components/CameraView.tsx`): with
  `<input capture>` Android hands over to the camera app and can close the browser meanwhile, so the photo never comes
  back (seen on a member’s phone in December 2026). `inAppCamera()` picks it for Android over HTTPS with
  `getUserMedia`; other phones keep the file input (on an iPhone the camera opens over the page). The view saves the
  video frame on screen, and stops the camera as soon as a photo is taken, while the page is hidden and on close.
  *Camera app* falls back to the file inputs, which stay in the DOM (the e2e run sets files on them directly). Photos
  and barcode scans share it. The e2e run uses Chromium’s fake camera (`--use-fake-device-for-media-stream`).
- **The map screen** (`src/lib/map.ts`, `src/screens/MapScreen.tsx`, `#/map`, its own tab in the bar, also linked from
  Stats → Places; Me has no tab, it opens from the avatar at the top of Home) draws only
  places with a position, from the same in-season logs as the stats; Home has no position by design and is never
  drawn, and the screen says how many pints’ worth it leaves out (Home, no place). Areas are places chained within
  `AREA_KM` (25 km), named by the town most of their pints were in (`townOf`, the end of the OSM address). A *night*
  is one person’s beer day at two or more places on the map, stops in time order (`nights`); `steps` are pints per
  place per beer day, for the replay. The picture (`src/components/StarMap.tsx`, lazy-loaded by `MapView`) is Leaflet
  for the streets and the moving, with the stars, lines, hexagons and labels drawn by React in an SVG inside the
  map’s container (`.star-layer`, so drags still reach Leaflet), placed with `latLngToContainerPoint` and redrawn
  once a frame on `move`/`zoom`; hidden while Leaflet animates a zoom. Anything tappable in it needs its class in the
  map’s `click` handler (`.hit, .hit-line, .hex`) or Leaflet’s click clears it straight away. The drawing maths is
  pure, in `src/lib/mapDraw.ts` (tested): below `AREA_ZOOM` (11) each area is one star; heat hexagons are binned in
  the map’s world pixels so they keep still while it pans; an area’s nights keep only its own stops (a day trip’s
  evening counts there without the lunch back home); labels are greedy and skip rather than overlap; only what’s near
  the frame is drawn. OpenStreetMap’s tiles are used under their usage policy: keep the “© OpenStreetMap” credit, and
  keep `referrerPolicy: 'strict-origin-when-cross-origin'` on the tile layer, because `public/_headers` sends no
  Referer anywhere and the tile servers refuse requests without one. Don’t cache tiles in the service worker or
  prefetch them (the policy bans bulk downloading). With no tiles (hidden, or none loaded) the container gets `.sky`.
  The tab fills the screen (`.app.fill`: a flex column the map takes the rest of, `.star-map` absolutely placed in it,
  a `ResizeObserver` telling Leaflet), so the screen never scrolls under the map and one finger drags it; keep it
  that way, or dragging fights the screen again (the e2e run drags it with one finger and checks nothing scrolled).
  The e2e run serves stand-in tiles for `tile.openstreetmap.org` and checks the Referer it gets.
- **The page itself never scrolls** (`src/lib/screen.ts`): `html`, `body` and `#root` are a fixed frame, each screen
  scrolls inside `main.app`, and the tab bar sits below it in the flow. On iOS 26 a bar fixed to the bottom of a
  scrolling page comes loose once the keyboard has been open (WebKit bug 297779) and drifts up the screen with the
  scroll; a member’s iPhone showed it on 1 January 2027. So never make the page scroll again or fix the tab bar to
  the viewport. Scroll or hold `main.app` (`screenScroller`, `holdScreen`), never `window` or `body`; `.app` keeps
  clear of the home indicator, `.app.tabbed` leaves that to the bar. `keepPageStill` puts the page back once the
  keyboard has closed. Full-page screenshots open the frame out (`OPEN` in the e2e run). The e2e run checks the bar
  stays at the bottom after typing and scrolling, but in Chromium: only an iPhone shows the bug itself.
- **Migrations:** `0001_init.sql` to `0004_link_typed_places.sql` are live; never edit them. Add `0005_….sql` etc.
  (change a function they define by redefining it in the new file, as 0004 does), test locally, apply it (setup
  script or connector) and record the file name in `private.schema_migrations`. Check what landed by comparing `md5(prosrc)` per function with a local load of the
  file: tool calls can decode `\uXXXX` in SQL text into the characters themselves. `private.norm_text`’s regex
  holds literal (invisible) U+0300–U+036F; never retype it.

## Conventions

- UI copy: British English, sentence case, curly apostrophes (’) in user-facing strings (tests match them).
- Charts follow the dataviz rules already in `src/components/charts.tsx` and `src/styles.css`: a person’s colour is
  `--series-<colour_slot>`, group-level marks use `--group`, magnitude uses `--seq-1..6`. One y-axis only. Every chart
  has a tooltip and a “Show table” view. Status colour always comes with an icon and words.
- Never commit the invite code, access tokens or members’ emails. `public/app-config.json` (URL + publishable key) is
  meant to be public.
- No model names or identifiers in commits, code or docs.
