ALTER TABLE "artists" ADD COLUMN "similar" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "artists" ADD COLUMN "similar_at" timestamp with time zone;