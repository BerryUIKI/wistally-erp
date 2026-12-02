import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import {
  ApproveSalesInvoiceUseCase,
  CancelSalesInvoiceUseCase,
  CreateSalesInvoiceUseCase,
  GetSalesInvoiceUseCase,
  ListSalesInvoicesUseCase,
  PostSalesInvoiceUseCase,
  ReverseSalesInvoiceUseCase,
  SubmitSalesInvoiceUseCase,
} from '@wistally/application';
import {
  createSalesInvoiceRequestSchema,
  listSalesInvoicesQuerySchema,
  reverseDocumentRequestSchema,
} from '@wistally/contracts';
import { z } from 'zod';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

const idSchema = z.string().uuid('Invalid sales invoice id');

@Controller('sales/invoices')
export class SalesInvoicesController {
  constructor(
    @Inject(ListSalesInvoicesUseCase)
    private readonly listUseCase: ListSalesInvoicesUseCase,
    @Inject(GetSalesInvoiceUseCase)
    private readonly getUseCase: GetSalesInvoiceUseCase,
    @Inject(CreateSalesInvoiceUseCase)
    private readonly createUseCase: CreateSalesInvoiceUseCase,
    @Inject(SubmitSalesInvoiceUseCase)
    private readonly submitUseCase: SubmitSalesInvoiceUseCase,
    @Inject(ApproveSalesInvoiceUseCase)
    private readonly approveUseCase: ApproveSalesInvoiceUseCase,
    @Inject(PostSalesInvoiceUseCase)
    private readonly postUseCase: PostSalesInvoiceUseCase,
    @Inject(ReverseSalesInvoiceUseCase)
    private readonly reverseUseCase: ReverseSalesInvoiceUseCase,
    @Inject(CancelSalesInvoiceUseCase)
    private readonly cancelUseCase: CancelSalesInvoiceUseCase,
  ) {}

  @Get()
  @RequirePermissions('sales.invoice.view')
  async list(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const filter = listSalesInvoicesQuerySchema.parse(query ?? {});
    const invoices = await this.listUseCase.execute(user.companyId, filter);
    return { data: invoices, meta: { traceId: request.id } };
  }

  @Get(':id')
  @RequirePermissions('sales.invoice.view')
  async get(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.getUseCase.execute(user.companyId, idSchema.parse(rawId));
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post()
  @RequirePermissions('sales.invoice.create')
  async create(@Body() body: unknown, @Req() request: AuthedRequest) {
    const input = createSalesInvoiceRequestSchema.parse(body);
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
  @RequirePermissions('sales.invoice.create')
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
  @RequirePermissions('sales.invoice.post')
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
  @RequirePermissions('sales.invoice.post')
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
  @RequirePermissions('sales.invoice.post')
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
  @RequirePermissions('sales.invoice.create')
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
