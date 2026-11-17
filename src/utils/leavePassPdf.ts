import { jsPDF } from 'jspdf';
import { formatDateToDDMonYYYY, parseDateToISO } from './dateUtils';
import { LeavePassBalanceColumn } from './leavePassUtils';

export interface LeavePassPdfBreakdownGroup {
  cardLeaves: {
    totalDays: number;
    items: Array<{ key: string; label: string }>;
  };
  monthlyOff: {
    totalDays: number;
    items: Array<{ key: string; label: string }>;
  };
  gazetted: {
    totalDays: number;
    items: Array<{ key: string; label: string }>;
  };
  islamic: {
    totalDays: number;
    items: Array<{ key: string; label: string; isCarriedForward?: boolean }>;
  };
}

export interface LeavePassPdfData {
  employeeId: string;
  employeeName: string;
  farm: string;
  designation: string;
  financialYearId: string;
  lastReturnDate: string;
  leaveStartDate: string;
  leaveEndDate: string;
  expectedReturnDate: string;
  totalDurationDays: number;
  remarks?: string;
  bookNo: string;
  serialNo: string;
  breakdown: LeavePassPdfBreakdownGroup;
  balanceDetails: LeavePassBalanceColumn[];
}

export const LEAVE_PASS_BREAKDOWN_COLORS = {
  cardLeaves: {
    background: '#E3F2FD', // Light Blue (AL, CL, SL)
    border: '#000000',
    accent: '#1D4ED8',
  },
  monthlyOff: {
    background: '#FFF8D6', // Light Yellow (Monthly Off)
    border: '#000000',
    accent: '#92400E',
  },
  gazetted: {
    background: '#E8F5E9', // Light Green (Credit / Gazetted Leave)
    border: '#000000',
    accent: '#15803D',
  },
  islamic: {
    background: '#FDE8E7', // Light Red (Islamic Holidays)
    border: '#000000',
    accent: '#991B1B',
  },
} as const;

const DARK_BLUE = '#0F2C59';
const SLATE_900 = '#0F172A';
const SLATE_600 = '#475569';
const SLATE_300 = '#CBD5E1';
const BLACK = '#000000';
const WHITE = '#FFFFFF';
const OPENING_BLUE = '#1D4ED8';
const ASSIGNED_GREEN = '#15803D';
const CLOSING_RED = '#DC2626';
const LEAVE_DATE_BG = '#E8F5E9';
const LEAVE_DATE_BORDER = '#168044';
const LEAVE_DATE_TEXT = '#075C32';

/**
 * Generates an automatic, sanitized PDF filename using:
 * EmployeeID_YYYY-MM-DD_to_YYYY-MM-DD.pdf
 * Never includes Book No or Serial No.
 */
export function buildLeavePassPdfFilename(
  employeeId: string,
  leaveStartDate: string,
  leaveEndDate: string
): string {
  const cleanEmpId =
    String(employeeId || '')
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '-')
      .replace(/\s+/g, '_')
      .replace(/-+/g, '-')
      .replace(/^[-_.]+|[-_.]+$/g, '') || 'EMPLOYEE';

  const sanitizeDatePart = (raw: string, fallback: string): string => {
    const iso = parseDateToISO(raw);
    if (iso) return iso;
    const cleaned = String(raw || '')
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1F\s/]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^[-_.]+|[-_.]+$/g, '');
    return cleaned || fallback;
  };

  const startPart = sanitizeDatePart(leaveStartDate, 'start-date');
  const endPart = sanitizeDatePart(leaveEndDate, 'end-date');

  return `${cleanEmpId}_${startPart}_to_${endPart}.pdf`;
}

function pdfSafeText(val: string | number | null | undefined, fallback = ''): string {
  if (val === undefined || val === null) return fallback;
  const s = String(val)
    .replace(/\u2014/g, '-') // em-dash -> ASCII hyphen for universal WinAnsi PDF compatibility
    .replace(/\u2013/g, '-') // en-dash -> ASCII hyphen
    .replace(/\u00A0/g, ' ')
    .trim();
  return s || fallback;
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const num = parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

/**
 * Builds a single-copy A4 Portrait vector PDF for the Leave Pass.
 * Includes the PDF-only 3-column signature section at the bottom.
 */
export function generateLeavePassPdfDocument(data: LeavePassPdfData): jsPDF {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
    compress: true,
  });

  const pageWidth = 210;
  const pageHeight = 297;
  const outerMargin = 10;
  const outerX = outerMargin;
  const outerY = outerMargin;
  const outerW = pageWidth - outerMargin * 2; // 190mm
  const padX = 5;
  const innerX = outerX + padX; // 15mm
  const innerW = outerW - padX * 2; // 180mm

  let y = outerY + 5;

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

  // =========================================================================
  // 1. HEADER: Leave Pass | Book No | Serial No
  // =========================================================================
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  setText(DARK_BLUE);
  doc.text('Leave Pass', innerX, y + 6.5);

  // Book No & Serial No boxes aligned right
  const boxW = 30;
  const boxH = 7.5;
  const serialBoxX = innerX + innerW - boxW;
  const serialLabelX = serialBoxX - 18;
  const bookBoxX = serialLabelX - 4 - boxW;
  const bookLabelX = bookBoxX - 16.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  setText(DARK_BLUE);
  doc.text('Book No', bookLabelX, y + 5);
  doc.text('Serial No', serialLabelX, y + 5);

  setFill(WHITE);
  setDraw(SLATE_900);
  doc.setLineWidth(0.45);
  doc.roundedRect(bookBoxX, y + 0.5, boxW, boxH, 1.2, 1.2, 'FD');
  doc.roundedRect(serialBoxX, y + 0.5, boxW, boxH, 1.2, 1.2, 'FD');

  doc.setFont('courier', 'bold');
  doc.setFontSize(9.5);
  setText(BLACK);
  const bookText = pdfSafeText(data.bookNo);
  const serialText = pdfSafeText(data.serialNo);
  if (bookText) {
    doc.text(doc.splitTextToSize(bookText, boxW - 3)[0] || '', bookBoxX + 2, y + 5.4);
  }
  if (serialText) {
    doc.text(doc.splitTextToSize(serialText, boxW - 3)[0] || '', serialBoxX + 2, y + 5.4);
  }

  y += 10.5;
  setDraw(SLATE_900);
  doc.setLineWidth(0.5);
  doc.line(innerX, y, innerX + innerW, y);
  y += 4;

  // =========================================================================
  // 2. EMPLOYEE INFORMATION SECTION (4 Columns, No Heading)
  // =========================================================================
  const empCols = [
    { label: 'EMPLOYEE ID', value: pdfSafeText(data.employeeId, '-'), mono: true },
    { label: 'EMPLOYEE NAME', value: pdfSafeText(data.employeeName, '-'), mono: false },
    { label: 'FARM', value: pdfSafeText(data.farm, '-'), mono: false },
    { label: 'DESIGNATION', value: pdfSafeText(data.designation, '-'), mono: false },
  ];
  const empColW = (innerW - 6) / 4;
  const empPadY = 2.8;

  const empWrapped = empCols.map((c) => {
    doc.setFont(c.mono ? 'courier' : 'helvetica', 'bold');
    doc.setFontSize(9.5);
    return doc.splitTextToSize(c.value, empColW - 3) as string[];
  });
  const maxEmpLines = Math.max(1, ...empWrapped.map((lines) => lines.length));
  const empBoxH = empPadY * 2 + 4 + maxEmpLines * 4.2;

  setFill(WHITE);
  setDraw(SLATE_600);
  doc.setLineWidth(0.4);
  doc.roundedRect(innerX, y, innerW, empBoxH, 2, 2, 'FD');

  empCols.forEach((col, i) => {
    const cx = innerX + 3 + i * empColW;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    setText(DARK_BLUE);
    doc.text(col.label, cx, y + empPadY + 2.5);

    doc.setFont(col.mono ? 'courier' : 'helvetica', 'bold');
    doc.setFontSize(9.5);
    setText(BLACK);
    empWrapped[i].forEach((line, lineIdx) => {
      doc.text(line, cx, y + empPadY + 7 + lineIdx * 4.2);
    });
  });

  y += empBoxH + 4.5;

  // =========================================================================
  // 3. LEAVE DETAILS SECTION
  // =========================================================================
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  setText(DARK_BLUE);
  doc.text('LEAVE DETAILS', innerX, y + 3);
  y += 4.8;

  const formattedLastReturn = data.lastReturnDate ? formatDateToDDMonYYYY(data.lastReturnDate) : '';
  const formattedStart = formatDateToDDMonYYYY(data.leaveStartDate) || pdfSafeText(data.leaveStartDate, '-');
  const formattedEnd = formatDateToDDMonYYYY(data.leaveEndDate) || pdfSafeText(data.leaveEndDate, '-');
  const formattedExpRet = formatDateToDDMonYYYY(data.expectedReturnDate) || pdfSafeText(data.expectedReturnDate, '-');

  const remarksText = pdfSafeText(data.remarks);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  const remarksLines = remarksText ? (doc.splitTextToSize(remarksText, innerW - 24) as string[]) : [];
  const remarksHeight = remarksLines.length > 0 ? 3 + remarksLines.length * 4 : 0;

  const ldRowH = 15.5;
  const ldBoxH = ldRowH + (remarksHeight > 0 ? remarksHeight + 2.5 : 0);

  setFill(WHITE);
  setDraw(SLATE_600);
  doc.setLineWidth(0.4);
  doc.roundedRect(innerX, y, innerW, ldBoxH, 2, 2, 'FD');

  const ldInnerX = innerX + 2.5;
  const ldInnerW = innerW - 5;
  const ldGap = 2.2;
  const ldColW = (ldInnerW - ldGap * 5) / 6;

  const ldFields = [
    { label: 'FINANCIAL YEAR', value: pdfSafeText(data.financialYearId, '-'), highlight: false },
    { label: 'LAST RETURN DATE', value: formattedLastReturn, highlight: false },
    { label: 'LEAVE START DATE', value: formattedStart, highlight: true },
    { label: 'LEAVE END DATE', value: formattedEnd, highlight: true },
    { label: 'EXPECTED RETURN DATE', value: formattedExpRet, highlight: false },
    { label: 'TOTAL DURATION (DAYS)', value: `${data.totalDurationDays} Day(s)`, highlight: false },
  ];

  ldFields.forEach((f, idx) => {
    const fx = ldInnerX + idx * (ldColW + ldGap);
    if (f.highlight) {
      setFill(LEAVE_DATE_BG);
      setDraw(LEAVE_DATE_BORDER);
      doc.setLineWidth(0.55);
      doc.roundedRect(fx, y + 2, ldColW, ldRowH - 4, 1.5, 1.5, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.3);
      setText(LEAVE_DATE_TEXT);
      doc.text(f.label, fx + 1.8, y + 5.6);

      doc.setFont('courier', 'bold');
      doc.setFontSize(9.2);
      setText(LEAVE_DATE_TEXT);
      doc.text(f.value, fx + 1.8, y + 11.1);
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.3);
      setText(DARK_BLUE);
      doc.text(f.label, fx + 1, y + 5.6);

      if (f.value) {
        doc.setFont('courier', 'bold');
        doc.setFontSize(8.8);
        setText(BLACK);
        const lines = doc.splitTextToSize(f.value, ldColW - 1.5) as string[];
        doc.text(lines[0] || '', fx + 1, y + 11.1);
      }
    }
  });

  if (remarksLines.length > 0) {
    const remY = y + ldRowH;
    setDraw(SLATE_300);
    doc.setLineWidth(0.25);
    doc.line(ldInnerX, remY, ldInnerX + ldInnerW, remY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    setText(DARK_BLUE);
    doc.text('REMARKS:', ldInnerX + 1, remY + 4.3);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    setText(BLACK);
    remarksLines.forEach((line, lIdx) => {
      doc.text(line, ldInnerX + 19, remY + 4.3 + lIdx * 4);
    });
  }

  y += ldBoxH + 4.5;

  // =========================================================================
  // 4. COMPONENT-LEVEL SCHEDULE BREAKDOWN (STANDARDIZED COLORS + #000000 BORDER)
  // =========================================================================
  interface BreakdownCardSpec {
    title: string;
    totalDays: number;
    items: Array<{ key: string; label: string; isCarriedForward?: boolean }>;
    bg: string;
    border: string;
    accent: string;
  }

  const activeCards: BreakdownCardSpec[] = [];
  if (data.breakdown.cardLeaves.totalDays > 0) {
    activeCards.push({
      title: 'Card Leaves',
      totalDays: data.breakdown.cardLeaves.totalDays,
      items: data.breakdown.cardLeaves.items,
      bg: LEAVE_PASS_BREAKDOWN_COLORS.cardLeaves.background,
      border: LEAVE_PASS_BREAKDOWN_COLORS.cardLeaves.border,
      accent: LEAVE_PASS_BREAKDOWN_COLORS.cardLeaves.accent,
    });
  }
  if (data.breakdown.monthlyOff.totalDays > 0) {
    activeCards.push({
      title: 'Monthly Off Leaves',
      totalDays: data.breakdown.monthlyOff.totalDays,
      items: data.breakdown.monthlyOff.items,
      bg: LEAVE_PASS_BREAKDOWN_COLORS.monthlyOff.background,
      border: LEAVE_PASS_BREAKDOWN_COLORS.monthlyOff.border,
      accent: LEAVE_PASS_BREAKDOWN_COLORS.monthlyOff.accent,
    });
  }
  if (data.breakdown.gazetted.totalDays > 0) {
    activeCards.push({
      title: 'Gazetted Leaves',
      totalDays: data.breakdown.gazetted.totalDays,
      items: data.breakdown.gazetted.items,
      bg: LEAVE_PASS_BREAKDOWN_COLORS.gazetted.background,
      border: LEAVE_PASS_BREAKDOWN_COLORS.gazetted.border,
      accent: LEAVE_PASS_BREAKDOWN_COLORS.gazetted.accent,
    });
  }
  if (data.breakdown.islamic.totalDays > 0) {
    activeCards.push({
      title: 'Islamic Holidays',
      totalDays: data.breakdown.islamic.totalDays,
      items: data.breakdown.islamic.items,
      bg: LEAVE_PASS_BREAKDOWN_COLORS.islamic.background,
      border: LEAVE_PASS_BREAKDOWN_COLORS.islamic.border,
      accent: LEAVE_PASS_BREAKDOWN_COLORS.islamic.accent,
    });
  }

  if (activeCards.length > 0) {
    setDraw('#94A3B8');
    doc.setLineWidth(0.3);
    doc.line(innerX, y, innerX + innerW, y);
    y += 3.5;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    setText(DARK_BLUE);
    doc.text('COMPONENT-LEVEL SCHEDULE BREAKDOWN', innerX, y + 2.5);
    y += 4.8;

    const colsPerRow = activeCards.length === 1 ? 1 : 2;
    const cardGapX = 3.5;
    const cardGapY = 3;
    const cardW = colsPerRow === 1 ? innerW : (innerW - cardGapX) / 2;

    interface PlacedChip {
      text: string;
      xOffset: number;
      yOffset: number;
      w: number;
      h: number;
      isCF?: boolean;
    }

    const layoutCard = (card: BreakdownCardSpec): { height: number; chips: PlacedChip[] } => {
      const padCardX = 3;
      const maxChipAreaW = cardW - padCardX * 2;
      const chipH = 5.2;
      const chipGapX = 1.6;
      const chipGapY = 1.6;
      let cx = 0;
      let cy = 0;
      const chips: PlacedChip[] = [];

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.6);

      for (const item of card.items) {
        const cleanLabel = pdfSafeText(item.label);
        if (!cleanLabel) continue;
        const textLines = doc.splitTextToSize(cleanLabel, maxChipAreaW - 4) as string[];
        const displayLabel = textLines.length > 1 ? textLines.join(' ') : cleanLabel;
        const measuredW =
          textLines.length > 1
            ? maxChipAreaW
            : Math.min(maxChipAreaW, doc.getTextWidth(displayLabel) + 3.6);
        const itemH = textLines.length > 1 ? 4 + textLines.length * 3.4 : chipH;

        if (cx > 0 && cx + measuredW > maxChipAreaW) {
          cx = 0;
          cy += chipH + chipGapY;
        }

        chips.push({
          text: displayLabel,
          xOffset: padCardX + cx,
          yOffset: 9.5 + cy,
          w: measuredW,
          h: itemH,
          isCF: item.isCarriedForward,
        });

        cx += measuredW + chipGapX;
        if (textLines.length > 1) {
          cx = 0;
          cy += itemH - chipH;
        }
      }

      const contentBottom = chips.length > 0 ? Math.max(...chips.map((c) => c.yOffset + c.h)) : 12;
      return {
        height: Math.max(17, contentBottom + 3),
        chips,
      };
    };

    for (let i = 0; i < activeCards.length; i += colsPerRow) {
      const rowCards = activeCards.slice(i, i + colsPerRow);
      const layouts = rowCards.map(layoutCard);
      const rowHeight = Math.max(...layouts.map((l) => l.height));

      rowCards.forEach((card, colIdx) => {
        const cardX = innerX + colIdx * (cardW + cardGapX);
        const cardY = y;
        const layout = layouts[colIdx];

        // Card Fill + Pure Black (#000000) Border
        setFill(card.bg);
        setDraw(card.border);
        doc.setLineWidth(0.35);
        doc.roundedRect(cardX, cardY, cardW, rowHeight, 2, 2, 'FD');

        // Header Title
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.8);
        setText(DARK_BLUE);
        doc.text(card.title, cardX + 3, cardY + 5.6);

        // Total Days Badge
        const badgeText = `${card.totalDays} Day(s)`;
        doc.setFont('courier', 'bold');
        doc.setFontSize(7.6);
        const badgeW = doc.getTextWidth(badgeText) + 4;
        const badgeX = cardX + cardW - 3 - badgeW;
        setFill(WHITE);
        setDraw(BLACK);
        doc.setLineWidth(0.25);
        doc.roundedRect(badgeX, cardY + 2.1, badgeW, 4.8, 1, 1, 'FD');
        setText(DARK_BLUE);
        doc.text(badgeText, badgeX + 2, cardY + 5.4);

        // Item Chips
        layout.chips.forEach((chip) => {
          setFill(WHITE);
          setDraw(chip.isCF ? '#B45309' : '#334155');
          doc.setLineWidth(0.25);
          doc.roundedRect(cardX + chip.xOffset, cardY + chip.yOffset, chip.w, chip.h, 1, 1, 'FD');

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.4);
          setText(BLACK);
          const wrappedChip = doc.splitTextToSize(chip.text, chip.w - 3) as string[];
          wrappedChip.forEach((line, lIdx) => {
            doc.text(line, cardX + chip.xOffset + 1.6, cardY + chip.yOffset + 3.6 + lIdx * 3.4);
          });
        });
      });

      y += rowHeight + (i + colsPerRow < activeCards.length ? cardGapY : 0);
    }

    y += 4.5;
  }

  // =========================================================================
  // 5. BALANCE DETAILS SECTION (AL, CL, SL)
  // =========================================================================
  setDraw('#94A3B8');
  doc.setLineWidth(0.3);
  doc.line(innerX, y, innerX + innerW, y);
  y += 3.5;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  setText(DARK_BLUE);
  doc.text('BALANCE DETAILS', innerX, y + 2.5);
  y += 4.8;

  const balCols = data.balanceDetails && data.balanceDetails.length > 0 ? data.balanceDetails : [];
  if (balCols.length > 0) {
    const balGap = 4;
    const balColW = (innerW - balGap * (balCols.length - 1)) / balCols.length;
    const balBoxH = 29.5;

    balCols.forEach((col, idx) => {
      const bx = innerX + idx * (balColW + balGap);

      setFill(WHITE);
      setDraw(SLATE_600);
      doc.setLineWidth(0.4);
      doc.roundedRect(bx, y, balColW, balBoxH, 2, 2, 'FD');

      // Column Title (AL / CL / SL)
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      setText(DARK_BLUE);
      doc.text(col.code, bx + balColW / 2, y + 5.2, { align: 'center' });

      setDraw(SLATE_300);
      doc.setLineWidth(0.25);
      doc.line(bx + 3, y + 7, bx + balColW - 3, y + 7);

      // Opening (Blue)
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      setText(OPENING_BLUE);
      doc.text('Opening', bx + 3.5, y + 12.2);
      doc.setFont('courier', 'bold');
      doc.setFontSize(9.2);
      doc.text(String(col.opening), bx + balColW - 3.5, y + 12.2, { align: 'right' });

      // Assigned (Green)
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      setText(ASSIGNED_GREEN);
      doc.text('Assigned', bx + 3.5, y + 18.2);
      doc.setFont('courier', 'bold');
      doc.setFontSize(9.2);
      doc.text(String(col.assigned), bx + balColW - 3.5, y + 18.2, { align: 'right' });

      // Closing (Red inside Red circular/oval border)
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      setText(CLOSING_RED);
      doc.text('Closing', bx + 3.5, y + 25.1);

      const closingStr = String(col.closing);
      doc.setFont('courier', 'bold');
      doc.setFontSize(9);
      const pillW = Math.max(8, doc.getTextWidth(closingStr) + 4.2);
      const pillH = 6.2;
      const pillX = bx + balColW - 3.5 - pillW;
      const pillY = y + 20.8;

      setFill(WHITE);
      setDraw(CLOSING_RED);
      doc.setLineWidth(0.5);
      doc.roundedRect(pillX, pillY, pillW, pillH, pillH / 2, pillH / 2, 'FD');
      setText(CLOSING_RED);
      doc.text(closingStr, pillX + pillW / 2, pillY + 4.3, { align: 'center' });
    });

    y += balBoxH + 6;
  }

  // =========================================================================
  // 6. PDF-ONLY SIGNATURE SECTION (NO HEADING, 3 COLUMNS HORIZONTALLY)
  // =========================================================================
  const sigLabels = [
    'Signature of Individual',
    'Signature of Supervisor',
    'Signature of Incharge',
  ];
  const sigGap = 10;
  const sigColW = (innerW - sigGap * 2) / 3;
  const sigTopY = y + 4;
  const remainingHeight = pageHeight - outerMargin - 9 - sigTopY;
  const sigBlankSpace = Math.max(7, Math.min(15, remainingHeight)); // Handwritten space above each line
  const sigLineY = sigTopY + sigBlankSpace;

  sigLabels.forEach((label, idx) => {
    const sx = innerX + idx * (sigColW + sigGap);
    setDraw(BLACK);
    doc.setLineWidth(0.35);
    doc.line(sx, sigLineY, sx + sigColW, sigLineY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    setText(BLACK);
    doc.text(label, sx + sigColW / 2, sigLineY + 4.5, { align: 'center' });
  });

  const finalOuterBottom = Math.min(pageHeight - outerMargin, sigLineY + 9);
  const outerH = finalOuterBottom - outerY;

  // Draw Outer Leave Pass Document Frame around all sections
  setDraw(SLATE_900);
  doc.setLineWidth(0.55);
  doc.roundedRect(outerX, outerY, outerW, outerH, 2.5, 2.5, 'S');

  return doc;
}

/**
 * Generates and directly initiates browser download of the single-copy A4 Portrait Leave Pass PDF.
 * Read-only operation: never modifies Firestore or creates/updates transactions or balances.
 */
export function downloadLeavePassPdf(data: LeavePassPdfData): string {
  const filename = buildLeavePassPdfFilename(
    data.employeeId,
    data.leaveStartDate,
    data.leaveEndDate
  );

  const doc = generateLeavePassPdfDocument(data);
  doc.save(filename);
  return filename;
}
