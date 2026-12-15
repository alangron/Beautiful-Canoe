CREATE TABLE "review_backfill" (
	"source" text PRIMARY KEY NOT NULL,
	"next_page" integer DEFAULT 2 NOT NULL,
	"done" boolean DEFAULT false NOT NULL,
	"oldest" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reviews" (
	"url" text PRIMARY KEY NOT NULL,
	"outlet" text NOT NULL,
	"artist_key" text NOT NULL,
	"artist" text NOT NULL,
	"album" text NOT NULL,
	"pick" text,
	"published_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "reviews_artist_idx" ON "reviews" USING btree ("artist_key");--> statement-breakpoint
ALTER TABLE "reviews" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "review_backfill" ENABLE ROW LEVEL SECURITY;
