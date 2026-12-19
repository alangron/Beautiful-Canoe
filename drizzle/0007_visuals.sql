CREATE TABLE "covers" (
	"key" text PRIMARY KEY NOT NULL,
	"cover_url" text,
	"deezer_url" text,
	"checked_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "articles" ADD COLUMN "image_url" text;
--> statement-breakpoint
ALTER TABLE "covers" ENABLE ROW LEVEL SECURITY;
