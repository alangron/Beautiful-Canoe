# Beautiful Canoe

A free weekly music magazine built from your Last.fm listening. Readers enter a Last.fm username, a home city and up to two more cities, and get a personal issue: original headlines about the artists they play (linked to the real articles), and gigs by those artists in their cities.

This is Phase 1 of the plan: a working prototype with sign-up, the shared daily job and the issue page. Email delivery, Release radar and the Ko-fi/referral setup come in later phases.

## How it works

- **Sign-up** (`src/app/page.tsx`, `src/app/actions.ts`): checks the Last.fm user exists, saves the reader, imports their top artists, and sends them to their private issue link (`/issue/<token>`).
- **Daily job** (`src/jobs/weekly.ts`, run by Vercel Cron at `/api/cron`): does a slice of the work each day, oldest first, so it scales without hitting time limits:
  1. Re-imports Last.fm top artists for readers not refreshed in a week (12 months weighted most, then 3 months, then all time).
  2. Fetches Last.fm tags for new artists, used to file them under Hip-hop, Heavy or Indie & beyond, and to hide kids' and Christmas music.
  3. Reads the outlets' RSS feeds (`src/lib/news.ts`) and keeps headlines naming any followed artist.
  4. Looks up gigs on Bandsintown and Ticketmaster for artists not checked in 3 days.
- **Issue page** (`src/app/issue/[token]/page.tsx`, built by `src/lib/issue.ts`): filters the shared data down to one reader. Headlines from the past 10 days, gigs within 35 km of the reader's cities for the next 12 months, split into "Just announced" (found in the past fortnight, after the first lookup) and "Coming up".
- **Ticket links** (`src/lib/tickets.ts`): referral templates from `AFFILIATE_RULES` wrap matching ticket URLs; resale sites are never linked.

## Running it

1. `npm install`
2. Copy `.env.example` to `.env.local` and fill in `DATABASE_URL`, `LASTFM_API_KEY`, and at least one of `TICKETMASTER_API_KEY` / `BANDSINTOWN_APP_ID`.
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
