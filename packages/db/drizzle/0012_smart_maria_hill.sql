CREATE TABLE `deliveries` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`doc_no` varchar(32) NOT NULL,
	`sales_order_id` char(36) NOT NULL,
	`customer_party_id` char(36) NOT NULL,
	`warehouse_id` char(36) NOT NULL,
	`delivery_date` date NOT NULL,
	`status` varchar(16) NOT NULL DEFAULT 'draft',
	`currency` char(3) NOT NULL,
	`net_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`tax_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`gross_amount` decimal(19,6) NOT NULL DEFAULT '0.000000',
	`cost_amount` decimal(19,6),
	`note` varchar(200),
	`posted_at` datetime(3),
	`posted_by` char(36),
	`reversal_of_id` char(36),
	`created_at` datetime(3) NOT NULL,
	`created_by` char(36) NOT NULL,
	`updated_at` datetime(3) NOT NULL,
	`updated_by` char(36) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	CONSTRAINT `deliveries_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_deliveries_company_doc` UNIQUE(`company_id`,`doc_no`),
	CONSTRAINT `uq_deliveries_reversal` UNIQUE(`reversal_of_id`),
	CONSTRAINT `ck_deliveries_status` CHECK(`deliveries`.`status` in ('draft','submitted','approved','posted','cancelled','reversed')),
	CONSTRAINT `ck_deliveries_amounts` CHECK(`deliveries`.`net_amount` >= 0 and `deliveries`.`tax_amount` >= 0 and `deliveries`.`gross_amount` >= 0),
	CONSTRAINT `ck_deliveries_cost` CHECK(`deliveries`.`cost_amount` is null or `deliveries`.`cost_amount` >= 0)
);
--> statement-breakpoint
CREATE TABLE `delivery_lines` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`delivery_id` char(36) NOT NULL,
	`sales_order_line_id` char(36) NOT NULL,
	`item_id` char(36) NOT NULL,
	`line_no` int NOT NULL,
	`quantity` decimal(19,6) NOT NULL,
	`unit_price` decimal(19,6) NOT NULL,
	`tax_rate` decimal(7,6) NOT NULL DEFAULT '0.000000',
	`net_amount` decimal(19,6) NOT NULL,
	`tax_amount` decimal(19,6) NOT NULL,
	`gross_amount` decimal(19,6) NOT NULL,
	`unit_cost` decimal(19,6),
	`cost_amount` decimal(19,6),
	CONSTRAINT `delivery_lines_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_delivery_lines_no` UNIQUE(`delivery_id`,`line_no`),
	CONSTRAINT `ck_delivery_lines_quantity` CHECK(`delivery_lines`.`quantity` > 0),
	CONSTRAINT `ck_delivery_lines_price` CHECK(`delivery_lines`.`unit_price` >= 0),
	CONSTRAINT `ck_delivery_lines_tax_rate` CHECK(`delivery_lines`.`tax_rate` >= 0 and `delivery_lines`.`tax_rate` <= 1),
	CONSTRAINT `ck_delivery_lines_cost` CHECK(`delivery_lines`.`cost_amount` is null or `delivery_lines`.`cost_amount` >= 0)
);
--> statement-breakpoint
CREATE TABLE `sales_order_lines` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`sales_order_id` char(36) NOT NULL,
	`item_id` char(36) NOT NULL,
	`line_no` int NOT NULL,
	`quantity` decimal(19,6) NOT NULL,
	`unit_price` decimal(19,6) NOT NULL,
	`tax_rate` decimal(7,6) NOT NULL DEFAULT '0.000000',
	`net_amount` decimal(19,6) NOT NULL,
	`tax_amount` decimal(19,6) NOT NULL,
	`gross_amount` decimal(19,6) NOT NULL,
	`delivered_qty` decimal(19,6) NOT NULL DEFAULT '0.000000',
	CONSTRAINT `sales_order_lines_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_sales_order_lines_no` UNIQUE(`sales_order_id`,`line_no`),
	CONSTRAINT `ck_sales_order_lines_quantity` CHECK(`sales_order_lines`.`quantity` > 0),
	CONSTRAINT `ck_sales_order_lines_price` CHECK(`sales_order_lines`.`unit_price` >= 0),
	CONSTRAINT `ck_sales_order_lines_tax_rate` CHECK(`sales_order_lines`.`tax_rate` >= 0 and `sales_order_lines`.`tax_rate` <= 1),
	CONSTRAINT `ck_sales_order_lines_delivered` CHECK(`sales_order_lines`.`delivered_qty` >= 0 and `sales_order_lines`.`delivered_qty` <= `sales_order_lines`.`quantity`)
);
--> statement-breakpoint
CREATE TABLE `sales_orders` (
	`id` char(36) NOT NULL,
	`company_id` char(36) NOT NULL,
	`doc_no` varchar(32) NOT NULL,
	`customer_party_id` char(36) NOT NULL,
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
	CONSTRAINT `sales_orders_id` PRIMARY KEY(`id`),
	CONSTRAINT `uq_sales_orders_company_doc` UNIQUE(`company_id`,`doc_no`),
	CONSTRAINT `ck_sales_orders_status` CHECK(`sales_orders`.`status` in ('draft','submitted','approved','posted','cancelled','reversed')),
	CONSTRAINT `ck_sales_orders_amounts` CHECK(`sales_orders`.`net_amount` >= 0 and `sales_orders`.`tax_amount` >= 0 and `sales_orders`.`gross_amount` >= 0)
);
--> statement-breakpoint
ALTER TABLE `companies` ADD `credit_check_mode` varchar(8) DEFAULT 'warn' NOT NULL;--> statement-breakpoint
ALTER TABLE `deliveries` ADD CONSTRAINT `deliveries_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `deliveries` ADD CONSTRAINT `deliveries_sales_order_id_sales_orders_id_fk` FOREIGN KEY (`sales_order_id`) REFERENCES `sales_orders`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `deliveries` ADD CONSTRAINT `deliveries_customer_party_id_parties_id_fk` FOREIGN KEY (`customer_party_id`) REFERENCES `parties`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `deliveries` ADD CONSTRAINT `deliveries_warehouse_id_warehouses_id_fk` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `delivery_lines` ADD CONSTRAINT `delivery_lines_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `delivery_lines` ADD CONSTRAINT `delivery_lines_delivery_id_deliveries_id_fk` FOREIGN KEY (`delivery_id`) REFERENCES `deliveries`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `delivery_lines` ADD CONSTRAINT `delivery_lines_sales_order_line_id_sales_order_lines_id_fk` FOREIGN KEY (`sales_order_line_id`) REFERENCES `sales_order_lines`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `delivery_lines` ADD CONSTRAINT `delivery_lines_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_order_lines` ADD CONSTRAINT `sales_order_lines_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_order_lines` ADD CONSTRAINT `sales_order_lines_sales_order_id_sales_orders_id_fk` FOREIGN KEY (`sales_order_id`) REFERENCES `sales_orders`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_order_lines` ADD CONSTRAINT `sales_order_lines_item_id_items_id_fk` FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_orders` ADD CONSTRAINT `sales_orders_company_id_companies_id_fk` FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_orders` ADD CONSTRAINT `sales_orders_customer_party_id_parties_id_fk` FOREIGN KEY (`customer_party_id`) REFERENCES `parties`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `sales_orders` ADD CONSTRAINT `sales_orders_warehouse_id_warehouses_id_fk` FOREIGN KEY (`warehouse_id`) REFERENCES `warehouses`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `idx_deliveries_company_date` ON `deliveries` (`company_id`,`delivery_date`);--> statement-breakpoint
CREATE INDEX `idx_deliveries_company_order` ON `deliveries` (`company_id`,`sales_order_id`);--> statement-breakpoint
CREATE INDEX `idx_deliveries_company_customer` ON `deliveries` (`company_id`,`customer_party_id`);--> statement-breakpoint
CREATE INDEX `idx_deliveries_company_status` ON `deliveries` (`company_id`,`status`);--> statement-breakpoint
CREATE INDEX `idx_delivery_lines_order_line` ON `delivery_lines` (`sales_order_line_id`);--> statement-breakpoint
CREATE INDEX `idx_delivery_lines_company_item` ON `delivery_lines` (`company_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `idx_sales_order_lines_company_item` ON `sales_order_lines` (`company_id`,`item_id`);--> statement-breakpoint
CREATE INDEX `idx_sales_orders_company_date` ON `sales_orders` (`company_id`,`order_date`);--> statement-breakpoint
CREATE INDEX `idx_sales_orders_company_customer` ON `sales_orders` (`company_id`,`customer_party_id`);--> statement-breakpoint
CREATE INDEX `idx_sales_orders_company_status` ON `sales_orders` (`company_id`,`status`);--> statement-breakpoint
ALTER TABLE `companies` ADD CONSTRAINT `ck_companies_credit_check_mode` CHECK (`companies`.`credit_check_mode` in ('off','warn','block'));