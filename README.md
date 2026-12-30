# Beer 1000

A phone app for a small group of mates chasing **1,000 different beers in a year**. Log a beer in a few
taps: photo, beer, rating. The time and the pub fill themselves in, and the stats do the rest.

It is a web app you add to your home screen (a PWA): no app store, nothing to pay for at this size.

- [What it does](#what-it-does)
- [How the counting works](#how-the-counting-works)
- [Set up the backend](#set-up-the-backend)
- [Host it](#host-it)
- [Invite your mates](#invite-your-mates)
- [Looking after it](#looking-after-it)
- [Privacy](#privacy)
- [For developers](#for-developers)

## What it does

- **Logging.** Take a photo (or pick one), find the beer in the group’s list or add it, tap a rating from 1 to 10, and
  save. The rating is on the group’s own scale, from “may as well drink bleach” to “have died and gone to heaven”: the
  words for the number you tap show under it, and *How we rate* lists all ten. You can also record the measure, how it was served, the price and a note. The time is recorded
  automatically, and so is the place: the app looks up pubs, bars and breweries near you on OpenStreetMap. It only
  picks one for you when it is clearly the closest; otherwise it asks. When the free map services are down, it lists
  the places your phone found there before and the places the group’s phones have found nearby. Logging a beer from
  earlier (the next day, say)? Set the time under *Time, price and notes* and nothing is picked from where you are
  now: find the place by its name or postcode instead. A place someone typed in by hand (because the map was down,
  say) is listed once, under the group’s name for it, when the map finds it, and the first time it’s picked there it
  is linked to the map, so the same pub never ends up in the list twice. On Android the camera opens inside the app
  (Android can close the app while its own camera app is open, and the photo is lost); *Camera app* switches to the
  phone’s camera app anyway. A new beer’s style comes from a list of 108 in nine families: 24 pale ales and IPAs
  (hazy, oat cream, fruited, West Coast, cold, black, double, triple and more), 17 stouts and porters (Irish,
  chocolate, white, flavoured, pastry, imperial…) and plenty of lagers, sours and Belgian beers. Other names are
  shown beside a style (“Hazy IPA (NEIPA)”), and a beer whose name gives its style away (“Double Chocolate
  Stout”) gets it filled in until you pick another. The stats chart the families.
- **Finding a beer you haven’t had.** Tap the barcode button and photograph the barcode on a can or bottle, or
  type a name and tap *Search Open Food Facts*: the beer’s name, brewery, style and ABV are filled in from
  [Open Food Facts](https://world.openfoodfacts.org), the free food and drink database, for you to check before
  using. Cask beer has no barcode, and plenty of small-brewery cans aren’t on Open Food Facts yet: then you type it
  in as before, and the phone remembers that barcode for next time.
- **No signal? No problem.** Logs are kept on the phone and upload by themselves when there is signal. Edits work
  offline too.
- **The count.** The headline is the group’s number of different beers against the target, with a pace line, how many
  you need a day and a projection.
- **Leaderboard.** Ranked by *finds* (beers you brought to the group first), then different beers, then pints’ worth.
- **Stats.** New beers each week, pints by day of the week and time of day, a heatmap, a calendar, best, worst and
  most divisive beers, ratings, styles, strength, places, breweries, fun facts and money spent. Every chart has a
  table view. Drinking is measured in *pints’ worth*, so a third counts as 0.3 of a pint and a 440 can as 0.8.
- **Map.** The *Map* tab (or Stats → Places → *See them on a map*): the group’s places as a constellation over an
  OpenStreetMap street map, filling the screen. Each place is a star, bigger for more pints’ worth and coloured by whoever’s had the most there; faint lines
  join the places drunk at on the same night. *Heat* adds the pints up in patches; *Nights out* is the lines alone,
  thicker for the steps walked most. *Replay the season* plays it back day by day. Pick a person, or jump to an area
  (home turf and each trip away); zoomed out, each area is one star. One finger moves the map and two zoom it; the
  page itself doesn’t scroll, so the map never fights it. *Show table* has the same numbers. *Hide the streets* leaves the stars on a plain night sky, which is also what you get with no
  signal. Logs at Home or with no place aren’t drawn; the screen says how much they add up to.
- **Practice run.** Anything logged before the start date is a practice run, kept apart from the real count.
- **Beer lists.** Paste in a festival programme, a pub’s tap list or a bottle shop’s shelf and see at a glance which
  beers are new to the group. Tap one to log it. Lists are shared with the group and work with no signal. The app also
  comes with starter lists of about 280 beers you’re likely to find in UK pubs and shops. See
  [Beer lists](#beer-lists).
- **Your data is yours.** Anyone can download every log as a spreadsheet (Me → Your data).

## How the counting works

- **A beer counts once for the group, whoever drinks it.** The first person to log it gets the *find*. Finds add up
  to the group total, which is why they rank the leaderboard.
- **Same beer = same brewery + same name**, after tidying up case, accents, punctuation and words like “The”,
  “Brewery” and “Co”. So *The Kernel Brewery – Table Beer* and *kernel / table beer* are one beer. Near misses
  (“Tabel Beer”) get a “Is it one of these?” prompt when they are added. If a duplicate still slips in, open the beer
  and tap **It’s a duplicate**: the logs move across and the counts correct themselves.
- **Your rules** (from when this was set up):

  | Rule | Setting |
  | --- | --- |
  | Photo needed for a beer to count | Yes |
  | Thirds and tasters count | Yes (smallest measure: any) |
  | Alcohol-free (0.5% or less) counts | Yes |
  | Cider and perry count | Yes |
  | People in the group | 3 |

  Anyone can change them in **Me → Rules** until the start date. Then they lock, so nobody moves the goalposts
  mid-year. A log that breaks a rule is still saved and adds to your pints’ worth, just not toward the total.
- **A day runs from 4am to 4am, London time.** A pint at half past midnight belongs to the night before.
- **The challenge runs from 1 January 2027 to 31 December 2027** by default (Me → Rules).

## Set up the backend

**Already done for this group:** the Supabase project is `beer-1000` in London, and `public/app-config.json` points
at it. It needs one setting that code can’t change: **“Confirm email” must be off** (step C3 below). Read on only to
rebuild the backend from scratch.

The app keeps its data in [Supabase](https://supabase.com) (a hosted Postgres database with sign-in and photo
storage). The free plan is enough. This is a one-off job of about 15 minutes.

### 1. Create the project

1. Sign up at [supabase.com](https://supabase.com) and create a new project.
2. Name it `beer-1000` and choose the **London (eu-west-2)** region.
3. Let it generate a database password and keep that in a password manager. The app never needs it.
4. Note the **project ref**: the 20-character code in the dashboard address,
   `supabase.com/dashboard/project/<project ref>`.

### 2. Set up the database: pick one way

**A. Let Claude do it.**

- **With the Supabase connector** (how this group’s backend was set up): ask Claude to set up the backend for project
  `<project ref>` through the connector. The connector can’t change sign-in settings, so do step C3 yourself.
- **With an access token**, in Claude Code on the web:
  1. In Supabase, go to **Account → Access Tokens** and generate a token.
  2. In Claude Code, open the settings for this repo’s cloud **environment** and add a **network secret** for the
     host `api.supabase.com` holding that token (as an `Authorization: Bearer` header). Don’t paste the token into a
     chat.
  3. Start a **new** session on this repo (so it picks up the secret) and ask: *“Run the Supabase setup script for
     project `<project ref>` and commit public/app-config.json.”*

**B. On your own computer** (needs [Node.js](https://nodejs.org) 20 or later):

```bash
npm install
# macOS / Linux
SUPABASE_ACCESS_TOKEN=sbp_your_token npm run setup:supabase -- --project-ref <project ref>
# Windows PowerShell
$env:SUPABASE_ACCESS_TOKEN="sbp_your_token"; npm run setup:supabase -- --project-ref <project ref>
```

Then commit and push the updated `public/app-config.json`.

The access-token route and B run [`scripts/setup-supabase.mjs`](scripts/setup-supabase.mjs). It:

- creates the tables, security rules and photo storage;
- switches off confirmation emails (the invite code keeps strangers out instead);
- generates an invite code and prints it;
- writes the project address and publishable key to `public/app-config.json`.

It is safe to run again. Use `--dry-run` to see what it would do, and `--new-invite-code` to change the code.

**C. By hand in the Supabase dashboard.**

1. **SQL Editor**: paste the whole of [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql) and
   run it.
2. **SQL Editor**: set an invite code (make up your own):
   ```sql
   insert into private.app_config (key, value) values ('invite_code', 'hoppy-otter-lantern-mild-42');
   ```
3. **Authentication → Sign In / Providers → Email**: turn **off** “Confirm email”, and set the minimum password
   length to 8.
4. **Project Settings → API Keys**: copy the project URL and the **publishable** key into `public/app-config.json`,
   then commit and push it:
   ```json
   { "supabaseUrl": "https://<project ref>.supabase.co", "supabaseAnonKey": "sb_publishable_…" }
   ```
   Not the legacy `anon` key: Supabase stops accepting legacy keys at the end of 2026.

**Is it safe to commit that key?** Yes: the publishable key is designed to be public. The database rules stop
anyone who isn’t a signed-in member from seeing or changing anything. The thing to keep private is the **invite
code**: never commit it.

## Host it

This group’s copy is on **Netlify**: the project `beer-1000`, at `https://beer-1000.netlify.app`. `netlify.toml`
holds the build settings (build command `npm run build`, publish directory `dist`), and `.node-version` picks Node 22.

1. **Make this GitHub repo private** (Settings → General → Change visibility). It isn’t dangerous public, but there’s
   no reason to publish your group’s app.
2. **Link the repo once**, so that every merge to `main` deploys itself: in the `beer-1000` project on Netlify, under
   **Project configuration**, find **Continuous deployment** and choose **Link repository**. Pick GitHub, allow
   access to this repo, then choose it and the `main` branch. Netlify reads the rest from `netlify.toml`.
3. **Mind the credits.** Each production deploy costs 15 of the team’s 300 credits a month, shared with the team’s
   other projects. When they run out, Netlify pauses the team’s projects until the next month, so merge changes in
   batches.

`public/_headers` already stops search engines indexing the app and makes sure updates arrive. When a new version
is deployed, open apps show a **Reload** button.

**Cloudflare Pages works too**, with unlimited bandwidth and 500 builds a month: **Workers & Pages → Create
application → Pages → Import an existing Git repository**, production branch `main`, framework preset **None**, build
command `npm run build`, output directory `dist`. Then, in the project’s **Settings** under **Branch control**, set
**Preview branch** to **None**; otherwise every other branch pushed gets its own public copy wired to the real
database.

## Invite your mates

Send each person the app’s address and the invite code (privately). They open the address and tap **Join the
group**. They give the invite code, the name the group knows them by, an email and a password.

Then **add it to the home screen**:

- **iPhone (Safari):** Share → Add to Home Screen. Don’t skip this. Safari can wipe a website’s stored data after
  seven days without a visit, which would lose logs still waiting for signal. Home-screen apps are exempt.
- **Android (Chrome):** ⋮ menu → Install app (or Add to Home screen).

The group is capped at 3 people (change it in Me → Rules before the start). Location permission is asked for
the first time you log; allow it for pub detection.

## Beer lists

Beers → **Lists** → **New list**: give it a name and paste the beers in, one per line. The app reads most shapes:

```text
CASK BAR
Thornbridge – Jaipur – IPA – 5.9%
Abbeydale | Moonshine | 4.3% | Pale
Neck Oil (Beavertown) 4.3% £5.80
Kirkstall Three Swords 4.5%
```

Headings, prices, sizes and bullets are left out, and a beer listed twice is kept once. A spreadsheet works too: copy
its columns with the header row (Brewery, Beer, Style, ABV in any order) and paste. Before you save, it shows what it
understood, what’s new to the group, and any lines it couldn’t place (usually a missing brewery: add it, or fill in
“Every beer is from one brewery” for a taproom list).

A list never changes the count. A beer on it only counts once someone logs it, as usual. Anyone in the group can
change or delete any list. Lists can be read with no signal, but saving one needs the internet.

**Starter lists** come with the app: cask classics, craft favourites, what’s on the bar in most pubs, world beers,
alcohol-free and cider, about 280 beers in all. They work with no signal and before the database update below, and
can’t be changed in the app. They were put together from general knowledge, not an official source, so a few beers
may have changed or stopped. An ABV is given only where it’s well known (it’s left blank where cask and bottle differ),
so check the pump clip when you log one. To correct or add a beer, edit
[`src/data/starterLists.ts`](src/data/starterLists.ts): one beer per line, `Brewery | Beer | Style | ABV`.

### Switching lists on (once)

Lists need a database update, [`supabase/migrations/0002_beer_lists.sql`](supabase/migrations/0002_beer_lists.sql).
The group’s project has it already (applied 8 December 2026); this is for setting up a new one. Until it’s applied,
the Lists screen says the group’s own lists aren’t switched on; the starter lists and the rest of the app work as
before. Pick one:

- **Claude with the Supabase connector:** ask Claude to apply `0002_beer_lists.sql` to the project and record it in
  `private.schema_migrations`.
- **The setup script** (access token route, or on your own computer as in
  [step 2](#2-set-up-the-database-pick-one-way)): run it again. It applies only the files it hasn’t applied before.
- **By hand:** paste the whole file into the **SQL Editor** and run it. Then run
  `insert into private.schema_migrations (name) values ('0002_beer_lists.sql');` so the setup script knows (skip this
  if that table doesn’t exist).

Then tap the sync button on Home (the circular arrows), or reopen the app.

## Looking after it

- **The free project pauses after a week of no use.** If nobody opens the app for 7 days, Supabase pauses the
  project and the app can’t connect. Open the Supabase dashboard and press **Restore**: nothing is lost. Opening the app
  counts as use.
- **Back up now and then:** Me → Your data → **Download every log (CSV)**. The free plan has no automatic backups.
- **Storage:** the free plan has 1 GB for photos. Photos are shrunk on the phone to roughly 120–250 KB each (plus a
  small thumbnail), so somewhere around 4,000 logs fit. Keep an eye on **Supabase → Usage**.
- **Forgotten passwords.** There are no reset emails: Supabase’s free email service only sends to its own account
  holders, and this app doesn’t use email anyway. Whoever owns the Supabase project resets it in the **SQL Editor**:
  ```sql
  update auth.users set encrypted_password = extensions.crypt('temporary-password-123', extensions.gen_salt('bf'))
  where email = 'mate@example.com';
  ```
  They then sign in with that and change it in **Me → Account → Change password**.
- **Security Advisor warnings are expected.** Supabase lists the app’s functions under “SECURITY DEFINER function
  executable”. That’s by design: each one checks you’re a member before doing anything, and `check_invite` has to
  work before you sign in. Don’t follow its advice to revoke them: the app would stop working.
- **Database updates.** Some features need a database update: a new file in
  [`supabase/migrations/`](supabase/migrations/). The group’s project has them all (the latest,
  `0004_link_typed_places.sql` for linking places typed in by hand to the map, applied 9 December 2026). For a new
  project, run the setup script again (it applies only the files it hasn’t applied before), ask Claude with the
  Supabase connector to apply the file and record it in `private.schema_migrations`, or paste each new file into the
  **SQL Editor** in order and then record it, for example
  `insert into private.schema_migrations (name) values ('0004_link_typed_places.sql');`. Without `0003` the app works
  as before, except that places aren’t shared with the group; without `0004`, a place typed in by hand is still
  listed once but never linked to the map.
- **A new invite code:** `npm run setup:supabase -- --project-ref <ref> --new-invite-code`, or in the SQL Editor:
  `update private.app_config set value = 'new-code-here' where key = 'invite_code';`
- **Changing a locked rule** (only if everyone agrees): in the SQL Editor, for example
  `update public.settings set count_cider = false;`. Stats recalculate from the raw logs, so nothing is lost either
  way.

## Privacy

- Nothing is visible without signing in, and only members of the group can sign in.
- **Photos** are re-encoded on the phone, which strips the location and camera details hidden inside them. They are
  stored privately and shown through links that expire. The camera inside the app is on only while it’s open on the
  screen.
- **Location:** the phone’s GPS position is used to find the pub. A log keeps the phone’s position only when you log
  a beer where you are: one from the last few hours, at a place near the phone. **Logs at Home or with no place
  store none**, and neither does a beer from earlier logged from somewhere else (so a beer from last night, logged
  from your sofa, never saves where your sofa is). A place you type in yourself is saved at your position only for a
  beer from the last half hour.
- **Map lookups:** to find nearby pubs, the app sends your position, rounded to about 10 m, to free OpenStreetMap
  services: the public [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API) and, when that’s slow or
  down, [Photon](https://photon.komoot.io) (run by komoot). Pick places by hand (or Home) if you’d rather it didn’t.
  These services are free and often busy: if neither answers, the app says why and you pick the place yourself.
  The places they find (not your position) are kept on your phone for 90 days, so the list still has nearby pubs
  the next time the services are down.
- **Finding a place by name or postcode** happens only when you tap to search. A name goes to Photon with your
  position rounded to about a kilometre, so nearer places come first. A postcode goes on its own to
  [postcodes.io](https://postcodes.io) (free, open UK postcode data), then the places around it are looked up as
  above.
- **Places shared with the group:** when you log a beer at a place where you are (from the last few hours, near the
  phone; never at Home or with no place), the places your phone found around you are shared with the group, so the
  others’ phones can list them when the map services are down. Only the places are kept: name, type, where they are
  on the map and the date last seen. Not who found them or when in the day, and not your position. The app doesn’t
  save the position it sends to look them up. A place not seen for a year is no longer shown, and is deleted the next
  time anyone shares places.
- **The map’s streets** are [OpenStreetMap](https://www.openstreetmap.org/copyright)’s, © OpenStreetMap
  contributors. Showing them asks OpenStreetMap’s tile servers for the squares of map in view, which tells them
  roughly where you’re looking and that this site is asking (its address, no page or name). Your position is never
  sent or shown, and Home is never drawn. *Hide the streets* stops the requests; the stars are drawn by the app.
- **Beer lists** are stored with the group’s data and visible only to the group. Pasting a list sends nothing anywhere
  else. The starter lists are part of the app itself.
- **Open Food Facts:** only when you scan a barcode or tap *Search Open Food Facts*, your phone sends the barcode
  number or the words you typed to [Open Food Facts](https://world.openfoodfacts.org) (a non-profit), and nothing
  else of yours. Beer details from it are © Open Food Facts contributors, under the
  [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). Barcodes you’ve used are remembered on
  your phone only. Barcode photos are read on the phone and never uploaded.

## For developers

**Stack:** React 19, TypeScript, Vite with `vite-plugin-pwa`. Backend: Supabase (Postgres, Auth, Storage). Every
write goes through a Postgres function in [`supabase/migrations/`](supabase/migrations/); the API roles can only
read, and only as members. Stats are computed on the phone from the synced data
([`src/lib/stats.ts`](src/lib/stats.ts)), so every phone shows the same numbers.

```bash
npm install
npm run dev            # the app (needs a backend: see below)
npm run typecheck
npm test               # unit tests: counting, stats, matching, pub ranking, parsing, Open Food Facts
npm run db:start       # a throwaway local Postgres 16 on port 54329 (for the next three)
npm run test:db        # the schema, security rules and functions, plus the setup script
npm run fake-backend   # a local stand-in for Supabase on port 54321; invite code: pint-of-best
npm run e2e            # builds, then drives the app in a phone-sized Chromium against the fake backend
```

**Trying it without Supabase:** `npm run db:start`, then `npm run fake-backend` in one terminal and `npm run dev` in
another. The fake backend writes `public/app-config.local.json` (ignored by git, removed when it stops), which the dev
server reads first.

`npm run e2e` needs Playwright and Chromium (`npm i -g playwright && npx playwright install chromium`).
`npm run e2e -- --shots` also seeds a month of data and saves screenshots to `tests/e2e/shots/`.

| Where | What |
| --- | --- |
| `src/screens/` | Home, Log (new and edit), Beers, Beer, Lists, Person, Place, Stats, Map, Me, sign-in |
| `src/components/` | Beer and place pickers, the camera, charts, shared bits, icons |
| `src/lib/sync.ts` | Talking to Supabase; the offline outbox (IndexedDB) and its retry rules |
| `src/lib/store.ts` | App state, and merging uploaded data with logs still waiting to upload |
| `src/lib/stats.ts` | Every number: rules, finds, pace, leaderboard, breakdowns, fun facts |
| `src/lib/map.ts`, `mapDraw.ts`, `src/components/StarMap.tsx` | The map’s places, areas, nights out and replay steps; how they’re drawn; the stars over the street map (Leaflet, loaded when the map opens) |
| `src/lib/ratings.ts` | The group’s rating scale: the words for each number from 1 to 10 |
| `src/lib/normalize.ts`, `fuzzy.ts` | Beer identity and near-duplicate search (mirrors the SQL) |
| `src/lib/venues.ts`, `placeSearch.ts` | OpenStreetMap lookup, pub ranking, and finding a place by name or postcode |
| `src/lib/lists.ts` | Reading pasted beer lists (festival programmes, tap lists, spreadsheets) and matching them to the group’s beers |
| `src/data/starterLists.ts`, `src/lib/starter.ts` | The starter lists that come with the app, and reading them |
| `src/lib/off.ts`, `barcode.ts` | Open Food Facts search and barcode lookup; reading barcodes from photos |
| `src/lib/photos.ts`, `camera.ts` | Shrinking photos on the phone; when the camera opens inside the app (Android) |
| `supabase/migrations/` | Tables, security rules, functions, storage |
| `scripts/` | Backend setup, local test Postgres, icon rendering |
| `tests/` | Unit, database and end-to-end tests, and the fake backend |
