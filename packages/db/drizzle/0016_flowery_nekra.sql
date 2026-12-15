CREATE TABLE `reconciliation_reports` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`run_at` datetime(3) NOT NULL,
	`trigger` varchar(16) NOT NULL,
	`status` varchar(16) NOT NULL,
	`checks` json NOT NULL,
	`duration_ms` int NOT NULL,
	`run_by` varchar(64) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	CONSTRAINT `reconciliation_reports_id` PRIMARY KEY(`id`),
	CONSTRAINT `ck_reconciliation_trigger` CHECK(`reconciliation_reports`.`trigger` in ('worker','manual')),
	CONSTRAINT `ck_reconciliation_status` CHECK(`reconciliation_reports`.`status` in ('passed','failed'))
);
--> statement-breakpoint
ALTER TABLE `reconciliation_reports` ADD CONSTRAINT `reconciliation_reports_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_reconciliation_reports_company_run` ON `reconciliation_reports` (`company_id`,`run_at`);