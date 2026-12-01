CREATE TABLE `paper_accounts` (
	`userId` int NOT NULL,
	`state` json NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `paper_accounts_userId` PRIMARY KEY(`userId`)
);
--> statement-breakpoint
CREATE TABLE `paper_events` (
	`id` varchar(36) NOT NULL,
	`userId` int NOT NULL,
	`requestId` varchar(96) NOT NULL,
	`at` bigint NOT NULL,
	`symbol` varchar(64) NOT NULL,
	`side` enum('buy','sell') NOT NULL,
	`quantity` bigint NOT NULL,
	`outcome` enum('filled','blocked') NOT NULL,
	`reason` varchar(255) NOT NULL,
	`pricePaise` bigint,
	`feePaise` bigint,
	`quoteAt` bigint,
	CONSTRAINT `paper_events_id` PRIMARY KEY(`id`),
	CONSTRAINT `paper_events_owner_request` UNIQUE(`userId`,`requestId`)
);
--> statement-breakpoint
ALTER TABLE `paper_accounts` ADD CONSTRAINT `paper_accounts_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `paper_events` ADD CONSTRAINT `paper_events_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;