import { jsPDF } from 'jspdf';
import { formatDate } from './dateUtils';
import {
  EmployeeLeaveCardModel,
  LeaveCardFinancialYearSection,
  LeaveCardQuotaCell,
} from './leaveCardUtils';

export function buildLeaveCardPdfFilename(employeeId: string): string {
  const safeId = String(employeeId || 'Employee')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_');
  return `Leave_Card_${safeId || 'Employee'}.pdf`;
}

// Color Palette (aligned with Leave Card UI & brand palette)
const PDF_COLORS = {
  TITLE_BG: '#14532D', // Deep forest green
  TITLE_SUB: '#DCFCE7', // Soft mint text
  HEADER_BG: '#15803D', // Brand emerald header
  FY_BANNER_BG: '#DCFCE7', // Soft mint banner
  SUMMARY_TITLE_BG: '#ECFDF5',
  LABEL_BG: '#F1F5F9', // Slate-100
  ZEBRA_BG: '#F8FAFC', // Slate-50
  WHITE: '#FFFFFF',
  TEXT_DARK: '#0F172A', // Slate-900
  TEXT_BODY: '#1E293B', // Slate-800
  TEXT_MUTED: '#475569', // Slate-600
  TEXT_LIGHT_MUTED: '#94A3B8', // Slate-400
  OPENING_LABEL: '#2563EB', // Blue-600
  OPENING_VALUE: '#1D4ED8', // Blue-700
  ASSIGNED_GREEN: '#15803D', // Emerald-700
  CLOSING_RED: '#DC2626', // Red-600
  CLOSING_TINT: '#FEF2F2', // Red-50
  BORDER_LIGHT: '#CBD5E1', // Slate-300
  BORDER_SEP: '#94A3B8', // Slate-400
  BORDER_HEADER: '#14532D',
} as const;

// A4 Landscape geometry (mm)
const PAGE_W = 297;
const PAGE_H = 210;
const MARGIN_X = 12;
const MARGIN_TOP = 12;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 273mm
const FOOTER_LINE_Y = PAGE_H - 11; // 199mm
const FOOTER_TEXT_Y = PAGE_H - 6.5; // 203.5mm
const MAX_CONTENT_Y = FOOTER_LINE_Y - 4; // 195mm

// Exact 9-column widths summing to 273mm
const TXN_COLS = [
  { key: 'startDate', label: 'Start Date', width: 22, align: 'left' as const },
  { key: 'endDate', label: 'End Date', width: 22, align: 'left' as const },
  { key: 'al', label: 'AL', width: 31, align: 'center' as const },
  { key: 'cl', label: 'CL', width: 31, align: 'center' as const },
  { key: 'sl', label: 'SL', width: 31, align: 'center' as const },
  { key: 'lwp', label: 'LWP', width: 15, align: 'center' as const },
  { key: 'mo', label: 'MO', width: 24, align: 'left' as const },
  { key: 'gl', label: 'GL', width: 27, align: 'left' as const },
  { key: 'islamic', label: 'Islamic Holidays', width: 70, align: 'left' as const },
] as const;

// 4-column Summary table widths summing to 273mm
const SUMMARY_COLS = [
  { label: 'Leave Type', width: 95, align: 'left' as const },
  { label: 'Opening Balance', width: 59, align: 'right' as const },
  { label: 'Total Assigned', width: 59, align: 'right' as const },
  { label: 'Closing Balance', width: 60, align: 'right' as const },
] as const;

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

/**
 * Normalizes text so standard PDF WinAnsi fonts (Helvetica/Courier) never render replacement glyphs.
 * Preserves en-dash (\u2013) and em-dash (\u2014) which are natively supported in WinAnsiEncoding.
 */
function pdfText(val: string | number | null | undefined, fallback = ''): string {
  if (val === undefined || val === null) return fallback;
  const s = String(val)
    .replace(/\u00A0/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[^\x20-\x7E\u00A0-\u00FF\u2013\u2014]/g, '')
    .trim();
  return s || fallback;
}

function getTodayDisplay(): string {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return formatDate(`${yyyy}-${mm}-${dd}`);
}

/**
 * Builds a print-ready A4 Landscape vector PDF document for an Employee Leave Card.
 * Preserves 100% of Employee Information, Financial Year-wise Transactions (all 9 columns,
 * Case A/B AL/CL/SL breakdown, LWP, MO, GL, Islamic Holidays), and Financial Year Summary.
 */
export function buildLeaveCardPdfDocument(model: EmployeeLeaveCardModel): jsPDF {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const setFill = (hex: string) => {
    const [r, g, b] = hexToRgb(hex);
    doc.setFillColor(r, g, b);
  };
  const setDraw = (hex: string) => {
    const [r, g, b] = hexToRgb(hex);
    doc.setDrawColor(r, g, b);
  };
  const setText = (hex: string) => {
    const [r, g, b] = hexToRgb(hex);
    doc.setTextColor(r, g, b);
  };

  let curY = MARGIN_TOP;

  const drawContinuationHeader = (continuedFyLabel?: string) => {
    setFill(PDF_COLORS.LABEL_BG);
    setDraw(PDF_COLORS.BORDER_LIGHT);
    doc.setLineWidth(0.25);
    doc.rect(MARGIN_X, MARGIN_TOP - 2, CONTENT_W, 8, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    setText(PDF_COLORS.TITLE_BG);
    const empHeader = `Employee Leave Card  —  ${pdfText(model.employeeInfo.employeeId, '—')} (${pdfText(model.employeeInfo.employeeName, '—')})`;
    doc.text(empHeader, MARGIN_X + 3, MARGIN_TOP + 3.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    setText(PDF_COLORS.TEXT_MUTED);
    const rightMeta = continuedFyLabel
      ? `Financial Year: ${continuedFyLabel} (Continued)`
      : `${pdfText(model.employeeInfo.designation, '—')}  |  Joined: ${pdfText(model.employeeInfo.joiningDateDisplay, '—')}`;
    doc.text(rightMeta, MARGIN_X + CONTENT_W - 3, MARGIN_TOP + 3.2, { align: 'right' });

    curY = MARGIN_TOP + 9;
  };

  const drawFyBanner = (section: LeaveCardFinancialYearSection, isContinued = false) => {
    const bannerH = 8.5;
    setFill(PDF_COLORS.FY_BANNER_BG);
    setDraw(PDF_COLORS.BORDER_LIGHT);
    doc.setLineWidth(0.25);
    doc.rect(MARGIN_X, curY, CONTENT_W, bannerH, 'FD');

    // Strong bottom border matching Excel FY banner
    setDraw(PDF_COLORS.HEADER_BG);
    doc.setLineWidth(0.55);
    doc.line(MARGIN_X, curY + bannerH, MARGIN_X + CONTENT_W, curY + bannerH);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    setText(PDF_COLORS.TITLE_BG);
    const title = isContinued
      ? `Financial Year: ${pdfText(section.financialYearDisplay)} (Continued)`
      : `Financial Year: ${pdfText(section.financialYearDisplay)}`;
    doc.text(title, MARGIN_X + 3.5, curY + 5.7);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    setText(PDF_COLORS.HEADER_BG);
    const countLabel = `${section.transactions.length} ${section.transactions.length === 1 ? 'Transaction' : 'Transactions'}`;
    doc.text(countLabel, MARGIN_X + CONTENT_W - 3.5, curY + 5.6, { align: 'right' });

    curY += bannerH;
  };

  const drawTxnTableHeader = () => {
    const headerH = 8;
    let x = MARGIN_X;
    TXN_COLS.forEach((col) => {
      setFill(PDF_COLORS.HEADER_BG);
      setDraw(PDF_COLORS.BORDER_HEADER);
      doc.setLineWidth(0.25);
      doc.rect(x, curY, col.width, headerH, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      setText(PDF_COLORS.WHITE);
      const textY = curY + 5.2;
      if (col.align === 'center') {
        doc.text(col.label, x + col.width / 2, textY, { align: 'center' });
      } else {
        doc.text(col.label, x + 2.4, textY);
      }
      x += col.width;
    });
    curY += headerH;
  };

  const drawQuotaCell = (
    x: number,
    y: number,
    w: number,
    h: number,
    cell: LeaveCardQuotaCell,
    rowBgHex: string
  ) => {
    setFill(rowBgHex);
    setDraw(PDF_COLORS.BORDER_LIGHT);
    doc.setLineWidth(0.22);
    doc.rect(x, y, w, h, 'FD');

    // Partition height cleanly into Opening, Assigned, and Closing (bottom band fixed >= 7.5mm)
    const closeBandH = Math.max(7.5, Math.min(9.5, h * 0.34));
    const topTwoH = h - closeBandH;
    const openBandH = topTwoH * 0.48;
    const assgnBandH = topTwoH - openBandH;

    const sep1Y = y + openBandH;
    const sep2Y = y + openBandH + assgnBandH;

    // 1. Opening Balance (Blue when Case A; strictly empty in Case B)
    if (cell.isAssigned && cell.opening !== null) {
      const openTextY = y + openBandH / 2 + 1.1;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.6);
      setText(PDF_COLORS.OPENING_LABEL);
      doc.text('Opening', x + 2.2, openTextY);

      doc.setFont('courier', 'bold');
      doc.setFontSize(8.5);
      setText(PDF_COLORS.OPENING_VALUE);
      doc.text(String(cell.opening), x + w - 2.2, openTextY, { align: 'right' });
    }

    // First Horizontal Separator Line (Always Visible)
    setDraw(PDF_COLORS.BORDER_SEP);
    doc.setLineWidth(0.2);
    doc.line(x + 1, sep1Y, x + w - 1, sep1Y);

    // 2. Assigned (Green, slightly larger font when Case A; strictly empty in Case B)
    if (cell.isAssigned && cell.assigned !== null) {
      const assgnTextY = sep1Y + assgnBandH / 2 + 1.3;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      setText(PDF_COLORS.ASSIGNED_GREEN);
      doc.text('Assigned', x + 2.2, assgnTextY);

      doc.setFont('courier', 'bold');
      doc.setFontSize(10.2);
      setText(PDF_COLORS.ASSIGNED_GREEN);
      doc.text(String(cell.assigned), x + w - 2.2, assgnTextY, { align: 'right' });
    }

    // Second Horizontal Separator Line (Always Visible)
    setDraw(PDF_COLORS.BORDER_SEP);
    doc.setLineWidth(0.2);
    doc.line(x + 1, sep2Y, x + w - 1, sep2Y);

    // 3. Closing Balance (Always visible inside Red circular/pill border)
    const closeCenterY = sep2Y + closeBandH / 2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.6);
    setText(PDF_COLORS.CLOSING_RED);
    doc.text('Closing', x + 2.2, closeCenterY + 1.1);

    const closingStr = cell.closing !== null ? String(cell.closing) : '';
    doc.setFont('courier', 'bold');
    doc.setFontSize(8.2);
    const pillH = 5.4;
    const measuredW = closingStr ? doc.getTextWidth(closingStr) + 3.8 : 6.2;
    const pillW = Math.max(6.2, measuredW);
    const pillX = x + w - 2 - pillW;
    const pillY = closeCenterY - pillH / 2;

    setFill(PDF_COLORS.CLOSING_TINT);
    setDraw(PDF_COLORS.CLOSING_RED);
    doc.setLineWidth(0.42);
    doc.roundedRect(pillX, pillY, pillW, pillH, pillH / 2, pillH / 2, 'FD');

    if (closingStr) {
      setText(PDF_COLORS.CLOSING_RED);
      doc.text(closingStr, pillX + pillW / 2, closeCenterY + 1.1, { align: 'center' });
    }
  };

  const measureTxnRow = (txn: LeaveCardFinancialYearSection['transactions'][number]) => {
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.8);
    const moLines: string[] = [];
    (txn.mo.length > 0 ? txn.mo : ['—']).forEach((line) => {
      const wrapped = doc.splitTextToSize(pdfText(line), TXN_COLS[6].width - 4) as string[];
      moLines.push(...(wrapped.length > 0 ? wrapped : ['—']));
    });

    const glLines: string[] = [];
    (txn.gl.length > 0 ? txn.gl : ['—']).forEach((line) => {
      const wrapped = doc.splitTextToSize(pdfText(line), TXN_COLS[7].width - 4) as string[];
      glLines.push(...(wrapped.length > 0 ? wrapped : ['—']));
    });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    const islLines: string[] = [];
    (txn.islamicHolidays.length > 0 ? txn.islamicHolidays : ['—']).forEach((line) => {
      const wrapped = doc.splitTextToSize(pdfText(line), TXN_COLS[8].width - 4.4) as string[];
      islLines.push(...(wrapped.length > 0 ? wrapped : ['—']));
    });

    const maxLines = Math.max(1, moLines.length, glLines.length, islLines.length);
    const lineH = 3.8;
    const rowHeight = Math.max(21.5, maxLines * lineH + 4.8);

    return { moLines, glLines, islLines, lineH, rowHeight };
  };

  const drawSummaryBlock = (section: LeaveCardFinancialYearSection) => {
    const alEncashedNote = section.summary.find((s) => s.key === 'AL')?.encashedDays || 0;
    const sumTitleH = 7.5;
    const sumHeaderH = 7.5;
    const sumRowH = 7;
    const topGap = 3.5;
    const totalSummaryH = topGap + sumTitleH + sumHeaderH + section.summary.length * sumRowH;

    if (curY + totalSummaryH > MAX_CONTENT_Y) {
      doc.addPage();
      drawContinuationHeader(pdfText(section.financialYearDisplay));
    } else {
      curY += topGap;
    }

    // Summary Title Banner
    setFill(PDF_COLORS.SUMMARY_TITLE_BG);
    setDraw(PDF_COLORS.BORDER_LIGHT);
    doc.setLineWidth(0.25);
    doc.rect(MARGIN_X, curY, CONTENT_W, sumTitleH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.2);
    setText(PDF_COLORS.TITLE_BG);
    doc.text(
      `Financial Year Summary (${pdfText(section.financialYearDisplay)})`,
      MARGIN_X + 3.2,
      curY + 5.1
    );

    if (alEncashedNote > 0) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.8);
      setText(PDF_COLORS.TEXT_MUTED);
      doc.text(
        `AL Closing Balance reflects ${alEncashedNote} encashed day${alEncashedNote === 1 ? '' : 's'}`,
        MARGIN_X + CONTENT_W - 3.2,
        curY + 5,
        { align: 'right' }
      );
    }
    curY += sumTitleH;

    // Summary Table Header
    let sx = MARGIN_X;
    SUMMARY_COLS.forEach((col) => {
      setFill(PDF_COLORS.HEADER_BG);
      setDraw(PDF_COLORS.BORDER_HEADER);
      doc.setLineWidth(0.25);
      doc.rect(sx, curY, col.width, sumHeaderH, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8);
      setText(PDF_COLORS.WHITE);
      if (col.align === 'right') {
        doc.text(col.label, sx + col.width - 3.5, curY + 5, { align: 'right' });
      } else {
        doc.text(col.label, sx + 3.5, curY + 5);
      }
      sx += col.width;
    });
    curY += sumHeaderH;

    // Summary Data Rows
    section.summary.forEach((sumRow, idx) => {
      const bg = idx % 2 === 1 ? PDF_COLORS.ZEBRA_BG : PDF_COLORS.WHITE;
      const values = [
        { text: pdfText(sumRow.leaveTypeLabel), color: PDF_COLORS.TEXT_DARK, mono: false },
        {
          text: sumRow.openingBalance !== null ? String(sumRow.openingBalance) : '—',
          color: PDF_COLORS.TEXT_DARK,
          mono: true,
        },
        {
          text: String(sumRow.totalAssigned),
          color: PDF_COLORS.ASSIGNED_GREEN,
          mono: true,
        },
        {
          text: sumRow.closingBalance !== null ? String(sumRow.closingBalance) : '—',
          color: PDF_COLORS.TEXT_DARK,
          mono: true,
        },
      ];

      let rx = MARGIN_X;
      SUMMARY_COLS.forEach((col, cIdx) => {
        setFill(bg);
        setDraw(PDF_COLORS.BORDER_LIGHT);
        doc.setLineWidth(0.22);
        doc.rect(rx, curY, col.width, sumRowH, 'FD');

        const cellSpec = values[cIdx];
        doc.setFont(cellSpec.mono ? 'courier' : 'helvetica', 'bold');
        doc.setFontSize(8.8);
        setText(cellSpec.color);
        if (col.align === 'right') {
          doc.text(cellSpec.text, rx + col.width - 3.5, curY + 4.7, { align: 'right' });
        } else {
          doc.text(cellSpec.text, rx + 3.5, curY + 4.7);
        }
        rx += col.width;
      });
      curY += sumRowH;
    });
  };

  // =========================================================================
  // PAGE 1: DOCUMENT HEADER BANNER
  // =========================================================================
  const bannerH = 14;
  setFill(PDF_COLORS.TITLE_BG);
  setDraw(PDF_COLORS.TITLE_BG);
  doc.setLineWidth(0.3);
  doc.roundedRect(MARGIN_X, curY, CONTENT_W, bannerH, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  setText(PDF_COLORS.TITLE_SUB);
  doc.text("K&N'S GP POULTRY FARMS LEAVE MANAGEMENT SYSTEM", MARGIN_X + 4.5, curY + 5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  setText(PDF_COLORS.WHITE);
  doc.text('Employee Leave Card', MARGIN_X + 4.5, curY + 10.8);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  setText(PDF_COLORS.TITLE_SUB);
  doc.text(`Generated: ${getTodayDisplay()}`, MARGIN_X + CONTENT_W - 4.5, curY + 5.2, {
    align: 'right',
  });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  setText(PDF_COLORS.WHITE);
  doc.text(
    `Total Transactions: ${model.totalTransactions}`,
    MARGIN_X + CONTENT_W - 4.5,
    curY + 10.6,
    { align: 'right' }
  );

  curY += bannerH + 3.5;

  // =========================================================================
  // SECTION ONE: EMPLOYEE / APPLY INFORMATION (2x2 Grid Card)
  // =========================================================================
  const halfW = CONTENT_W / 2;
  const labelColW = 36;
  const valColW = halfW - labelColW - 4;

  const empRows = [
    [
      { label: 'EMPLOYEE ID', value: pdfText(model.employeeInfo.employeeId, '—'), mono: true },
      { label: 'EMPLOYEE NAME', value: pdfText(model.employeeInfo.employeeName, '—'), mono: false },
    ],
    [
      { label: 'DESIGNATION', value: pdfText(model.employeeInfo.designation, '—'), mono: false },
      { label: 'JOINING DATE', value: pdfText(model.employeeInfo.joiningDateDisplay, '—'), mono: true },
    ],
  ];

  const wrappedEmpRows = empRows.map((pair) =>
    pair.map((item) => {
      doc.setFont(item.mono ? 'courier' : 'helvetica', 'bold');
      doc.setFontSize(9.5);
      const lines = doc.splitTextToSize(item.value, valColW) as string[];
      return { ...item, lines: lines.length > 0 ? lines : ['—'] };
    })
  );

  const empRowHeights = wrappedEmpRows.map((pair) =>
    Math.max(8, Math.max(pair[0].lines.length, pair[1].lines.length) * 4.2 + 3.6)
  );
  const empBoxH = empRowHeights[0] + empRowHeights[1];

  setFill(PDF_COLORS.WHITE);
  setDraw(PDF_COLORS.BORDER_LIGHT);
  doc.setLineWidth(0.3);
  doc.rect(MARGIN_X, curY, CONTENT_W, empBoxH, 'FD');

  // Accent bar on left edge
  setFill(PDF_COLORS.HEADER_BG);
  doc.rect(MARGIN_X, curY, 1.4, empBoxH, 'F');

  let empY = curY;
  wrappedEmpRows.forEach((pair, rIdx) => {
    const rH = empRowHeights[rIdx];
    if (rIdx > 0) {
      setDraw(PDF_COLORS.BORDER_LIGHT);
      doc.setLineWidth(0.2);
      doc.line(MARGIN_X + 1.4, empY, MARGIN_X + CONTENT_W, empY);
    }

    // Center vertical divider between left and right columns
    setDraw(PDF_COLORS.BORDER_LIGHT);
    doc.setLineWidth(0.2);
    doc.line(MARGIN_X + halfW, empY, MARGIN_X + halfW, empY + rH);

    pair.forEach((cell, cIdx) => {
      const cellX = MARGIN_X + cIdx * halfW;
      // Label cell background
      setFill(PDF_COLORS.LABEL_BG);
      doc.rect(cellX + (cIdx === 0 ? 1.4 : 0.1), empY + 0.1, labelColW - (cIdx === 0 ? 1.4 : 0.1), rH - 0.2, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.4);
      setText(PDF_COLORS.TEXT_MUTED);
      doc.text(cell.label, cellX + 4, empY + 5);

      doc.setFont(cell.mono ? 'courier' : 'helvetica', 'bold');
      doc.setFontSize(9.5);
      setText(PDF_COLORS.TEXT_DARK);
      cell.lines.forEach((line, lIdx) => {
        doc.text(line, cellX + labelColW + 3, empY + 5 + lIdx * 4.2);
      });
    });

    empY += rH;
  });

  curY += empBoxH + 5;

  // =========================================================================
  // FINANCIAL YEAR-WISE SECTIONS OR EMPTY STATE
  // =========================================================================
  if (model.sections.length === 0) {
    setFill(PDF_COLORS.WHITE);
    setDraw(PDF_COLORS.BORDER_LIGHT);
    doc.setLineWidth(0.3);
    doc.roundedRect(MARGIN_X, curY, CONTENT_W, 18, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    setText(PDF_COLORS.TEXT_MUTED);
    doc.text('No Leave Transactions Found for This Employee.', PAGE_W / 2, curY + 10.5, {
      align: 'center',
    });
  } else {
    model.sections.forEach((section, secIdx) => {
      const firstRowMetrics =
        section.transactions.length > 0 ? measureTxnRow(section.transactions[0]) : null;
      const minSectionStartH = 8.5 + 8 + (firstRowMetrics ? firstRowMetrics.rowHeight : 14);

      if (curY + minSectionStartH > MAX_CONTENT_Y) {
        doc.addPage();
        drawContinuationHeader();
      }

      drawFyBanner(section, false);
      drawTxnTableHeader();

      section.transactions.forEach((txn, txnIdx) => {
        const metrics = measureTxnRow(txn);

        if (curY + metrics.rowHeight > MAX_CONTENT_Y) {
          doc.addPage();
          drawContinuationHeader(pdfText(section.financialYearDisplay));
          drawFyBanner(section, true);
          drawTxnTableHeader();
        }

        const rowBg = txnIdx % 2 === 1 ? PDF_COLORS.ZEBRA_BG : PDF_COLORS.WHITE;
        const rowY = curY;
        const rowH = metrics.rowHeight;
        let colX = MARGIN_X;

        // 1. Start Date
        setFill(rowBg);
        setDraw(PDF_COLORS.BORDER_LIGHT);
        doc.setLineWidth(0.22);
        doc.rect(colX, rowY, TXN_COLS[0].width, rowH, 'FD');
        doc.setFont('courier', 'bold');
        doc.setFontSize(8.2);
        setText(PDF_COLORS.TEXT_DARK);
        doc.text(pdfText(txn.startDateDisplay, '—'), colX + 2.2, rowY + rowH / 2 + 1.2);
        colX += TXN_COLS[0].width;

        // 2. End Date
        setFill(rowBg);
        setDraw(PDF_COLORS.BORDER_LIGHT);
        doc.setLineWidth(0.22);
        doc.rect(colX, rowY, TXN_COLS[1].width, rowH, 'FD');
        doc.setFont('courier', 'bold');
        doc.setFontSize(8.2);
        setText(PDF_COLORS.TEXT_DARK);
        doc.text(pdfText(txn.endDateDisplay, '—'), colX + 2.2, rowY + rowH / 2 + 1.2);
        colX += TXN_COLS[1].width;

        // 3. AL | 4. CL | 5. SL
        drawQuotaCell(colX, rowY, TXN_COLS[2].width, rowH, txn.al, rowBg);
        colX += TXN_COLS[2].width;

        drawQuotaCell(colX, rowY, TXN_COLS[3].width, rowH, txn.cl, rowBg);
        colX += TXN_COLS[3].width;

        drawQuotaCell(colX, rowY, TXN_COLS[4].width, rowH, txn.sl, rowBg);
        colX += TXN_COLS[4].width;

        // 6. LWP
        setFill(rowBg);
        setDraw(PDF_COLORS.BORDER_LIGHT);
        doc.setLineWidth(0.22);
        doc.rect(colX, rowY, TXN_COLS[5].width, rowH, 'FD');
        doc.setFont('courier', 'bold');
        doc.setFontSize(9);
        setText(txn.lwp !== null ? PDF_COLORS.TEXT_DARK : PDF_COLORS.TEXT_LIGHT_MUTED);
        doc.text(
          txn.lwp !== null ? String(txn.lwp) : '—',
          colX + TXN_COLS[5].width / 2,
          rowY + rowH / 2 + 1.3,
          { align: 'center' }
        );
        colX += TXN_COLS[5].width;

        // 7. MO
        setFill(rowBg);
        setDraw(PDF_COLORS.BORDER_LIGHT);
        doc.setLineWidth(0.22);
        doc.rect(colX, rowY, TXN_COLS[6].width, rowH, 'FD');
        doc.setFont('courier', txn.mo.length > 0 ? 'bold' : 'normal');
        doc.setFontSize(7.8);
        setText(txn.mo.length > 0 ? PDF_COLORS.TEXT_BODY : PDF_COLORS.TEXT_LIGHT_MUTED);
        metrics.moLines.forEach((line, lIdx) => {
          doc.text(line, colX + 2.2, rowY + 4.8 + lIdx * metrics.lineH);
        });
        colX += TXN_COLS[6].width;

        // 8. GL
        setFill(rowBg);
        setDraw(PDF_COLORS.BORDER_LIGHT);
        doc.setLineWidth(0.22);
        doc.rect(colX, rowY, TXN_COLS[7].width, rowH, 'FD');
        doc.setFont('courier', txn.gl.length > 0 ? 'bold' : 'normal');
        doc.setFontSize(7.8);
        setText(txn.gl.length > 0 ? PDF_COLORS.TEXT_BODY : PDF_COLORS.TEXT_LIGHT_MUTED);
        metrics.glLines.forEach((line, lIdx) => {
          doc.text(line, colX + 2.2, rowY + 4.8 + lIdx * metrics.lineH);
        });
        colX += TXN_COLS[7].width;

        // 9. Islamic Holidays
        setFill(rowBg);
        setDraw(PDF_COLORS.BORDER_LIGHT);
        doc.setLineWidth(0.22);
        doc.rect(colX, rowY, TXN_COLS[8].width, rowH, 'FD');
        doc.setFont('helvetica', txn.islamicHolidays.length > 0 ? 'bold' : 'normal');
        doc.setFontSize(7.8);
        setText(txn.islamicHolidays.length > 0 ? PDF_COLORS.TEXT_BODY : PDF_COLORS.TEXT_LIGHT_MUTED);
        metrics.islLines.forEach((line, lIdx) => {
          doc.text(line, colX + 2.2, rowY + 4.8 + lIdx * metrics.lineH);
        });

        // Clear bottom separator line across entire transaction row
        setDraw(PDF_COLORS.BORDER_SEP);
        doc.setLineWidth(0.42);
        doc.line(MARGIN_X, rowY + rowH, MARGIN_X + CONTENT_W, rowY + rowH);

        curY += rowH;
      });

      drawSummaryBlock(section);

      if (secIdx < model.sections.length - 1) {
        curY += 7;
      }
    });
  }

  // =========================================================================
  // PAGE FOOTERS & PAGE NUMBERING ACROSS ALL PAGES
  // =========================================================================
  const totalPages = doc.getNumberOfPages();
  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    doc.setPage(pageNum);

    setDraw(PDF_COLORS.BORDER_LIGHT);
    doc.setLineWidth(0.25);
    doc.line(MARGIN_X, FOOTER_LINE_Y, MARGIN_X + CONTENT_W, FOOTER_LINE_Y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    setText(PDF_COLORS.TEXT_MUTED);
    doc.text(
      `K&N's GP Poultry Farms Leave Management System  |  Leave Card: ${pdfText(model.employeeInfo.employeeId, '—')} - ${pdfText(model.employeeInfo.employeeName, '—')}`,
      MARGIN_X,
      FOOTER_TEXT_Y
    );

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    setText(PDF_COLORS.TEXT_DARK);
    doc.text(`Page ${pageNum} of ${totalPages}`, MARGIN_X + CONTENT_W, FOOTER_TEXT_Y, {
      align: 'right',
    });
  }

  return doc;
}

/**
 * Generates and directly triggers browser download of a formatted Leave_Card_<EmployeeID>.pdf file.
 */
export async function exportLeaveCardToPdf(model: EmployeeLeaveCardModel): Promise<string> {
  const doc = buildLeaveCardPdfDocument(model);
  const filename = buildLeaveCardPdfFilename(model.employeeInfo.employeeId);
  const pdfBlob = doc.output('blob');

  const url = URL.createObjectURL(pdfBlob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return filename;
}
