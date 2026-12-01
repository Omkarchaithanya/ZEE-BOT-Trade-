CREATE TABLE `lens_shadow_controls` (
	`userId` int NOT NULL,
	`revision` bigint NOT NULL DEFAULT 0,
	`activeRunId` varchar(36),
	CONSTRAINT `lens_shadow_controls_userId` PRIMARY KEY(`userId`)
);
--> statement-breakpoint
CREATE TABLE `lens_shadow_frames` (
	`userId` int NOT NULL,
	`runId` varchar(36) NOT NULL,
	`sequence` int NOT NULL,
	`frame` json NOT NULL,
	CONSTRAINT `lens_shadow_frames_owner_run_seq` PRIMARY KEY(`userId`,`runId`,`sequence`)
);
--> statement-breakpoint
CREATE TABLE `lens_shadow_runs` (
	`userId` int NOT NULL,
	`runId` varchar(36) NOT NULL,
	`startedAt` bigint NOT NULL,
	`writer` varchar(36) NOT NULL,
	`run` json NOT NULL,
	`progress` json NOT NULL,
	CONSTRAINT `lens_shadow_runs_owner_run` PRIMARY KEY(`userId`,`runId`)
);
--> statement-breakpoint
ALTER TABLE `lens_shadow_controls` ADD CONSTRAINT `lens_shadow_controls_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lens_shadow_frames` ADD CONSTRAINT `lens_shadow_frames_owner_run_fk` FOREIGN KEY (`userId`,`runId`) REFERENCES `lens_shadow_runs`(`userId`,`runId`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lens_shadow_runs` ADD CONSTRAINT `lens_shadow_runs_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `lens_shadow_runs_owner_started` ON `lens_shadow_runs` (`userId`,`startedAt`);