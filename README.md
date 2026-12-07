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
  save. You can also record the measure, how it was served, the price and a note. The time is recorded
  automatically, and so is the place: the app looks up pubs, bars and breweries near you on OpenStreetMap. It only
  picks one for you when it is clearly the closest; otherwise it asks.
- **No signal? No problem.** Logs are kept on the phone and upload by themselves when there is signal. Edits work
  offline too.
- **The count.** The headline is the group’s number of different beers against the target, with a pace line, how many
  you need a day and a projection.
- **Leaderboard.** Ranked by *finds* (beers you brought to the group first), then different beers, then drinks.
- **Stats.** New beers each week, drinks by day of the week and time of day, a heatmap, a calendar, best, worst and
  most divisive beers, ratings, styles, strength, places, breweries, fun facts and money spent. Every chart has a
  table view.
- **Practice run.** Anything logged before the start date is a practice run, kept apart from the real count.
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
  mid-year. A log that breaks a rule is still saved and counts as a drink, just not toward the total.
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

Any static host works. [Cloudflare Pages](https://pages.cloudflare.com) is free, with unlimited bandwidth and 500
builds a month.

1. **Make this GitHub repo private** (Settings → General → Change visibility). It isn’t dangerous public, but there’s
   no reason to publish your group’s app.
2. In Cloudflare: **Workers & Pages → Create application → Pages → Import an existing Git repository**. Connect
   GitHub when asked (you can allow just this repo), pick the repo, then **Begin setup**.
3. Production branch `main`. Framework preset **None**, build command `npm run build`, build output directory
   `dist`. No environment variables needed: `.node-version` picks Node 22.
4. **Save and Deploy.** You get an address like `https://beer-1000.pages.dev`. Every push to `main` redeploys.
5. **Turn off preview builds:** in the project’s **Settings**, under **Branch control**, set **Preview branch** to
   **None**. Otherwise every other branch pushed (Claude makes one per session) gets its own public copy of the app,
   wired to the real database, and each one uses up a build.

`public/_headers` already stops search engines indexing the app and makes sure updates arrive. When a new version
is deployed, open apps show a **Reload** button.

**Netlify works too:** build command `npm run build`, publish directory `dist`; it reads `_headers` and
`.node-version` the same way. Check your plan first. Netlify accounts made since September 2025 get 300 credits a
month, and each production deploy costs 15, so roughly 20 deploys a month before the site is paused until the next
month. Accounts made before then keep the old limits.

## Invite your mates

Send each person the app’s address and the invite code (privately). They open the address and tap **Join the
group**. They give the invite code, the name the group knows them by, an email and a password.

Then **add it to the home screen**:

- **iPhone (Safari):** Share → Add to Home Screen. Don’t skip this. Safari can wipe a website’s stored data after
  seven days without a visit, which would lose logs still waiting for signal. Home-screen apps are exempt.
- **Android (Chrome):** ⋮ menu → Install app (or Add to Home screen).

The group is capped at 3 people (change it in Me → Rules before the start). Location permission is asked for
the first time you log; allow it for pub detection.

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
- **A new invite code:** `npm run setup:supabase -- --project-ref <ref> --new-invite-code`, or in the SQL Editor:
  `update private.app_config set value = 'new-code-here' where key = 'invite_code';`
- **Changing a locked rule** (only if everyone agrees): in the SQL Editor, for example
  `update public.settings set count_cider = false;`. Stats recalculate from the raw logs, so nothing is lost either
  way.

## Privacy

- Nothing is visible without signing in, and only members of the group can sign in.
- **Photos** are re-encoded on the phone, which strips the location and camera details hidden inside them. They are
  stored privately and shown through links that expire.
- **Location:** the phone’s GPS position is used to find the pub. A log stores its coordinates so places can be
  shown on a map, **except logs at Home, which store none**.
- **The one outside service:** to find nearby pubs, the app sends your approximate position to OpenStreetMap’s
  public [Overpass API](https://wiki.openstreetmap.org/wiki/Overpass_API). Pick places by hand (or Home) if you’d
  rather it didn’t.

## For developers

**Stack:** React 19, TypeScript, Vite with `vite-plugin-pwa`. Backend: Supabase (Postgres, Auth, Storage). Every
write goes through a Postgres function in [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql);
the API roles can only read, and only as members. Stats are computed on the phone from the synced data
([`src/lib/stats.ts`](src/lib/stats.ts)), so every phone shows the same numbers.

```bash
npm install
npm run dev            # the app (needs a backend: see below)
npm run typecheck
npm test               # unit tests: counting, stats, matching, pub ranking, parsing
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
| `src/screens/` | Home, Log (new and edit), Beers, Beer, Person, Place, Stats, Me, sign-in |
| `src/components/` | Beer and place pickers, charts, shared bits, icons |
| `src/lib/sync.ts` | Talking to Supabase; the offline outbox (IndexedDB) and its retry rules |
| `src/lib/store.ts` | App state, and merging uploaded data with logs still waiting to upload |
| `src/lib/stats.ts` | Every number: rules, finds, pace, leaderboard, breakdowns, fun facts |
| `src/lib/normalize.ts`, `fuzzy.ts` | Beer identity and near-duplicate search (mirrors the SQL) |
| `src/lib/venues.ts` | OpenStreetMap lookup and pub ranking |
| `supabase/migrations/` | Tables, security rules, functions, storage |
| `scripts/` | Backend setup, local test Postgres, icon rendering |
| `tests/` | Unit, database and end-to-end tests, and the fake backend |
