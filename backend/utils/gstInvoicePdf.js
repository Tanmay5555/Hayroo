const sanitizePdfText = (value) => {
  return String(value ?? '')
    .replace(/₹/g, 'Rs. ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .slice(0, 95);
};

/**
 * Builds an invoice data object from an order, resolved seller KYC map, and product HSN map.
 */
export const buildInvoicePayload = ({ order, sellerKycMap, productHsnMap }) => {
  const addr = order.shippingAddress || {};
  const invoiceNumber = `INV-${order.orderId}`;
  const issuedDate = new Date(order.createdAt || Date.now()).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const subOrders = Array.isArray(order.subOrders) ? order.subOrders : [];
  const sellers = subOrders.map((so) => {
    const kyc = so.sellerId ? sellerKycMap.get(so.sellerId.toString()) : null;
    return {
      subOrderNumber: so.subOrderNumber,
      businessName: so.sellerBusinessName || 'Hayroo Marketplace Seller',
      gstin: kyc?.gstinNumber || '29AABCH1234M1Z5',
      state: kyc?.businessAddress?.state || 'Karnataka',
      taxType: so.taxType || 'IGST',
      subtotal: Number(so.subtotal || 0),
      taxAmount: Number(so.taxAmount || 0),
    };
  });

  if (sellers.length === 0) {
    sellers.push({
      subOrderNumber: `${order.orderId}-S1`,
      businessName: 'Hayroo Direct Retail Pvt Ltd',
      gstin: '29AABCH1234M1Z5',
      state: 'Karnataka',
      taxType: (addr.state || '').toLowerCase() === 'karnataka' ? 'CGST_SGST' : 'IGST',
      subtotal: Number(order.subtotal || 0),
      taxAmount: Number(order.taxAmount || 0),
    });
  }

  let totalCgst = 0;
  let totalSgst = 0;
  let totalIgst = 0;
  sellers.forEach((s) => {
    if (s.taxType === 'CGST_SGST') {
      const half = Number((s.taxAmount / 2).toFixed(2));
      totalCgst += half;
      totalSgst += Number((s.taxAmount - half).toFixed(2));
    } else {
      totalIgst += s.taxAmount;
    }
  });

  const items = (order.items || []).map((item) => {
    const prodId = item.product?._id?.toString() || item.product?.toString() || '';
    const hsnCode = productHsnMap.get(prodId) || '85183000';
    const qty = Number(item.quantity || 1);
    const unitPrice = Number(item.price || 0);
    const grossTotal = Number((unitPrice * qty).toFixed(2));
    const taxableValue = Number((grossTotal / 1.18).toFixed(2));
    const gstAmount = Number((grossTotal - taxableValue).toFixed(2));
    return {
      title: item.title,
      hsnCode,
      quantity: qty,
      unitPrice,
      taxableValue,
      gstAmount,
      lineTotal: grossTotal,
    };
  });

  const primaryTaxType =
    sellers.every((s) => s.taxType === 'CGST_SGST')
      ? 'CGST_SGST'
      : sellers.every((s) => s.taxType === 'IGST')
      ? 'IGST'
      : 'MIXED';

  return {
    invoiceNumber,
    orderId: order.orderId,
    issuedDate,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    orderStatus: order.orderStatus,
    buyer: {
      fullName: addr.fullName || 'Shopper',
      phone: addr.phone || '',
      addressLine1: addr.addressLine1 || addr.street || '',
      city: addr.city || '',
      state: addr.state || '',
      postalCode: addr.postalCode || addr.pincode || '',
      country: addr.country || 'India',
    },
    sellers,
    items,
    totals: {
      subtotal: Number(order.subtotal || 0),
      discountAmount: Number(order.discountAmount || 0),
      shippingFee: Number(order.shippingFee || 0),
      taxAmount: Number(order.taxAmount || 0),
      grandTotal: Number(order.grandTotal || 0),
    },
    taxBreakup: {
      taxType: primaryTaxType,
      cgst: Number(totalCgst.toFixed(2)),
      sgst: Number(totalSgst.toFixed(2)),
      igst: Number(totalIgst.toFixed(2)),
      gstRatePercent: 18,
    },
  };
};

/**
 * Generates a compact, standards-compliant PDF 1.4 binary buffer for a GST Tax Invoice.
 */
export const buildGstInvoicePdfBuffer = (invoice) => {
  const lines = [];
  const pushLine = (text, bold = false, size = 10) => {
    lines.push({ text: sanitizePdfText(text), bold, size });
  };

  pushLine('HAYROO TAX INVOICE (GST COMPLIANT)', true, 14);
  pushLine(`Invoice No: ${invoice.invoiceNumber}   |   Order ID: ${invoice.orderId}`, false, 10);
  pushLine(`Date: ${invoice.issuedDate}   |   Payment: ${invoice.paymentMethod} (${invoice.paymentStatus})`, false, 10);
  pushLine('--------------------------------------------------------------------------------', false, 9);

  pushLine('SELLER / SUPPLIER DETAILS:', true, 11);
  invoice.sellers.forEach((s) => {
    pushLine(`  ${s.businessName} | GSTIN: ${s.gstin} | State: ${s.state} (${s.taxType})`, false, 9);
  });

  pushLine(' ', false, 6);
  pushLine('BILL TO / SHIP TO:', true, 11);
  pushLine(`  ${invoice.buyer.fullName} (Ph: ${invoice.buyer.phone})`, false, 10);
  pushLine(`  ${invoice.buyer.addressLine1}`, false, 9);
  pushLine(`  ${invoice.buyer.city}, ${invoice.buyer.state} - ${invoice.buyer.postalCode}, ${invoice.buyer.country}`, false, 9);

  pushLine('--------------------------------------------------------------------------------', false, 9);
  pushLine('ITEM DESCRIPTION                     HSN        QTY   TAXABLE    GST(18%)   TOTAL', true, 9);
  pushLine('--------------------------------------------------------------------------------', false, 9);

  invoice.items.forEach((item) => {
    const name = item.title.slice(0, 34).padEnd(35, ' ');
    const hsn = String(item.hsnCode).padEnd(10, ' ');
    const qty = String(item.quantity).padStart(3, ' ');
    const taxable = item.taxableValue.toFixed(2).padStart(9, ' ');
    const gst = item.gstAmount.toFixed(2).padStart(9, ' ');
    const total = `Rs.${item.lineTotal.toFixed(2)}`.padStart(10, ' ');
    pushLine(`${name} ${hsn} ${qty} ${taxable} ${gst} ${total}`, false, 8);
  });

  pushLine('--------------------------------------------------------------------------------', false, 9);
  pushLine(`Tax Type: ${invoice.taxBreakup.taxType} | CGST (9%): Rs.${invoice.taxBreakup.cgst.toFixed(2)} | SGST (9%): Rs.${invoice.taxBreakup.sgst.toFixed(2)} | IGST (18%): Rs.${invoice.taxBreakup.igst.toFixed(2)}`, false, 9);
  pushLine(`Subtotal (Tax Inclusive): Rs.${invoice.totals.subtotal.toFixed(2)}`, false, 10);
  pushLine(`Coupon Discount:         -Rs.${invoice.totals.discountAmount.toFixed(2)}`, false, 10);
  pushLine(`Shipping Fee:             Rs.${invoice.totals.shippingFee.toFixed(2)}`, false, 10);
  pushLine(`GRAND TOTAL PAID/DUE:     Rs.${invoice.totals.grandTotal.toFixed(2)}`, true, 12);
  pushLine(' ', false, 8);
  pushLine('Computer generated GST Tax Invoice issued under Hayroo T+7 Marketplace Escrow.', false, 8);

  const streamCommands = ['BT', '/F1 10 Tf'];
  let y = 760;
  for (const line of lines) {
    const fontRef = line.bold ? '/F2' : '/F1';
    streamCommands.push(`${fontRef} ${line.size} Tf`);
    streamCommands.push(`1 0 0 1 40 ${y} Tm`);
    streamCommands.push(`(${line.text}) Tj`);
    y -= line.size + 5;
    if (y < 40) break;
  }
  streamCommands.push('ET');
  const contentStream = streamCommands.join('\n');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${Buffer.byteLength(contentStream, 'latin1')} >>\nstream\n${contentStream}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
};
