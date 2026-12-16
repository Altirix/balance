-- Cheap now, while the tables are small. Each step keeps every valid row as it is.
-- base_currency: char(3) pads with blanks and compares oddly; text with the format check is exact.
-- device_id: the same 1 to 64 limit as pin_grants and the event schema (MAX_DEVICE_ID_LENGTH).
ALTER TABLE "groups" ALTER COLUMN "base_currency" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "devices" ADD CONSTRAINT "devices_device_id_len" CHECK (length("devices"."device_id") between 1 and 64);--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_device_id_len" CHECK (length("events"."device_id") between 1 and 64);
