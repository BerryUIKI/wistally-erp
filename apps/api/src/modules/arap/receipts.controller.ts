import { Body, Controller, Delete, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import {
  AllocateUseCase,
  ApproveReceiptUseCase,
  CancelReceiptUseCase,
  CreateReceiptUseCase,
  GetReceiptUseCase,
  ListReceiptsUseCase,
  PostReceiptUseCase,
  ReverseReceiptUseCase,
  SubmitReceiptUseCase,
  SuggestAllocationsUseCase,
  UnallocateUseCase,
} from '@wistally/application';
import {
  createAllocationsRequestSchema,
  createReceiptRequestSchema,
  listReceiptsQuerySchema,
  reverseDocumentRequestSchema,
} from '@wistally/contracts';
import { z } from 'zod';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

const idSchema = z.string().uuid('Invalid receipt id');
const allocationIdSchema = z.string().uuid('Invalid allocation id');

@Controller('arap/receipts')
export class ReceiptsController {
  constructor(
    @Inject(ListReceiptsUseCase)
    private readonly listUseCase: ListReceiptsUseCase,
    @Inject(GetReceiptUseCase)
    private readonly getUseCase: GetReceiptUseCase,
    @Inject(CreateReceiptUseCase)
    private readonly createUseCase: CreateReceiptUseCase,
    @Inject(SubmitReceiptUseCase)
    private readonly submitUseCase: SubmitReceiptUseCase,
    @Inject(ApproveReceiptUseCase)
    private readonly approveUseCase: ApproveReceiptUseCase,
    @Inject(PostReceiptUseCase)
    private readonly postUseCase: PostReceiptUseCase,
    @Inject(CancelReceiptUseCase)
    private readonly cancelUseCase: CancelReceiptUseCase,
    @Inject(ReverseReceiptUseCase)
    private readonly reverseUseCase: ReverseReceiptUseCase,
    @Inject(AllocateUseCase)
    private readonly allocateUseCase: AllocateUseCase,
    @Inject(UnallocateUseCase)
    private readonly unallocateUseCase: UnallocateUseCase,
    @Inject(SuggestAllocationsUseCase)
    private readonly suggestUseCase: SuggestAllocationsUseCase,
  ) {}

  @Get()
  @RequirePermissions('arap.receipt.view')
  async list(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const filter = listReceiptsQuerySchema.parse(query ?? {});
    const receipts = await this.listUseCase.execute(user.companyId, filter);
    return { data: receipts, meta: { traceId: request.id } };
  }

  @Get(':id')
  @RequirePermissions('arap.receipt.view')
  async get(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.getUseCase.execute(user.companyId, idSchema.parse(rawId));
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post()
  @RequirePermissions('arap.receipt.create')
  async create(@Body() body: unknown, @Req() request: AuthedRequest) {
    const input = createReceiptRequestSchema.parse(body);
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
  @RequirePermissions('arap.receipt.create')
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
  @RequirePermissions('arap.receipt.post')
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
  @RequirePermissions('arap.receipt.post')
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
  @RequirePermissions('arap.receipt.create')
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
  @RequirePermissions('arap.receipt.post')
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
  @RequirePermissions('arap.receipt.view')
  async suggest(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.suggestUseCase.execute({
      companyId: user.companyId,
      kind: 'receipt',
      id: idSchema.parse(rawId),
    });
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post(':id/allocations')
  @RequirePermissions('arap.receipt.post')
  async allocate(@Param('id') rawId: string, @Body() body: unknown, @Req() request: AuthedRequest) {
    const input = createAllocationsRequestSchema.parse(body);
    const user = requireUser(request);
    const id = idSchema.parse(rawId);
    const result = await this.allocateUseCase.execute({
      companyId: user.companyId,
      kind: 'receipt',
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
  @RequirePermissions('arap.receipt.post')
  async unallocate(
    @Param('id') rawId: string,
    @Param('allocationId') rawAllocationId: string,
    @Req() request: AuthedRequest,
  ) {
    const user = requireUser(request);
    const id = idSchema.parse(rawId);
    const result = await this.unallocateUseCase.execute({
      companyId: user.companyId,
      kind: 'receipt',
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
