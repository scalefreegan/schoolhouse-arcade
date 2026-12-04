CREATE TABLE "arcade_members" (
	"arcade_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "arcade_members_arcade_id_user_id_pk" PRIMARY KEY("arcade_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "arcades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"pin_hash" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Hand-edited: the columns start nullable so the rows already there (the
-- family's) can be put into one arcade, "Home", before they are required.
ALTER TABLE "players" ADD COLUMN "arcade_id" uuid;--> statement-breakpoint
ALTER TABLE "prizes" ADD COLUMN "arcade_id" uuid;--> statement-breakpoint
-- Every database gets Home: it holds whatever was there (players, the shelf,
-- the PIN), and on a new database the three example prizes of 0002.
INSERT INTO "arcades" ("kind", "name", "pin_hash", "created_at")
  VALUES ('household', 'Home', (SELECT "value" FROM "settings" WHERE "key" = 'grownup_pin'), coalesce((SELECT min("created_at") FROM "players"), now()));--> statement-breakpoint
UPDATE "players" SET "arcade_id" = (SELECT "id" FROM "arcades" WHERE "name" = 'Home');--> statement-breakpoint
UPDATE "prizes" SET "arcade_id" = (SELECT "id" FROM "arcades" WHERE "name" = 'Home');--> statement-breakpoint
DELETE FROM "settings" WHERE "key" = 'grownup_pin';--> statement-breakpoint
ALTER TABLE "players" ALTER COLUMN "arcade_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "prizes" ALTER COLUMN "arcade_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "arcade_members" ADD CONSTRAINT "arcade_members_arcade_id_arcades_id_fk" FOREIGN KEY ("arcade_id") REFERENCES "public"."arcades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "arcade_members_user" ON "arcade_members" USING btree ("user_id");--> statement-breakpoint
ALTER TABLE "players" ADD CONSTRAINT "players_arcade_id_arcades_id_fk" FOREIGN KEY ("arcade_id") REFERENCES "public"."arcades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "prizes" ADD CONSTRAINT "prizes_arcade_id_arcades_id_fk" FOREIGN KEY ("arcade_id") REFERENCES "public"."arcades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "players_arcade" ON "players" USING btree ("arcade_id");--> statement-breakpoint
CREATE INDEX "prizes_arcade" ON "prizes" USING btree ("arcade_id");