import { Body, Controller, Get, Inject, Param, Post, Query, Req } from '@nestjs/common';
import {
  ApprovePurchaseReturnUseCase,
  CancelPurchaseReturnUseCase,
  CreatePurchaseReturnUseCase,
  GetPurchaseReturnUseCase,
  ListPurchaseReturnsUseCase,
  PostPurchaseReturnUseCase,
  SubmitPurchaseReturnUseCase,
} from '@wistally/application';
import {
  createPurchaseReturnRequestSchema,
  listPurchaseReturnsQuerySchema,
} from '@wistally/contracts';
import { z } from 'zod';

import { RequirePermissions } from '../../common/decorators.js';
import type { AuthedRequest } from '../../common/request.js';
import { requireUser } from '../../common/require-user.js';

const idSchema = z.string().uuid('Invalid purchase return id');

@Controller('purchasing/returns')
export class PurchaseReturnsController {
  constructor(
    @Inject(ListPurchaseReturnsUseCase)
    private readonly listUseCase: ListPurchaseReturnsUseCase,
    @Inject(GetPurchaseReturnUseCase)
    private readonly getUseCase: GetPurchaseReturnUseCase,
    @Inject(CreatePurchaseReturnUseCase)
    private readonly createUseCase: CreatePurchaseReturnUseCase,
    @Inject(SubmitPurchaseReturnUseCase)
    private readonly submitUseCase: SubmitPurchaseReturnUseCase,
    @Inject(ApprovePurchaseReturnUseCase)
    private readonly approveUseCase: ApprovePurchaseReturnUseCase,
    @Inject(PostPurchaseReturnUseCase)
    private readonly postUseCase: PostPurchaseReturnUseCase,
    @Inject(CancelPurchaseReturnUseCase)
    private readonly cancelUseCase: CancelPurchaseReturnUseCase,
  ) {}

  @Get()
  @RequirePermissions('purchasing.return.view')
  async list(@Query() query: unknown, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const filter = listPurchaseReturnsQuerySchema.parse(query ?? {});
    const returns = await this.listUseCase.execute(user.companyId, filter);
    return { data: returns, meta: { traceId: request.id } };
  }

  @Get(':id')
  @RequirePermissions('purchasing.return.view')
  async get(@Param('id') rawId: string, @Req() request: AuthedRequest) {
    const user = requireUser(request);
    const result = await this.getUseCase.execute(user.companyId, idSchema.parse(rawId));
    if (!result.ok) {
      throw result.error;
    }
    return { data: result.value, meta: { traceId: request.id } };
  }

  @Post()
  @RequirePermissions('purchasing.return.create')
  async create(@Body() body: unknown, @Req() request: AuthedRequest) {
    const input = createPurchaseReturnRequestSchema.parse(body);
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
  @RequirePermissions('purchasing.return.create')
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
  @RequirePermissions('purchasing.return.post')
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
  @RequirePermissions('purchasing.return.post')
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
  @RequirePermissions('purchasing.return.create')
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
