import { Body, Controller, Delete, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import {
  AllocateUseCase,
  ApprovePaymentUseCase,
  CancelPaymentUseCase,
  CreatePaymentUseCase,
  GetPaymentUseCase,
  ListPaymentsUseCase,
  PostPaymentUseCase,
  ReversePaymentUseCase,
  SubmitPaymentUseCase,
  SuggestAllocationsUseCase,
  UnallocateUseCase,
} from '@wistally/application';
import {
  createAllocationsRequestSchema,
  createPaymentRequestSchema,
  listPaymentsQuerySchema,
  reverseDocumentRequestSchema,
} from '@wistally/contracts';
import { z } from 'zod';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

const idSchema = z.string().uuid('Invalid payment id');
const allocationIdSchema = z.string().uuid('Invalid allocation id');

@Controller('arap/payments')
export class PaymentsController {
  constructor(
    @Inject(ListPaymentsUseCase)
    private readonly listUseCase: ListPaymentsUseCase,
    @Inject(GetPaymentUseCase)
    private readonly getUseCase: GetPaymentUseCase,
    @Inject(CreatePaymentUseCase)
    private readonly createUseCase: CreatePaymentUseCase,
    @Inject(SubmitPaymentUseCase)
    private readonly submitUseCase: SubmitPaymentUseCase,
    @Inject(ApprovePaymentUseCase)
    private readonly approveUseCase: ApprovePaymentUseCase,
    @Inject(PostPaymentUseCase)
    private readonly postUseCase: PostPaymentUseCase,
    @Inject(CancelPaymentUseCase)
    private readonly cancelUseCase: CancelPaymentUseCase,
    @Inject(ReversePaymentUseCase)
    private readonly reverseUseCase: ReversePaymentUseCase,
    @Inject(AllocateUseCase)
    private readonly allocateUseCase: AllocateUseCase,
    @Inject(UnallocateUseCase)
    private readonly unallocateUseCase: UnallocateUseCase,
    @Inject(SuggestAllocationsUseCase)
    private readonly suggestUseCase: SuggestAllocationsUseCase,
  ) {}

  @Get()
  @RequirePermissions('arap.payment.view')
  async list(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const filter = listPaymentsQuerySchema.parse(query ?? {});
    const payments = await this.listUseCase.execute(user.companyId, filter);
    return { data: payments, meta: { traceId: request.id } };
  }

  @Get(':id')
  @RequirePermissions('arap.payment.view')
  async get(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.getUseCase.execute(user.companyId, idSchema.parse(rawId));
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post()
  @RequirePermissions('arap.payment.create')
  async create(@Body() body: unknown, @Req() request: AuthedRequest) {
    const input = createPaymentRequestSchema.parse(body);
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
  @RequirePermissions('arap.payment.create')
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
  @RequirePermissions('arap.payment.post')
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
  @RequirePermissions('arap.payment.post')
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
  @RequirePermissions('arap.payment.create')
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

  @Post(':id/reverse')
  @RequirePermissions('arap.payment.post')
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

  @Get(':id/allocation-suggestions')
  @RequirePermissions('arap.payment.view')
  async suggest(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.suggestUseCase.execute({
      companyId: user.companyId,
      kind: 'payment',
      id: idSchema.parse(rawId),
    });
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post(':id/allocations')
  @RequirePermissions('arap.payment.post')
  async allocate(@Param('id') rawId: string, @Body() body: unknown, @Req() request: AuthedRequest) {
    const input = createAllocationsRequestSchema.parse(body);
    const user = requireUser(request);
    const id = idSchema.parse(rawId);
    const result = await this.allocateUseCase.execute({
      companyId: user.companyId,
      kind: 'payment',
      id,
      actorId: user.id,
      ip: request.ip,
      allocations: input.allocations,
    });
    if (!result.ok) {
      throw result.error;
    }
    const reloaded = await this.getUseCase.execute(user.companyId, id);
    if (!reloaded.ok) {
      throw reloaded.error;
    }
    return { data: reloaded.value, meta: { traceId: request.id } };
  }

  @Delete(':id/allocations/:allocationId')
  @RequirePermissions('arap.payment.post')
  async unallocate(
    @Param('id') rawId: string,
    @Param('allocationId') rawAllocationId: string,
    @Req() request: AuthedRequest,
  ) {
    const user = requireUser(request);
    const id = idSchema.parse(rawId);
    const result = await this.unallocateUseCase.execute({
      companyId: user.companyId,
      kind: 'payment',
      id,
      allocationId: allocationIdSchema.parse(rawAllocationId),
      actorId: user.id,
      ip: request.ip,
    });
    if (!result.ok) {
      throw result.error;
    }
    const reloaded = await this.getUseCase.execute(user.companyId, id);
    if (!reloaded.ok) {
      throw reloaded.error;
    }
    return { data: reloaded.value, meta: { traceId: request.id } };
  }
}
