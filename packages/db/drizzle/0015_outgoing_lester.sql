CREATE TABLE `allocations` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`receipt_id` char(36),
	`payment_id` char(36),
	`open_item_id` char(36) NOT NULL,
	`amount` decimal(19,6) NOT NULL,
	`created_at` datetime(3) NOT NULL,
	`created_by` char(36) NOT NULL,
	CONSTRAINT `allocations_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_allocations_receipt_item` UNIQUE(`receipt_id`,`open_item_id`),
	CONSTRAINT `uq_allocations_payment_item` UNIQUE(`payment_id`,`open_item_id`),
	CONSTRAINT `ck_allocations_owner` CHECK((`allocations`.`receipt_id` is not null) + (`allocations`.`payment_id` is not null) = 1),
	CONSTRAINT `ck_allocations_amount` CHECK(`allocations`.`amount` > 0)
);
--> statement-breakpoint
CREATE TABLE `payments` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`doc_no` varchar(32) NOT NULL,
	`supplier_party_id` char(36) NOT NULL,
	`payment_date` date NOT NULL,
	`method` varchar(16) NOT NULL,
	`currency` char(3) NOT NULL,
	`amount` decimal(19,6) NOT NULL,
	`reference` varchar(100),
	`note` varchar(200),
	`status` varchar(16) NOT NULL DEFAULT 'draft',
	`posted_at` datetime(3),
	`posted_by` char(36),
	`reversal_of_id` char(36),
	`created_at` datetime(3) NOT NULL,
	`created_by` char(36) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`updated_by` char(36) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `payments_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_payments_company_doc` UNIQUE(`company_id`,`doc_no`),
	CONSTRAINT `uq_payments_reversal` UNIQUE(`reversal_of_id`),
	CONSTRAINT `ck_payments_status` CHECK(`payments`.`status` in ('draft','submitted','approved','posted','cancelled','reversed')),
	CONSTRAINT `ck_payments_method` CHECK(`payments`.`method` in ('bank','cash')),
	CONSTRAINT `ck_payments_amount` CHECK(`payments`.`amount` > 0)
);
--> statement-breakpoint
CREATE TABLE `receipts` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`doc_no` varchar(32) NOT NULL,
	`customer_party_id` char(36) NOT NULL,
	`receipt_date` date NOT NULL,
	`method` varchar(16) NOT NULL,
	`currency` char(3) NOT NULL,
	`amount` decimal(19,6) NOT NULL,
	`reference` varchar(100),
	`note` varchar(200),
	`status` varchar(16) NOT NULL DEFAULT 'draft',
	`posted_at` datetime(3),
	`posted_by` char(36),
	`reversal_of_id` char(36),
	`created_at` datetime(3) NOT NULL,
	`created_by` char(36) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`updated_by` char(36) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `receipts_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_receipts_company_doc` UNIQUE(`company_id`,`doc_no`),
	CONSTRAINT `uq_receipts_reversal` UNIQUE(`reversal_of_id`),
	CONSTRAINT `ck_receipts_status` CHECK(`receipts`.`status` in ('draft','submitted','approved','posted','cancelled','reversed')),
	CONSTRAINT `ck_receipts_method` CHECK(`receipts`.`method` in ('bank','cash')),
	CONSTRAINT `ck_receipts_amount` CHECK(`receipts`.`amount` > 0)
);
--> statement-breakpoint
ALTER TABLE `allocations` ADD CONSTRAINT `allocations_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `allocations` ADD CONSTRAINT `allocations_receipt_id_receipts_id_fk` FOREIGN KEY (`receipt_id`) REFERENCES `receipts`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `allocations` ADD CONSTRAINT `allocations_payment_id_payments_id_fk` FOREIGN KEY (`payment_id`) REFERENCES `payments`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `allocations` ADD CONSTRAINT `allocations_open_item_id_open_items_id_fk` FOREIGN KEY (`open_item_id`) REFERENCES `open_items`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `payments` ADD CONSTRAINT `payments_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `payments` ADD CONSTRAINT `payments_supplier_party_id_parties_id_fk` FOREIGN KEY (`supplier_party_id`) REFERENCES `parties`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `receipts` ADD CONSTRAINT `receipts_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `receipts` ADD CONSTRAINT `receipts_customer_party_id_parties_id_fk` FOREIGN KEY (`customer_party_id`) REFERENCES `parties`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_allocations_company_open_item` ON `allocations` (`company_id`,`open_item_id`);--> statement-breakpoint
CREATE INDEX `idx_payments_company_date` ON `payments` (`company_id`,`payment_date`);--> statement-breakpoint
CREATE INDEX `idx_payments_company_supplier` ON `payments` (`company_id`,`supplier_party_id`);--> statement-breakpoint
CREATE INDEX `idx_payments_company_status` ON `payments` (`company_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_receipts_company_date` ON `receipts` (`company_id`,`receipt_date`);--> statement-breakpoint
CREATE INDEX `idx_receipts_company_customer` ON `receipts` (`company_id`,`customer_party_id`);--> statement-breakpoint
CREATE INDEX `idx_receipts_company_status` ON `receipts` (`company_id`,`status`);