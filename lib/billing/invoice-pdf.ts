"use client";

export interface InvoicePdfInput {
  invoiceNumber: string;
  orderNumber: string;
  actorName: string;
  issuedAt: string;
  status: string;
  description: string;
  items: Array<{ description: string; quantity: number; unitPrice: number; amount: number }>;
  subtotal: number;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
}

function buildMinimalPdfFromJpeg(jpegBytes: Uint8Array, imgWidth: number, imgHeight: number): Uint8Array {
  const pageWidth = 595; // A4 pt
  const pageHeight = 842;
  const drawWidth = 555;
  const drawHeight = Math.round((drawWidth * imgHeight) / imgWidth);
  const yPos = Math.max(20, pageHeight - drawHeight - 20);

  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;

  const pushStr = (s: string) => {
    const b = enc.encode(s);
    chunks.push(b);
    length += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    length += b.length;
  };
  const startObj = (num: number) => {
    offsets[num] = length;
    pushStr(`${num} 0 obj\n`);
  };

  pushStr("%PDF-1.4\n");

  startObj(1);
  pushStr("<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  startObj(2);
  pushStr("<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");

  startObj(3);
  pushStr(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n`
  );

  startObj(4);
  pushStr(
    `<< /Type /XObject /Subtype /Image /Width ${imgWidth} /Height ${imgHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
  );
  pushBytes(jpegBytes);
  pushStr("\nendstream\nendobj\n");

  const contentStream = `q\n${drawWidth} 0 0 ${drawHeight} 20 ${yPos} cm\n/Im0 Do\nQ\n`;
  startObj(5);
  pushStr(`<< /Length ${contentStream.length} >>\nstream\n${contentStream}endstream\nendobj\n`);

  const xrefPos = length;
  pushStr("xref\n0 6\n0000000000 65535 f \n");
  for (let i = 1; i <= 5; i++) {
    pushStr(`${String(offsets[i]).padStart(10, "0")} 00000 n \n`);
  }
  pushStr(`trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let cursor = 0;
  for (const c of chunks) {
    out.set(c, cursor);
    cursor += c.length;
  }
  return out;
}

export function downloadInvoicePdf(data: InvoicePdfInput): boolean {
  if (typeof document === "undefined") return false;
  const width = 1240;
  const height = 1600;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = "#1d4ed8";
  ctx.fillRect(60, 60, width - 120, 130);
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 40px sans-serif";
  ctx.fillText("HÓA ĐƠN DỊCH VỤ HINEX", 95, 130);
  ctx.font = "24px monospace";
  ctx.fillText(`Số: ${data.invoiceNumber}`, 95, 170);

  ctx.fillStyle = "#111827";
  ctx.font = "bold 26px sans-serif";
  ctx.fillText(`Khách hàng / Tổ chức: ${data.actorName}`, 70, 260);
  ctx.font = "22px sans-serif";
  ctx.fillStyle = "#4b5563";
  ctx.fillText(`Mã đơn Billing: ${data.orderNumber}`, 70, 305);
  ctx.fillText(`Ngày phát hành: ${data.issuedAt}`, 70, 345);
  ctx.fillText(`Trạng thái: ${data.status}`, 70, 385);

  ctx.strokeStyle = "#e5e7eb";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(70, 425);
  ctx.lineTo(width - 70, 425);
  ctx.stroke();

  let y = 485;
  ctx.fillStyle = "#111827";
  ctx.font = "bold 24px sans-serif";
  ctx.fillText("Chi tiết dịch vụ", 70, y);
  ctx.fillText("Thành tiền", width - 260, y);
  y += 45;

  ctx.font = "22px sans-serif";
  const rows = data.items.length > 0
    ? data.items
    : [{ description: data.description, quantity: 1, unitPrice: data.totalAmount, amount: data.totalAmount }];
  for (const item of rows) {
    ctx.fillStyle = "#1f2937";
    ctx.fillText(`${item.description} (x${item.quantity})`, 70, y);
    ctx.fillText(`${item.amount.toLocaleString("vi-VN")}đ`, width - 260, y);
    y += 44;
  }

  y += 30;
  ctx.beginPath();
  ctx.moveTo(70, y);
  ctx.lineTo(width - 70, y);
  ctx.stroke();
  y += 55;

  ctx.font = "22px sans-serif";
  ctx.fillStyle = "#4b5563";
  ctx.fillText(`Tạm tính: ${data.subtotal.toLocaleString("vi-VN")}đ`, width - 420, y);
  y += 38;
  if (data.discountAmount > 0) {
    ctx.fillText(`Giảm giá: -${data.discountAmount.toLocaleString("vi-VN")}đ`, width - 420, y);
    y += 38;
  }
  ctx.fillText(`Thuế VAT: ${data.taxAmount.toLocaleString("vi-VN")}đ`, width - 420, y);
  y += 50;

  ctx.font = "bold 32px sans-serif";
  ctx.fillStyle = "#1d4ed8";
  ctx.fillText(`TỔNG CỘNG: ${data.totalAmount.toLocaleString("vi-VN")}đ`, width - 500, y);

  const jpegUrl = canvas.toDataURL("image/jpeg", 0.92);
  const b64 = jpegUrl.split(",")[1] || "";
  const binStr = atob(b64);
  const jpegBytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    jpegBytes[i] = binStr.charCodeAt(i);
  }
  const pdfBytes = buildMinimalPdfFromJpeg(jpegBytes, width, height);
  const blob = new Blob([pdfBytes as unknown as BlobPart], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${data.invoiceNumber.replace(/[^a-zA-Z0-9_-]/g, "_")}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return true;
}
