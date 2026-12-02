import { z } from 'zod';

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
  limit: z.coerce.number().int().min(1).max(1000).default(200),
});

export type ListOpenItemsQuery = z.infer<typeof listOpenItemsQuerySchema>;
