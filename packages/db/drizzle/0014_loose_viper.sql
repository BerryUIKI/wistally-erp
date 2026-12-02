CREATE TABLE `sales_return_lines` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`sales_return_id` char(36) NOT NULL,
	`delivery_line_id` char(36) NOT NULL,
	`sales_order_line_id` char(36) NOT NULL,
	`item_id` char(36) NOT NULL,
	`line_no` int NOT NULL,
	`quantity` decimal(19,6) NOT NULL,
	`unit_price` decimal(19,6) NOT NULL,
	`tax_rate` decimal(7,6) NOT NULL DEFAULT '0.000000',
	`net_amount` decimal(19,6) NOT NULL,
	`tax_amount` decimal(19,6) NOT NULL,
	`gross_amount` decimal(19,6) NOT NULL,
	CONSTRAINT `sales_return_lines_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_sales_return_lines_no` UNIQUE(`sales_return_id`,`line_no`),
	CONSTRAINT `ck_sales_return_lines_quantity` CHECK(`sales_return_lines`.`quantity` > 0),
	CONSTRAINT `ck_sales_return_lines_price` CHECK(`sales_return_lines`.`unit_price` >= 0),
	CONSTRAINT `ck_sales_return_lines_tax_rate` CHECK(`sales_return_lines`.`tax_rate` >= 0 and `sales_return_lines`.`tax_rate` <= 1)
);
--> statement-breakpoint
CREATE TABLE `sales_returns` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`doc_no` varchar(32) NOT NULL,
	`delivery_id` char(36) NOT NULL,
	`sales_order_id` char(36) NOT NULL,
	`customer_party_id` char(36) NOT NULL,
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
	CONSTRAINT `sales_returns_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_sales_returns_company_doc` UNIQUE(`company_id`,`doc_no`),
	CONSTRAINT `ck_sales_returns_status` CHECK(`sales_returns`.`status` in ('draft','submitted','approved','posted','cancelled','reversed')),
	CONSTRAINT `ck_sales_returns_amounts` CHECK(`sales_returns`.`net_amount` >= 0 and `sales_returns`.`tax_amount` >= 0 and `sales_returns`.`gross_amount` >= 0)
);
--> statement-breakpoint
ALTER TABLE `stock_transactions` DROP CONSTRAINT `ck_stock_transactions_source_type`;--> statement-breakpoint
ALTER TABLE `delivery_lines` ADD `returned_qty` decimal(19,6) DEFAULT '0.000000' NOT NULL;--> statement-breakpoint
ALTER TABLE `sales_return_lines` ADD CONSTRAINT `sales_return_lines_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_return_lines` ADD CONSTRAINT `sales_return_lines_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_return_lines` ADD CONSTRAINT `fk_sales_return_lines_return` FOREIGN KEY (`sales_return_id`) REFERENCES `sales_returns`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_return_lines` ADD CONSTRAINT `fk_sales_return_lines_delivery_line` FOREIGN KEY (`delivery_line_id`) REFERENCES `delivery_lines`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_return_lines` ADD CONSTRAINT `fk_sales_return_lines_order_line` FOREIGN KEY (`sales_order_line_id`) REFERENCES `sales_order_lines`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_returns` ADD CONSTRAINT `sales_returns_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_returns` ADD CONSTRAINT `sales_returns_delivery_id_deliveries_id_fk` FOREIGN KEY (`delivery_id`) REFERENCES `deliveries`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_returns` ADD CONSTRAINT `sales_returns_sales_order_id_sales_orders_id_fk` FOREIGN KEY (`sales_order_id`) REFERENCES `sales_orders`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_returns` ADD CONSTRAINT `sales_returns_customer_party_id_parties_id_fk` FOREIGN KEY (`customer_party_id`) REFERENCES `parties`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_returns` ADD CONSTRAINT `sales_returns_warehouse_id_warehouses_id_fk` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_sales_return_lines_delivery_line` ON `sales_return_lines` (`delivery_line_id`);--> statement-breakpoint
CREATE INDEX `idx_sales_return_lines_company_item` ON `sales_return_lines` (`company_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `idx_sales_returns_company_date` ON `sales_returns` (`company_id`,`return_date`);--> statement-breakpoint
CREATE INDEX `idx_sales_returns_company_delivery` ON `sales_returns` (`company_id`,`delivery_id`);--> statement-breakpoint
CREATE INDEX `idx_sales_returns_company_customer` ON `sales_returns` (`company_id`,`customer_party_id`);--> statement-breakpoint
CREATE INDEX `idx_sales_returns_company_status` ON `sales_returns` (`company_id`,`status`);--> statement-breakpoint
ALTER TABLE `stock_transactions` ADD CONSTRAINT `ck_stock_transactions_source_type` CHECK (`stock_transactions`.`source_type` in ('manual','transfer','stocktake','purchase_receipt','sales_shipment','sales_return'));--> statement-breakpoint
ALTER TABLE `delivery_lines` ADD CONSTRAINT `ck_delivery_lines_returned` CHECK (`delivery_lines`.`returned_qty` >= 0 and `delivery_lines`.`returned_qty` <= `delivery_lines`.`quantity`);