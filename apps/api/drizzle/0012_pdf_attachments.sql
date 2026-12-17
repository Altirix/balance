-- PDF attachments (D19): bill PDFs of recurring runs. A PDF may be up to 5 MiB and has no
-- picture size, so width and height are null for it and set for every photo. Photos keep 2 MiB.
ALTER TABLE "attachment_objects" DROP CONSTRAINT "attachment_objects_bytes_range";--> statement-breakpoint
ALTER TABLE "attachment_objects" DROP CONSTRAINT "attachment_objects_mime_known";--> statement-breakpoint
ALTER TABLE "attachment_objects" ALTER COLUMN "width" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "attachment_objects" ALTER COLUMN "height" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "attachment_objects" ADD CONSTRAINT "attachment_objects_photo_bytes" CHECK ("attachment_objects"."mime" = 'application/pdf' or "attachment_objects"."bytes" <= 2097152);--> statement-breakpoint
ALTER TABLE "attachment_objects" ADD CONSTRAINT "attachment_objects_size_by_type" CHECK (("attachment_objects"."mime" = 'application/pdf') = ("attachment_objects"."width" is null and "attachment_objects"."height" is null));--> statement-breakpoint
ALTER TABLE "attachment_objects" ADD CONSTRAINT "attachment_objects_bytes_range" CHECK ("attachment_objects"."bytes" between 1 and 5242880);--> statement-breakpoint
ALTER TABLE "attachment_objects" ADD CONSTRAINT "attachment_objects_mime_known" CHECK ("attachment_objects"."mime" in ('image/webp', 'image/jpeg', 'application/pdf'));