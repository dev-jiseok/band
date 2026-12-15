ALTER TABLE `band` ADD `worker_key` text;--> statement-breakpoint
ALTER TABLE `records` ADD `audio_source` text DEFAULT 'embedded' NOT NULL;--> statement-breakpoint
ALTER TABLE `records` ADD `audio_sync_status` text DEFAULT 'not_required' NOT NULL;--> statement-breakpoint
ALTER TABLE `records` ADD `audio_offset_ms` real;--> statement-breakpoint
ALTER TABLE `records` ADD `audio_drift_ppm` real;--> statement-breakpoint
ALTER TABLE `records` ADD `audio_sync_confidence` real;--> statement-breakpoint
ALTER TABLE `records` ADD `audio_error_code` text;--> statement-breakpoint
ALTER TABLE `records` ADD `audio_processed_at` integer;--> statement-breakpoint
ALTER TABLE `records` ADD `audio_asset_id` text;--> statement-breakpoint
ALTER TABLE `records` ADD `job` text;--> statement-breakpoint
CREATE UNIQUE INDEX `records_job_unique` ON `records` (`job`);