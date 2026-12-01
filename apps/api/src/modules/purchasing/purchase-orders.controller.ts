import { Body, Controller, Get, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import {
  ApprovePurchaseOrderUseCase,
  CancelPurchaseOrderUseCase,
  CreatePurchaseOrderUseCase,
  GetPurchaseOrderUseCase,
  ListPurchaseOrdersUseCase,
  SubmitPurchaseOrderUseCase,
  UpdatePurchaseOrderUseCase,
} from '@wistally/application';
import {
  createPurchaseOrderRequestSchema,
  listPurchaseOrdersQuerySchema,
  updatePurchaseOrderRequestSchema,
} from '@wistally/contracts';
import { z } from 'zod';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

const idSchema = z.string().uuid('Invalid purchase order id');

@Controller('purchasing/orders')
export class PurchaseOrdersController {
  constructor(
    @Inject(ListPurchaseOrdersUseCase)
    private readonly listUseCase: ListPurchaseOrdersUseCase,
    @Inject(GetPurchaseOrderUseCase)
    private readonly getUseCase: GetPurchaseOrderUseCase,
    @Inject(CreatePurchaseOrderUseCase)
    private readonly createUseCase: CreatePurchaseOrderUseCase,
    @Inject(UpdatePurchaseOrderUseCase)
    private readonly updateUseCase: UpdatePurchaseOrderUseCase,
    @Inject(SubmitPurchaseOrderUseCase)
    private readonly submitUseCase: SubmitPurchaseOrderUseCase,
    @Inject(ApprovePurchaseOrderUseCase)
    private readonly approveUseCase: ApprovePurchaseOrderUseCase,
    @Inject(CancelPurchaseOrderUseCase)
    private readonly cancelUseCase: CancelPurchaseOrderUseCase,
  ) {}

  @Get()
  @RequirePermissions('purchasing.order.view')
  async list(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const filter = listPurchaseOrdersQuerySchema.parse(query ?? {});
    const orders = await this.listUseCase.execute(user.companyId, filter);
    return { data: orders, meta: { traceId: request.id } };
  }

  @Get(':id')
  @RequirePermissions('purchasing.order.view')
  async get(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.getUseCase.execute(user.companyId, idSchema.parse(rawId));
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post()
  @RequirePermissions('purchasing.order.create')
  async create(@Body() body: unknown, @Req() request: AuthedRequest) {
    const input = createPurchaseOrderRequestSchema.parse(body);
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
  @RequirePermissions('purchasing.order.create')
  async update(@Param('id') rawId: string, @Body() body: unknown, @Req() request: AuthedRequest) {
    const id = idSchema.parse(rawId);
    const input = updatePurchaseOrderRequestSchema.parse(body);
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
  @RequirePermissions('purchasing.order.create')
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
  @RequirePermissions('purchasing.order.approve')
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
  @RequirePermissions('purchasing.order.create')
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
