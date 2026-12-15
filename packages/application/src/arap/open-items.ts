import type { ListOpenItemsQuery, OpenItemView } from '@wistally/contracts';
import type { OpenItemListRow, OpenItemRepository } from '@wistally/domain';
import type { UnitOfWork } from '@wistally/kernel';

export function toOpenItemView(row: OpenItemListRow): OpenItemView {
  const props = row.item.snapshot;
  return {
    id: props.id,
    type: props.type,
    sourceType: props.sourceType,
    sourceId: props.sourceId,
    sourceNo: props.sourceNo,
    partyId: props.partyId,
    partyCode: row.partyCode,
    partyName: row.partyName,
    docDate: props.docDate,
    dueDate: props.dueDate,
    currency: props.currency,
    totalAmount: props.totalAmount.toStorageString(),
    settledAmount: props.settledAmount.toStorageString(),
    remainingAmount: props.remainingAmount.toStorageString(),
    status: props.status,
  };
}

export class ListOpenItemsUseCase {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly openItems: OpenItemRepository,
  ) {}

  async execute(companyId: string, query: ListOpenItemsQuery): Promise<OpenItemView[]> {
    const rows = await this.uow.transaction((tx) =>
      this.openItems.list(tx, companyId, {
        type: query.type,
        partyId: query.partyId,
        status: query.status,
        unsettledOnly: query.unsettled,
        limit: query.limit,
      }),
    );
    return rows.map(toOpenItemView);
  }
}
