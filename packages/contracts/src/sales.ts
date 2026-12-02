import { z } from 'zod';

import { documentStatusSchema } from './purchasing.js';

/** A positive quantity with at most six decimals, matching DECIMAL(19,6). */
const positiveQuantity = z
  .string()
  .trim()
  .regex(/^\d{1,13}(?:\.\d{1,6})?$/, 'Use a quantity with up to six decimals')
  .refine((value) => /[1-9]/.test(value), 'Quantity must be greater than zero');

/** A non-negative amount with at most six decimals, transported as a string. */
const amount = z
  .string()
  .trim()
  .regex(/^\d{1,13}(?:\.\d{1,6})?$/, 'Use a non-negative amount with up to six decimals');

/** A rate between zero and one, six decimals, matching the decimal column. */
const taxRate = z
  .string()
  .trim()
  .regex(/^(?:0(?:\.\d{1,6})?|1(?:\.0{1,6})?)$/, 'Use a tax rate between 0 and 1');

const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD business date');
const note = z.string().trim().max(200, 'A note is at most 200 characters');

// —— Sales orders ————————————————————————————————————————————

export const salesOrderLineRequestSchema = z.object({
  itemId: z.string().uuid(),
  quantity: positiveQuantity,
  /** Tax exclusive, in the order's currency. */
  unitPrice: amount,
  taxRate,
});

export type SalesOrderLineRequest = z.infer<typeof salesOrderLineRequestSchema>;

const orderFields = {
  customerPartyId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  orderDate: businessDate,
  expectedDate: businessDate.optional(),
  note: note.optional(),
  lines: z
    .array(salesOrderLineRequestSchema)
    .min(1, 'Add at least one line')
    .max(200, 'An order holds at most 200 lines'),
};

export const createSalesOrderRequestSchema = z.object(orderFields);
export type CreateSalesOrderRequest = z.infer<typeof createSalesOrderRequestSchema>;

export const updateSalesOrderRequestSchema = z.object(orderFields);
export type UpdateSalesOrderRequest = z.infer<typeof updateSalesOrderRequestSchema>;

export const salesOrderLineViewSchema = z.object({
  id: z.string().uuid(),
  lineNo: z.number(),
  itemId: z.string().uuid(),
  itemSku: z.string(),
  itemName: z.string(),
  baseUomCode: z.string(),
  quantity: z.string(),
  unitPrice: z.string(),
  taxRate: z.string(),
  netAmount: z.string(),
  taxAmount: z.string(),
  grossAmount: z.string(),
  deliveredQuantity: z.string(),
  remainingQuantity: z.string(),
});

export type SalesOrderLineView = z.infer<typeof salesOrderLineViewSchema>;

export const salesOrderViewSchema = z.object({
  id: z.string().uuid(),
  docNo: z.string(),
  customerPartyId: z.string().uuid(),
  customerCode: z.string(),
  customerName: z.string(),
  warehouseId: z.string().uuid(),
  warehouseCode: z.string(),
  warehouseName: z.string(),
  orderDate: z.string(),
  expectedDate: z.string().nullable(),
  status: documentStatusSchema,
  currency: z.string(),
  netAmount: z.string(),
  taxAmount: z.string(),
  grossAmount: z.string(),
  note: z.string().nullable(),
  lines: z.array(salesOrderLineViewSchema),
  approvedAt: z.string().nullable(),
  approvedBy: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  version: z.number(),
});

export type SalesOrderView = z.infer<typeof salesOrderViewSchema>;

/**
 * What approving an order returns: the order, plus how the credit check went.
 *
 * A warning means the order went through even though it takes the customer
 * past the limit on file; the UI shows it so nobody approves one unaware.
 */
export const creditWarningSchema = z.object({
  outstanding: z.string(),
  orderGross: z.string(),
  limit: z.string(),
  exposure: z.string(),
  exceededBy: z.string(),
  message: z.string(),
});

export type CreditWarning = z.infer<typeof creditWarningSchema>;

export const salesOrderApprovalViewSchema = salesOrderViewSchema.extend({
  creditWarning: creditWarningSchema.nullable(),
});

export type SalesOrderApprovalView = z.infer<typeof salesOrderApprovalViewSchema>;

export const listSalesOrdersQuerySchema = z.object({
  status: documentStatusSchema.optional(),
  customerPartyId: z.string().uuid().optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type ListSalesOrdersQuery = z.infer<typeof listSalesOrdersQuerySchema>;

// —— Deliveries ———————————————————————————————————————————————

export const deliveryLineRequestSchema = z.object({
  salesOrderLineId: z.string().uuid(),
  quantity: positiveQuantity,
});

export type DeliveryLineRequest = z.infer<typeof deliveryLineRequestSchema>;

export const createDeliveryRequestSchema = z.object({
  salesOrderId: z.string().uuid(),
  deliveryDate: businessDate,
  note: note.optional(),
  lines: z
    .array(deliveryLineRequestSchema)
    .min(1, 'Deliver at least one line')
    .max(200, 'A delivery holds at most 200 lines'),
});

export type CreateDeliveryRequest = z.infer<typeof createDeliveryRequestSchema>;

export const deliveryLineViewSchema = z.object({
  id: z.string().uuid(),
  lineNo: z.number(),
  salesOrderLineId: z.string().uuid(),
  itemId: z.string().uuid(),
  itemSku: z.string(),
  itemName: z.string(),
  baseUomCode: z.string(),
  quantity: z.string(),
  unitPrice: z.string(),
  taxRate: z.string(),
  netAmount: z.string(),
  taxAmount: z.string(),
  grossAmount: z.string(),
  /** The moving average the goods left at; null until the delivery posts. */
  unitCost: z.string().nullable(),
  /** Issue value of this line; null until the delivery posts. */
  costAmount: z.string().nullable(),
  /** How much of this line is already invoiced. */
  invoicedQuantity: z.string(),
  /** Delivered minus invoiced; what an invoice can still draw on. */
  remainingToInvoice: z.string(),
  /** How much of this line has already been returned. */
  returnedQuantity: z.string(),
  /** Invoiced minus returned; what a return can still draw on. */
  remainingToReturn: z.string(),
});

export type DeliveryLineView = z.infer<typeof deliveryLineViewSchema>;

export const deliveryViewSchema = z.object({
  id: z.string().uuid(),
  docNo: z.string(),
  salesOrderId: z.string().uuid(),
  orderDocNo: z.string(),
  customerPartyId: z.string().uuid(),
  customerCode: z.string(),
  customerName: z.string(),
  warehouseId: z.string().uuid(),
  warehouseCode: z.string(),
  warehouseName: z.string(),
  deliveryDate: z.string(),
  status: documentStatusSchema,
  currency: z.string(),
  netAmount: z.string(),
  taxAmount: z.string(),
  grossAmount: z.string(),
  /** Total issue value of the goods; null until the delivery posts. */
  costAmount: z.string().nullable(),
  note: z.string().nullable(),
  lines: z.array(deliveryLineViewSchema),
  postedAt: z.string().nullable(),
  postedBy: z.string().nullable(),
  reversalOfId: z.string().uuid().nullable(),
  reversalOfDocNo: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  version: z.number(),
});

export type DeliveryView = z.infer<typeof deliveryViewSchema>;

export const listDeliveriesQuerySchema = z.object({
  status: documentStatusSchema.optional(),
  salesOrderId: z.string().uuid().optional(),
  customerPartyId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type ListDeliveriesQuery = z.infer<typeof listDeliveriesQuerySchema>;

// —— Sales invoices ———————————————————————————————————————————

export const salesInvoiceLineRequestSchema = z.object({
  deliveryLineId: z.string().uuid(),
  quantity: positiveQuantity,
  /** Tax exclusive; may differ from the delivery's price. */
  unitPrice: amount,
  taxRate,
});

export type SalesInvoiceLineRequest = z.infer<typeof salesInvoiceLineRequestSchema>;

export const createSalesInvoiceRequestSchema = z.object({
  deliveryId: z.string().uuid(),
  invoiceDate: businessDate,
  /** Defaults to the invoice date plus the customer's payment terms. */
  dueDate: businessDate.optional(),
  note: note.optional(),
  lines: z
    .array(salesInvoiceLineRequestSchema)
    .min(1, 'Add at least one line')
    .max(200, 'An invoice holds at most 200 lines'),
});

export type CreateSalesInvoiceRequest = z.infer<typeof createSalesInvoiceRequestSchema>;

export const salesInvoiceLineViewSchema = z.object({
  id: z.string().uuid(),
  lineNo: z.number(),
  deliveryLineId: z.string().uuid(),
  salesOrderLineId: z.string().uuid(),
  itemId: z.string().uuid(),
  itemSku: z.string(),
  itemName: z.string(),
  baseUomCode: z.string(),
  quantity: z.string(),
  unitPrice: z.string(),
  taxRate: z.string(),
  netAmount: z.string(),
  taxAmount: z.string(),
  grossAmount: z.string(),
});

export type SalesInvoiceLineView = z.infer<typeof salesInvoiceLineViewSchema>;

export const salesInvoiceViewSchema = z.object({
  id: z.string().uuid(),
  docNo: z.string(),
  deliveryId: z.string().uuid(),
  deliveryDocNo: z.string(),
  salesOrderId: z.string().uuid(),
  orderDocNo: z.string(),
  customerPartyId: z.string().uuid(),
  customerCode: z.string(),
  customerName: z.string(),
  invoiceDate: z.string(),
  dueDate: z.string(),
  status: documentStatusSchema,
  currency: z.string(),
  netAmount: z.string(),
  taxAmount: z.string(),
  grossAmount: z.string(),
  note: z.string().nullable(),
  lines: z.array(salesInvoiceLineViewSchema),
  postedAt: z.string().nullable(),
  postedBy: z.string().nullable(),
  reversalOfId: z.string().uuid().nullable(),
  reversalOfDocNo: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  version: z.number(),
});

export type SalesInvoiceView = z.infer<typeof salesInvoiceViewSchema>;

export const listSalesInvoicesQuerySchema = z.object({
  status: documentStatusSchema.optional(),
  deliveryId: z.string().uuid().optional(),
  customerPartyId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type ListSalesInvoicesQuery = z.infer<typeof listSalesInvoicesQuerySchema>;

// —— Sales returns ————————————————————————————————————————————

export const salesReturnLineRequestSchema = z.object({
  deliveryLineId: z.string().uuid(),
  quantity: positiveQuantity,
});

export type SalesReturnLineRequest = z.infer<typeof salesReturnLineRequestSchema>;

export const createSalesReturnRequestSchema = z.object({
  deliveryId: z.string().uuid(),
  returnDate: businessDate,
  note: note.optional(),
  lines: z
    .array(salesReturnLineRequestSchema)
    .min(1, 'Return at least one line')
    .max(200, 'A return holds at most 200 lines'),
});

export type CreateSalesReturnRequest = z.infer<typeof createSalesReturnRequestSchema>;

export const salesReturnLineViewSchema = z.object({
  id: z.string().uuid(),
  lineNo: z.number(),
  deliveryLineId: z.string().uuid(),
  salesOrderLineId: z.string().uuid(),
  itemId: z.string().uuid(),
  itemSku: z.string(),
  itemName: z.string(),
  baseUomCode: z.string(),
  quantity: z.string(),
  unitPrice: z.string(),
  taxRate: z.string(),
  netAmount: z.string(),
  taxAmount: z.string(),
  grossAmount: z.string(),
});

export type SalesReturnLineView = z.infer<typeof salesReturnLineViewSchema>;

export const salesReturnViewSchema = z.object({
  id: z.string().uuid(),
  docNo: z.string(),
  deliveryId: z.string().uuid(),
  deliveryDocNo: z.string(),
  salesOrderId: z.string().uuid(),
  orderDocNo: z.string(),
  customerPartyId: z.string().uuid(),
  customerCode: z.string(),
  customerName: z.string(),
  warehouseId: z.string().uuid(),
  warehouseCode: z.string(),
  warehouseName: z.string(),
  returnDate: z.string(),
  status: documentStatusSchema,
  currency: z.string(),
  netAmount: z.string(),
  taxAmount: z.string(),
  grossAmount: z.string(),
  note: z.string().nullable(),
  lines: z.array(salesReturnLineViewSchema),
  postedAt: z.string().nullable(),
  postedBy: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  version: z.number(),
});

export type SalesReturnView = z.infer<typeof salesReturnViewSchema>;

export const listSalesReturnsQuerySchema = z.object({
  status: documentStatusSchema.optional(),
  deliveryId: z.string().uuid().optional(),
  customerPartyId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type ListSalesReturnsQuery = z.infer<typeof listSalesReturnsQuerySchema>;
