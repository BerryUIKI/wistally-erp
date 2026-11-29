import { z } from 'zod';

export const WAREHOUSE_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,19}$/;

export const warehouseViewSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  name: z.string(),
  address: z.string().nullable(),
  isActive: z.boolean(),
  createdAt: z.string(),
});

export type WarehouseView = z.infer<typeof warehouseViewSchema>;

export const createWarehouseRequestSchema = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .min(2)
    .max(20)
    .regex(WAREHOUSE_CODE_PATTERN, 'Use 2–20 characters: A–Z, 0–9, dash, underscore'),
  name: z.string().trim().min(1, 'Name is required').max(100),
  address: z.string().trim().max(200).optional(),
});

export type CreateWarehouseRequest = z.infer<typeof createWarehouseRequestSchema>;

// —— Fiscal periods ——————————————————————————————————————————————

export const FISCAL_PERIOD_STATUS_VALUES = ['open', 'closed', 'locked'] as const;
export const fiscalPeriodStatusSchema = z.enum(FISCAL_PERIOD_STATUS_VALUES);
export type FiscalPeriodStatus = z.infer<typeof fiscalPeriodStatusSchema>;

export const fiscalPeriodViewSchema = z.object({
  id: z.string().uuid(),
  fiscalYear: z.number().int(),
  periodNo: z.number().int(),
  startDate: z.string(),
  endDate: z.string(),
  status: fiscalPeriodStatusSchema,
  /** The period holding the company's current business date. */
  isCurrent: z.boolean(),
  /**
   * The label ("2026-03") of an earlier period that is still open. While one
   * exists, this period cannot be closed: closing out of order would let an
   * earlier correction land after later statements were issued.
   */
  closeBlockedBy: z.string().nullable(),
});

export type FiscalPeriodView = z.infer<typeof fiscalPeriodViewSchema>;

export const closePeriodRequestSchema = z.object({
  /** The version the client is closing, so a stale click cannot close twice. */
  version: z.number().int().positive(),
});

export type ClosePeriodRequest = z.infer<typeof closePeriodRequestSchema>;

export const closePeriodResponseSchema = z.object({
  period: fiscalPeriodViewSchema,
  /** Zero, one or two entries: the P&L roll-over, then the year-end close. */
  entries: z.array(
    z.object({
      id: z.string().uuid(),
      docNo: z.string().nullable(),
      entryDate: z.string(),
      memo: z.string(),
      totalDebit: z.string(),
    }),
  ),
  /** The profit the roll-over moved to the current-year profit account. */
  profitClosed: z.string(),
  /** True when this close also moved the current-year profit to retained earnings. */
  yearClosed: z.boolean(),
});

export type ClosePeriodResponse = z.infer<typeof closePeriodResponseSchema>;
