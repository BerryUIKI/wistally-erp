import { Body, Controller, Get, Inject, Param, Post, Req } from '@nestjs/common';
import { CloseFiscalPeriodUseCase, ListFiscalPeriodsUseCase } from '@wistally/application';
import { closePeriodRequestSchema } from '@wistally/contracts';
import { z } from 'zod';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

const idSchema = z.string().uuid('Invalid fiscal period id');

@Controller('org/periods')
export class PeriodsController {
  constructor(
    @Inject(ListFiscalPeriodsUseCase) private readonly listUseCase: ListFiscalPeriodsUseCase,
    @Inject(CloseFiscalPeriodUseCase) private readonly closeUseCase: CloseFiscalPeriodUseCase,
  ) {}

  @Get()
  @RequirePermissions('org.period.view')
  async list(@Req() request: AuthedRequest) {
    const user = requireUser(request);
    const periods = await this.listUseCase.execute(user.companyId);
    return { data: periods, meta: { traceId: request.id } };
  }

  @Post(':id/close')
  @RequirePermissions('org.period.close')
  async close(@Param('id') rawId: string, @Body() body: unknown, @Req() request: AuthedRequest) {
    const periodId = idSchema.parse(rawId);
    const input = closePeriodRequestSchema.parse(body);
    const user = requireUser(request);

    const result = await this.closeUseCase.execute({
      ...input,
      periodId,
      companyId: user.companyId,
      actorId: user.id,
      ip: request.ip,
    });
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }
}
