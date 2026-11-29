CREATE TABLE "articles" (
	"url" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"source" text NOT NULL,
	"published_at" timestamp with time zone NOT NULL,
	"artist_keys" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "artists" (
	"key" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tags_at" timestamp with time zone,
	"gigs_at" timestamp with time zone,
	"gigs_first_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "gigs" (
	"id" text PRIMARY KEY NOT NULL,
	"artist_key" text NOT NULL,
	"date" text NOT NULL,
	"venue" text NOT NULL,
	"city" text NOT NULL,
	"country" text NOT NULL,
	"lat" double precision,
	"lon" double precision,
	"lineup" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ticket_url" text,
	"sold_out" boolean DEFAULT false NOT NULL,
	"source" text NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"checks" integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reader_artists" (
	"reader_id" uuid NOT NULL,
	"artist_key" text NOT NULL,
	"weight" double precision NOT NULL,
	CONSTRAINT "reader_artists_reader_id_artist_key_pk" PRIMARY KEY("reader_id","artist_key")
);
--> statement-breakpoint
CREATE TABLE "readers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"lastfm_user" text NOT NULL,
	"home_city" text NOT NULL,
	"city2" text,
	"city3" text,
	"hide_kids" boolean DEFAULT true NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"artists_imported_at" timestamp with time zone,
	CONSTRAINT "readers_email_unique" UNIQUE("email"),
	CONSTRAINT "readers_token_unique" UNIQUE("token")
);
--> statement-breakpoint
ALTER TABLE "reader_artists" ADD CONSTRAINT "reader_artists_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "articles_published_idx" ON "articles" USING btree ("published_at");--> statement-breakpoint
CREATE INDEX "gigs_artist_idx" ON "gigs" USING btree ("artist_key");