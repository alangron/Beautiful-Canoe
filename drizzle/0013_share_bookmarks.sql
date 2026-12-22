CREATE TABLE "reader_bookmarks" (
	"reader_id" uuid NOT NULL,
	"shared_reader_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reader_bookmarks_reader_id_shared_reader_id_pk" PRIMARY KEY("reader_id","shared_reader_id")
);
--> statement-breakpoint
CREATE TABLE "reader_shares" (
	"reader_id" uuid PRIMARY KEY NOT NULL,
	"share_id" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reader_shares_share_id_unique" UNIQUE("share_id")
);
--> statement-breakpoint
ALTER TABLE "reader_bookmarks" ADD CONSTRAINT "reader_bookmarks_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reader_bookmarks" ADD CONSTRAINT "reader_bookmarks_shared_reader_id_reader_shares_reader_id_fk" FOREIGN KEY ("shared_reader_id") REFERENCES "public"."reader_shares"("reader_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reader_shares" ADD CONSTRAINT "reader_shares_reader_id_readers_id_fk" FOREIGN KEY ("reader_id") REFERENCES "public"."readers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reader_bookmarks_shared_idx" ON "reader_bookmarks" USING btree ("shared_reader_id");
--> statement-breakpoint
ALTER TABLE "reader_shares" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "reader_bookmarks" ENABLE ROW LEVEL SECURITY;
