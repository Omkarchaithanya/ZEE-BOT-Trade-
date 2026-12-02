ALTER TABLE `lens_live_controls` ADD `accountFingerprint` varchar(64);--> statement-breakpoint
ALTER TABLE `lens_live_controls` ADD `run` json;--> statement-breakpoint
ALTER TABLE `lens_live_controls` ADD `workerUntil` bigint;--> statement-breakpoint
ALTER TABLE `lens_live_controls` ADD `lastDecision` json;--> statement-breakpoint
ALTER TABLE `lens_live_controls` ADD `accountSummary` json;--> statement-breakpoint
ALTER TABLE `lens_live_orders` ADD `accountFingerprint` varchar(64);--> statement-breakpoint
ALTER TABLE `lens_live_orders` ADD `pendingAction` json;--> statement-breakpoint
ALTER TABLE `lens_live_orders` ADD `fillReceipts` json;--> statement-breakpoint
ALTER TABLE `lens_live_controls` ADD CONSTRAINT `lens_live_controls_account` UNIQUE(`accountFingerprint`);--> statement-breakpoint
CREATE INDEX `lens_live_orders_owner_requested` ON `lens_live_orders` (`userId`,`requestedAt`);