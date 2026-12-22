ALTER TABLE "artists" ADD COLUMN "starters" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "artists" ADD COLUMN "starters_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gigs" ADD COLUMN "event_name" text;