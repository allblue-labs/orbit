import {
  NOTICE_DAY_MS,
  stripeReceiptLink,
  trialReminderDays,
} from './billing-account-notices';
import { transactionalEmail } from './transactional-templates';

describe('account email notices', () => {
  const at = new Date('2026-12-02T12:00:00Z');
  it.each([
    [6, null],
    [5, 5],
    [4, null],
    [2, null],
    [1, 1],
    [0, null],
    [-1, null],
  ])('selects the reminder for %s days remaining', (days, expected) => {
    expect(
      trialReminderDays(new Date(at.getTime() + days * NOTICE_DAY_MS), at),
    ).toBe(expected);
  });
  it('retains only trusted hosted receipt links and provides the payment caveat', () => {
    const link = 'https://invoice.stripe.com/i/acct_example/fixture';
    expect(stripeReceiptLink(link)).toBe(link);
    expect(
      stripeReceiptLink('https://invoice.stripe.com.example.org/i/example'),
    ).toBeUndefined();
    expect(
      stripeReceiptLink('https://user@invoice.stripe.com/i/example'),
    ).toBeUndefined();
    const received = transactionalEmail('PAYMENT_RECEIVED', {
      link,
      amount: 'R$ 99,00',
      receiptAvailable: true,
    });
    expect(received.text).toContain('R$ 99,00');
    expect(received.text).toContain('Ver recibo no Stripe');
    expect(transactionalEmail('PAYMENT_OVERDUE', { link }).text).toContain(
      'Se você já realizou o pagamento, desconsidere esta mensagem.',
    );
  });
});
