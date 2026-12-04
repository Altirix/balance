CREATE TABLE "groups" (
	"id" uuid PRIMARY KEY NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"name" text NOT NULL,
	"base_currency" char(3) NOT NULL,
	"time_zone" text NOT NULL,
	"pin_hash" text,
	"head_seq" bigint DEFAULT 0 NOT NULL,
	"storage_bytes" bigint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "groups_token_hash_len" CHECK (octet_length("groups"."token_hash") = 32),
	CONSTRAINT "groups_base_currency_format" CHECK ("groups"."base_currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "groups_time_zone_nonempty" CHECK (length("groups"."time_zone") between 1 and 64),
	CONSTRAINT "groups_head_seq_nonneg" CHECK ("groups"."head_seq" >= 0),
	CONSTRAINT "groups_storage_bytes_nonneg" CHECK ("groups"."storage_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "devices" (
	"group_id" uuid NOT NULL,
	"device_id" text NOT NULL,
	"last_member_id" uuid,
	"first_seen" date NOT NULL,
	"last_seen" date NOT NULL,
	CONSTRAINT "devices_pkey" PRIMARY KEY("group_id","device_id")
);
--> statement-breakpoint
CREATE TABLE "events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"group_id" uuid NOT NULL,
	"seq" bigint NOT NULL,
	"type" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"base_version" integer NOT NULL,
	"entity_version" integer NOT NULL,
	"author_kind" text NOT NULL,
	"author_member_id" uuid,
	"device_id" text NOT NULL,
	"batch_id" uuid,
	"client_ts" timestamp with time zone NOT NULL,
	"server_ts" timestamp with time zone DEFAULT now() NOT NULL,
	"conflict" boolean NOT NULL,
	"schema_version" integer NOT NULL,
	"payload" jsonb NOT NULL,
	"payload_hash" "bytea" NOT NULL,
	CONSTRAINT "events_seq_positive" CHECK ("events"."seq" >= 1),
	CONSTRAINT "events_base_version_nonneg" CHECK ("events"."base_version" >= 0),
	CONSTRAINT "events_entity_version_positive" CHECK ("events"."entity_version" >= 1),
	CONSTRAINT "events_schema_version_positive" CHECK ("events"."schema_version" >= 1),
	CONSTRAINT "events_entity_type_known" CHECK ("events"."entity_type" in ('group', 'member', 'expense', 'settlement', 'preset', 'recurring', 'category', 'attachment', 'batch')),
	CONSTRAINT "events_author" CHECK (("events"."author_kind" = 'member' and "events"."author_member_id" is not null) or ("events"."author_kind" = 'system' and "events"."author_member_id" is null and "events"."device_id" = 'system')),
	CONSTRAINT "events_payload_hash_len" CHECK (octet_length("events"."payload_hash") = 32)
);
--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "groups_token_hash_key" ON "groups" USING btree ("token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "events_group_id_seq_key" ON "events" USING btree ("group_id","seq");--> statement-breakpoint
CREATE INDEX "events_group_entity_seq_idx" ON "events" USING btree ("group_id","entity_type","entity_id","seq");--> statement-breakpoint
CREATE INDEX "events_group_batch_idx" ON "events" USING btree ("group_id","batch_id");