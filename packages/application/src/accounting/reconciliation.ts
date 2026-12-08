import type { ReconciliationReportView } from '@wistally/contracts';
import type {
  AccountMappingKey,
  AccountMappingRepository,
  AccountRepository,
  AuditLogRepository,
  CompanyRepository,
  InventoryRepository,
  LedgerRepository,
  ReconciliationCheckKey,
  ReconciliationCheckResult,
  ReconciliationReportProps,
  ReconciliationRepository,
  ReconciliationTrigger,
} from '@wistally/domain';
import { naturalBalance } from '@wistally/domain';
import type { Clock, IdGenerator, Money, Result, UnitOfWork } from '@wistally/kernel';
import { Money as MoneyValue, businessDate, failWith, ok } from '@wistally/kernel';

import { type ReportDeps, balanceSheetAt, loadReportContext } from './reports.js';

/** How long an approved document may wait before the check flags it. */
const STALE_APPROVAL_DAYS = 7;

/** Rows a failed check lists in its details; the observed count stays exact. */
const DETAIL_LIMIT = 20;

/** The audit actor a nightly run writes as: a nil UUID, not a real user. */
export const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';

export interface RunReconciliationInput {
  readonly companyId: string;
  readonly trigger: ReconciliationTrigger;
  readonly runBy: string;
  readonly actorId: string;
  readonly ip: string | null;
}

function toReportView(report: ReconciliationReportProps): ReconciliationReportView {
  return {
    id: report.id,
    runAt: report.runAt.toISOString(),
    trigger: report.trigger,
    status: report.status,
    durationMs: report.durationMs,
    runBy: report.runBy,
    checks: report.checks.map((check) => ({ ...check, details: [...check.details] })),
  };
}

function amountCheck(
  key: ReconciliationCheckKey,
  title: string,
  expected: Money,
  observed: Money,
): ReconciliationCheckResult {
  const difference = observed.sub(expected);
  return {
    key,
    title,
    status: difference.isZero() ? 'passed' : 'failed',
    expected: expected.toStorageString(),
    observed: observed.toStorageString(),
    difference: difference.toStorageString(),
    details: [],
  };
}

function countCheck(
  key: ReconciliationCheckKey,
  title: string,
  count: number,
  details: readonly string[],
  cappedAt: number | null = null,
): ReconciliationCheckResult {
  const shown = cappedAt !== null && count >= cappedAt ? `${count}+` : String(count);
  return {
    key,
    title,
    status: count === 0 ? 'passed' : 'failed',
    expected: '0',
    observed: shown,
    difference: null,
    details: [...details].slice(0, DETAIL_LIMIT),
  };
}

/**
 * Runs the eight integrity checks of `docs/03 §9` and stores the result.
 *
 * The AR/AP checks subtract unapplied cash: posting a receipt moves the
 * control account immediately while the open item only moves on allocation,
 * so `open items − unapplied cash` is what the ledger must equal.
 */
export class RunReconciliationUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly companies: CompanyRepository,
    private readonly accounts: AccountRepository,
    private readonly mappings: AccountMappingRepository,
    private readonly ledger: LedgerRepository,
    private readonly inventory: InventoryRepository,
    private readonly reconciliation: ReconciliationRepository,
    private readonly audit: AuditLogRepository,
    private readonly clock: Clock,
    private readonly ids: IdGenerator,
  ) {}

  async execute(input: RunReconciliationInput): Promise<Result<ReconciliationReportView>> {
    const started = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const company = await this.companies.findById(tx, input.companyId);
      if (!company) {
        return failWith<ReconciliationReportView>('ORG.COMPANY_NOT_FOUND', 'Company not found', {
          companyId: input.companyId,
        });
      }
      const currency = company.baseCurrency;
      const asOf = businessDate(started, company.timezone);
      const deps: ReportDeps = {
        accounts: this.accounts,
        ledger: this.ledger,
        companies: this.companies,
      };

      const context = await loadReportContext(
        tx,
        input.companyId,
        { from: null, to: null },
        this.accounts,
        this.ledger,
        this.companies,
      );

      const balanceOf = async (key: AccountMappingKey): Promise<Money> => {
        const mapping = await this.mappings.findByKey(tx, input.companyId, key);
        if (!mapping) {
          return MoneyValue.zero(currency);
        }
        const row = context.totals.find(
          (candidate) => candidate.accountId === mapping.snapshot.accountId,
        );
        return row ? naturalBalance(row) : MoneyValue.zero(currency);
      };

      const checks: ReconciliationCheckResult[] = [];

      const unbalanced = await this.reconciliation.unbalancedEntries(
        tx,
        input.companyId,
        DETAIL_LIMIT,
      );
      checks.push(
        countCheck(
          'debits_credits',
          'Every journal entry has equal debits and credits',
          unbalanced.length,
          unbalanced.map((row) => `${row.docNo}: Dr ${row.debitTotal} Cr ${row.creditTotal}`),
          DETAIL_LIMIT,
        ),
      );

      const mismatches = await this.inventory.checkIntegrity(tx, input.companyId);
      checks.push(
        countCheck(
          'inventory_quantity',
          'Stock balances match the stock ledger',
          mismatches.length,
          mismatches.map(
            (row) =>
              `${row.warehouseCode} ${row.itemSku}: balance ${row.balanceQuantity.toStorageString()}, movements ${row.movementQuantity.toStorageString()}`,
          ),
        ),
      );

      checks.push(
        amountCheck(
          'inventory_value',
          'Stock value matches the inventory account',
          await balanceOf('inventory.default'),
          MoneyValue.fromString(
            await this.reconciliation.inventoryValueTotal(tx, input.companyId),
            currency,
          ),
        ),
      );

      const receivable = MoneyValue.fromString(
        await this.reconciliation.openItemTotal(tx, input.companyId, 'receivable', currency),
        currency,
      );
      const unappliedReceipts = MoneyValue.fromString(
        await this.reconciliation.unappliedCashTotal(tx, input.companyId, 'receipt', currency),
        currency,
      );
      checks.push(
        amountCheck(
          'ar_balance',
          'Receivables match the AR control account',
          await balanceOf('ar.trade'),
          receivable.sub(unappliedReceipts),
        ),
      );

      const payable = MoneyValue.fromString(
        await this.reconciliation.openItemTotal(tx, input.companyId, 'payable', currency),
        currency,
      );
      const unappliedPayments = MoneyValue.fromString(
        await this.reconciliation.unappliedCashTotal(tx, input.companyId, 'payment', currency),
        currency,
      );
      checks.push(
        amountCheck(
          'ap_balance',
          'Payables match the AP control account',
          await balanceOf('ap.trade'),
          payable.sub(unappliedPayments),
        ),
      );

      const sheet = await balanceSheetAt(tx, input.companyId, asOf, deps);
      checks.push(
        amountCheck(
          'balance_sheet',
          'Assets equal liabilities plus equity',
          MoneyValue.fromString(sheet.assets.total, currency),
          MoneyValue.fromString(sheet.totalLiabilitiesAndEquity, currency),
        ),
      );

      const staleBefore = new Date(started.getTime() - STALE_APPROVAL_DAYS * 86_400_000);
      const stale = await this.reconciliation.staleApprovals(
        tx,
        input.companyId,
        staleBefore,
        DETAIL_LIMIT,
      );
      checks.push(
        countCheck(
          'stale_approvals',
          `No document has waited more than ${STALE_APPROVAL_DAYS} days to post`,
          stale.length,
          stale.map(
            (row) =>
              `${row.docType} ${row.docNo} approved ${row.approvedAt.toISOString().slice(0, 10)}`,
          ),
          DETAIL_LIMIT,
        ),
      );

      const orphans = await this.reconciliation.orphanJournalEntries(
        tx,
        input.companyId,
        DETAIL_LIMIT,
      );
      checks.push(
        countCheck(
          'orphan_entries',
          'Every journal entry still has its source document',
          orphans.length,
          orphans.map((row) => `${row.sourceType} ${row.docNo} points at ${row.sourceId}`),
          DETAIL_LIMIT,
        ),
      );

      const failed = checks.filter((check) => check.status === 'failed');
      const report: ReconciliationReportProps = {
        id: this.ids.next(),
        companyId: input.companyId,
        runAt: started,
        trigger: input.trigger,
        status: failed.length === 0 ? 'passed' : 'failed',
        checks,
        durationMs: this.clock.now().getTime() - started.getTime(),
        runBy: input.runBy,
        createdAt: started,
      };
      await this.reconciliation.insertReport(tx, report);
      await this.audit.append(tx, {
        id: this.ids.next(),
        companyId: input.companyId,
        actorId: input.actorId,
        action: 'accounting.reconciliation.completed',
        entityType: 'reconciliation_report',
        entityId: report.id,
        before: null,
        after: {
          trigger: report.trigger,
          status: report.status,
          failed: failed.map((check) => check.key),
        },
        ip: input.ip,
        createdAt: started,
      });

      return ok(toReportView(report));
    });
  }
}

export class GetLatestReconciliationUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly reconciliation: ReconciliationRepository,
  ) {}

  async execute(companyId: string): Promise<ReconciliationReportView | null> {
    const report = await this.uow.transaction((tx) =>
      this.reconciliation.latestReport(tx, companyId),
    );
    return report ? toReportView(report) : null;
  }
}

export class ListReconciliationReportsUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly reconciliation: ReconciliationRepository,
  ) {}

  async execute(companyId: string, limit: number): Promise<ReconciliationReportView[]> {
    const reports = await this.uow.transaction((tx) =>
      this.reconciliation.listReports(tx, companyId, limit),
    );
    return reports.map(toReportView);
  }
}

/** Exported for tests that need to corrupt a document and expect a failure. */
export { STALE_APPROVAL_DAYS };
