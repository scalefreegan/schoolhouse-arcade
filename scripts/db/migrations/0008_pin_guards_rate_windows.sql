CREATE TABLE "pin_guards" (
	"arcade_id" uuid PRIMARY KEY NOT NULL,
	"fails" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "rate_windows" (
	"key" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "rate_windows_key_window_start_pk" PRIMARY KEY("key","window_start")
);
--> statement-breakpoint
ALTER TABLE "pin_guards" ADD CONSTRAINT "pin_guards_arcade_id_arcades_id_fk" FOREIGN KEY ("arcade_id") REFERENCES "public"."arcades"("id") ON DELETE cascade ON UPDATE no action;