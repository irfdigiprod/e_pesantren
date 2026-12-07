CREATE TABLE `homecoming_periods` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(255) NOT NULL,
	`description` text,
	`departure_date` date NOT NULL,
	`departure_time` varchar(10) DEFAULT '08:00',
	`return_deadline_date` date NOT NULL,
	`return_deadline_time` varchar(10) DEFAULT '17:00',
	`status` enum('draft','active','closed') NOT NULL DEFAULT 'active',
	`created_by` int,
	`created_at` timestamp DEFAULT (now()),
	`updated_at` timestamp DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `homecoming_periods_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `homecoming_cards` (
	`id` int AUTO_INCREMENT NOT NULL,
	`period_id` int NOT NULL,
	`student_id` int NOT NULL,
	`card_number` varchar(50) NOT NULL,
	`card_token` varchar(64) NOT NULL,
	`finance_status` enum('green','red') NOT NULL DEFAULT 'green',
	`finance_note` varchar(255),
	`finance_updated_by` int,
	`finance_updated_at` timestamp,
	`departure_status` enum('pending','departed') NOT NULL DEFAULT 'pending',
	`departed_at` timestamp,
	`departed_by` int,
	`arrival_status` enum('pending','arrived_waiting_finance','admitted') NOT NULL DEFAULT 'pending',
	`first_arrived_at` timestamp,
	`admitted_at` timestamp,
	`admitted_by` int,
	`late_minutes` int NOT NULL DEFAULT 0,
	`created_at` timestamp DEFAULT (now()),
	`updated_at` timestamp DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `homecoming_cards_id` PRIMARY KEY(`id`),
	CONSTRAINT `homecoming_cards_card_token_unique` UNIQUE(`card_token`),
	CONSTRAINT `uq_hc_period_student` UNIQUE(`period_id`,`student_id`)
);
--> statement-breakpoint
CREATE TABLE `homecoming_logs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`period_id` int NOT NULL,
	`card_id` int NOT NULL,
	`student_id` int NOT NULL,
	`actor_user_id` int,
	`action` enum('finance_status_changed','scan_departure_green','scan_departure_red','scan_arrival_green','scan_arrival_red') NOT NULL,
	`finance_status_snapshot` enum('green','red') NOT NULL,
	`previous_state` varchar(64),
	`next_state` varchar(64),
	`note` varchar(255),
	`created_at` timestamp DEFAULT (now()),
	CONSTRAINT `homecoming_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `idx_hc_cards_period_finance` ON `homecoming_cards` (`period_id`,`finance_status`);
--> statement-breakpoint
CREATE INDEX `idx_hc_logs_period_created` ON `homecoming_logs` (`period_id`,`created_at`);
--> statement-breakpoint
CREATE INDEX `idx_hc_logs_card` ON `homecoming_logs` (`card_id`);
--> statement-breakpoint
ALTER TABLE `homecoming_periods` ADD CONSTRAINT `fk_hc_periods_creator` FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `homecoming_cards` ADD CONSTRAINT `fk_hc_cards_period` FOREIGN KEY (`period_id`) REFERENCES `homecoming_periods`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `homecoming_cards` ADD CONSTRAINT `fk_hc_cards_student` FOREIGN KEY (`student_id`) REFERENCES `students`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `homecoming_cards` ADD CONSTRAINT `fk_hc_cards_fin_user` FOREIGN KEY (`finance_updated_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `homecoming_cards` ADD CONSTRAINT `fk_hc_cards_dep_user` FOREIGN KEY (`departed_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `homecoming_cards` ADD CONSTRAINT `fk_hc_cards_adm_user` FOREIGN KEY (`admitted_by`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `homecoming_logs` ADD CONSTRAINT `fk_hc_logs_period` FOREIGN KEY (`period_id`) REFERENCES `homecoming_periods`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `homecoming_logs` ADD CONSTRAINT `fk_hc_logs_card` FOREIGN KEY (`card_id`) REFERENCES `homecoming_cards`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `homecoming_logs` ADD CONSTRAINT `fk_hc_logs_student` FOREIGN KEY (`student_id`) REFERENCES `students`(`id`) ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE `homecoming_logs` ADD CONSTRAINT `fk_hc_logs_actor` FOREIGN KEY (`actor_user_id`) REFERENCES `users`(`id`) ON DELETE set null ON UPDATE no action;
