import type { AgingQuery, AgingView } from '@wistally/contracts';
import type { AgingPartyRow, CompanyRepository, OpenItemRepository } from '@wistally/domain';
import type { Clock, Money, Result, UnitOfWork } from '@wistally/kernel';
import { Money as MoneyValue, businessDate, failWith, ok } from '@wistally/kernel';

const MAX_PARTIES = 500;

interface BucketTotals {
  notDue: Money;
  due1to30: Money;
  due31to60: Money;
  due61to90: Money;
  over90: Money;
  total: Money;
}

function zeroBuckets(currency: string): BucketTotals {
  return {
    notDue: MoneyValue.zero(currency),
    due1to30: MoneyValue.zero(currency),
    due31to60: MoneyValue.zero(currency),
    due61to90: MoneyValue.zero(currency),
    over90: MoneyValue.zero(currency),
    total: MoneyValue.zero(currency),
  };
}

function addRow(totals: BucketTotals, row: AgingPartyRow, currency: string): void {
  totals.notDue = totals.notDue.add(MoneyValue.fromString(row.notDue, currency));
  totals.due1to30 = totals.due1to30.add(MoneyValue.fromString(row.due1to30, currency));
  totals.due31to60 = totals.due31to60.add(MoneyValue.fromString(row.due31to60, currency));
  totals.due61to90 = totals.due61to90.add(MoneyValue.fromString(row.due61to90, currency));
  totals.over90 = totals.over90.add(MoneyValue.fromString(row.over90, currency));
  totals.total = totals.total.add(MoneyValue.fromString(row.total, currency));
}

function bucketsOf(totals: BucketTotals) {
  return {
    notDue: totals.notDue.toStorageString(),
    due1to30: totals.due1to30.toStorageString(),
    due31to60: totals.due31to60.toStorageString(),
    due61to90: totals.due61to90.toStorageString(),
    over90: totals.over90.toStorageString(),
  };
}

/**
 * Receivables or payables by party, bucketed by days past due.
 *
 * The repository aggregates in SQL; this use case only decides the reference
 * date and adds the rows up with Money, so the report stays exact and cheap
 * however many open items a company has.
 */
export class GetAgingUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly openItems: OpenItemRepository,
    private readonly companies: CompanyRepository,
    private readonly clock: Clock,
  ) {}

  async execute(companyId: string, query: AgingQuery): Promise<Result<AgingView>> {
    const now = this.clock.now();
    return this.uow.transaction(async (tx) => {
      const company = await this.companies.findById(tx, companyId);
      if (!company) {
        return failWith<AgingView>('ORG.COMPANY_NOT_FOUND', 'Company not found');
      }
      const asOf = query.asOf ?? businessDate(now, company.timezone);
      const currency = company.baseCurrency;
      const rows = await this.openItems.listAging(
        tx,
        companyId,
        query.type,
        asOf,
        currency,
        MAX_PARTIES,
      );

      const totals = zeroBuckets(currency);
      for (const row of rows) {
        addRow(totals, row, currency);
      }

      return ok({
        type: query.type,
        asOf,
        currency,
        rows: rows.map((row) => ({
          partyId: row.partyId,
          partyCode: row.partyCode,
          partyName: row.partyName,
          buckets: {
            notDue: row.notDue,
            due1to30: row.due1to30,
            due31to60: row.due31to60,
            due61to90: row.due61to90,
            over90: row.over90,
          },
          total: row.total,
        })),
        totals: bucketsOf(totals),
        total: totals.total.toStorageString(),
      });
    });
  }
}
