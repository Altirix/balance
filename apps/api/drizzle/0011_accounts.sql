-- Optional accounts with passkeys (D52). Accounts hold no email, name or password. Sessions,
-- pairing codes, claim codes and the recovery code are stored as SHA-256 hashes. A member linked
-- to an account is locked: only a session of that account may change it or write as it. Admins
-- hand out claim links; a member reset unlinks a member after votes or a wait. A device code lets a
-- signed-in device approve a new one.
CREATE TABLE "account_challenges" (
	"id" uuid PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"secret" text NOT NULL,
	"account_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "account_challenges_kind" CHECK ("account_challenges"."kind" in ('register', 'sign_in', 'add_passkey', 'pair')),
	CONSTRAINT "account_challenges_secret_len" CHECK (length("account_challenges"."secret") between 1 and 128)
);
--> statement-breakpoint
CREATE TABLE "account_device_codes" (
	"code_hash" "bytea" PRIMARY KEY NOT NULL,
	"secret_hash" "bytea" NOT NULL,
	"label" text NOT NULL,
	"account_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "account_device_codes_code_hash_len" CHECK (octet_length("account_device_codes"."code_hash") = 32),
	CONSTRAINT "account_device_codes_secret_hash_len" CHECK (octet_length("account_device_codes"."secret_hash") = 32),
	CONSTRAINT "account_device_codes_label_len" CHECK (length("account_device_codes"."label") between 1 and 40)
);
--> statement-breakpoint
CREATE TABLE "account_passkeys" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "account_passkeys_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"account_id" uuid NOT NULL,
	"credential_id" text NOT NULL,
	"public_key" "bytea" NOT NULL,
	"counter" bigint DEFAULT 0 NOT NULL,
	"transports" text DEFAULT '' NOT NULL,
	"label" text NOT NULL,
	"created_on" date NOT NULL,
	"last_used_on" date NOT NULL,
	CONSTRAINT "account_passkeys_credential_id_len" CHECK (length("account_passkeys"."credential_id") between 1 and 1366),
	CONSTRAINT "account_passkeys_public_key_len" CHECK (octet_length("account_passkeys"."public_key") between 1 and 2048),
	CONSTRAINT "account_passkeys_counter_nonneg" CHECK ("account_passkeys"."counter" >= 0),
	CONSTRAINT "account_passkeys_label_len" CHECK (length("account_passkeys"."label") between 1 and 40)
);
--> statement-breakpoint
CREATE TABLE "account_sessions" (
	"session_hash" "bytea" PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL,
	"created_on" date NOT NULL,
	"id" bigint GENERATED ALWAYS AS IDENTITY (sequence name "account_sessions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	CONSTRAINT "account_sessions_session_hash_len" CHECK (octet_length("account_sessions"."session_hash") = 32)
);
--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"recovery_hash" "bytea" NOT NULL,
	"created_on" date NOT NULL,
	CONSTRAINT "accounts_recovery_hash_len" CHECK (octet_length("accounts"."recovery_hash") = 32)
);
--> statement-breakpoint
CREATE TABLE "group_admins" (
	"group_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"since" date NOT NULL,
	CONSTRAINT "group_admins_pkey" PRIMARY KEY("group_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "group_security_log" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "group_security_log_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"group_id" uuid NOT NULL,
	"on" date NOT NULL,
	"kind" text NOT NULL,
	"member_id" uuid NOT NULL,
	"actor_member_id" uuid,
	CONSTRAINT "group_security_log_kind" CHECK ("group_security_log"."kind" in ('linked', 'unlinked', 'claim_link', 'admin_added', 'admin_left', 'reset_started', 'reset_voted', 'reset_cancelled', 'reset_done'))
);
--> statement-breakpoint
CREATE TABLE "member_claims" (
	"group_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"code_hash" "bytea" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "member_claims_pkey" PRIMARY KEY("group_id","member_id"),
	CONSTRAINT "member_claims_code_hash_len" CHECK (octet_length("member_claims"."code_hash") = 32)
);
--> statement-breakpoint
CREATE TABLE "member_links" (
	"group_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"linked_on" date NOT NULL,
	CONSTRAINT "member_links_pkey" PRIMARY KEY("group_id","member_id")
);
--> statement-breakpoint
CREATE TABLE "member_reset_votes" (
	"group_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"voter_member_id" uuid NOT NULL,
	CONSTRAINT "member_reset_votes_pkey" PRIMARY KEY("group_id","member_id","voter_member_id")
);
--> statement-breakpoint
CREATE TABLE "member_resets" (
	"group_id" uuid NOT NULL,
	"member_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"needed" integer NOT NULL,
	"started_on" date NOT NULL,
	"due_at" timestamp with time zone,
	CONSTRAINT "member_resets_pkey" PRIMARY KEY("group_id","member_id"),
	CONSTRAINT "member_resets_kind" CHECK ("member_resets"."kind" in ('vote', 'timed')),
	CONSTRAINT "member_resets_needed" CHECK ("member_resets"."needed" between 0 and 200)
);
--> statement-breakpoint
ALTER TABLE "account_challenges" ADD CONSTRAINT "account_challenges_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_device_codes" ADD CONSTRAINT "account_device_codes_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_passkeys" ADD CONSTRAINT "account_passkeys_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_sessions" ADD CONSTRAINT "account_sessions_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_admins" ADD CONSTRAINT "group_admins_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_security_log" ADD CONSTRAINT "group_security_log_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_claims" ADD CONSTRAINT "member_claims_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_links" ADD CONSTRAINT "member_links_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_links" ADD CONSTRAINT "member_links_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_reset_votes" ADD CONSTRAINT "member_reset_votes_reset_fk" FOREIGN KEY ("group_id","member_id") REFERENCES "public"."member_resets"("group_id","member_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_resets" ADD CONSTRAINT "member_resets_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_challenges_expires_at_idx" ON "account_challenges" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "account_challenges_pair_secret_key" ON "account_challenges" USING btree ("secret") WHERE "account_challenges"."kind" = 'pair';--> statement-breakpoint
CREATE INDEX "account_device_codes_expires_at_idx" ON "account_device_codes" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "account_passkeys_credential_id_key" ON "account_passkeys" USING btree ("credential_id");--> statement-breakpoint
CREATE INDEX "account_passkeys_account_id_idx" ON "account_passkeys" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "account_sessions_account_id_id_idx" ON "account_sessions" USING btree ("account_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_recovery_hash_key" ON "accounts" USING btree ("recovery_hash");--> statement-breakpoint
CREATE INDEX "group_security_log_group_id_id_idx" ON "group_security_log" USING btree ("group_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "member_links_group_account_key" ON "member_links" USING btree ("group_id","account_id");--> statement-breakpoint
CREATE INDEX "member_links_account_id_idx" ON "member_links" USING btree ("account_id");--> statement-breakpoint
CREATE INDEX "member_resets_due_at_idx" ON "member_resets" USING btree ("due_at") WHERE "member_resets"."due_at" is not null;