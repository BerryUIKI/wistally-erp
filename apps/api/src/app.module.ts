import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';

import { AccessGuard } from './common/guards/access.guard.js';
import { CsrfGuard } from './common/guards/csrf.guard.js';
import { InfrastructureModule } from './infrastructure/infrastructure.module.js';
import { AccountsController } from './modules/accounting/accounts.controller.js';
import { JournalEntriesController } from './modules/accounting/journals.controller.js';
import { AccountMappingsController } from './modules/accounting/mappings.controller.js';
import { ReconciliationController } from './modules/accounting/reconciliation.controller.js';
import { ReportsController } from './modules/accounting/reports.controller.js';
import { AgingController } from './modules/arap/aging.controller.js';
import { OpenItemsController } from './modules/arap/open-items.controller.js';
import { PaymentsController } from './modules/arap/payments.controller.js';
import { ReceiptsController } from './modules/arap/receipts.controller.js';
import { AuthController } from './modules/auth/auth.controller.js';
import { CategoriesController } from './modules/catalog/categories.controller.js';
import { ItemsController } from './modules/catalog/items.controller.js';
import { UomsController } from './modules/catalog/uoms.controller.js';
import { HealthController } from './modules/health/health.controller.js';
import { InventoryController } from './modules/inventory/inventory.controller.js';
import { StockDocumentsController } from './modules/inventory/stock-documents.controller.js';
import { PeriodsController } from './modules/org/periods.controller.js';
import { WarehousesController } from './modules/org/warehouses.controller.js';
import { PartiesController } from './modules/party/parties.controller.js';
import { GoodsReceiptsController } from './modules/purchasing/goods-receipts.controller.js';
import { PurchaseInvoicesController } from './modules/purchasing/purchase-invoices.controller.js';
import { PurchaseOrdersController } from './modules/purchasing/purchase-orders.controller.js';
import { PurchaseReturnsController } from './modules/purchasing/purchase-returns.controller.js';
import { DeliveriesController } from './modules/sales/deliveries.controller.js';
import { SalesInvoicesController } from './modules/sales/sales-invoices.controller.js';
import { SalesOrdersController } from './modules/sales/sales-orders.controller.js';
import { SalesReturnsController } from './modules/sales/sales-returns.controller.js';

@Module({
  imports: [InfrastructureModule],
  controllers: [
    HealthController,
    AuthController,
    AccountsController,
    JournalEntriesController,
    AccountMappingsController,
    ReportsController,
    ReconciliationController,
    WarehousesController,
    PeriodsController,
    PartiesController,
    CategoriesController,
    UomsController,
    ItemsController,
    InventoryController,
    StockDocumentsController,
    PurchaseOrdersController,
    GoodsReceiptsController,
    PurchaseInvoicesController,
    PurchaseReturnsController,
    SalesOrdersController,
    DeliveriesController,
    SalesInvoicesController,
    SalesReturnsController,
    OpenItemsController,
    AgingController,
    ReceiptsController,
    PaymentsController,
  ],
  providers: [
    { provide: APP_GUARD, useClass: CsrfGuard },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
})
export class AppModule {}
