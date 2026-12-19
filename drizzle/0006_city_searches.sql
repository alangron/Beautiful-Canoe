CREATE TABLE "city_searches" (
	"source" text NOT NULL,
	"city_key" text NOT NULL,
	"searched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "city_searches_source_city_key_pk" PRIMARY KEY("source","city_key")
);

--> statement-breakpoint
ALTER TABLE "city_searches" ENABLE ROW LEVEL SECURITY;
