CREATE TABLE "demo_group" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"group_id" uuid NOT NULL,
	"token" text NOT NULL,
	"reset_at" timestamp with time zone NOT NULL,
	"next_reset_at" timestamp with time zone NOT NULL,
	CONSTRAINT "demo_group_single_row" CHECK ("demo_group"."id" = 1)
);
--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "demo" boolean DEFAULT false NOT NULL;