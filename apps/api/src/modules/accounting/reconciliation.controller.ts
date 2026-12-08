import { Controller, Get, Inject, Post, Query, Req } from '@nestjs/common';
import {
  GetLatestReconciliationUseCase,
  ListReconciliationReportsUseCase,
  RunReconciliationUseCase,
} from '@wistally/application';
import { listReconciliationReportsQuerySchema } from '@wistally/contracts';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

@Controller('accounting/reconciliation')
export class ReconciliationController {
  constructor(
    @Inject(RunReconciliationUseCase)
    private readonly run: RunReconciliationUseCase,
    @Inject(GetLatestReconciliationUseCase)
    private readonly latest: GetLatestReconciliationUseCase,
    @Inject(ListReconciliationReportsUseCase)
    private readonly history: ListReconciliationReportsUseCase,
  ) {}

  @Get('latest')
  @RequirePermissions('accounting.reconciliation.view')
  async getLatest(@Req() request: AuthedRequest) {
    const user = requireUser(request);
    const report = await this.latest.execute(user.companyId);
    return { data: report, meta: { traceId: request.id } };
  }

  @Get('history')
  @RequirePermissions('accounting.reconciliation.view')
  async list(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const { limit } = listReconciliationReportsQuerySchema.parse(query ?? {});
    const reports = await this.history.execute(user.companyId, limit);
    return { data: reports, meta: { traceId: request.id } };
  }

  @Post('run')
  @RequirePermissions('accounting.reconciliation.run')
  async runNow(@Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.run.execute({
      companyId: user.companyId,
      trigger: 'manual',
      runBy: user.id,
      actorId: user.id,
      ip: request.ip,
    });
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }
}
