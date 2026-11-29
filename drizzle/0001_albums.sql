CREATE TABLE "albums" (
	"key" text PRIMARY KEY NOT NULL,
	"artist_key" text NOT NULL,
	"title" text NOT NULL,
	"year" integer,
	"studio" boolean,
	"acclaimed" boolean,
	"scores" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"wiki_url" text,
	"checked_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "reader_albums" (
	"reader_id" uuid NOT NULL,
	"album_key" text NOT NULL,
	"artist_key" text NOT NULL,
	"title" text NOT NULL,
	"plays" integer NOT NULL,
	CONSTRAINT "reader_albums_reader_id_album_key_pk" PRIMARY KEY("reader_id","album_key")
);
--> statement-breakpoint
ALTER TABLE "artists" ADD COLUMN "albums_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "reader_albums" ADD CONSTRAINT "reader_albums_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "albums_artist_idx" ON "albums" USING btree ("artist_key");