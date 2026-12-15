CREATE TABLE `band` (
	`id` integer PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`google` text DEFAULT '' NOT NULL,
	`samples` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `members` (
	`email` text PRIMARY KEY NOT NULL,
	`uid` text,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `members_uid_unique` ON `members` (`uid`);--> statement-breakpoint
CREATE TABLE `records` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`uid` text NOT NULL,
	`author` text NOT NULL,
	`parent` text,
	`video` text,
	`data` text NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `records_video_unique` ON `records` (`video`);--> statement-breakpoint
CREATE INDEX `records_created` ON `records` (`created`);--> statement-breakpoint
CREATE INDEX `records_parent` ON `records` (`parent`);