CREATE TABLE `agent_accounts` (
	`userId` int NOT NULL,
	`state` json NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `agent_accounts_userId` PRIMARY KEY(`userId`)
);
--> statement-breakpoint
ALTER TABLE `agent_accounts` ADD CONSTRAINT `agent_accounts_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE no action ON UPDATE no action;