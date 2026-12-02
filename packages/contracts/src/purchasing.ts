import { z } from 'zod';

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

export const DOCUMENT_STATUS_VALUES = [
  'draft',
  'submitted',
  'approved',
  'posted',
  'cancelled',
  'reversed',
] as const;

export const documentStatusSchema = z.enum(DOCUMENT_STATUS_VALUES);
export type DocumentStatusValue = z.infer<typeof documentStatusSchema>;

// —— Purchase orders —————————————————————————————————————————

export const purchaseOrderLineRequestSchema = z.object({
  itemId: z.string().uuid(),
  quantity: positiveQuantity,
  /** Tax exclusive, in the order's currency. */
  unitPrice: amount,
  taxRate,
});

export type PurchaseOrderLineRequest = z.infer<typeof purchaseOrderLineRequestSchema>;

const orderFields = {
  supplierPartyId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  orderDate: businessDate,
  expectedDate: businessDate.optional(),
  note: note.optional(),
  lines: z
    .array(purchaseOrderLineRequestSchema)
    .min(1, 'Add at least one line')
    .max(200, 'An order holds at most 200 lines'),
};

export const createPurchaseOrderRequestSchema = z.object(orderFields);
export type CreatePurchaseOrderRequest = z.infer<typeof createPurchaseOrderRequestSchema>;

export const updatePurchaseOrderRequestSchema = z.object(orderFields);
export type UpdatePurchaseOrderRequest = z.infer<typeof updatePurchaseOrderRequestSchema>;

export const purchaseOrderLineViewSchema = z.object({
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
  receivedQuantity: z.string(),
  remainingQuantity: z.string(),
});

export type PurchaseOrderLineView = z.infer<typeof purchaseOrderLineViewSchema>;

export const purchaseOrderViewSchema = z.object({
  id: z.string().uuid(),
  docNo: z.string(),
  supplierPartyId: z.string().uuid(),
  supplierCode: z.string(),
  supplierName: z.string(),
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
  lines: z.array(purchaseOrderLineViewSchema),
  approvedAt: z.string().nullable(),
  approvedBy: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  version: z.number(),
});

export type PurchaseOrderView = z.infer<typeof purchaseOrderViewSchema>;

export const listPurchaseOrdersQuerySchema = z.object({
  status: documentStatusSchema.optional(),
  supplierPartyId: z.string().uuid().optional(),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type ListPurchaseOrdersQuery = z.infer<typeof listPurchaseOrdersQuerySchema>;

// —— Goods receipts ——————————————————————————————————————————

export const goodsReceiptLineRequestSchema = z.object({
  purchaseOrderLineId: z.string().uuid(),
  quantity: positiveQuantity,
});

export type GoodsReceiptLineRequest = z.infer<typeof goodsReceiptLineRequestSchema>;

export const createGoodsReceiptRequestSchema = z.object({
  purchaseOrderId: z.string().uuid(),
  receiptDate: businessDate,
  note: note.optional(),
  lines: z
    .array(goodsReceiptLineRequestSchema)
    .min(1, 'Receive at least one line')
    .max(200, 'A receipt holds at most 200 lines'),
});

export type CreateGoodsReceiptRequest = z.infer<typeof createGoodsReceiptRequestSchema>;

export const goodsReceiptLineViewSchema = z.object({
  id: z.string().uuid(),
  lineNo: z.number(),
  purchaseOrderLineId: z.string().uuid(),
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
  /** How much of this line is already invoiced. */
  invoicedQuantity: z.string(),
  /** Received minus invoiced; what an invoice can still draw on. */
  remainingToInvoice: z.string(),
  /** How much of this line is already returned to the supplier. */
  returnedQuantity: z.string(),
  /** Received minus invoiced minus returned; what a return can still take. */
  remainingToReturn: z.string(),
});

export type GoodsReceiptLineView = z.infer<typeof goodsReceiptLineViewSchema>;

export const goodsReceiptViewSchema = z.object({
  id: z.string().uuid(),
  docNo: z.string(),
  purchaseOrderId: z.string().uuid(),
  purchaseOrderDocNo: z.string(),
  supplierPartyId: z.string().uuid(),
  supplierCode: z.string(),
  supplierName: z.string(),
  warehouseId: z.string().uuid(),
  warehouseCode: z.string(),
  warehouseName: z.string(),
  receiptDate: z.string(),
  status: documentStatusSchema,
  currency: z.string(),
  netAmount: z.string(),
  taxAmount: z.string(),
  grossAmount: z.string(),
  note: z.string().nullable(),
  lines: z.array(goodsReceiptLineViewSchema),
  postedAt: z.string().nullable(),
  postedBy: z.string().nullable(),
  reversalOfId: z.string().uuid().nullable(),
  reversalOfDocNo: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  version: z.number(),
});

export type GoodsReceiptView = z.infer<typeof goodsReceiptViewSchema>;

export const listGoodsReceiptsQuerySchema = z.object({
  status: documentStatusSchema.optional(),
  purchaseOrderId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type ListGoodsReceiptsQuery = z.infer<typeof listGoodsReceiptsQuerySchema>;

// —— Purchase invoices ————————————————————————————————————————

export const purchaseInvoiceLineRequestSchema = z.object({
  goodsReceiptLineId: z.string().uuid(),
  quantity: positiveQuantity,
  /** Tax exclusive; may differ from the receipt's price. */
  unitPrice: amount,
  taxRate,
});

export type PurchaseInvoiceLineRequest = z.infer<typeof purchaseInvoiceLineRequestSchema>;

export const createPurchaseInvoiceRequestSchema = z.object({
  goodsReceiptId: z.string().uuid(),
  invoiceDate: businessDate,
  /** Defaults to the invoice date plus the supplier's payment terms. */
  dueDate: businessDate.optional(),
  note: note.optional(),
  lines: z
    .array(purchaseInvoiceLineRequestSchema)
    .min(1, 'Add at least one line')
    .max(200, 'An invoice holds at most 200 lines'),
});

export type CreatePurchaseInvoiceRequest = z.infer<typeof createPurchaseInvoiceRequestSchema>;

export const purchaseInvoiceLineViewSchema = z.object({
  id: z.string().uuid(),
  lineNo: z.number(),
  goodsReceiptLineId: z.string().uuid(),
  purchaseOrderLineId: z.string().uuid(),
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
  accruedNetAmount: z.string(),
  accruedTaxAmount: z.string(),
});

export type PurchaseInvoiceLineView = z.infer<typeof purchaseInvoiceLineViewSchema>;

export const purchaseInvoiceViewSchema = z.object({
  id: z.string().uuid(),
  docNo: z.string(),
  goodsReceiptId: z.string().uuid(),
  receiptDocNo: z.string(),
  purchaseOrderId: z.string().uuid(),
  supplierPartyId: z.string().uuid(),
  supplierCode: z.string(),
  supplierName: z.string(),
  invoiceDate: z.string(),
  dueDate: z.string(),
  status: documentStatusSchema,
  currency: z.string(),
  netAmount: z.string(),
  taxAmount: z.string(),
  grossAmount: z.string(),
  note: z.string().nullable(),
  lines: z.array(purchaseInvoiceLineViewSchema),
  postedAt: z.string().nullable(),
  postedBy: z.string().nullable(),
  reversalOfId: z.string().uuid().nullable(),
  reversalOfDocNo: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  version: z.number(),
});

export type PurchaseInvoiceView = z.infer<typeof purchaseInvoiceViewSchema>;

export const listPurchaseInvoicesQuerySchema = z.object({
  status: documentStatusSchema.optional(),
  goodsReceiptId: z.string().uuid().optional(),
  supplierPartyId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type ListPurchaseInvoicesQuery = z.infer<typeof listPurchaseInvoicesQuerySchema>;

// —— Reversal ————————————————————————————————————————————————

/**
 * Opens a reversing document for a posted goods receipt or purchase invoice.
 * The reversal then runs its own submit → approve → post like any document.
 */
export const reverseDocumentRequestSchema = z.object({
  reason: z.string().trim().max(200, 'A reason is at most 200 characters').optional(),
  /** Business date the reversal is dated; defaults to today. */
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD business date')
    .optional(),
});

export type ReverseDocumentRequest = z.infer<typeof reverseDocumentRequestSchema>;

// —— Purchase returns ——————————————————————————————————————————

export const purchaseReturnLineRequestSchema = z.object({
  goodsReceiptLineId: z.string().uuid(),
  quantity: positiveQuantity,
});

export type PurchaseReturnLineRequest = z.infer<typeof purchaseReturnLineRequestSchema>;

export const createPurchaseReturnRequestSchema = z.object({
  goodsReceiptId: z.string().uuid(),
  returnDate: businessDate,
  note: note.optional(),
  lines: z
    .array(purchaseReturnLineRequestSchema)
    .min(1, 'Return at least one line')
    .max(200, 'A return holds at most 200 lines'),
});

export type CreatePurchaseReturnRequest = z.infer<typeof createPurchaseReturnRequestSchema>;

export const purchaseReturnLineViewSchema = z.object({
  id: z.string().uuid(),
  lineNo: z.number(),
  goodsReceiptLineId: z.string().uuid(),
  purchaseOrderLineId: z.string().uuid(),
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

export type PurchaseReturnLineView = z.infer<typeof purchaseReturnLineViewSchema>;

export const purchaseReturnViewSchema = z.object({
  id: z.string().uuid(),
  docNo: z.string(),
  goodsReceiptId: z.string().uuid(),
  receiptDocNo: z.string(),
  purchaseOrderId: z.string().uuid(),
  supplierPartyId: z.string().uuid(),
  supplierCode: z.string(),
  supplierName: z.string(),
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
  lines: z.array(purchaseReturnLineViewSchema),
  postedAt: z.string().nullable(),
  postedBy: z.string().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  version: z.number(),
});

export type PurchaseReturnView = z.infer<typeof purchaseReturnViewSchema>;

export const listPurchaseReturnsQuerySchema = z.object({
  status: documentStatusSchema.optional(),
  goodsReceiptId: z.string().uuid().optional(),
  supplierPartyId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type ListPurchaseReturnsQuery = z.infer<typeof listPurchaseReturnsQuerySchema>;
