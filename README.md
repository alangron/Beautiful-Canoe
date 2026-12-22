# Beautiful Canoe

A free, personalised weekly music magazine built from your Last.fm listening. Readers enter a Last.fm username, a home city and up to two more cities, and get their own issue: original headlines about the artists they play (linked to the real articles), acclaimed albums by those artists that they've barely played ("Gaps in your collection"), and those artists' gigs in their cities.

Each issue has the same sections as the personal edition: headlines by genre, Out now (new releases with their review scores), Recommendations, Release radar, Watch (live sessions and video reviews) and Gigs. Recommendations has up to three albums in each subsection: Do your homework (acts on the bill before a gig they're going to), New to you (one never-played artist a week), Gaps in your collection, Loved, lately untouched, hometown picks (acts with an acclaimed album playing your home city, whatever your plays) and If you like…. It is emailed every Saturday. Not carried over: the "Your tickets" box (needs the reader's inbox) and AI-written summaries and notes (would need a paid AI API).

## How it works

- **Sign-up** (`src/app/page.tsx`, `src/app/actions.ts`): checks the Last.fm user exists, saves the reader, imports their top artists, sends a short welcome email and shows `/welcome` ("your first issue lands in your inbox tomorrow morning"). The first full issue is emailed the morning after sign-up, once the nightly jobs have run; then every Saturday. Each reader's private web issue (`/issue/<token>`) is linked from every email. Anyone who signs up with an email already in use can have its link emailed again.
- **Daily job** (`src/jobs/weekly.ts`, run by Vercel Cron at `/api/cron`): does a slice of the work each day, oldest first, so it scales without hitting time limits:
  1. Re-imports Last.fm top artists for readers not refreshed in a week (12 months weighted most, then 3 months, then all time).
  2. Fetches Last.fm tags for new artists, used to file them under Hip-hop, Heavy or Indie & beyond, and to hide kids' and Christmas music.
  3. Reads the outlets' RSS feeds (`src/lib/news.ts`) and keeps headlines naming any followed artist.
  4. Looks up gigs: searches Skiddle (UK) for live music near each reader city and matches the billed acts to followed artists; also Bandsintown and Ticketmaster per artist where a partner key is set. A city's first Skiddle search counts as old news, so only later finds show as "Just announced".
  5. For Gaps: lists each followed artist's main albums (Last.fm) and reads each album's Wikipedia page for its ratings box (Metacritic and critics' scores, with links to the reviews). Done once per album and shared by every reader.
- **Second daily job** (`runExtra`, `/api/cron?part=extra`): Release radar from MusicBrainz (each followed artist once a week, albums and EPs from 30 days ago to 10 weeks ahead, one request a second), then the reviews of releases out in the past three weeks (Wikipedia ratings box, every two days).
- **Discover job** (`src/jobs/discover.ts`, `/api/cron?part=discover`, daily before the emails): refreshes Last.fm's similar artists for each reader's top 100 (monthly per artist, also used by "If you like…"), then picks each reader's **New to you** artist for the week (`src/lib/discover.ts`). Candidates score match × how much the reader plays the similar artist, added up across their artists. Anyone they've ever played (Last.fm's exact count, including each act in a joint credit) or already been recommended is dropped, only artists with an acclaimed album count, and artists with over 500,000 Last.fm listeners are marked down. Picks are kept in `reader_discoveries`.
- **Family job** (`src/jobs/family.ts`, `/api/cron?part=family`, nightly): asks MusicBrainz who is behind each followed artist and what else they play in, most-played artists first, a dozen or so a night, kept for six months in `artist_families`. An artist is identified through an album readers play, so a namesake is never used. The discover job then picks up to three **Family tree** acts a week per reader (`src/lib/family.ts`): never played, not a "New to you" pick, with an acclaimed album that MusicBrainz credits to that exact act. Each says who the link is (`connection`), always from a recorded relationship. Picks are kept in `reader_family_picks`.
- **Homework job** (`src/jobs/homework.ts`, `/api/cron?part=homework`, daily before the covers job): for every act on a bill a reader has marked "I'm going", finds their albums (Last.fm's most played, matched to Deezer so same-named acts aren't mixed up), covers, tags and reviews. **Do your homework** (`src/lib/homework.ts`) then suggests one album per act, changing weekly, from 4 weeks before a gig: the latest album first, then acclaimed ones, then the most played, skipping any the reader already plays. A bill of 6 or more acts counts as a festival: from 6 weeks before, it shows 3 acts a week (2 the reader doesn't play, 1 they do), ranked by similar artists, genre and acclaim, with the rest of the line-up folded away. At most two events show at once.
- **Emails** (`src/jobs/email.ts`, `/api/weekly-email`, daily 07:07 and 10:07 UTC): first issues for readers who signed up before today, and on Saturdays the weekly edition for everyone; renders each subscribed reader's issue (`src/lib/issue-email.ts`) and sends it through Resend in batches of 100. Once a week per reader; readers whose first issue is still being built wait. One-click unsubscribe (`List-Unsubscribe`) and `/unsubscribe/<token>`.
- **Issue page** (`src/app/issue/[token]/page.tsx`, built by `src/lib/issue.ts`): filters the shared data down to one reader. Headlines from the past 10 days, gigs within 35 km of the reader's cities for the next 12 months, split into "Just announced" (found in the past fortnight, after the first lookup) and "Coming up".
- **Sharing and bookmarks** (`src/lib/bookmarks.ts`): a reader's `/issue/<token>` link also opens their settings, so it is never shared. In settings they can turn on a separate read-only link, `/edition/<shareId>`, under a name they choose; it leaves out the gigs they're going to. Another reader can bookmark it, and it is listed at the bottom of their own issue. The bookmark button knows who is reading from one cookie (`bc_reader`), set when a reader opens their own issue. Pasting the link into the list works without it. Stopping sharing ends the link and every bookmark of it.
- **Gaps** (`src/lib/acclaim.ts`, `findGaps` in `src/lib/issue.ts`): an album is "well reviewed" at Metacritic 75+, Pitchfork 7.5+, Sputnikmusic 4.0+ or AOTY 75+. A gap is a studio album with under 15 plays, or under 10% of the reader's favourite album by that artist, among their top 40 artists. Three per issue, one per artist, rotating weekly.
- **Recommendations** (`src/lib/recommendations.ts`): one builder per subsection turns issue data into a shared album shape, so the page and email draw them all the same way. To add a subsection, write a builder and add it to `BUILDERS`. Each shows three; `keepRest` puts the others behind a "more" toggle.
- **Ticket links** (`src/lib/tickets.ts`): referral templates from `AFFILIATE_RULES` wrap matching ticket URLs; resale sites are never linked.
- **Album poster maker** (`/poster`, `src/app/poster/`, `src/lib/poster/`): enter up to six albums and get an A-series poster comparing them, downloadable as A4 or A3 PNG (300 dpi) or SVG. `/api/poster/album?artist=&album=` looks each album up and caches the result for weeks: tracks, per-track BPM and popularity (Deezer rank) and the cover from Deezer, first release year from MusicBrainz, and, when `GENIUS_API_KEY` is set, vocabulary and words per minute from Genius lyrics. Genius's API has no lyrics, so they are read from the song pages, which can break if Genius changes its markup. Colours come from Sanzo Wada's *A Dictionary of Color Combinations*, matched to the covers. Drawing is one pure function (`renderPoster`), so a future print-ordering flow can render the same file on the server.

## Running it

1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in `DATABASE_URL`, `LASTFM_API_KEY`, and `SKIDDLE_API_KEY` for gigs.
3. `npm run db:migrate` to create the tables.
4. `npm run dev` and open http://localhost:3000.
5. To run the daily job locally: `curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron`.

Tests: `npm test` (uses an in-memory Postgres, no network).

## Deploying

Vercel plus a Postgres database (Supabase or Neon). Set the environment variables from `.env.example` in Vercel; `vercel.json` schedules the daily job. Run `npm run db:migrate` against the production database after schema changes (`npm run db:generate` makes a new migration from `src/db/schema.ts`).

## Before launch

- Ask Last.fm about commercial use, and check Bandsintown's terms (see the plan).
- Confirm each RSS feed URL in `src/lib/news.ts` still works.
- Headline matching is case-sensitive whole words, which avoids most false matches, but artists named after common words (e.g. "Wednesday") can still pick up the odd wrong headline.
