import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import {
  ApproveDeliveryUseCase,
  CancelDeliveryUseCase,
  CreateDeliveryUseCase,
  GetDeliveryUseCase,
  ListDeliveriesUseCase,
  PostDeliveryUseCase,
  ReverseDeliveryUseCase,
  SubmitDeliveryUseCase,
} from '@wistally/application';
import {
  createDeliveryRequestSchema,
  listDeliveriesQuerySchema,
  reverseDocumentRequestSchema,
} from '@wistally/contracts';
import { z } from 'zod';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

const idSchema = z.string().uuid('Invalid delivery id');

@Controller('sales/deliveries')
export class DeliveriesController {
  constructor(
    @Inject(ListDeliveriesUseCase)
    private readonly listUseCase: ListDeliveriesUseCase,
    @Inject(GetDeliveryUseCase)
    private readonly getUseCase: GetDeliveryUseCase,
    @Inject(CreateDeliveryUseCase)
    private readonly createUseCase: CreateDeliveryUseCase,
    @Inject(SubmitDeliveryUseCase)
    private readonly submitUseCase: SubmitDeliveryUseCase,
    @Inject(ApproveDeliveryUseCase)
    private readonly approveUseCase: ApproveDeliveryUseCase,
    @Inject(PostDeliveryUseCase)
    private readonly postUseCase: PostDeliveryUseCase,
    @Inject(ReverseDeliveryUseCase)
    private readonly reverseUseCase: ReverseDeliveryUseCase,
    @Inject(CancelDeliveryUseCase)
    private readonly cancelUseCase: CancelDeliveryUseCase,
  ) {}

  @Get()
  @RequirePermissions('sales.delivery.view')
  async list(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const filter = listDeliveriesQuerySchema.parse(query ?? {});
    const deliveries = await this.listUseCase.execute(user.companyId, filter);
    return { data: deliveries, meta: { traceId: request.id } };
  }

  @Get(':id')
  @RequirePermissions('sales.delivery.view')
  async get(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.getUseCase.execute(user.companyId, idSchema.parse(rawId));
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post()
  @RequirePermissions('sales.delivery.create')
  async create(@Body() body: unknown, @Req() request: AuthedRequest) {
    const input = createDeliveryRequestSchema.parse(body);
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
  @RequirePermissions('sales.delivery.create')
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
  @RequirePermissions('sales.delivery.post')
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
  @RequirePermissions('sales.delivery.post')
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

  @Post(':id/reverse')
  @RequirePermissions('sales.delivery.post')
  async reverse(@Param('id') rawId: string, @Body() body: unknown, @Req() request: AuthedRequest) {
    const input = reverseDocumentRequestSchema.parse(body ?? {});
    const user = requireUser(request);
    const result = await this.reverseUseCase.execute({
      companyId: user.companyId,
      id: idSchema.parse(rawId),
      actorId: user.id,
      ip: request.ip,
      reason: input.reason,
      date: input.date,
    });
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post(':id/cancel')
  @RequirePermissions('sales.delivery.create')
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
