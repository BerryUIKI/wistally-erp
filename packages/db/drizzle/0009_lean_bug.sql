CREATE TABLE `open_items` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`party_id` char(36) NOT NULL,
	`type` varchar(16) NOT NULL,
	`source_type` varchar(24) NOT NULL,
	`source_id` char(36) NOT NULL,
	`source_no` varchar(32) NOT NULL,
	`doc_date` date NOT NULL,
	`due_date` date NOT NULL,
	`currency` char(3) NOT NULL,
	`total_amount` decimal(19,6) NOT NULL,
	`settled_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`remaining_amount` decimal(19,6) NOT NULL,
	`status` varchar(16) NOT NULL DEFAULT 'open',
	`created_at` datetime(3) NOT NULL,
	`created_by` char(36) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`updated_by` char(36) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `open_items_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_open_items_company_source` UNIQUE(`company_id`,`source_type`,`source_id`),
	CONSTRAINT `ck_open_items_type` CHECK(`open_items`.`type` in ('receivable','payable')),
	CONSTRAINT `ck_open_items_source_type` CHECK(`open_items`.`source_type` in ('sales_invoice','purchase_invoice','credit_note')),
	CONSTRAINT `ck_open_items_status` CHECK(`open_items`.`status` in ('open','partial','settled','written_off')),
	CONSTRAINT `ck_open_items_amounts` CHECK(`open_items`.`total_amount` >= 0 and `open_items`.`settled_amount` >= 0),
	CONSTRAINT `ck_open_items_settled` CHECK(`open_items`.`settled_amount` <= `open_items`.`total_amount`),
	CONSTRAINT `ck_open_items_remaining` CHECK(`open_items`.`remaining_amount` = `open_items`.`total_amount` - `open_items`.`settled_amount`),
	CONSTRAINT `ck_open_items_due` CHECK(`open_items`.`due_date` >= `open_items`.`doc_date`)
);
--> statement-breakpoint
CREATE TABLE `purchase_invoice_lines` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`purchase_invoice_id` char(36) NOT NULL,
	`goods_receipt_line_id` char(36) NOT NULL,
	`purchase_order_line_id` char(36) NOT NULL,
	`item_id` char(36) NOT NULL,
	`line_no` int NOT NULL,
	`quantity` decimal(19,6) NOT NULL,
	`unit_price` decimal(19,6) NOT NULL,
	`tax_rate` decimal(7,6) NOT NULL DEFAULT '0.000000',
	`net_amount` decimal(19,6) NOT NULL,
	`tax_amount` decimal(19,6) NOT NULL,
	`gross_amount` decimal(19,6) NOT NULL,
	`accrued_net_amount` decimal(19,6) NOT NULL,
	`accrued_tax_amount` decimal(19,6) NOT NULL,
	CONSTRAINT `purchase_invoice_lines_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_purchase_invoice_lines_no` UNIQUE(`purchase_invoice_id`,`line_no`),
	CONSTRAINT `ck_purchase_invoice_lines_quantity` CHECK(`purchase_invoice_lines`.`quantity` > 0),
	CONSTRAINT `ck_purchase_invoice_lines_price` CHECK(`purchase_invoice_lines`.`unit_price` >= 0),
	CONSTRAINT `ck_purchase_invoice_lines_tax_rate` CHECK(`purchase_invoice_lines`.`tax_rate` >= 0 and `purchase_invoice_lines`.`tax_rate` <= 1)
);
--> statement-breakpoint
CREATE TABLE `purchase_invoices` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`doc_no` varchar(32) NOT NULL,
	`goods_receipt_id` char(36) NOT NULL,
	`purchase_order_id` char(36) NOT NULL,
	`supplier_party_id` char(36) NOT NULL,
	`invoice_date` date NOT NULL,
	`due_date` date NOT NULL,
	`status` varchar(16) NOT NULL DEFAULT 'draft',
	`currency` char(3) NOT NULL,
	`net_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`tax_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`gross_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`note` varchar(200),
	`posted_at` datetime(3),
	`posted_by` char(36),
	`reversal_of_id` char(36),
	`created_at` datetime(3) NOT NULL,
	`created_by` char(36) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`updated_by` char(36) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `purchase_invoices_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_purchase_invoices_company_doc` UNIQUE(`company_id`,`doc_no`),
	CONSTRAINT `uq_purchase_invoices_reversal` UNIQUE(`reversal_of_id`),
	CONSTRAINT `ck_purchase_invoices_status` CHECK(`purchase_invoices`.`status` in ('draft','submitted','approved','posted','cancelled','reversed')),
	CONSTRAINT `ck_purchase_invoices_amounts` CHECK(`purchase_invoices`.`net_amount` >= 0 and `purchase_invoices`.`tax_amount` >= 0 and `purchase_invoices`.`gross_amount` >= 0),
	CONSTRAINT `ck_purchase_invoices_due` CHECK(`purchase_invoices`.`due_date` >= `purchase_invoices`.`invoice_date`)
);
--> statement-breakpoint
ALTER TABLE `goods_receipt_lines` ADD `invoiced_qty` decimal(19,6) DEFAULT '0.000000' NOT NULL;--> statement-breakpoint
ALTER TABLE `open_items` ADD CONSTRAINT `open_items_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `open_items` ADD CONSTRAINT `open_items_party_id_parties_id_fk` FOREIGN KEY (`party_id`) REFERENCES `parties`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_invoice_lines` ADD CONSTRAINT `purchase_invoice_lines_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_invoice_lines` ADD CONSTRAINT `purchase_invoice_lines_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_invoice_lines` ADD CONSTRAINT `fk_purchase_invoice_lines_invoice` FOREIGN KEY (`purchase_invoice_id`) REFERENCES `purchase_invoices`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_invoice_lines` ADD CONSTRAINT `fk_purchase_invoice_lines_receipt_line` FOREIGN KEY (`goods_receipt_line_id`) REFERENCES `goods_receipt_lines`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_invoice_lines` ADD CONSTRAINT `fk_purchase_invoice_lines_order_line` FOREIGN KEY (`purchase_order_line_id`) REFERENCES `purchase_order_lines`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_invoices` ADD CONSTRAINT `purchase_invoices_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_invoices` ADD CONSTRAINT `purchase_invoices_goods_receipt_id_goods_receipts_id_fk` FOREIGN KEY (`goods_receipt_id`) REFERENCES `goods_receipts`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_invoices` ADD CONSTRAINT `purchase_invoices_purchase_order_id_purchase_orders_id_fk` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_invoices` ADD CONSTRAINT `purchase_invoices_supplier_party_id_parties_id_fk` FOREIGN KEY (`supplier_party_id`) REFERENCES `parties`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_open_items_company_type_due` ON `open_items` (`company_id`,`type`,`due_date`);--> statement-breakpoint
CREATE INDEX `idx_open_items_company_party` ON `open_items` (`company_id`,`party_id`);--> statement-breakpoint
CREATE INDEX `idx_purchase_invoice_lines_receipt_line` ON `purchase_invoice_lines` (`goods_receipt_line_id`);--> statement-breakpoint
CREATE INDEX `idx_purchase_invoice_lines_company_item` ON `purchase_invoice_lines` (`company_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `idx_purchase_invoices_company_date` ON `purchase_invoices` (`company_id`,`invoice_date`);--> statement-breakpoint
CREATE INDEX `idx_purchase_invoices_company_receipt` ON `purchase_invoices` (`company_id`,`goods_receipt_id`);--> statement-breakpoint
CREATE INDEX `idx_purchase_invoices_company_status` ON `purchase_invoices` (`company_id`,`status`);--> statement-breakpoint
ALTER TABLE `goods_receipt_lines` ADD CONSTRAINT `ck_goods_receipt_lines_invoiced` CHECK (`goods_receipt_lines`.`invoiced_qty` >= 0 and `goods_receipt_lines`.`invoiced_qty` <= `goods_receipt_lines`.`quantity`);