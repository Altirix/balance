CREATE TABLE "push_keys" (
	"id" smallint PRIMARY KEY DEFAULT 1 NOT NULL,
	"public_key" text NOT NULL,
	"private_key" text NOT NULL,
	CONSTRAINT "push_keys_single_row" CHECK ("push_keys"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "push_subscriptions" (
	"group_id" uuid NOT NULL,
	"endpoint_hash" "bytea" NOT NULL,
	"endpoint" text NOT NULL,
	"p256dh" text NOT NULL,
	"auth" text NOT NULL,
	"member_id" uuid NOT NULL,
	"kinds" text[] NOT NULL,
	"seen_seq" bigint NOT NULL,
	"reminded_by" uuid,
	"reminded_at" timestamp with time zone,
	"id" bigint GENERATED ALWAYS AS IDENTITY (sequence name "push_subscriptions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	CONSTRAINT "push_subscriptions_pkey" PRIMARY KEY("group_id","endpoint_hash"),
	CONSTRAINT "push_subscriptions_hash_len" CHECK (octet_length("push_subscriptions"."endpoint_hash") = 32)
);
--> statement-breakpoint
ALTER TABLE "push_subscriptions" ADD CONSTRAINT "push_subscriptions_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "push_subscriptions_group_id_id_idx" ON "push_subscriptions" USING btree ("group_id","id");