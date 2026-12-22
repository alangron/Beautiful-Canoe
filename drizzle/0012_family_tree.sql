CREATE TABLE "artist_families" (
	"artist_key" text PRIMARY KEY NOT NULL,
	"mbid" text,
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"checked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reader_family_picks" (
	"reader_id" uuid NOT NULL,
	"week" text NOT NULL,
	"artist_key" text NOT NULL,
	"position" integer NOT NULL,
	"artist" text NOT NULL,
	"mbid" text NOT NULL,
	"from_artist" text NOT NULL,
	"people" jsonb NOT NULL,
	"album" jsonb NOT NULL,
	CONSTRAINT "reader_family_picks_reader_id_week_artist_key_pk" PRIMARY KEY("reader_id","week","artist_key")
);
--> statement-breakpoint
ALTER TABLE "reader_family_picks" ADD CONSTRAINT "reader_family_picks_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "artist_families" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "reader_family_picks" ENABLE ROW LEVEL SECURITY;
