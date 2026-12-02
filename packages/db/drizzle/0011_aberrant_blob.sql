CREATE TABLE `purchase_return_lines` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`purchase_return_id` char(36) NOT NULL,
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
	CONSTRAINT `purchase_return_lines_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_purchase_return_lines_no` UNIQUE(`purchase_return_id`,`line_no`),
	CONSTRAINT `ck_purchase_return_lines_quantity` CHECK(`purchase_return_lines`.`quantity` > 0),
	CONSTRAINT `ck_purchase_return_lines_price` CHECK(`purchase_return_lines`.`unit_price` >= 0),
	CONSTRAINT `ck_purchase_return_lines_tax_rate` CHECK(`purchase_return_lines`.`tax_rate` >= 0 and `purchase_return_lines`.`tax_rate` <= 1)
);
--> statement-breakpoint
CREATE TABLE `purchase_returns` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`doc_no` varchar(32) NOT NULL,
	`goods_receipt_id` char(36) NOT NULL,
	`purchase_order_id` char(36) NOT NULL,
	`supplier_party_id` char(36) NOT NULL,
	`warehouse_id` char(36) NOT NULL,
	`return_date` date NOT NULL,
	`status` varchar(16) NOT NULL DEFAULT 'draft',
	`currency` char(3) NOT NULL,
	`net_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`tax_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`gross_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`note` varchar(200),
	`posted_at` datetime(3),
	`posted_by` char(36),
	`created_at` datetime(3) NOT NULL,
	`created_by` char(36) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`updated_by` char(36) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `purchase_returns_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_purchase_returns_company_doc` UNIQUE(`company_id`,`doc_no`),
	CONSTRAINT `ck_purchase_returns_status` CHECK(`purchase_returns`.`status` in ('draft','submitted','approved','posted','cancelled','reversed')),
	CONSTRAINT `ck_purchase_returns_amounts` CHECK(`purchase_returns`.`net_amount` >= 0 and `purchase_returns`.`tax_amount` >= 0 and `purchase_returns`.`gross_amount` >= 0)
);
--> statement-breakpoint
ALTER TABLE `goods_receipt_lines` ADD `returned_qty` decimal(19,6) DEFAULT '0.000000' NOT NULL;--> statement-breakpoint
ALTER TABLE `purchase_return_lines` ADD CONSTRAINT `purchase_return_lines_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_return_lines` ADD CONSTRAINT `purchase_return_lines_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_return_lines` ADD CONSTRAINT `fk_purchase_return_lines_return` FOREIGN KEY (`purchase_return_id`) REFERENCES `purchase_returns`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_return_lines` ADD CONSTRAINT `fk_purchase_return_lines_receipt_line` FOREIGN KEY (`goods_receipt_line_id`) REFERENCES `goods_receipt_lines`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_return_lines` ADD CONSTRAINT `fk_purchase_return_lines_order_line` FOREIGN KEY (`purchase_order_line_id`) REFERENCES `purchase_order_lines`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_returns` ADD CONSTRAINT `purchase_returns_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_returns` ADD CONSTRAINT `purchase_returns_goods_receipt_id_goods_receipts_id_fk` FOREIGN KEY (`goods_receipt_id`) REFERENCES `goods_receipts`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_returns` ADD CONSTRAINT `purchase_returns_purchase_order_id_purchase_orders_id_fk` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_returns` ADD CONSTRAINT `purchase_returns_supplier_party_id_parties_id_fk` FOREIGN KEY (`supplier_party_id`) REFERENCES `parties`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_returns` ADD CONSTRAINT `purchase_returns_warehouse_id_warehouses_id_fk` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_purchase_return_lines_receipt_line` ON `purchase_return_lines` (`goods_receipt_line_id`);--> statement-breakpoint
CREATE INDEX `idx_purchase_return_lines_company_item` ON `purchase_return_lines` (`company_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `idx_purchase_returns_company_date` ON `purchase_returns` (`company_id`,`return_date`);--> statement-breakpoint
CREATE INDEX `idx_purchase_returns_company_receipt` ON `purchase_returns` (`company_id`,`goods_receipt_id`);--> statement-breakpoint
CREATE INDEX `idx_purchase_returns_company_status` ON `purchase_returns` (`company_id`,`status`);--> statement-breakpoint
ALTER TABLE `goods_receipt_lines` ADD CONSTRAINT `ck_goods_receipt_lines_returned` CHECK (`goods_receipt_lines`.`returned_qty` >= 0 and `goods_receipt_lines`.`invoiced_qty` + `goods_receipt_lines`.`returned_qty` <= `goods_receipt_lines`.`quantity`);