import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import {
  ApproveGoodsReceiptUseCase,
  CancelGoodsReceiptUseCase,
  CreateGoodsReceiptUseCase,
  GetGoodsReceiptUseCase,
  ListGoodsReceiptsUseCase,
  PostGoodsReceiptUseCase,
  ReverseGoodsReceiptUseCase,
  SubmitGoodsReceiptUseCase,
} from '@wistally/application';
import {
  createGoodsReceiptRequestSchema,
  listGoodsReceiptsQuerySchema,
  reverseDocumentRequestSchema,
} from '@wistally/contracts';
import { z } from 'zod';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

const idSchema = z.string().uuid('Invalid goods receipt id');

@Controller('purchasing/receipts')
export class GoodsReceiptsController {
  constructor(
    @Inject(ListGoodsReceiptsUseCase)
    private readonly listUseCase: ListGoodsReceiptsUseCase,
    @Inject(GetGoodsReceiptUseCase)
    private readonly getUseCase: GetGoodsReceiptUseCase,
    @Inject(CreateGoodsReceiptUseCase)
    private readonly createUseCase: CreateGoodsReceiptUseCase,
    @Inject(SubmitGoodsReceiptUseCase)
    private readonly submitUseCase: SubmitGoodsReceiptUseCase,
    @Inject(ApproveGoodsReceiptUseCase)
    private readonly approveUseCase: ApproveGoodsReceiptUseCase,
    @Inject(PostGoodsReceiptUseCase)
    private readonly postUseCase: PostGoodsReceiptUseCase,
    @Inject(ReverseGoodsReceiptUseCase)
    private readonly reverseUseCase: ReverseGoodsReceiptUseCase,
    @Inject(CancelGoodsReceiptUseCase)
    private readonly cancelUseCase: CancelGoodsReceiptUseCase,
  ) {}

  @Get()
  @RequirePermissions('purchasing.receipt.view')
  async list(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const filter = listGoodsReceiptsQuerySchema.parse(query ?? {});
    const receipts = await this.listUseCase.execute(user.companyId, filter);
    return { data: receipts, meta: { traceId: request.id } };
  }

  @Get(':id')
  @RequirePermissions('purchasing.receipt.view')
  async get(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.getUseCase.execute(user.companyId, idSchema.parse(rawId));
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post()
  @RequirePermissions('purchasing.receipt.create')
  async create(@Body() body: unknown, @Req() request: AuthedRequest) {
    const input = createGoodsReceiptRequestSchema.parse(body);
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
  @RequirePermissions('purchasing.receipt.create')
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
  @RequirePermissions('purchasing.receipt.post')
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
  @RequirePermissions('purchasing.receipt.post')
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
  @RequirePermissions('purchasing.receipt.post')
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
  @RequirePermissions('purchasing.receipt.create')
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
