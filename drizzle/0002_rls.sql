-- Keep tables out of Supabase's public API (the app connects as the owner, so RLS doesn't affect it).
ALTER TABLE "readers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "reader_artists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "reader_albums" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "artists" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "albums" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "articles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "gigs" ENABLE ROW LEVEL SECURITY;
