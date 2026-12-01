CREATE TABLE `goods_receipt_lines` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`goods_receipt_id` char(36) NOT NULL,
	`purchase_order_line_id` char(36) NOT NULL,
	`item_id` char(36) NOT NULL,
	`line_no` int NOT NULL,
	`quantity` decimal(19,6) NOT NULL,
	`unit_price` decimal(19,6) NOT NULL,
	`tax_rate` decimal(7,6) NOT NULL DEFAULT '0.000000',
	`net_amount` decimal(19,6) NOT NULL,
	`tax_amount` decimal(19,6) NOT NULL,
	`gross_amount` decimal(19,6) NOT NULL,
	CONSTRAINT `goods_receipt_lines_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_goods_receipt_lines_no` UNIQUE(`goods_receipt_id`,`line_no`),
	CONSTRAINT `ck_goods_receipt_lines_quantity` CHECK(`goods_receipt_lines`.`quantity` > 0),
	CONSTRAINT `ck_goods_receipt_lines_price` CHECK(`goods_receipt_lines`.`unit_price` >= 0),
	CONSTRAINT `ck_goods_receipt_lines_tax_rate` CHECK(`goods_receipt_lines`.`tax_rate` >= 0 and `goods_receipt_lines`.`tax_rate` <= 1)
);
--> statement-breakpoint
CREATE TABLE `goods_receipts` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`doc_no` varchar(32) NOT NULL,
	`purchase_order_id` char(36) NOT NULL,
	`supplier_party_id` char(36) NOT NULL,
	`warehouse_id` char(36) NOT NULL,
	`receipt_date` date NOT NULL,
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
	CONSTRAINT `goods_receipts_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_goods_receipts_company_doc` UNIQUE(`company_id`,`doc_no`),
	CONSTRAINT `ck_goods_receipts_status` CHECK(`goods_receipts`.`status` in ('draft','submitted','approved','posted','cancelled','reversed')),
	CONSTRAINT `ck_goods_receipts_amounts` CHECK(`goods_receipts`.`net_amount` >= 0 and `goods_receipts`.`tax_amount` >= 0 and `goods_receipts`.`gross_amount` >= 0)
);
--> statement-breakpoint
CREATE TABLE `purchase_order_lines` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`purchase_order_id` char(36) NOT NULL,
	`item_id` char(36) NOT NULL,
	`line_no` int NOT NULL,
	`quantity` decimal(19,6) NOT NULL,
	`unit_price` decimal(19,6) NOT NULL,
	`tax_rate` decimal(7,6) NOT NULL DEFAULT '0.000000',
	`net_amount` decimal(19,6) NOT NULL,
	`tax_amount` decimal(19,6) NOT NULL,
	`gross_amount` decimal(19,6) NOT NULL,
	`received_qty` decimal(19,6) NOT NULL DEFAULT '0.000000',
	CONSTRAINT `purchase_order_lines_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_purchase_order_lines_no` UNIQUE(`purchase_order_id`,`line_no`),
	CONSTRAINT `ck_purchase_order_lines_quantity` CHECK(`purchase_order_lines`.`quantity` > 0),
	CONSTRAINT `ck_purchase_order_lines_price` CHECK(`purchase_order_lines`.`unit_price` >= 0),
	CONSTRAINT `ck_purchase_order_lines_tax_rate` CHECK(`purchase_order_lines`.`tax_rate` >= 0 and `purchase_order_lines`.`tax_rate` <= 1),
	CONSTRAINT `ck_purchase_order_lines_received` CHECK(`purchase_order_lines`.`received_qty` >= 0 and `purchase_order_lines`.`received_qty` <= `purchase_order_lines`.`quantity`)
);
--> statement-breakpoint
CREATE TABLE `purchase_orders` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`doc_no` varchar(32) NOT NULL,
	`supplier_party_id` char(36) NOT NULL,
	`warehouse_id` char(36) NOT NULL,
	`order_date` date NOT NULL,
	`expected_date` date,
	`status` varchar(16) NOT NULL DEFAULT 'draft',
	`currency` char(3) NOT NULL,
	`net_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`tax_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`gross_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`note` varchar(200),
	`approved_at` datetime(3),
	`approved_by` char(36),
	`created_at` datetime(3) NOT NULL,
	`created_by` char(36) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`updated_by` char(36) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `purchase_orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_purchase_orders_company_doc` UNIQUE(`company_id`,`doc_no`),
	CONSTRAINT `ck_purchase_orders_status` CHECK(`purchase_orders`.`status` in ('draft','submitted','approved','posted','cancelled','reversed')),
	CONSTRAINT `ck_purchase_orders_amounts` CHECK(`purchase_orders`.`net_amount` >= 0 and `purchase_orders`.`tax_amount` >= 0 and `purchase_orders`.`gross_amount` >= 0)
);
--> statement-breakpoint
ALTER TABLE `goods_receipt_lines` ADD CONSTRAINT `goods_receipt_lines_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `goods_receipt_lines` ADD CONSTRAINT `goods_receipt_lines_goods_receipt_id_goods_receipts_id_fk` FOREIGN KEY (`goods_receipt_id`) REFERENCES `goods_receipts`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `goods_receipt_lines` ADD CONSTRAINT `goods_receipt_lines_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `goods_receipt_lines` ADD CONSTRAINT `fk_goods_receipt_lines_order_line` FOREIGN KEY (`purchase_order_line_id`) REFERENCES `purchase_order_lines`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `goods_receipts` ADD CONSTRAINT `goods_receipts_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `goods_receipts` ADD CONSTRAINT `goods_receipts_purchase_order_id_purchase_orders_id_fk` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `goods_receipts` ADD CONSTRAINT `goods_receipts_supplier_party_id_parties_id_fk` FOREIGN KEY (`supplier_party_id`) REFERENCES `parties`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `goods_receipts` ADD CONSTRAINT `goods_receipts_warehouse_id_warehouses_id_fk` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_order_lines` ADD CONSTRAINT `purchase_order_lines_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_order_lines` ADD CONSTRAINT `purchase_order_lines_purchase_order_id_purchase_orders_id_fk` FOREIGN KEY (`purchase_order_id`) REFERENCES `purchase_orders`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_order_lines` ADD CONSTRAINT `purchase_order_lines_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD CONSTRAINT `purchase_orders_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD CONSTRAINT `purchase_orders_supplier_party_id_parties_id_fk` FOREIGN KEY (`supplier_party_id`) REFERENCES `parties`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `purchase_orders` ADD CONSTRAINT `purchase_orders_warehouse_id_warehouses_id_fk` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_goods_receipt_lines_order_line` ON `goods_receipt_lines` (`purchase_order_line_id`);--> statement-breakpoint
CREATE INDEX `idx_goods_receipt_lines_company_item` ON `goods_receipt_lines` (`company_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `idx_goods_receipts_company_date` ON `goods_receipts` (`company_id`,`receipt_date`);--> statement-breakpoint
CREATE INDEX `idx_goods_receipts_company_order` ON `goods_receipts` (`company_id`,`purchase_order_id`);--> statement-breakpoint
CREATE INDEX `idx_goods_receipts_company_status` ON `goods_receipts` (`company_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_purchase_order_lines_company_item` ON `purchase_order_lines` (`company_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `idx_purchase_orders_company_date` ON `purchase_orders` (`company_id`,`order_date`);--> statement-breakpoint
CREATE INDEX `idx_purchase_orders_company_supplier` ON `purchase_orders` (`company_id`,`supplier_party_id`);--> statement-breakpoint
CREATE INDEX `idx_purchase_orders_company_status` ON `purchase_orders` (`company_id`,`status`);