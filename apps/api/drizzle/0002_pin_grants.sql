CREATE TABLE "pin_grants" (
	"group_id" uuid NOT NULL,
	"device_id" text NOT NULL,
	"grant_hash" "bytea" NOT NULL,
	"created_on" date NOT NULL,
	CONSTRAINT "pin_grants_pkey" PRIMARY KEY("group_id","device_id"),
	CONSTRAINT "pin_grants_grant_hash_len" CHECK (octet_length("pin_grants"."grant_hash") = 32),
	CONSTRAINT "pin_grants_device_id_len" CHECK (length("pin_grants"."device_id") between 1 and 64)
);
--> statement-breakpoint
ALTER TABLE "pin_grants" ADD CONSTRAINT "pin_grants_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "pin_grants_grant_hash_key" ON "pin_grants" USING btree ("grant_hash");