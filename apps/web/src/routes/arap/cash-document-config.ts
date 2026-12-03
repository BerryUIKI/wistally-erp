import type { PaymentView, ReceiptView } from '@wistally/contracts';

export type CashDirection = 'receipt' | 'payment';

export interface CashDirectionConfig {
  readonly path: string;
  readonly noun: string;
  readonly nounPlural: string;
  readonly role: 'customer' | 'supplier';
  readonly partyKey: 'customerPartyId' | 'supplierPartyId';
  readonly partyLabel: string;
  readonly dateKey: 'receiptDate' | 'paymentDate';
  readonly viewPermission: string;
  readonly createPermission: string;
  readonly postPermission: string;
}

export const CASH_DIRECTIONS: Readonly<Record<CashDirection, CashDirectionConfig>> = {
  receipt: {
    path: '/arap/receipts',
    noun: 'receipt',
    nounPlural: 'receipts',
    role: 'customer',
    partyKey: 'customerPartyId',
    partyLabel: 'Customer',
    dateKey: 'receiptDate',
    viewPermission: 'arap.receipt.view',
    createPermission: 'arap.receipt.create',
    postPermission: 'arap.receipt.post',
  },
  payment: {
    path: '/arap/payments',
    noun: 'payment',
    nounPlural: 'payments',
    role: 'supplier',
    partyKey: 'supplierPartyId',
    partyLabel: 'Supplier',
    dateKey: 'paymentDate',
    viewPermission: 'arap.payment.view',
    createPermission: 'arap.payment.create',
    postPermission: 'arap.payment.post',
  },
};

export type CashDocumentView = ReceiptView | PaymentView;

/** The shape both cash documents share, so one table can render either. */
export interface CashDocumentRow {
  readonly id: string;
  readonly docNo: string;
  readonly partyId: string;
  readonly partyCode: string;
  readonly partyName: string;
  readonly date: string;
  readonly method: 'bank' | 'cash';
  readonly amount: string;
  readonly allocatedAmount: string;
  readonly unallocatedAmount: string;
  readonly status: CashDocumentView['status'];
  readonly reversalOfDocNo: string | null;
}

export function toCashRow(view: CashDocumentView): CashDocumentRow {
  const receipt = 'customerName' in view;
  return {
    id: view.id,
    docNo: view.docNo,
    partyId: receipt ? view.customerPartyId : view.supplierPartyId,
    partyCode: receipt ? view.customerCode : view.supplierCode,
    partyName: receipt ? view.customerName : view.supplierName,
    date: receipt ? view.receiptDate : view.paymentDate,
    method: view.method,
    amount: view.amount,
    allocatedAmount: view.allocatedAmount,
    unallocatedAmount: view.unallocatedAmount,
    status: view.status,
    reversalOfDocNo: view.reversalOfDocNo,
  };
}
