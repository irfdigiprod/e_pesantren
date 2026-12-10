ALTER TABLE `homecoming_periods` ADD `gender` enum('all','male','female') NOT NULL DEFAULT 'all';
--> statement-breakpoint
ALTER TABLE `homecoming_periods` ADD `academic_year` varchar(20);
--> statement-breakpoint
ALTER TABLE `homecoming_periods` ADD `semester` int;
