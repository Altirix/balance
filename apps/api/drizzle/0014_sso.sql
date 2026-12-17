CREATE TABLE "account_sso_flows" (
	"state_hash" "bytea" PRIMARY KEY NOT NULL,
	"browser_hash" "bytea" NOT NULL,
	"nonce" text NOT NULL,
	"code_verifier" text NOT NULL,
	"session_hash" "bytea",
	"account_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "account_sso_flows_state_hash_len" CHECK (octet_length("account_sso_flows"."state_hash") = 32),
	CONSTRAINT "account_sso_flows_browser_hash_len" CHECK (octet_length("account_sso_flows"."browser_hash") = 32),
	CONSTRAINT "account_sso_flows_session_hash_len" CHECK (octet_length("account_sso_flows"."session_hash") = 32),
	CONSTRAINT "account_sso_flows_nonce_len" CHECK (length("account_sso_flows"."nonce") between 1 and 128),
	CONSTRAINT "account_sso_flows_verifier_len" CHECK (length("account_sso_flows"."code_verifier") between 43 and 128),
	CONSTRAINT "account_sso_flows_one_purpose" CHECK (("account_sso_flows"."session_hash" is null) <> ("account_sso_flows"."account_id" is null))
);
--> statement-breakpoint
CREATE TABLE "account_sso_links" (
	"account_id" uuid PRIMARY KEY NOT NULL,
	"identity_hash" "bytea" NOT NULL,
	"linked_on" date NOT NULL,
	"last_used_on" date NOT NULL,
	CONSTRAINT "account_sso_links_identity_hash_len" CHECK (octet_length("account_sso_links"."identity_hash") = 32)
);
--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "recovery_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "account_sessions" ADD COLUMN "expires_on" date;--> statement-breakpoint
ALTER TABLE "account_sessions" ADD COLUMN "link_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "account_sso_flows" ADD CONSTRAINT "account_sso_flows_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_sso_links" ADD CONSTRAINT "account_sso_links_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_sso_flows_expires_at_idx" ON "account_sso_flows" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "account_sso_links_identity_hash_key" ON "account_sso_links" USING btree ("identity_hash");