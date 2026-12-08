import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { GetAgingUseCase } from '@wistally/application';
import { agingQuerySchema } from '@wistally/contracts';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

@Controller('arap')
export class AgingController {
  constructor(@Inject(GetAgingUseCase) private readonly aging: GetAgingUseCase) {}

  @Get('aging')
  @RequirePermissions('arap.openitem.view')
  async get(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const input = agingQuerySchema.parse(query ?? {});
    const result = await this.aging.execute(user.companyId, input);
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }
}
