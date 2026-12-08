import { z } from 'zod';

export const ACCOUNT_TYPE_VALUES = ['asset', 'liability', 'equity', 'revenue', 'expense'] as const;
export const accountTypeSchema = z.enum(ACCOUNT_TYPE_VALUES);
export type AccountType = z.infer<typeof accountTypeSchema>;

export const ACCOUNT_CODE_PATTERN = /^\d{3,10}$/;

export const CHART_TEMPLATE_VALUES = ['small_business', 'enterprise'] as const;
export const chartTemplateSchema = z.enum(CHART_TEMPLATE_VALUES);
export type ChartTemplateId = z.infer<typeof chartTemplateSchema>;

export const accountViewSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  name: z.string(),
  type: accountTypeSchema,
  parentId: z.string().uuid().nullable(),
  /** Postable accounts have no children. */
  isLeaf: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  version: z.number(),
});

export type AccountView = z.infer<typeof accountViewSchema>;

export const createAccountRequestSchema = z.object({
  code: z.string().trim().regex(ACCOUNT_CODE_PATTERN, 'Use a 3–10 digit account code'),
  name: z.string().trim().min(1, 'Name is required').max(100),
  type: accountTypeSchema,
  parentId: z.string().uuid().nullish(),
});

export type CreateAccountRequest = z.infer<typeof createAccountRequestSchema>;

export const renameAccountRequestSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  version: z.number().int().positive(),
});

export type RenameAccountRequest = z.infer<typeof renameAccountRequestSchema>;

export const deleteAccountResponseSchema = z.object({
  id: z.string().uuid(),
});

export type DeleteAccountResponse = z.infer<typeof deleteAccountResponseSchema>;

export const importChartRequestSchema = z.object({
  template: chartTemplateSchema,
});

export type ImportChartRequest = z.infer<typeof importChartRequestSchema>;

export const importChartResponseSchema = z.object({
  template: chartTemplateSchema,
  created: z.number(),
});

export type ImportChartResponse = z.infer<typeof importChartResponseSchema>;

// —— Account mappings ————————————————————————————————————————

export const ACCOUNT_MAPPING_KEY_VALUES = [
  'inventory.default',
  'grni.default',
  'ap.trade',
  'vat.input',
  'vat.input.pending',
  'vat.output',
  'ar.trade',
  'revenue.sales',
  'cogs.default',
  'bank.default',
  'cash.default',
  'expense.stocktake.shortage',
  'income.stocktake.surplus',
  'pending.property',
  'equity.opening',
  'equity.currentProfit',
  'equity.retained',
] as const;

export const accountMappingKeySchema = z.enum(ACCOUNT_MAPPING_KEY_VALUES);
export type AccountMappingKey = z.infer<typeof accountMappingKeySchema>;

export const accountMappingViewSchema = z.object({
  key: accountMappingKeySchema,
  label: z.string(),
  description: z.string(),
  accountId: z.string().uuid().nullable(),
  accountCode: z.string().nullable(),
  accountName: z.string().nullable(),
  version: z.number().nullable(),
});

export type AccountMappingView = z.infer<typeof accountMappingViewSchema>;

export const setAccountMappingRequestSchema = z.object({
  accountId: z.string().uuid(),
  /** Null when the key has no mapping yet. */
  version: z.number().int().positive().nullable(),
});

export type SetAccountMappingRequest = z.infer<typeof setAccountMappingRequestSchema>;

// —— Journal entries ——————————————————————————————————————————

export const JOURNAL_ENTRY_STATUS_VALUES = ['draft', 'approved', 'posted', 'reversed'] as const;
export const journalEntryStatusSchema = z.enum(JOURNAL_ENTRY_STATUS_VALUES);
export type JournalEntryStatus = z.infer<typeof journalEntryStatusSchema>;

export const JOURNAL_SIDE_VALUES = ['debit', 'credit'] as const;
export const journalSideSchema = z.enum(JOURNAL_SIDE_VALUES);
export type JournalSide = z.infer<typeof journalSideSchema>;

const positiveAmount = z
  .string()
  .trim()
  .regex(/^\d{1,13}(?:\.\d{1,6})?$/, 'Use an amount with up to six decimals')
  .refine((value) => /[1-9]/.test(value), 'Amount must be greater than zero');

const entryDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD entry date');

export const journalLineRequestSchema = z.object({
  accountId: z.string().uuid(),
  side: journalSideSchema,
  amount: positiveAmount,
  memo: z.string().trim().max(200).optional(),
});

export type JournalLineRequest = z.infer<typeof journalLineRequestSchema>;

export const createJournalEntryRequestSchema = z.object({
  entryDate,
  memo: z.string().trim().min(1, 'A description is required').max(500),
  lines: z.array(journalLineRequestSchema).min(2, 'Use at least two lines').max(200),
});

export type CreateJournalEntryRequest = z.infer<typeof createJournalEntryRequestSchema>;

export const updateJournalEntryRequestSchema = createJournalEntryRequestSchema.extend({
  version: z.number().int().positive(),
});

export type UpdateJournalEntryRequest = z.infer<typeof updateJournalEntryRequestSchema>;

export const journalEntryLineViewSchema = z.object({
  id: z.string().uuid(),
  lineNo: z.number(),
  accountId: z.string().uuid(),
  accountCode: z.string(),
  accountName: z.string(),
  side: journalSideSchema,
  /** Signed: negative on a reversing entry. */
  amount: z.string(),
  memo: z.string().nullable(),
});

export type JournalEntryLineView = z.infer<typeof journalEntryLineViewSchema>;

export const journalEntryViewSchema = z.object({
  id: z.string().uuid(),
  docNo: z.string().nullable(),
  entryDate: z.string(),
  memo: z.string(),
  status: journalEntryStatusSchema,
  reversalOfId: z.string().uuid().nullable(),
  sourceType: z.string().nullable(),
  sourceId: z.string().nullable(),
  sourceEvent: z.string().nullable(),
  lines: z.array(journalEntryLineViewSchema),
  totalDebit: z.string(),
  totalCredit: z.string(),
  approvedAt: z.string().nullable(),
  postedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  createdBy: z.string().uuid(),
  version: z.number(),
});

export type JournalEntryView = z.infer<typeof journalEntryViewSchema>;

export const listJournalEntriesQuerySchema = z.object({
  status: journalEntryStatusSchema.optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
});

export type ListJournalEntriesQuery = z.infer<typeof listJournalEntriesQuerySchema>;

export const reverseJournalEntryRequestSchema = z.object({
  version: z.number().int().positive(),
  reason: z.string().trim().max(200).optional(),
});

export type ReverseJournalEntryRequest = z.infer<typeof reverseJournalEntryRequestSchema>;

export const journalActionRequestSchema = z.object({
  version: z.number().int().positive(),
});

export type JournalActionRequest = z.infer<typeof journalActionRequestSchema>;

// —— Reports ————————————————————————————————————————————————————

/**
 * Every report reads the ledger over a date range. Amounts are six-decimal
 * strings, exactly as they are stored: a reversing entry carries negative
 * amounts on the same side as the line it reverses, so a report must never
 * assume a movement is positive.
 */
export const reportRangeQuerySchema = z
  .object({
    from: entryDate,
    to: entryDate,
  })
  .refine((value) => value.from <= value.to, {
    message: 'The start date must not be after the end date',
    path: ['to'],
  });

export type ReportRangeQuery = z.infer<typeof reportRangeQuerySchema>;

export const trialBalanceQuerySchema = reportRangeQuerySchema;

export type TrialBalanceQuery = z.infer<typeof trialBalanceQuerySchema>;

export const generalLedgerQuerySchema = z
  .object({
    from: entryDate,
    to: entryDate,
    accountId: z.string().uuid('Choose an account'),
    limit: z.coerce.number().int().min(1).max(2000).default(500),
  })
  .refine((value) => value.from <= value.to, {
    message: 'The start date must not be after the end date',
    path: ['to'],
  });

export type GeneralLedgerQuery = z.infer<typeof generalLedgerQuerySchema>;

export const balanceSheetQuerySchema = z.object({ asOf: entryDate });

export type BalanceSheetQuery = z.infer<typeof balanceSheetQuerySchema>;

export const trialBalanceRowViewSchema = z.object({
  accountId: z.string().uuid(),
  accountCode: z.string(),
  accountName: z.string(),
  accountType: accountTypeSchema,
  debitTotal: z.string(),
  creditTotal: z.string(),
  /** debit − credit, signed: an asset is positive, a liability negative. */
  balance: z.string(),
});

export type TrialBalanceRowView = z.infer<typeof trialBalanceRowViewSchema>;

export const trialBalanceViewSchema = z.object({
  from: z.string(),
  to: z.string(),
  currency: z.string(),
  rows: z.array(trialBalanceRowViewSchema),
  totalDebit: z.string(),
  totalCredit: z.string(),
  /** totalDebit − totalCredit. Zero means the books balance. */
  difference: z.string(),
});

export type TrialBalanceView = z.infer<typeof trialBalanceViewSchema>;

export const generalLedgerLineViewSchema = z.object({
  journalEntryId: z.string().uuid(),
  docNo: z.string().nullable(),
  entryDate: z.string(),
  memo: z.string(),
  lineNo: z.number(),
  /** Signed on a reversing entry. */
  debit: z.string(),
  credit: z.string(),
  /** Cumulative debit − credit up to and including this line. */
  runningBalance: z.string(),
});

export type GeneralLedgerLineView = z.infer<typeof generalLedgerLineViewSchema>;

export const generalLedgerViewSchema = z.object({
  accountId: z.string().uuid(),
  accountCode: z.string(),
  accountName: z.string(),
  accountType: accountTypeSchema,
  from: z.string(),
  to: z.string(),
  currency: z.string(),
  /** debit − credit for everything before `from`. */
  openingBalance: z.string(),
  rows: z.array(generalLedgerLineViewSchema),
  closingBalance: z.string(),
});

export type GeneralLedgerView = z.infer<typeof generalLedgerViewSchema>;

export const balanceSheetLineViewSchema = z.object({
  /** Null on the derived unclosed-profit line, which is not an account. */
  accountId: z.string().uuid().nullable(),
  code: z.string(),
  name: z.string(),
  /** In the section's natural direction, so every figure is normally positive. */
  amount: z.string(),
});

export type BalanceSheetLineView = z.infer<typeof balanceSheetLineViewSchema>;

export const reportSectionViewSchema = z.object({
  rows: z.array(balanceSheetLineViewSchema),
  total: z.string(),
});

export type ReportSectionView = z.infer<typeof reportSectionViewSchema>;

export const balanceSheetViewSchema = z.object({
  asOf: z.string(),
  currency: z.string(),
  assets: reportSectionViewSchema,
  liabilities: reportSectionViewSchema,
  /** Includes the unclosed profit line, so the sheet balances before any close. */
  equity: reportSectionViewSchema,
  /** Profit and loss not yet rolled into `Current year profit`. */
  unclosedProfit: z.string(),
  totalLiabilitiesAndEquity: z.string(),
  /** Assets − (liabilities + equity). Zero means the sheet balances. */
  difference: z.string(),
});

export type BalanceSheetView = z.infer<typeof balanceSheetViewSchema>;

export const incomeStatementViewSchema = z.object({
  from: z.string(),
  to: z.string(),
  currency: z.string(),
  revenue: reportSectionViewSchema,
  expenses: reportSectionViewSchema,
  /** revenue.total − expenses.total. */
  netProfit: z.string(),
});

export type IncomeStatementView = z.infer<typeof incomeStatementViewSchema>;

// —— Reconciliation ——————————————————————————————————————————

export const RECONCILIATION_CHECK_KEYS = [
  'debits_credits',
  'inventory_quantity',
  'inventory_value',
  'ar_balance',
  'ap_balance',
  'balance_sheet',
  'stale_approvals',
  'orphan_entries',
] as const;

export const reconciliationCheckKeySchema = z.enum(RECONCILIATION_CHECK_KEYS);
export type ReconciliationCheckKey = z.infer<typeof reconciliationCheckKeySchema>;

export const RECONCILIATION_TRIGGER_VALUES = ['worker', 'manual'] as const;
export const reconciliationTriggerSchema = z.enum(RECONCILIATION_TRIGGER_VALUES);
export type ReconciliationTrigger = z.infer<typeof reconciliationTriggerSchema>;

export const RECONCILIATION_STATUS_VALUES = ['passed', 'failed'] as const;
export const reconciliationStatusSchema = z.enum(RECONCILIATION_STATUS_VALUES);

export const reconciliationCheckResultSchema = z.object({
  key: reconciliationCheckKeySchema,
  title: z.string(),
  status: reconciliationStatusSchema,
  expected: z.string(),
  observed: z.string(),
  /** Present when the check compares two amounts; null for count checks. */
  difference: z.string().nullable(),
  details: z.array(z.string()).max(50),
});

export type ReconciliationCheckResultView = z.infer<typeof reconciliationCheckResultSchema>;

export const reconciliationReportViewSchema = z.object({
  id: z.string().uuid(),
  runAt: z.string(),
  trigger: reconciliationTriggerSchema,
  status: reconciliationStatusSchema,
  durationMs: z.number(),
  /** A user id for a manual run, `worker-<pid>` for the nightly job. */
  runBy: z.string(),
  checks: z.array(reconciliationCheckResultSchema),
});

export type ReconciliationReportView = z.infer<typeof reconciliationReportViewSchema>;

export const listReconciliationReportsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
});

export type ListReconciliationReportsQuery = z.infer<typeof listReconciliationReportsQuerySchema>;
