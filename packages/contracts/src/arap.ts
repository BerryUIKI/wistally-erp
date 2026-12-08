import { z } from 'zod';

import { documentStatusSchema } from './purchasing.js';

export const OPEN_ITEM_TYPE_VALUES = ['receivable', 'payable'] as const;
export const openItemTypeSchema = z.enum(OPEN_ITEM_TYPE_VALUES);
export type OpenItemTypeValue = z.infer<typeof openItemTypeSchema>;

export const OPEN_ITEM_STATUS_VALUES = ['open', 'partial', 'settled', 'written_off'] as const;
export const openItemStatusSchema = z.enum(OPEN_ITEM_STATUS_VALUES);
export type OpenItemStatusValue = z.infer<typeof openItemStatusSchema>;

export const OPEN_ITEM_SOURCE_TYPE_VALUES = [
  'sales_invoice',
  'purchase_invoice',
  'credit_note',
] as const;
export const openItemSourceTypeSchema = z.enum(OPEN_ITEM_SOURCE_TYPE_VALUES);

export const openItemViewSchema = z.object({
  id: z.string().uuid(),
  type: openItemTypeSchema,
  sourceType: openItemSourceTypeSchema,
  sourceId: z.string().uuid(),
  sourceNo: z.string(),
  partyId: z.string().uuid(),
  partyCode: z.string(),
  partyName: z.string(),
  docDate: z.string(),
  dueDate: z.string(),
  currency: z.string(),
  totalAmount: z.string(),
  settledAmount: z.string(),
  remainingAmount: z.string(),
  status: openItemStatusSchema,
});

export type OpenItemView = z.infer<typeof openItemViewSchema>;

export const listOpenItemsQuerySchema = z.object({
  type: openItemTypeSchema.optional(),
  partyId: z.string().uuid().optional(),
  status: openItemStatusSchema.optional(),
  /** Allocation asks only for what still has money on it. */
  unsettled: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => value === 'true'),
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});

export type ListOpenItemsQuery = z.infer<typeof listOpenItemsQuerySchema>;

// —— Receipts and payments ————————————————————————————————————

/** A positive amount with at most six decimals, transported as a string. */
const positiveAmount = z
  .string()
  .trim()
  .regex(/^\d{1,13}(?:\.\d{1,6})?$/, 'Use an amount with up to six decimals')
  .refine((value) => /[1-9]/.test(value), 'Amount must be greater than zero');

const businessDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD business date');
const note = z.string().trim().max(200, 'A note is at most 200 characters');
const reference = z.string().trim().max(100, 'A reference is at most 100 characters');

// —— Aging ————————————————————————————————————————————————————

export const agingBucketsViewSchema = z.object({
  notDue: z.string(),
  due1to30: z.string(),
  due31to60: z.string(),
  due61to90: z.string(),
  over90: z.string(),
});

export type AgingBucketsView = z.infer<typeof agingBucketsViewSchema>;

export const agingPartyRowViewSchema = z.object({
  partyId: z.string().uuid(),
  partyCode: z.string(),
  partyName: z.string(),
  buckets: agingBucketsViewSchema,
  total: z.string(),
});

export type AgingPartyRowView = z.infer<typeof agingPartyRowViewSchema>;

export const agingViewSchema = z.object({
  type: openItemTypeSchema,
  asOf: z.string(),
  currency: z.string(),
  rows: z.array(agingPartyRowViewSchema),
  totals: agingBucketsViewSchema,
  total: z.string(),
});

export type AgingView = z.infer<typeof agingViewSchema>;

export const agingQuerySchema = z.object({
  type: openItemTypeSchema.default('receivable'),
  /** Defaults to today in the company's time zone. */
  asOf: businessDate.optional(),
});

export type AgingQuery = z.infer<typeof agingQuerySchema>;

export const PAYMENT_METHOD_VALUES = ['bank', 'cash'] as const;
export const paymentMethodSchema = z.enum(PAYMENT_METHOD_VALUES);
export type PaymentMethodValue = z.infer<typeof paymentMethodSchema>;

const cashDocumentFields = {
  method: paymentMethodSchema,
  reference: reference.optional(),
  note: note.optional(),
};

export const createReceiptRequestSchema = z.object({
  customerPartyId: z.string().uuid(),
  receiptDate: businessDate,
  amount: positiveAmount,
  ...cashDocumentFields,
});

export type CreateReceiptRequest = z.infer<typeof createReceiptRequestSchema>;

export const createPaymentRequestSchema = z.object({
  supplierPartyId: z.string().uuid(),
  paymentDate: businessDate,
  amount: positiveAmount,
  ...cashDocumentFields,
});

export type CreatePaymentRequest = z.infer<typeof createPaymentRequestSchema>;

export const allocationViewSchema = z.object({
  id: z.string().uuid(),
  openItemId: z.string().uuid(),
  sourceNo: z.string(),
  docDate: z.string(),
  dueDate: z.string(),
  amount: z.string(),
  createdAt: z.string(),
});

export type AllocationView = z.infer<typeof allocationViewSchema>;

export const receiptViewSchema = z.object({
  id: z.string().uuid(),
  docNo: z.string(),
  customerPartyId: z.string().uuid(),
  customerCode: z.string(),
  customerName: z.string(),
  receiptDate: z.string(),
  method: paymentMethodSchema,
  status: documentStatusSchema,
  currency: z.string(),
  amount: z.string(),
  allocatedAmount: z.string(),
  unallocatedAmount: z.string(),
  reference: z.string().nullable(),
  note: z.string().nullable(),
  allocations: z.array(allocationViewSchema),
  reversalOfId: z.string().uuid().nullable(),
  reversalOfDocNo: z.string().nullable(),
  postedAt: z.string().nullable(),
  postedBy: z.string().uuid().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  version: z.number(),
});

export type ReceiptView = z.infer<typeof receiptViewSchema>;

export const paymentViewSchema = z.object({
  id: z.string().uuid(),
  docNo: z.string(),
  supplierPartyId: z.string().uuid(),
  supplierCode: z.string(),
  supplierName: z.string(),
  paymentDate: z.string(),
  method: paymentMethodSchema,
  status: documentStatusSchema,
  currency: z.string(),
  amount: z.string(),
  allocatedAmount: z.string(),
  unallocatedAmount: z.string(),
  reference: z.string().nullable(),
  note: z.string().nullable(),
  allocations: z.array(allocationViewSchema),
  reversalOfId: z.string().uuid().nullable(),
  reversalOfDocNo: z.string().nullable(),
  postedAt: z.string().nullable(),
  postedBy: z.string().uuid().nullable(),
  createdAt: z.string(),
  createdBy: z.string().uuid(),
  updatedAt: z.string(),
  version: z.number(),
});

export type PaymentView = z.infer<typeof paymentViewSchema>;

export const listReceiptsQuerySchema = z.object({
  status: documentStatusSchema.optional(),
  customerPartyId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type ListReceiptsQuery = z.infer<typeof listReceiptsQuerySchema>;

export const listPaymentsQuerySchema = z.object({
  status: documentStatusSchema.optional(),
  supplierPartyId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;

// —— Allocation ——————————————————————————————————————————————

export const allocationRequestSchema = z.object({
  openItemId: z.string().uuid(),
  amount: positiveAmount,
});

export type AllocationRequest = z.infer<typeof allocationRequestSchema>;

export const createAllocationsRequestSchema = z.object({
  allocations: z
    .array(allocationRequestSchema)
    .min(1, 'Allocate at least one open item')
    .max(200, 'At most 200 allocations at a time'),
});

export type CreateAllocationsRequest = z.infer<typeof createAllocationsRequestSchema>;

export const suggestedAllocationViewSchema = z.object({
  openItemId: z.string().uuid(),
  sourceNo: z.string(),
  docDate: z.string(),
  dueDate: z.string(),
  remainingAmount: z.string(),
  suggestedAmount: z.string(),
});

export type SuggestedAllocationView = z.infer<typeof suggestedAllocationViewSchema>;
