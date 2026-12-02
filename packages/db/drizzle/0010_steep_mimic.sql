ALTER TABLE `goods_receipts` ADD `reversal_of_id` char(36);--> statement-breakpoint
ALTER TABLE `goods_receipts` ADD CONSTRAINT `uq_goods_receipts_reversal` UNIQUE(`reversal_of_id`);