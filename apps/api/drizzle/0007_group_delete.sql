CREATE TABLE "deleted_groups" (
	"group_id_hash" "bytea" PRIMARY KEY NOT NULL,
	"token_hash" "bytea" NOT NULL,
	CONSTRAINT "deleted_groups_group_id_hash_len" CHECK (octet_length("deleted_groups"."group_id_hash") = 32),
	CONSTRAINT "deleted_groups_token_hash_len" CHECK (octet_length("deleted_groups"."token_hash") = 32)
);
--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "retention_warned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "deleted_groups_token_hash_key" ON "deleted_groups" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "groups_retention_idx" ON "groups" USING btree ("last_activity_at") WHERE "groups"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "groups_deleted_at_idx" ON "groups" USING btree ("deleted_at") WHERE "groups"."deleted_at" is not null;