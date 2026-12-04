CREATE TABLE "arcade_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"arcade_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by" uuid,
	"cancelled_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "arcade_members" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "arcade_members" ADD COLUMN "consent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "arcade_invites" ADD CONSTRAINT "arcade_invites_arcade_id_arcades_id_fk" FOREIGN KEY ("arcade_id") REFERENCES "public"."arcades"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "arcade_invites_token" ON "arcade_invites" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "arcade_invites_arcade" ON "arcade_invites" USING btree ("arcade_id");