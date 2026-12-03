/**
 * Official A4 Original Degree Application PDF Generator (PDFKit)
 * - Uses verified MySQL database records ONLY (never browser-submitted data)
 * - Embeds the official Sri Krishnadevaraya University emblem (public/assets/sku-emblem.jpg)
 * - Embeds the student's uploaded passport photograph
 * - Zero Chromium/Puppeteer dependency -> ideal for Hostinger Web App hosting
 */
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { maskAadhaar } = require('../utils/crypto');

const EMBLEM_PATH = path.resolve(process.cwd(), 'public', 'assets', 'sku-emblem.jpg');

function fmtDate(val) {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function fmtDateTime(val) {
  if (!val) return '-';
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
}

function safeVal(val) {
  if (val === null || val === undefined || String(val).trim() === '') return '-';
  return String(val).trim();
}

/**
 * Stream a formatted A4 PDF for the given verified application row to an Express response.
 * @param {object} appRow Verified row from student_applications
 * @param {import('express').Response} res
 */
function streamApplicationPdf(appRow, res) {
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: 34, bottom: 34, left: 36, right: 36 },
    info: {
      Title: `SKU OD Application - ${appRow.application_id}`,
      Author: 'Sri Krishnadevaraya University, Ananthapuramu',
      Subject: 'Original Degree / Convocation Certificate Application'
    }
  });

  const filename = `SKU_OD_Application_${appRow.application_id}.pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);

  const pageWidth = doc.page.width; // 595.28
  const left = 36;
  const contentWidth = pageWidth - 72; // 523.28

  // Outer official border
  doc.lineWidth(1.2).strokeColor('#1b365d').rect(24, 24, pageWidth - 48, doc.page.height - 48).stroke();

  // ================= HEADER WITH OFFICIAL UNIVERSITY EMBLEM =================
  let y = 36;
  if (fs.existsSync(EMBLEM_PATH)) {
    try {
      doc.image(EMBLEM_PATH, left + 4, y, { fit: [58, 58] });
    } catch (_e) {
      // ignore image error
    }
  }

  doc
    .fillColor('#1b365d')
    .font('Helvetica-Bold')
    .fontSize(15)
    .text('SRI KRISHNADEVARAYA UNIVERSITY', left + 68, y + 4, {
      width: contentWidth - 136,
      align: 'center'
    });

  doc
    .fillColor('#333333')
    .font('Helvetica-Bold')
    .fontSize(10)
    .text('ANANTHAPURAMU - 515003, ANDHRA PRADESH, INDIA', left + 68, y + 23, {
      width: contentWidth - 136,
      align: 'center'
    });

  doc
    .fillColor('#7a1c1c')
    .font('Helvetica-Bold')
    .fontSize(10.5)
    .text('ORIGINAL DEGREE (OD) / CONVOCATION CERTIFICATE APPLICATION', left + 68, y + 39, {
      width: contentWidth - 136,
      align: 'center'
    });

  y += 66;
  doc.moveTo(left, y).lineTo(left + contentWidth, y).lineWidth(1).strokeColor('#1b365d').stroke();
  y += 8;

  // ================= APPLICATION SUMMARY BAR + PHOTO =================
  const photoBoxW = 86;
  const photoBoxH = 104;
  const photoX = left + contentWidth - photoBoxW;
  const photoY = y;

  // Summary left block
  const infoW = contentWidth - photoBoxW - 12;
  doc.rect(left, y, infoW, 104).fillAndStroke('#f4f7fb', '#c5d2e2');

  const summaryPairs = [
    ['Application ID:', appRow.application_id],
    ['Hall Ticket Number:', safeVal(appRow.student_htno)],
    ['Mode of Study:', safeVal(appRow.MODE_OF_STUDY)],
    ['Course:', safeVal(appRow.COURSE)],
    ['Month & Year of Passing:', `${safeVal(appRow.MONTH_PASS)} ${safeVal(appRow.YEAR_PASS)}`],
    ['Submission Date:', fmtDateTime(appRow.submitted_at || appRow.created_at)],
    ['Application Status:', safeVal(appRow.application_status).replace(/_/g, ' ')]
  ];

  let sy = y + 8;
  for (const [label, val] of summaryPairs) {
    doc.fillColor('#1b365d').font('Helvetica-Bold').fontSize(8.5).text(label, left + 10, sy, { width: 125 });
    doc.fillColor('#111111').font('Helvetica').fontSize(8.5).text(val, left + 135, sy, { width: infoW - 145 });
    sy += 13;
  }

  // Student Photograph Box
  doc.rect(photoX, photoY, photoBoxW, photoBoxH).lineWidth(0.8).strokeColor('#1b365d').stroke();
  let photoDrawn = false;
  if (appRow.Student_photo) {
    const absPhoto = path.resolve(process.cwd(), appRow.Student_photo);
    if (fs.existsSync(absPhoto)) {
      try {
        doc.image(absPhoto, photoX + 3, photoY + 3, {
          fit: [photoBoxW - 6, photoBoxH - 6],
          align: 'center',
          valign: 'center'
        });
        photoDrawn = true;
      } catch (_e) {
        photoDrawn = false;
      }
    }
  }
  if (!photoDrawn) {
    doc
      .fillColor('#777777')
      .font('Helvetica')
      .fontSize(8)
      .text('Student\nPhotograph', photoX, photoY + 40, { width: photoBoxW, align: 'center' });
  }

  y += photoBoxH + 10;

  // Helper: Section Header
  function drawSectionHeader(title) {
    doc.rect(left, y, contentWidth, 18).fill('#1b365d');
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(9).text(title, left + 8, y + 4.5);
    y += 22;
  }

  // Helper: Two-column key-value table
  function drawTwoColRows(rows) {
    const colW = contentWidth / 2;
    const labelW = 92;
    const valW = colW - labelW - 8;

    for (let i = 0; i < rows.length; i += 2) {
      const leftPair = rows[i];
      const rightPair = rows[i + 1];
      const rowH = 18;

      doc.rect(left, y, contentWidth, rowH).lineWidth(0.4).strokeColor('#d0d7de').stroke();
      doc.moveTo(left + colW, y).lineTo(left + colW, y + rowH).stroke();

      if (leftPair) {
        doc.fillColor('#333333').font('Helvetica-Bold').fontSize(8).text(leftPair[0], left + 5, y + 5, { width: labelW });
        doc.fillColor('#111111').font('Helvetica').fontSize(8).text(safeVal(leftPair[1]), left + labelW + 4, y + 5, { width: valW, ellipsis: true });
      }
      if (rightPair) {
        doc.fillColor('#333333').font('Helvetica-Bold').fontSize(8).text(rightPair[0], left + colW + 5, y + 5, { width: labelW });
        doc.fillColor('#111111').font('Helvetica').fontSize(8).text(safeVal(rightPair[1]), left + colW + labelW + 4, y + 5, { width: valW, ellipsis: true });
      }
      y += rowH;
    }
  }

  // ================= SECTION 1: PERSONAL DETAILS =================
  drawSectionHeader('1. CANDIDATE PERSONAL DETAILS');
  drawTwoColRows([
    ['Student Name', appRow.NAME],
    ["Father's Name", appRow.FATHER_NAME],
    ['Gender', appRow.GENDER],
    ['Date of Birth', fmtDate(appRow.DOB)],
    ['Category', appRow.CATEGORY],
    ['Aadhaar Number', maskAadhaar(appRow.aadhaar_last4)],
    ['Mobile Number', appRow.MOBILE],
    ['Email Address', appRow.MAILID]
  ]);

  // Full-width Postal Address row
  const addrHeight = 30;
  doc.rect(left, y, contentWidth, addrHeight).lineWidth(0.4).strokeColor('#d0d7de').stroke();
  doc.fillColor('#333333').font('Helvetica-Bold').fontSize(8).text('Postal Address', left + 5, y + 5, { width: 92 });
  doc.fillColor('#111111').font('Helvetica').fontSize(8).text(safeVal(appRow.POSTAL_ADDRESS), left + 96, y + 5, {
    width: contentWidth - 102,
    height: addrHeight - 8
  });
  y += addrHeight + 8;

  // ================= SECTION 2: ACADEMIC DETAILS =================
  drawSectionHeader('2. COLLEGE & ACADEMIC DETAILS');
  drawTwoColRows([
    ['College Name', appRow.COLLEGE],
    ['Group Name', appRow.GROUPNAME],
    ['Second Language', appRow.SECOND_LANGUAGE],
    ['Medium of Study', appRow.MEDIUM]
  ]);
  y += 4;

  // Part 1 / Part 2 / Part 3 Table
  const partHeaders = ['Examination Part', 'Class / Division', 'Month of Passing', 'Year of Passing', 'Grade / Percentage'];
  const partCols = [105, 118, 100, 95, contentWidth - 418];

  doc.rect(left, y, contentWidth, 18).fillAndStroke('#e9eff6', '#b8c7dc');
  let px = left;
  partHeaders.forEach((h, idx) => {
    doc.fillColor('#1b365d').font('Helvetica-Bold').fontSize(8).text(h, px + 5, y + 5, { width: partCols[idx] - 8 });
    px += partCols[idx];
  });
  y += 18;

  const partRows = [
    ['Part I', appRow.PART1_CLASS, appRow.PART1_MONTH, appRow.PART1_YEAR, appRow.PART1_GRADE],
    ['Part II', appRow.PART2_CLASS, appRow.PART2_MONTH, appRow.PART2_YEAR, appRow.PART2_GRADE],
    ['Part III', appRow.PART3_CLASS, appRow.PART3_MONTH, appRow.PART3_YEAR, appRow.PART3_GRADE]
  ];

  for (const r of partRows) {
    doc.rect(left, y, contentWidth, 17).lineWidth(0.4).strokeColor('#d0d7de').stroke();
    let cx = left;
    r.forEach((val, idx) => {
      if (idx > 0) doc.moveTo(cx, y).lineTo(cx, y + 17).stroke();
      doc
        .fillColor('#111111')
        .font(idx === 0 ? 'Helvetica-Bold' : 'Helvetica')
        .fontSize(8)
        .text(safeVal(val), cx + 5, y + 4.5, { width: partCols[idx] - 8 });
      cx += partCols[idx];
    });
    y += 17;
  }
  y += 8;

  // ================= SECTION 3: PAYMENT DETAILS =================
  drawSectionHeader('3. FEE & PAYMENT DETAILS (VERIFIED)');
  drawTwoColRows([
    ['OD Application Fee', `Rs. ${Number(appRow.OD_AMOUNT || 0).toLocaleString('en-IN')}`],
    ['Amount Paid', appRow.Amount ? `Rs. ${Number(appRow.Amount).toLocaleString('en-IN')}` : '-'],
    ['Payment Status', safeVal(appRow.payment_status).replace(/_/g, ' ')],
    ['Payment Date', fmtDateTime(appRow.payment_date)],
    ['Razorpay Order ID', safeVal(appRow.gateway_order_id)],
    ['Razorpay Payment ID', safeVal(appRow.gateway_payment_id)],
    ['Transaction Ref.', safeVal(appRow.transaction_reference)],
    ['Application Locked', appRow.payment_locked ? 'YES (Verified & Locked)' : 'NO']
  ]);
  y += 10;

  // ================= DECLARATION & FOOTER =================
  doc
    .fillColor('#1b365d')
    .font('Helvetica-Bold')
    .fontSize(8.5)
    .text('DECLARATION BY THE CANDIDATE', left, y);
  y += 12;

  doc
    .fillColor('#222222')
    .font('Helvetica')
    .fontSize(8)
    .text(
      'I hereby declare that all the particulars furnished in this Original Degree / Convocation Certificate application are true, complete, and correct to the best of my knowledge and belief. I understand that any discrepancy found during University verification may result in rejection of my application.',
      left,
      y,
      { width: contentWidth, align: 'justify' }
    );

  y += 38;

  // Signature area
  if (appRow.student_signature) {
    const absSig = path.resolve(process.cwd(), appRow.student_signature);
    if (fs.existsSync(absSig)) {
      try {
        doc.image(absSig, left + contentWidth - 135, y - 6, { fit: [120, 32] });
      } catch (_e) {
        // ignore
      }
    }
  }

  doc.fillColor('#333333').font('Helvetica').fontSize(8).text(`Date: ${fmtDate(appRow.payment_date || new Date())}`, left, y + 18);
  doc
    .fillColor('#333333')
    .font('Helvetica-Bold')
    .fontSize(8)
    .text('Signature of Candidate', left + contentWidth - 140, y + 28, { width: 140, align: 'center' });

  // Footer note
  const footerY = doc.page.height - 46;
  doc.moveTo(left, footerY - 4).lineTo(left + contentWidth, footerY - 4).lineWidth(0.5).strokeColor('#cccccc').stroke();
  doc
    .fillColor('#666666')
    .font('Helvetica')
    .fontSize(7.5)
    .text(
      `Computer-generated official document from Sri Krishnadevaraya University OD Portal | Application ID: ${appRow.application_id} | Generated: ${fmtDateTime(new Date())}`,
      left,
      footerY,
      { width: contentWidth, align: 'center' }
    );

  doc.end();
}

module.exports = { streamApplicationPdf };
