-- An SSO sign-in that the account screen started by itself opens an existing account and makes none
-- (D62). Sign-ins on their way during the update keep the old behaviour.
ALTER TABLE "account_sso_flows" ADD COLUMN "existing_only" boolean DEFAULT false NOT NULL;