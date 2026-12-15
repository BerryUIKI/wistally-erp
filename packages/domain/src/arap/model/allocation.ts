import type { Result } from '@wistally/kernel';
import { type Money, failWith, ok } from '@wistally/kernel';

export const ALLOCATION_OWNER_TYPES = ['receipt', 'payment'] as const;
export type AllocationOwnerType = (typeof ALLOCATION_OWNER_TYPES)[number];

export interface AllocationProps {
  readonly id: string;
  readonly companyId: string;
  readonly ownerType: AllocationOwnerType;
  readonly ownerId: string;
  readonly openItemId: string;
  readonly amount: Money;
  readonly createdAt: Date;
  readonly createdBy: string;
}

export interface CreateAllocationInput {
  readonly id: string;
  readonly companyId: string;
  readonly ownerType: AllocationOwnerType;
  readonly ownerId: string;
  readonly openItemId: string;
  readonly amount: Money;
  readonly actorId: string;
  readonly now: Date;
}

/**
 * Part of one receipt or payment applied to one open item.
 *
 * Allocation is its own aggregate rather than a line of the cash document
 * (`docs/02 §4.8`): it is created and undone after the money is posted, it
 * never changes the ledger, and un-allocating puts the amount back into the
 * open item's remaining balance (`docs/03 §8`).
 */
export class Allocation {
  private constructor(private readonly props: AllocationProps) {}

  static rehydrate(props: AllocationProps): Allocation {
    return new Allocation(props);
  }

  static create(input: CreateAllocationInput): Result<Allocation> {
    if (input.amount.isZero() || input.amount.isNegative()) {
      return failWith('ARAP.INVALID_AMOUNT', 'An allocation must be positive');
    }
    return ok(
      new Allocation({
        id: input.id,
        companyId: input.companyId,
        ownerType: input.ownerType,
        ownerId: input.ownerId,
        openItemId: input.openItemId,
        amount: input.amount,
        createdAt: input.now,
        createdBy: input.actorId,
      }),
    );
  }

  get snapshot(): Readonly<AllocationProps> {
    return this.props;
  }
}
