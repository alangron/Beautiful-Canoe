CREATE TABLE "reader_discoveries" (
	"reader_id" uuid NOT NULL,
	"week" text NOT NULL,
	"artist_key" text NOT NULL,
	"artist" text NOT NULL,
	"because" jsonb NOT NULL,
	"plays" integer NOT NULL,
	"album" jsonb NOT NULL,
	CONSTRAINT "reader_discoveries_reader_id_week_pk" PRIMARY KEY("reader_id","week")
);
--> statement-breakpoint
ALTER TABLE "reader_discoveries" ADD CONSTRAINT "reader_discoveries_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "reader_discoveries" ENABLE ROW LEVEL SECURITY;