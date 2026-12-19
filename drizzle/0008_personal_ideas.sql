CREATE TABLE "reader_gigs" (
	"reader_id" uuid NOT NULL,
	"gig_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reader_gigs_reader_id_gig_id_pk" PRIMARY KEY("reader_id","gig_id")
);
--> statement-breakpoint
ALTER TABLE "reader_albums" ADD COLUMN "recent_plays" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "reader_albums" ADD COLUMN "artist_name" text;--> statement-breakpoint
ALTER TABLE "reader_gigs" ADD CONSTRAINT "reader_gigs_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "reader_gigs" ENABLE ROW LEVEL SECURITY;