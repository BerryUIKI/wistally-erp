import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import {
  GetBalanceSheetUseCase,
  GetGeneralLedgerUseCase,
  GetIncomeStatementUseCase,
  GetTrialBalanceUseCase,
} from '@wistally/application';
import {
  balanceSheetQuerySchema,
  generalLedgerQuerySchema,
  trialBalanceQuerySchema,
} from '@wistally/contracts';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

/**
 * Read-only financial reports over the ledger.
 *
 * Reports are a way of reading the books, so the permission is the journal's
 * view right: anybody who may look at a posted entry may look at the totals it
 * feeds into.
 */
@Controller('accounting/reports')
export class ReportsController {
  constructor(
    @Inject(GetTrialBalanceUseCase)
    private readonly trialBalance: GetTrialBalanceUseCase,
    @Inject(GetGeneralLedgerUseCase)
    private readonly generalLedger: GetGeneralLedgerUseCase,
    @Inject(GetBalanceSheetUseCase)
    private readonly balanceSheet: GetBalanceSheetUseCase,
    @Inject(GetIncomeStatementUseCase)
    private readonly incomeStatement: GetIncomeStatementUseCase,
  ) {}

  @Get('trial-balance')
  @RequirePermissions('accounting.journal.view')
  async getTrialBalance(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const input = trialBalanceQuerySchema.parse(query ?? {});
    const report = await this.trialBalance.execute(user.companyId, input);
    return { data: report, meta: { traceId: request.id } };
  }

  @Get('general-ledger')
  @RequirePermissions('accounting.journal.view')
  async getGeneralLedger(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const input = generalLedgerQuerySchema.parse(query ?? {});
    const report = await this.generalLedger.execute(user.companyId, input);
    if (!report.ok) {
      throw report.error;
    }
    return { data: report.value, meta: { traceId: request.id } };
  }

  @Get('balance-sheet')
  @RequirePermissions('accounting.journal.view')
  async getBalanceSheet(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const { asOf } = balanceSheetQuerySchema.parse(query ?? {});
    const report = await this.balanceSheet.execute(user.companyId, asOf);
    return { data: report, meta: { traceId: request.id } };
  }

  @Get('income-statement')
  @RequirePermissions('accounting.journal.view')
  async getIncomeStatement(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const { from, to } = trialBalanceQuerySchema.parse(query ?? {});
    const report = await this.incomeStatement.execute(user.companyId, { from, to });
    return { data: report, meta: { traceId: request.id } };
  }
}
