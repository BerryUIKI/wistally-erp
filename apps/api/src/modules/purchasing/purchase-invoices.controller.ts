import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import {
  ApprovePurchaseInvoiceUseCase,
  CancelPurchaseInvoiceUseCase,
  CreatePurchaseInvoiceUseCase,
  GetPurchaseInvoiceUseCase,
  ListPurchaseInvoicesUseCase,
  PostPurchaseInvoiceUseCase,
  ReversePurchaseInvoiceUseCase,
  SubmitPurchaseInvoiceUseCase,
} from '@wistally/application';
import {
  createPurchaseInvoiceRequestSchema,
  listPurchaseInvoicesQuerySchema,
  reverseDocumentRequestSchema,
} from '@wistally/contracts';
import { z } from 'zod';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

const idSchema = z.string().uuid('Invalid purchase invoice id');

@Controller('purchasing/invoices')
export class PurchaseInvoicesController {
  constructor(
    @Inject(ListPurchaseInvoicesUseCase)
    private readonly listUseCase: ListPurchaseInvoicesUseCase,
    @Inject(GetPurchaseInvoiceUseCase)
    private readonly getUseCase: GetPurchaseInvoiceUseCase,
    @Inject(CreatePurchaseInvoiceUseCase)
    private readonly createUseCase: CreatePurchaseInvoiceUseCase,
    @Inject(SubmitPurchaseInvoiceUseCase)
    private readonly submitUseCase: SubmitPurchaseInvoiceUseCase,
    @Inject(ApprovePurchaseInvoiceUseCase)
    private readonly approveUseCase: ApprovePurchaseInvoiceUseCase,
    @Inject(PostPurchaseInvoiceUseCase)
    private readonly postUseCase: PostPurchaseInvoiceUseCase,
    @Inject(ReversePurchaseInvoiceUseCase)
    private readonly reverseUseCase: ReversePurchaseInvoiceUseCase,
    @Inject(CancelPurchaseInvoiceUseCase)
    private readonly cancelUseCase: CancelPurchaseInvoiceUseCase,
  ) {}

  @Get()
  @RequirePermissions('purchasing.invoice.view')
  async list(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const filter = listPurchaseInvoicesQuerySchema.parse(query ?? {});
    const invoices = await this.listUseCase.execute(user.companyId, filter);
    return { data: invoices, meta: { traceId: request.id } };
  }

  @Get(':id')
  @RequirePermissions('purchasing.invoice.view')
  async get(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.getUseCase.execute(user.companyId, idSchema.parse(rawId));
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post()
  @RequirePermissions('purchasing.invoice.create')
  async create(@Body() body: unknown, @Req() request: AuthedRequest) {
    const input = createPurchaseInvoiceRequestSchema.parse(body);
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
  @RequirePermissions('purchasing.invoice.create')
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
  @RequirePermissions('purchasing.invoice.post')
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
  @RequirePermissions('purchasing.invoice.post')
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
  @RequirePermissions('purchasing.invoice.post')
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
  @RequirePermissions('purchasing.invoice.create')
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
