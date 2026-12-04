CREATE TABLE "attachment_objects" (
	"group_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"bytes" integer NOT NULL,
	"sha256" "bytea" NOT NULL,
	"mime" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attachment_objects_pkey" PRIMARY KEY("group_id","attachment_id"),
	CONSTRAINT "attachment_objects_bytes_range" CHECK ("attachment_objects"."bytes" between 1 and 2097152),
	CONSTRAINT "attachment_objects_sha256_len" CHECK (octet_length("attachment_objects"."sha256") = 32),
	CONSTRAINT "attachment_objects_mime_known" CHECK ("attachment_objects"."mime" in ('image/webp', 'image/jpeg')),
	CONSTRAINT "attachment_objects_width_range" CHECK ("attachment_objects"."width" between 1 and 1600),
	CONSTRAINT "attachment_objects_height_range" CHECK ("attachment_objects"."height" between 1 and 1600)
);
--> statement-breakpoint
ALTER TABLE "attachment_objects" ADD CONSTRAINT "attachment_objects_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attachment_objects_created_at_idx" ON "attachment_objects" USING btree ("created_at");