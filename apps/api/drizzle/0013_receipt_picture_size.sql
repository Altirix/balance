-- Receipt pictures (D19): a scan keeps one joined picture, so a stored picture may be tall. The
-- shorter side stays at most 1600, the longer side at most 12000, and 10.24 MP in all.
ALTER TABLE "attachment_objects" DROP CONSTRAINT "attachment_objects_width_range";--> statement-breakpoint
ALTER TABLE "attachment_objects" DROP CONSTRAINT "attachment_objects_height_range";--> statement-breakpoint
ALTER TABLE "attachment_objects" ADD CONSTRAINT "attachment_objects_picture_size" CHECK (least("attachment_objects"."width", "attachment_objects"."height") <= 1600 and "attachment_objects"."width" * "attachment_objects"."height" <= 10240000);--> statement-breakpoint
ALTER TABLE "attachment_objects" ADD CONSTRAINT "attachment_objects_width_range" CHECK ("attachment_objects"."width" between 1 and 12000);--> statement-breakpoint
ALTER TABLE "attachment_objects" ADD CONSTRAINT "attachment_objects_height_range" CHECK ("attachment_objects"."height" between 1 and 12000);