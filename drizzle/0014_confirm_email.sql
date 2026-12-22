ALTER TABLE "readers" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "readers" ADD COLUMN "confirm_emails" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE "readers" SET "confirmed_at" = "created_at";
