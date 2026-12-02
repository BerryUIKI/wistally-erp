import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import {
  ApproveSalesReturnUseCase,
  CancelSalesReturnUseCase,
  CreateSalesReturnUseCase,
  GetSalesReturnUseCase,
  ListSalesReturnsUseCase,
  PostSalesReturnUseCase,
  SubmitSalesReturnUseCase,
} from '@wistally/application';
import { createSalesReturnRequestSchema, listSalesReturnsQuerySchema } from '@wistally/contracts';
import { z } from 'zod';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

const idSchema = z.string().uuid('Invalid sales return id');

@Controller('sales/returns')
export class SalesReturnsController {
  constructor(
    @Inject(ListSalesReturnsUseCase)
    private readonly listUseCase: ListSalesReturnsUseCase,
    @Inject(GetSalesReturnUseCase)
    private readonly getUseCase: GetSalesReturnUseCase,
    @Inject(CreateSalesReturnUseCase)
    private readonly createUseCase: CreateSalesReturnUseCase,
    @Inject(SubmitSalesReturnUseCase)
    private readonly submitUseCase: SubmitSalesReturnUseCase,
    @Inject(ApproveSalesReturnUseCase)
    private readonly approveUseCase: ApproveSalesReturnUseCase,
    @Inject(PostSalesReturnUseCase)
    private readonly postUseCase: PostSalesReturnUseCase,
    @Inject(CancelSalesReturnUseCase)
    private readonly cancelUseCase: CancelSalesReturnUseCase,
  ) {}

  @Get()
  @RequirePermissions('sales.return.view')
  async list(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const filter = listSalesReturnsQuerySchema.parse(query ?? {});
    const returns = await this.listUseCase.execute(user.companyId, filter);
    return { data: returns, meta: { traceId: request.id } };
  }

  @Get(':id')
  @RequirePermissions('sales.return.view')
  async get(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.getUseCase.execute(user.companyId, idSchema.parse(rawId));
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post()
  @RequirePermissions('sales.return.create')
  async create(@Body() body: unknown, @Req() request: AuthedRequest) {
    const input = createSalesReturnRequestSchema.parse(body);
    const user = requireUser(request);

    const result = await this.createUseCase.execute({
      ...input,
      companyId: user.companyId,
      actorId: user.id,
      ip: request.ip,
    });
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post(':id/submit')
  @RequirePermissions('sales.return.create')
  async submit(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.submitUseCase.execute(
      user.companyId,
      idSchema.parse(rawId),
      user.id,
      request.ip,
    );
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post(':id/approve')
  @RequirePermissions('sales.return.post')
  async approve(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.approveUseCase.execute(
      user.companyId,
      idSchema.parse(rawId),
      user.id,
      request.ip,
    );
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post(':id/post')
  @RequirePermissions('sales.return.post')
  async post(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.postUseCase.execute({
      companyId: user.companyId,
      id: idSchema.parse(rawId),
      actorId: user.id,
      ip: request.ip,
    });
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post(':id/cancel')
  @RequirePermissions('sales.return.create')
  async cancel(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.cancelUseCase.execute(
      user.companyId,
      idSchema.parse(rawId),
      user.id,
      request.ip,
    );
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }
}
