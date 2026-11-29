import PDFDocument from 'pdfkit';

function requiredText(value, field, max = 255) {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.trim().length > max ||
    /[\x00-\x1f\x7f]/.test(value)
  ) {
    throw new Error('Invalid ' + field);
  }

  return value.trim();
}

function cents(value) {
  const raw = String(value);

  if (!/^\d{1,17}(?:\.\d{1,2})?$/.test(raw)) {
    throw new Error('Invalid monetary amount');
  }

  const [whole, fraction = ''] = raw.split('.');

  return BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2, '0'));
}

function money(value) {
  const whole = (value / 100n).toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ',');

  return 'PHP ' + whole + '.' +
    (value % 100n).toString().padStart(2, '0');
}

function dateOnly(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    throw new Error('Invalid receipt date');
  }

  const parsed = new Date(value + 'T00:00:00Z');

  if (
    Number.isNaN(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== value
  ) {
    throw new Error('Invalid receipt date');
  }

  return value;
}

export async function generateOfficialReceiptPdf(data) {
  const orNumber = requiredText(data.orNumber, 'OR number', 80);
  const invoiceNo = requiredText(data.invoiceNo, 'invoice number', 80);
  const clientName = requiredText(data.clientName, 'client name');
  const issuedBy = requiredText(data.issuedBy, 'issuing staff', 160);
  const issueDate = dateOnly(data.issueDate);
  const invoiceTotal = cents(data.invoiceTotal);

  if (invoiceTotal <= 0n) {
    throw new Error('Invoice amount must be positive');
  }

  if (!Array.isArray(data.payments) || !data.payments.length) {
    throw new Error('Verified payments are required');
  }

  const seen = new Set();

  const payments = data.payments.map(payment => {
    const id = requiredText(String(payment.id ?? ''), 'payment ID', 40);

    if (seen.has(id)) {
      throw new Error('Duplicate payment');
    }

    seen.add(id);

    if (payment.approvalStatus !== 'approved') {
      throw new Error('Unapproved payment');
    }

    const amount = cents(payment.amount);

    if (amount <= 0n) {
      throw new Error('Payment amount must be positive');
    }

    return {
      date: dateOnly(payment.datePaid),
      type: requiredText(payment.type, 'payment type', 80),
      method: requiredText(payment.method, 'payment method', 100),
      amount
    };
  });

  const totalPaid = payments.reduce(
    (total, payment) => total + payment.amount,
    0n
  );

  if (totalPaid !== invoiceTotal) {
    throw new Error('Invoice is not exactly settled');
  }

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 42,
      bufferPages: true,
      info: {
        Title: 'Official Receipt ' + orNumber,
        Author: 'ENTER-FLOW',
        Subject: 'Prototype payment receipt'
      }
    });

    const chunks = [];

    doc.on('data', chunk => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    const navy = '#1A2B4A';
    const slate = '#475569';
    const muted = '#64748B';
    const green = '#166534';
    const border = '#E2E8F0';

    const left = 42;
    const width = doc.page.width - 84;
    const right = left + width;

    let y = 42;

    function ensureSpace(height) {
      if (y + height > doc.page.height - 65) {
        doc.addPage();
        y = 42;

        doc.font('Helvetica-Bold').fontSize(11)
          .fillColor(navy)
          .text('Official Receipt - ' + orNumber, left, y);

        y += 30;
      }
    }

    function field(label, value) {
      const labelWidth = 150;
      const valueWidth = width - labelWidth - 12;

      doc.font('Helvetica').fontSize(11);

      const height = Math.max(
        28,
        doc.heightOfString(value, {
          width: valueWidth
        }) + 16
      );

      ensureSpace(height);

      doc.font('Helvetica').fontSize(9)
        .fillColor(muted)
        .text(label.toUpperCase(), left + 4, y + 8, {
          width: labelWidth - 8
        });

      doc.font('Helvetica').fontSize(11)
        .fillColor(navy)
        .text(value, left + labelWidth, y + 7, {
          width: valueWidth
        });

      y += height;

      doc.moveTo(left, y).lineTo(right, y)
        .strokeColor(border).lineWidth(0.7).stroke();
    }

    doc.font('Helvetica-Bold').fontSize(22)
      .fillColor(navy)
      .text('ENTER-FLOW', left, y);

    y += 34;

    doc.font('Helvetica-Bold').fontSize(19)
      .text('Official Receipt', left, y);

    y += 29;

    doc.font('Helvetica').fontSize(10)
      .fillColor(muted)
      .text(
        'Prototype-generated receipt. Not a BIR-compliant document.',
        left,
        y,
        { width }
      );

    y += 29;

    doc.moveTo(left, y).lineTo(right, y)
      .strokeColor(navy).lineWidth(1.5).stroke();

    y += 10;

    field('OR Number', orNumber);
    field('Issue Date', issueDate);
    field('Client / Company', clientName);
    field('Related Invoice', invoiceNo);
    field('Original Invoice Amount', money(invoiceTotal));
    field('Issued By', issuedBy);

    y += 18;

    ensureSpace(82);

    doc.roundedRect(left, y, width, 72, 5)
      .fill('#F0FDF4');

    doc.font('Helvetica').fontSize(10)
      .fillColor(green)
      .text('AMOUNT COVERED BY OR', left + 14, y + 10);

    doc.font('Helvetica-Bold').fontSize(21)
      .text(money(totalPaid), left + 14, y + 27);

    doc.font('Helvetica').fontSize(10)
      .text('Outstanding balance: PHP 0.00', left + 14, y + 53);

    y += 94;

    ensureSpace(50);

    doc.font('Helvetica-Bold').fontSize(12)
      .fillColor(navy)
      .text('Verified Payments', left, y);

    y += 23;

    const columns = [
      { title: 'Date Paid', x: left + 8, width: 78 },
      { title: 'Payment Type', x: left + 94, width: 137 },
      { title: 'Method', x: left + 239, width: 105 },
      { title: 'Amount', x: left + 352, width: width - 360 }
    ];

    function tableHeader() {
      doc.rect(left, y, width, 25).fill(navy);

      columns.forEach((column, index) => {
        doc.font('Helvetica-Bold').fontSize(9)
          .fillColor('#FFFFFF')
          .text(column.title, column.x, y + 8, {
            width: column.width,
            align: index === 3 ? 'right' : 'left'
          });
      });

      y += 25;
    }

    tableHeader();

    for (const payment of payments) {
      const values = [
        payment.date,
        payment.type.replace(/_/g, ' '),
        payment.method,
        money(payment.amount)
      ];

      doc.font('Helvetica').fontSize(9);

      const rowHeight = Math.max(
        30,
        ...values.map((value, index) =>
          doc.heightOfString(value, {
            width: columns[index].width
          }) + 14
        )
      );

      if (y + rowHeight > doc.page.height - 65) {
        ensureSpace(rowHeight + 25);
        tableHeader();
      }

      values.forEach((value, index) => {
        doc.font(index === 3 ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(9)
          .fillColor(slate)
          .text(value, columns[index].x, y + 7, {
            width: columns[index].width,
            align: index === 3 ? 'right' : 'left'
          });
      });

      y += rowHeight;

      doc.moveTo(left, y).lineTo(right, y)
        .strokeColor(border).lineWidth(0.7).stroke();
    }

    y += 12;
    ensureSpace(35);

    doc.font('Helvetica-Bold').fontSize(11)
      .fillColor(navy)
      .text('Total Verified Payments', left + 8, y, {
        width: 240
      });

    doc.text(money(totalPaid), left + 255, y, {
      width: width - 263,
      align: 'right'
    });

    const range = doc.bufferedPageRange();

    for (let index = range.start;
         index < range.start + range.count;
         index++) {
      doc.switchToPage(index);

      doc.font('Helvetica').fontSize(8)
        .fillColor(muted)
        .text(
          'ENTER-FLOW | Prototype receipt | Page ' +
          (index - range.start + 1) + ' of ' + range.count,
          left,
          doc.page.height - 55,
          { width, align: 'center', lineBreak: false }
        );
    }

    doc.end();
  });
}
