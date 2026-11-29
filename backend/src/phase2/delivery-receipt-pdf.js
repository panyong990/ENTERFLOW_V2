import PDFDocument from 'pdfkit';

function cents(value) {
  const raw = String(value ?? '');
  if (!/^\d+(\.\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ''] = raw.split('.');
  return BigInt(whole) * 100n +
    BigInt(fraction.padEnd(2,'0'));
}

function money(value) {
  if (value === null) return '-';
  return 'PHP ' +
    (value / 100n).toLocaleString('en-US') +
    '.' + String(value % 100n).padStart(2,'0');
}

export async function generateDeliveryReceiptPdf(data) {
  if (!data.reference || !data.clientName ||
      !data.jobOrderReference || !data.generatedDate ||
      !Array.isArray(data.items) || !data.items.length) {
    throw new Error('Incomplete delivery receipt information');
  }

  for (const item of data.items) {
    if (!item.name ||
        !Number.isSafeInteger(Number(item.quantity)) ||
        Number(item.quantity) <= 0) {
      throw new Error('Invalid delivery receipt item');
    }
  }

  const amounts = data.items.map(item => cents(item.lineAmount));
  const total = amounts.every(value => value !== null)
    ? amounts.reduce((sum,value) => sum + value,0n)
    : null;

  const quantity = data.items.reduce(
    (sum,item) => sum + BigInt(item.quantity),0n
  );

  return new Promise((resolve,reject) => {
    const doc = new PDFDocument({
      size:'A4',
      margin:40,
      info:{
        Title:data.reference,
        Subject:'Delivery Receipt'
      }
    });

    const chunks = [];
    doc.on('data',chunk => chunks.push(chunk));
    doc.on('error',reject);
    doc.on('end',() => resolve(Buffer.concat(chunks)));

    const navy = '#1A2B4A';
    const slate = '#64748B';
    const ink = '#0F172A';
    const border = '#CBD5E1';

    const left = 40;
    const width = doc.page.width - 80;
    const right = left + width;
    const column = (width - 24) / 2;

    let y = 40;

    function ensureSpace(height) {
      if (y + height > doc.page.height - 50) {
        doc.addPage();
        y = 40;
        return true;
      }
      return false;
    }

    function line(at,color=border) {
      doc.moveTo(left,at).lineTo(right,at)
        .strokeColor(color).lineWidth(0.7).stroke();
    }

    function field(label,value,x,at,w) {
      doc.font('Helvetica-Bold').fontSize(8)
        .fillColor(slate)
        .text(label.toUpperCase(),x,at,{width:w});

      doc.font('Helvetica-Bold').fontSize(10)
        .fillColor(ink);

      const content = String(value || '-');
      const h = doc.heightOfString(content,{width:w});

      doc.text(content,x,at+15,{width:w});

      return h+26;
    }

    function pair(a,b) {
      const h1 = field(a[0],a[1],left,y,column);
      const h2 = field(b[0],b[1],left+column+24,y,column);
      y += Math.max(h1,h2)+10;
    }

    function tableHeader() {
      doc.rect(left,y,width,28).fill('#F1F5F9');
      doc.font('Helvetica-Bold').fontSize(9).fillColor(navy);

      doc.text('DESCRIPTION',left+10,y+10,{width:width-190});
      doc.text('QTY',right-175,y+10,{width:45,align:'right'});
      doc.text('AMOUNT',right-120,y+10,{width:110,align:'right'});

      y += 28;
      line(y);
    }

    doc.font('Helvetica-Bold').fontSize(23)
      .fillColor(navy).text('ENTER-FLOW',left,y,{width:column});

    doc.fontSize(12).fillColor(ink)
      .text('DELIVERY RECEIPT',left,y+35,{width:column});

    doc.fontSize(8).fillColor(slate)
      .text('DR NUMBER',left+column+24,y,{
        width:column,align:'right'
      });

    doc.fontSize(16).fillColor(navy)
      .text(data.reference,left+column+24,y+15,{
        width:column,align:'right'
      });

    doc.font('Helvetica').fontSize(9).fillColor(slate)
      .text('Date: '+data.generatedDate,left+column+24,y+37,{
        width:column,align:'right'
      });

    y += 65;
    line(y,navy);
    y += 22;

    pair(
      ['JO Number',data.jobOrderReference],
      ['PO Number',data.purchaseOrderReference]
    );

    pair(
      ['Customer',data.clientName],
      ['Delivery Method',data.deliveryMethod]
    );

    pair(
      ['Delivery Date',data.deliveryDate],
      ['Waybill / Reference',data.waybillReference]
    );

    y += field(
      'Delivery Address',data.clientAddress,left,y,width
    )+12;

    ensureSpace(65);

    doc.font('Helvetica-Bold').fontSize(10)
      .fillColor(navy).text('ITEMS',left,y);

    y += 20;
    tableHeader();

    for (let index=0;index<data.items.length;index++) {
      const item = data.items[index];

      const description = [
        item.name,
        item.partNumber ? 'Part No: '+item.partNumber : ''
      ].filter(Boolean).join('\n');

      doc.font('Helvetica').fontSize(10);

      const h = Math.max(32,
        doc.heightOfString(description,{width:width-200})+18
      );

      if (h > doc.page.height - 130) {
        throw new Error('Delivery receipt item description too long');
      }

      if (ensureSpace(h+28)) tableHeader();

      doc.font('Helvetica').fontSize(10).fillColor(ink);

      doc.text(description,left+10,y+9,{width:width-200});

      doc.text(String(item.quantity),right-175,y+9,{
        width:45,align:'right'
      });

      doc.text(money(amounts[index]),right-120,y+9,{
        width:110,align:'right'
      });

      y += h;
      line(y);
    }

    ensureSpace(65);

    doc.rect(left,y,width,38).fill('#F1F5F9');
    doc.font('Helvetica-Bold').fontSize(10).fillColor(navy);

    doc.text('Total Quantity: '+quantity.toString(),left+10,y+14,{
      width:column
    });

    doc.text('Items Total: '+money(total),left+column,y+14,{
      width:width-column-10,align:'right'
    });

    y += 48;

    doc.font('Helvetica').fontSize(8).fillColor(slate)
      .text('Amounts represent the shipped items, not the invoice balance.',
        left,y,{width});

    y += 30;

    ensureSpace(95);
    y += 35;

    doc.strokeColor(slate);
    doc.moveTo(left,y).lineTo(left+column,y).stroke();
    doc.moveTo(right-column,y).lineTo(right,y).stroke();

    doc.font('Helvetica').fontSize(9).fillColor(ink);

    doc.text('Received By / Signature',left,y+8,{
      width:column,align:'center'
    });

    doc.text('Date Received',right-column,y+8,{
      width:column,align:'center'
    });

    doc.end();
  });
}
