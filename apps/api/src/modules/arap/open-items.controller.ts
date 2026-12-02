import { Controller, Get, Inject, Query, Req } from '@nestjs/common';
import { ListOpenItemsUseCase } from '@wistally/application';
import { listOpenItemsQuerySchema } from '@wistally/contracts';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

@Controller('arap/open-items')
export class OpenItemsController {
  constructor(
    @Inject(ListOpenItemsUseCase)
    private readonly listUseCase: ListOpenItemsUseCase,
  ) {}

  @Get()
  @RequirePermissions('accounting.journal.view')
  async list(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const filter = listOpenItemsQuerySchema.parse(query ?? {});
    const items = await this.listUseCase.execute(user.companyId, filter);
    return { data: items, meta: { traceId: request.id } };
  }
}
