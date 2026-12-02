CREATE TABLE `lens_live_audit` (
	`id` varchar(36) NOT NULL,
	`userId` int NOT NULL,
	`clientOrderId` varchar(96),
	`event` varchar(64) NOT NULL,
	`at` bigint NOT NULL,
	`payload` json NOT NULL,
	CONSTRAINT `lens_live_audit_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `lens_live_controls` (
	`userId` int NOT NULL,
	`armed` int NOT NULL DEFAULT 0,
	`killSwitch` int NOT NULL DEFAULT 1,
	`revision` bigint NOT NULL DEFAULT 0,
	`reconciledAt` bigint,
	`lastError` text,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `lens_live_controls_userId` PRIMARY KEY(`userId`)
);
--> statement-breakpoint
CREATE TABLE `lens_live_orders` (
	`id` varchar(36) NOT NULL,
	`userId` int NOT NULL,
	`clientOrderId` varchar(96) NOT NULL,
	`brokerOrderId` varchar(96),
	`symbol` varchar(32) NOT NULL,
	`instrumentToken` varchar(96) NOT NULL,
	`side` enum('buy','sell') NOT NULL,
	`quantity` bigint NOT NULL,
	`product` enum('D','I') NOT NULL,
	`orderType` varchar(8) NOT NULL,
	`price` varchar(32) NOT NULL,
	`status` varchar(64) NOT NULL,
	`filledQuantity` bigint NOT NULL DEFAULT 0,
	`averagePrice` varchar(32),
	`lastError` text,
	`requestedAt` bigint NOT NULL,
	`updatedAt` bigint NOT NULL,
	CONSTRAINT `lens_live_orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `lens_live_orders_owner_client` UNIQUE(`userId`,`clientOrderId`)
);
--> statement-breakpoint
ALTER TABLE `lens_live_audit` ADD CONSTRAINT `lens_live_audit_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lens_live_controls` ADD CONSTRAINT `lens_live_controls_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `lens_live_orders` ADD CONSTRAINT `lens_live_orders_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;