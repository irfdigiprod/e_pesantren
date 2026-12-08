CREATE TABLE `structural_role_permissions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`structural_role_id` int NOT NULL,
	`route_path` varchar(255) NOT NULL,
	`route_label` varchar(255),
	`route_category` varchar(100),
	`is_allowed` boolean NOT NULL DEFAULT true,
	`created_at` timestamp DEFAULT (now()),
	`updated_at` timestamp DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `structural_role_permissions_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_srp_role_route` UNIQUE(`structural_role_id`,`route_path`)
);
--> statement-breakpoint
CREATE INDEX `idx_srp_role` ON `structural_role_permissions` (`structural_role_id`);
--> statement-breakpoint
ALTER TABLE `structural_role_permissions` ADD CONSTRAINT `fk_srp_structural_role` FOREIGN KEY (`structural_role_id`) REFERENCES `structural_roles`(`id`) ON DELETE cascade ON UPDATE no action;
