import { audit, decimal, format, id, ok, requireThat, rows, transaction } from '../phase2/core.js';

const cooldownHours = 72;

export function createAccountingRemindersService({ db }) {
  return {
    send: (actor, input) => transaction(db, actor, ['accounting'], async (c, a) => {
      requireThat(input && typeof input === 'object' && !Array.isArray(input) &&
        Object.keys(input).length === 1 && Array.isArray(input.invoiceIds) &&
        input.invoiceIds.length > 0 && input.invoiceIds.length <= 100 &&
        input.invoiceIds.every(id) && new Set(input.invoiceIds).size === input.invoiceIds.length);
      const sent = [], skipped = [];
      const ids = [...input.invoiceIds].sort((left, right) => BigInt(left) < BigInt(right) ? -1 : BigInt(left) > BigInt(right) ? 1 : 0);
      for (const invoiceId of ids) {
        const invoice = await c.execute(`SELECT CAST(v.invoice_id AS CHAR) id,
          CONCAT('INV-',LPAD(CAST(v.invoice_id AS CHAR),GREATEST(3,CHAR_LENGTH(CAST(v.invoice_id AS CHAR))),'0')) reference,
          CAST(i.client_id AS CHAR) clientId,c.company_name client,c.status companyStatus,v.total_amount amount,v.status,
          CAST(v.due_date AS CHAR) dueOn,CAST(v.delivered_date AS CHAR) paymentCycleStartedAt,v.payment_terms paymentTermCode,
          q.downpayment_amount requiredDownpayment,
          COALESCE((SELECT SUM(t.amount) FROM payment_transaction t WHERE t.invoice_id=v.invoice_id AND t.approval_status='approved'),0) verifiedAmount,
          COALESCE((SELECT SUM(t.amount) FROM payment_transaction t WHERE t.invoice_id=v.invoice_id AND t.transaction_type='DOWNPAYMENT' AND t.approval_status='approved'),0) verifiedDownpaymentAmount,
          EXISTS(SELECT 1 FROM proof_of_payment pp WHERE pp.invoice_id=v.invoice_id AND pp.review_status='pending') hasPendingProof
          FROM sales_invoice v JOIN purchase_order p ON p.po_id=v.po_id JOIN quotation q ON q.quotation_id=p.quotation_id
          JOIN inquiry i ON i.inquiry_id=q.inquiry_id JOIN client c ON c.client_id=i.client_id
          WHERE v.invoice_id=? FOR UPDATE`, [invoiceId]).then(result => result[0][0]);
        if (!invoice || !['issued', 'partially_paid'].includes(invoice.status)) {
          skipped.push({ invoiceId, reason: 'INVOICE_NOT_ELIGIBLE' }); continue;
        }
        if (invoice.companyStatus !== 'active') {
          skipped.push({ invoiceId, reason: 'CLIENT_COMPANY_INACTIVE' }); continue;
        }
        if (Number(invoice.hasPendingProof)) {
          skipped.push({ invoiceId, reason: 'PAYMENT_AWAITING_VERIFICATION' }); continue;
        }
        const total = decimal(invoice.amount, 2), verified = decimal(invoice.verifiedAmount, 2);
        const outstanding = total > verified ? total - verified : 0n;
        if (outstanding === 0n) {
          skipped.push({ invoiceId, reason: 'NO_OUTSTANDING_BALANCE' }); continue;
        }
        const cycleStarted = Boolean(invoice.paymentCycleStartedAt);
        let obligation, amount;
        if (!cycleStarted) {
          const required = decimal(invoice.requiredDownpayment, 2);
          const downpaymentPaid = decimal(invoice.verifiedDownpaymentAmount, 2);
          amount = required > downpaymentPaid ? required - downpaymentPaid : 0n;
          if (amount === 0n) {
            skipped.push({ invoiceId, reason: 'PAYMENT_CYCLE_NOT_STARTED' }); continue;
          }
          obligation = 'required downpayment';
        } else {
          if (!['NET15', 'NET30'].includes(invoice.paymentTermCode) || !invoice.dueOn) {
            skipped.push({ invoiceId, reason: 'PAYMENT_CYCLE_DATA_UNAVAILABLE' }); continue;
          }
          amount = outstanding;
          obligation = 'invoice balance';
        }
        const [recipients] = await c.execute(`SELECT CAST(cu.client_user_id AS CHAR) id
          FROM client_user cu JOIN user_account u ON u.user_id=cu.client_user_id JOIN client activeClient ON activeClient.client_id=cu.client_id
          WHERE cu.client_id=? AND activeClient.status='active' AND u.status='active' ORDER BY cu.client_user_id`, [invoice.clientId]);
        if (!recipients.length) {
          skipped.push({ invoiceId, reason: 'NO_ACTIVE_CLIENT_RECIPIENT' }); continue;
        }
        const title = `Payment reminder: ${invoice.reference}`;
        const recipientIds = recipients.map(recipient => recipient.id);
        const [recent] = await c.execute(`SELECT CAST(notification_id AS CHAR) id FROM notification
          WHERE user_id IN (${recipientIds.map(() => '?').join(',')}) AND notification_type IN ('payment','payments')
            AND title=? AND created_at >= UTC_TIMESTAMP(3) - INTERVAL ${cooldownHours} HOUR
          ORDER BY created_at DESC,notification_id DESC LIMIT 1 FOR UPDATE`, [...recipientIds, title]);
        if (recent.length) {
          skipped.push({ invoiceId, reason: 'REMINDER_COOLDOWN' }); continue;
        }
        const due = cycleStarted ? ` Due date: ${String(invoice.dueOn).slice(0, 10)}.` : ' No invoice due date is recorded yet.';
        const message = `${invoice.reference}: ${obligation} of PHP ${format(amount, 2)} is outstanding.${due}`;
        const notificationIds = [];
        for (const recipientId of recipientIds) {
          const [result] = await c.execute('INSERT INTO notification(user_id,title,message,notification_type) VALUES (?,?,?,?)',
            [recipientId, title, message, 'payments']);
          notificationIds.push(String(result.insertId));
        }
        await audit(c, a, 'payment.reminder_sent', 'sales_invoice', invoice.id, null, {
          invoiceReference: invoice.reference, notificationCount: notificationIds.length,
          obligation, amount: format(amount, 2), dueOn: cycleStarted ? String(invoice.dueOn).slice(0, 10) : null
        });
        sent.push({ invoiceId, reference: invoice.reference, recipientCount: notificationIds.length });
      }
      return ok({ sent, skipped, sentCount: sent.length, skippedCount: skipped.length });
    })
  };
}
