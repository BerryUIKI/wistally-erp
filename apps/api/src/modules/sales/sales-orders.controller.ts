import { Body, Controller, Get, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import {
  ApproveSalesOrderUseCase,
  CancelSalesOrderUseCase,
  CreateSalesOrderUseCase,
  GetSalesOrderUseCase,
  ListSalesOrdersUseCase,
  SubmitSalesOrderUseCase,
  UpdateSalesOrderUseCase,
} from '@wistally/application';
import {
  createSalesOrderRequestSchema,
  listSalesOrdersQuerySchema,
  updateSalesOrderRequestSchema,
} from '@wistally/contracts';
import { z } from 'zod';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

const idSchema = z.string().uuid('Invalid sales order id');

@Controller('sales/orders')
export class SalesOrdersController {
  constructor(
    @Inject(ListSalesOrdersUseCase)
    private readonly listUseCase: ListSalesOrdersUseCase,
    @Inject(GetSalesOrderUseCase)
    private readonly getUseCase: GetSalesOrderUseCase,
    @Inject(CreateSalesOrderUseCase)
    private readonly createUseCase: CreateSalesOrderUseCase,
    @Inject(UpdateSalesOrderUseCase)
    private readonly updateUseCase: UpdateSalesOrderUseCase,
    @Inject(SubmitSalesOrderUseCase)
    private readonly submitUseCase: SubmitSalesOrderUseCase,
    @Inject(ApproveSalesOrderUseCase)
    private readonly approveUseCase: ApproveSalesOrderUseCase,
    @Inject(CancelSalesOrderUseCase)
    private readonly cancelUseCase: CancelSalesOrderUseCase,
  ) {}

  @Get()
  @RequirePermissions('sales.order.view')
  async list(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const filter = listSalesOrdersQuerySchema.parse(query ?? {});
    const orders = await this.listUseCase.execute(user.companyId, filter);
    return { data: orders, meta: { traceId: request.id } };
  }

  @Get(':id')
  @RequirePermissions('sales.order.view')
  async get(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.getUseCase.execute(user.companyId, idSchema.parse(rawId));
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post()
  @RequirePermissions('sales.order.create')
  async create(@Body() body: unknown, @Req() request: AuthedRequest) {
    const input = createSalesOrderRequestSchema.parse(body);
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

  @Put(':id')
  @RequirePermissions('sales.order.create')
  async update(@Param('id') rawId: string, @Body() body: unknown, @Req() request: AuthedRequest) {
    const id = idSchema.parse(rawId);
    const input = updateSalesOrderRequestSchema.parse(body);
    const user = requireUser(request);

    const result = await this.updateUseCase.execute({
      ...input,
      id,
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
  @RequirePermissions('sales.order.create')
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

  /** The response carries `creditWarning` when the order passed a `warn` check. */
  @Post(':id/approve')
  @RequirePermissions('sales.order.approve')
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

  @Post(':id/cancel')
  @RequirePermissions('sales.order.create')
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
