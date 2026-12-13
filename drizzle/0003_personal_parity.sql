CREATE TABLE "releases" (
	"id" text PRIMARY KEY NOT NULL,
	"artist_key" text NOT NULL,
	"title" text NOT NULL,
	"type" text NOT NULL,
	"date" text NOT NULL,
	"scores" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"wiki_url" text,
	"reviews_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "kind" text DEFAULT 'news' NOT NULL;--> statement-breakpoint
ALTER TABLE "artists" ADD COLUMN "releases_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "readers" ADD COLUMN "weekly_email" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "readers" ADD COLUMN "last_emailed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "releases_artist_idx" ON "releases" USING btree ("artist_key");--> statement-breakpoint
CREATE INDEX "releases_date_idx" ON "releases" USING btree ("date");--> statement-breakpoint
ALTER TABLE "releases" ENABLE ROW LEVEL SECURITY;