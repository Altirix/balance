-- Cache of public exchange rates (M3-01, D12). Rates are decimal text exactly as published; no group or user data.
CREATE TABLE "fx_rates" (
	"date" date NOT NULL,
	"base" text NOT NULL,
	"quote" text NOT NULL,
	"rate" text NOT NULL,
	"source" text NOT NULL,
	"fetched_at" timestamp with time zone NOT NULL,
	CONSTRAINT "fx_rates_pkey" PRIMARY KEY("date","base","quote"),
	CONSTRAINT "fx_rates_base_format" CHECK ("fx_rates"."base" ~ '^[A-Z]{3}$'),
	CONSTRAINT "fx_rates_quote_format" CHECK ("fx_rates"."quote" ~ '^[A-Z]{3}$' and "fx_rates"."quote" <> "fx_rates"."base"),
	CONSTRAINT "fx_rates_rate_format" CHECK (length("fx_rates"."rate") <= 32 and "fx_rates"."rate" ~ '^(0|[1-9][0-9]*)(\.[0-9]+)?$' and "fx_rates"."rate" ~ '[1-9]'),
	CONSTRAINT "fx_rates_source_len" CHECK (length("fx_rates"."source") between 1 and 32)
);
