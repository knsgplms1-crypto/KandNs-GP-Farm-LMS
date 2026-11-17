import ExcelJS from 'exceljs';
import { EmployeeLeaveCardModel, LeaveCardQuotaCell } from './leaveCardUtils';

export function buildLeaveCardFilename(employeeId: string): string {
  const safeId = String(employeeId || 'Employee')
    .trim()
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, '_');
  return `Leave_Card_${safeId || 'Employee'}.xlsx`;
}

// Color Palette (ARGB hex strings for ExcelJS)
const COLORS = {
  TITLE_BG: 'FF14532D', // Deep forest green
  HEADER_BG: 'FF15803D', // Brand emerald/green header
  FY_BANNER_BG: 'FFDCFCE7', // Soft mint banner
  SUMMARY_TITLE_BG: 'FFECFDF5',
  LABEL_BG: 'FFF1F5F9', // Slate-100
  ZEBRA_BG: 'FFF8FAFC', // Slate-50
  WHITE: 'FFFFFFFF',
  TEXT_DARK: 'FF0F172A',
  TEXT_MUTED: 'FF475569',
  OPENING_LABEL: 'FF2563EB', // Blue-600
  OPENING_VALUE: 'FF1D4ED8', // Blue-700
  ASSIGNED_GREEN: 'FF15803D', // Emerald-700
  CLOSING_RED: 'FFDC2626', // Red-600
  BORDER_LIGHT: 'FFCBD5E1', // Slate-300
  BORDER_SEP: 'FF94A3B8', // Slate-400 (clear horizontal separator)
  BORDER_HEADER: 'FF14532D',
} as const;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  const MOD = 65521;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + bytes[i]) % MOD;
    b = (b + a) % MOD;
  }
  return ((b << 16) | a) >>> 0;
}

function uint32BE(val: number): [number, number, number, number] {
  return [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff];
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  chunk.set(uint32BE(data.length), 0);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = type.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crcVal = crc32(chunk.subarray(4, 8 + data.length));
  chunk.set(uint32BE(crcVal), 8 + data.length);
  return chunk;
}

function bytesToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Generates a crisp 2x Retina transparent RGBA PNG containing a red circular/oval border ring (#DC2626)
 * so Closing Balance values stay sharp, readable text underneath inside Microsoft Excel.
 */
function createRedCircleBorderPngBase64(): string {
  const width = 216;
  const height = 52;
  const stride = 1 + width * 4; // 1 filter byte + RGBA pixels per row
  const rawScanlines = new Uint8Array(height * stride);

  const cx = width / 2;
  const cy = height / 2;
  const rx = 98;
  const ry = 21;
  const halfStroke = 1.65;

  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    rawScanlines[rowStart] = 0; // PNG filter type 0 (None)

    for (let x = 0; x < width; x++) {
      const nx = (x + 0.5 - cx) / rx;
      const ny = (y + 0.5 - cy) / ry;
      const rNorm = Math.sqrt(nx * nx + ny * ny);
      const gx = nx / rx;
      const gy = ny / ry;
      const gLen = Math.sqrt(gx * gx + gy * gy) || 1;
      const approxDist = Math.abs(rNorm - 1) / gLen;

      const coverage = Math.max(0, Math.min(1, halfStroke + 0.65 - approxDist));
      if (coverage > 0) {
        const pxIdx = rowStart + 1 + x * 4;
        rawScanlines[pxIdx] = 220; // R (#DC2626)
        rawScanlines[pxIdx + 1] = 38; // G
        rawScanlines[pxIdx + 2] = 38; // B
        rawScanlines[pxIdx + 3] = Math.round(coverage * 255);
      }
    }
  }

  // Wrap rawScanlines inside a valid single uncompressed zlib stored block (length <= 65535)
  const rawLen = rawScanlines.length;
  const nlen = (~rawLen) & 0xffff;
  const zlibData = new Uint8Array(2 + 5 + rawLen + 4);
  zlibData[0] = 0x78;
  zlibData[1] = 0x01;
  zlibData[2] = 0x01; // BFINAL=1, BTYPE=00 (uncompressed)
  zlibData[3] = rawLen & 0xff;
  zlibData[4] = (rawLen >>> 8) & 0xff;
  zlibData[5] = nlen & 0xff;
  zlibData[6] = (nlen >>> 8) & 0xff;
  zlibData.set(rawScanlines, 7);
  zlibData.set(uint32BE(adler32(rawScanlines)), 7 + rawLen);

  const ihdrData = new Uint8Array(13);
  ihdrData.set(uint32BE(width), 0);
  ihdrData.set(uint32BE(height), 4);
  ihdrData[8] = 8; // Bit depth
  ihdrData[9] = 6; // Color type RGBA
  ihdrData[10] = 0; // Compression method
  ihdrData[11] = 0; // Filter method
  ihdrData[12] = 0; // Interlace method

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = makePngChunk('IHDR', ihdrData);
  const idat = makePngChunk('IDAT', zlibData);
  const iend = makePngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(sig.length + ihdr.length + idat.length + iend.length);
  let offset = 0;
  for (const part of [sig, ihdr, idat, iend]) {
    png.set(part, offset);
    offset += part.length;
  }

  return bytesToBase64(png);
}

const RED_CIRCLE_PNG_BASE64 = createRedCircleBorderPngBase64();

const THIN_BORDER_SIDE: Partial<ExcelJS.Border> = {
  style: 'thin',
  color: { argb: COLORS.BORDER_LIGHT },
};

const SEPARATOR_BORDER_SIDE: Partial<ExcelJS.Border> = {
  style: 'thin',
  color: { argb: COLORS.BORDER_SEP },
};

const TXN_BOTTOM_BORDER_SIDE: Partial<ExcelJS.Border> = {
  style: 'medium',
  color: { argb: COLORS.BORDER_SEP },
};

function applyAllBorders(
  cell: ExcelJS.Cell,
  side: Partial<ExcelJS.Border> = THIN_BORDER_SIDE
): void {
  cell.border = {
    top: side,
    left: side,
    bottom: side,
    right: side,
  };
}

function populateQuotaSubCells(
  ws: ExcelJS.Worksheet,
  wb: ExcelJS.Workbook,
  redCircleImgId: number,
  colIndex: number,
  rOpen: number,
  rAssgn: number,
  rClose: number,
  cellData: LeaveCardQuotaCell,
  rowBgArgb: string
): void {
  const fill: ExcelJS.Fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: rowBgArgb },
  };

  // 1. Opening Balance Sub-Cell (Blue when Case A; strictly empty in Case B)
  const openCell = ws.getCell(rOpen, colIndex);
  if (cellData.isAssigned && cellData.opening !== null) {
    openCell.value = {
      richText: [
        {
          font: { name: 'Calibri', size: 9, bold: true, color: { argb: COLORS.OPENING_LABEL } },
          text: 'Opening: ',
        },
        {
          font: { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.OPENING_VALUE } },
          text: String(cellData.opening),
        },
      ],
    };
  } else {
    openCell.value = null;
  }
  openCell.alignment = { horizontal: 'center', vertical: 'middle' };
  openCell.fill = fill;
  openCell.border = {
    top: THIN_BORDER_SIDE,
    left: THIN_BORDER_SIDE,
    right: THIN_BORDER_SIDE,
    bottom: SEPARATOR_BORDER_SIDE, // First horizontal separator line (always visible)
  };

  // 2. Assigned Sub-Cell (Green, larger font when Case A; strictly empty in Case B)
  const assgnCell = ws.getCell(rAssgn, colIndex);
  if (cellData.isAssigned && cellData.assigned !== null) {
    assgnCell.value = {
      richText: [
        {
          font: { name: 'Calibri', size: 9.5, bold: true, color: { argb: COLORS.ASSIGNED_GREEN } },
          text: 'Assigned: ',
        },
        {
          font: { name: 'Calibri', size: 12, bold: true, color: { argb: COLORS.ASSIGNED_GREEN } },
          text: String(cellData.assigned),
        },
      ],
    };
  } else {
    assgnCell.value = null;
  }
  assgnCell.alignment = { horizontal: 'center', vertical: 'middle' };
  assgnCell.fill = fill;
  assgnCell.border = {
    top: SEPARATOR_BORDER_SIDE,
    left: THIN_BORDER_SIDE,
    right: THIN_BORDER_SIDE,
    bottom: SEPARATOR_BORDER_SIDE, // Second horizontal separator line (always visible)
  };

  // 3. Closing Balance Sub-Cell (Always visible inside Red circular border)
  const closeCell = ws.getCell(rClose, colIndex);
  if (cellData.closing !== null) {
    closeCell.value = {
      richText: [
        {
          font: { name: 'Calibri', size: 9, bold: true, color: { argb: COLORS.CLOSING_RED } },
          text: 'Closing: ',
        },
        {
          font: { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.CLOSING_RED } },
          text: String(cellData.closing),
        },
      ],
    };
  } else {
    closeCell.value = {
      richText: [
        {
          font: { name: 'Calibri', size: 9, bold: true, color: { argb: COLORS.CLOSING_RED } },
          text: 'Closing',
        },
      ],
    };
  }
  closeCell.alignment = { horizontal: 'center', vertical: 'middle' };
  closeCell.fill = fill;
  closeCell.border = {
    top: SEPARATOR_BORDER_SIDE,
    left: THIN_BORDER_SIDE,
    right: THIN_BORDER_SIDE,
    bottom: TXN_BOTTOM_BORDER_SIDE,
  };

  // Anchor crisp Red Circular Border overlay centered in the Closing sub-cell
  if (wb && redCircleImgId >= 0) {
    ws.addImage(redCircleImgId, {
      tl: { col: colIndex - 1 + 0.08, row: rClose - 1 + 0.08 },
      ext: { width: 108, height: 26 },
      editAs: 'oneCell',
    });
  }
}

/**
 * Builds the formatted ExcelJS Workbook for an Employee Leave Card.
 * Preserves the exact 9 transaction columns and mirrors the Leave Card page values & styling.
 */
export function buildLeaveCardWorkbook(model: EmployeeLeaveCardModel): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = "K&N's GP Poultry Farms Leave Management System";
  wb.created = new Date();

  const redCircleImgId = wb.addImage({
    base64: RED_CIRCLE_PNG_BASE64,
    extension: 'png',
  });

  const ws = wb.addWorksheet('Leave Card', {
    views: [{ showGridLines: true }],
    pageSetup: {
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
    },
  });

  // Exact Nine-Column Width Configuration
  ws.columns = [
    { key: 'startDate', width: 24 }, // Col 1: Start Date / Summary Leave Type
    { key: 'endDate', width: 17 }, // Col 2: End Date / Summary Opening Balance
    { key: 'al', width: 18.5 }, // Col 3: AL / Summary Total Assigned
    { key: 'cl', width: 18.5 }, // Col 4: CL / Summary Closing Balance
    { key: 'sl', width: 18.5 }, // Col 5: SL
    { key: 'lwp', width: 12 }, // Col 6: LWP
    { key: 'mo', width: 16 }, // Col 7: MO
    { key: 'gl', width: 18 }, // Col 8: GL
    { key: 'islamic', width: 38 }, // Col 9: Islamic Holidays
  ];

  let curRow = 1;

  // =========================================================================
  // DOCUMENT TITLE BANNER
  // =========================================================================
  ws.mergeCells(curRow, 1, curRow, 9);
  const titleCell = ws.getCell(curRow, 1);
  titleCell.value = 'Leave Card';
  titleCell.font = { name: 'Calibri', size: 16, bold: true, color: { argb: COLORS.WHITE } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.TITLE_BG } };
  titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
  for (let c = 1; c <= 9; c++) {
    applyAllBorders(ws.getCell(curRow, c), { style: 'thin', color: { argb: COLORS.TITLE_BG } });
  }
  ws.getRow(curRow).height = 30;
  curRow++;

  // =========================================================================
  // SECTION ONE: EMPLOYEE INFORMATION (Compact Two-Row Side-by-Side Layout)
  // =========================================================================
  const empInfoRows = [
    [
      { label: 'Employee ID', val: model.employeeInfo.employeeId, isMono: true },
      { label: 'Employee Name', val: model.employeeInfo.employeeName, isMono: false },
    ],
    [
      { label: 'Designation', val: model.employeeInfo.designation, isMono: false },
      { label: 'Joining Date', val: model.employeeInfo.joiningDateDisplay, isMono: true },
    ],
  ];

  for (const pair of empInfoRows) {
    const lbl1 = ws.getCell(curRow, 1);
    lbl1.value = pair[0].label;
    lbl1.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.TEXT_MUTED } };
    lbl1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.LABEL_BG } };
    lbl1.alignment = { horizontal: 'left', vertical: 'middle' };
    applyAllBorders(lbl1);

    const val1 = ws.getCell(curRow, 2);
    val1.value = pair[0].val;
    val1.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: COLORS.TEXT_DARK } };
    val1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.WHITE } };
    val1.alignment = { horizontal: 'left', vertical: 'middle' };
    applyAllBorders(val1);

    const lbl2 = ws.getCell(curRow, 3);
    lbl2.value = pair[1].label;
    lbl2.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.TEXT_MUTED } };
    lbl2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.LABEL_BG } };
    lbl2.alignment = { horizontal: 'left', vertical: 'middle' };
    applyAllBorders(lbl2);

    ws.mergeCells(curRow, 4, curRow, 9);
    const val2 = ws.getCell(curRow, 4);
    val2.value = pair[1].val;
    val2.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: COLORS.TEXT_DARK } };
    val2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.WHITE } };
    val2.alignment = { horizontal: 'left', vertical: 'middle' };
    for (let c = 4; c <= 9; c++) {
      applyAllBorders(ws.getCell(curRow, c));
    }

    ws.getRow(curRow).height = 22;
    curRow++;
  }

  // Blank spacing row
  ws.getRow(curRow).height = 12;
  curRow++;

  if (model.sections.length === 0) {
    ws.mergeCells(curRow, 1, curRow, 9);
    const emptyCell = ws.getCell(curRow, 1);
    emptyCell.value = 'No Leave Transactions Found for This Employee.';
    emptyCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: COLORS.TEXT_MUTED } };
    emptyCell.alignment = { horizontal: 'center', vertical: 'middle' };
    for (let c = 1; c <= 9; c++) {
      applyAllBorders(ws.getCell(curRow, c));
    }
    ws.getRow(curRow).height = 28;
  } else {
    model.sections.forEach((section, secIdx) => {
      // ---------------------------------------------------------------------
      // FINANCIAL YEAR HEADING BANNER
      // ---------------------------------------------------------------------
      ws.mergeCells(curRow, 1, curRow, 9);
      const fyCell = ws.getCell(curRow, 1);
      fyCell.value = `Financial Year: ${section.financialYearDisplay}`;
      fyCell.font = { name: 'Calibri', size: 12, bold: true, color: { argb: COLORS.TITLE_BG } };
      fyCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.FY_BANNER_BG } };
      fyCell.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
      for (let c = 1; c <= 9; c++) {
        ws.getCell(curRow, c).border = {
          top: THIN_BORDER_SIDE,
          left: THIN_BORDER_SIDE,
          right: THIN_BORDER_SIDE,
          bottom: { style: 'medium', color: { argb: COLORS.HEADER_BG } },
        };
      }
      ws.getRow(curRow).height = 26;
      curRow++;

      // ---------------------------------------------------------------------
      // NINE-COLUMN TRANSACTION TABLE HEADER (Green Background, Bold White)
      // ---------------------------------------------------------------------
      const txnHeaders = [
        'Start Date',
        'End Date',
        'AL',
        'CL',
        'SL',
        'LWP',
        'MO',
        'GL',
        'Islamic Holidays',
      ];
      txnHeaders.forEach((headerText, idx) => {
        const colIdx = idx + 1;
        const hCell = ws.getCell(curRow, colIdx);
        hCell.value = headerText;
        hCell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: COLORS.WHITE } };
        hCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.HEADER_BG } };
        hCell.alignment = {
          horizontal: colIdx >= 3 && colIdx <= 6 ? 'center' : 'left',
          vertical: 'middle',
        };
        applyAllBorders(hCell, { style: 'thin', color: { argb: COLORS.BORDER_HEADER } });
      });
      ws.getRow(curRow).height = 24;
      curRow++;

      // ---------------------------------------------------------------------
      // CHRONOLOGICAL TRANSACTION ROWS (3 stacked sub-rows per txn for AL/CL/SL)
      // ---------------------------------------------------------------------
      section.transactions.forEach((txn, txnIdx) => {
        const rOpen = curRow;
        const rAssgn = curRow + 1;
        const rClose = curRow + 2;
        const rowBgArgb = txnIdx % 2 === 1 ? COLORS.ZEBRA_BG : COLORS.WHITE;
        const rowFill: ExcelJS.Fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: rowBgArgb },
        };

        // Helper for vertically merged columns (Start Date, End Date, LWP, MO, GL, Islamic Holidays)
        const setMergedTxnCell = (
          colIdx: number,
          val: string | number,
          opts: { align: 'left' | 'center'; bold?: boolean; wrapText?: boolean }
        ) => {
          ws.mergeCells(rOpen, colIdx, rClose, colIdx);
          const topCell = ws.getCell(rOpen, colIdx);
          topCell.value = val;
          topCell.font = {
            name: 'Calibri',
            size: 10,
            bold: opts.bold ?? true,
            color: { argb: COLORS.TEXT_DARK },
          };
          topCell.fill = rowFill;
          topCell.alignment = {
            horizontal: opts.align,
            vertical: 'middle',
            wrapText: opts.wrapText ?? false,
          };
          for (let rr = rOpen; rr <= rClose; rr++) {
            ws.getCell(rr, colIdx).fill = rowFill;
            ws.getCell(rr, colIdx).border = {
              top: rr === rOpen ? THIN_BORDER_SIDE : undefined,
              left: THIN_BORDER_SIDE,
              right: THIN_BORDER_SIDE,
              bottom: rr === rClose ? TXN_BOTTOM_BORDER_SIDE : undefined,
            };
          }
        };

        // Col 1: Start Date | Col 2: End Date
        setMergedTxnCell(1, txn.startDateDisplay, { align: 'left', bold: true });
        setMergedTxnCell(2, txn.endDateDisplay, { align: 'left', bold: true });

        // Col 3: AL | Col 4: CL | Col 5: SL (3 stacked sub-rows with exact Case A / Case B rules)
        populateQuotaSubCells(ws, wb, redCircleImgId, 3, rOpen, rAssgn, rClose, txn.al, rowBgArgb);
        populateQuotaSubCells(ws, wb, redCircleImgId, 4, rOpen, rAssgn, rClose, txn.cl, rowBgArgb);
        populateQuotaSubCells(ws, wb, redCircleImgId, 5, rOpen, rAssgn, rClose, txn.sl, rowBgArgb);

        // Col 6: LWP (numeric when present)
        setMergedTxnCell(6, txn.lwp !== null ? txn.lwp : '—', { align: 'center', bold: txn.lwp !== null });

        // Col 7: MO | Col 8: GL | Col 9: Islamic Holidays (multiline wrapped)
        setMergedTxnCell(7, txn.mo.length > 0 ? txn.mo.join('\n') : '—', {
          align: 'left',
          bold: txn.mo.length > 0,
          wrapText: true,
        });
        setMergedTxnCell(8, txn.gl.length > 0 ? txn.gl.join('\n') : '—', {
          align: 'left',
          bold: txn.gl.length > 0,
          wrapText: true,
        });
        setMergedTxnCell(
          9,
          txn.islamicHolidays.length > 0 ? txn.islamicHolidays.join('\n') : '—',
          {
            align: 'left',
            bold: txn.islamicHolidays.length > 0,
            wrapText: true,
          }
        );

        // Keep Closing sub-row at fixed 24pt so the red circular border aligns pixel-cleanly;
        // distribute any extra multiline height across Opening & Assigned sub-rows.
        const maxWrapLines = Math.max(
          1,
          txn.mo.length,
          txn.gl.length,
          txn.islamicHolidays.length
        );
        const neededTotalPt = Math.max(67, maxWrapLines * 17 + 12);
        const closePt = 24;
        const topTwoPt = neededTotalPt - closePt;
        const openPt = Math.floor(topTwoPt / 2);
        const assgnPt = topTwoPt - openPt;

        ws.getRow(rOpen).height = Math.max(20, openPt);
        ws.getRow(rAssgn).height = Math.max(23, assgnPt);
        ws.getRow(rClose).height = closePt;

        curRow += 3;
      });

      // Spacer row between transactions & FY summary
      ws.getRow(curRow).height = 10;
      curRow++;

      // ---------------------------------------------------------------------
      // FINANCIAL YEAR SUMMARY HEADING & TABLE
      // ---------------------------------------------------------------------
      ws.mergeCells(curRow, 1, curRow, 4);
      const sumTitleCell = ws.getCell(curRow, 1);
      sumTitleCell.value = `Financial Year Summary (${section.financialYearDisplay})`;
      sumTitleCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: COLORS.TITLE_BG } };
      sumTitleCell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: { argb: COLORS.SUMMARY_TITLE_BG },
      };
      sumTitleCell.alignment = { horizontal: 'left', vertical: 'middle' };
      for (let c = 1; c <= 4; c++) {
        applyAllBorders(ws.getCell(curRow, c));
      }
      ws.getRow(curRow).height = 22;
      curRow++;

      const summaryHeaders = ['Leave Type', 'Opening Balance', 'Total Assigned', 'Closing Balance'];
      summaryHeaders.forEach((hText, idx) => {
        const colIdx = idx + 1;
        const cell = ws.getCell(curRow, colIdx);
        cell.value = hText;
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.WHITE } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLORS.HEADER_BG } };
        cell.alignment = {
          horizontal: colIdx === 1 ? 'left' : 'right',
          vertical: 'middle',
        };
        applyAllBorders(cell, { style: 'thin', color: { argb: COLORS.BORDER_HEADER } });
      });
      ws.getRow(curRow).height = 22;
      curRow++;

      section.summary.forEach((sumRow, sIdx) => {
        const sBg = sIdx % 2 === 1 ? COLORS.ZEBRA_BG : COLORS.WHITE;
        const sFill: ExcelJS.Fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sBg } };

        const cType = ws.getCell(curRow, 1);
        cType.value = sumRow.leaveTypeLabel;
        cType.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.TEXT_DARK } };
        cType.fill = sFill;
        cType.alignment = { horizontal: 'left', vertical: 'middle' };
        applyAllBorders(cType);

        const cOpen = ws.getCell(curRow, 2);
        cOpen.value = sumRow.openingBalance !== null ? sumRow.openingBalance : '—';
        cOpen.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.TEXT_DARK } };
        cOpen.fill = sFill;
        cOpen.alignment = { horizontal: 'right', vertical: 'middle' };
        applyAllBorders(cOpen);

        const cAssgn = ws.getCell(curRow, 3);
        cAssgn.value = sumRow.totalAssigned;
        cAssgn.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.ASSIGNED_GREEN } };
        cAssgn.fill = sFill;
        cAssgn.alignment = { horizontal: 'right', vertical: 'middle' };
        applyAllBorders(cAssgn);

        const cClose = ws.getCell(curRow, 4);
        cClose.value = sumRow.closingBalance !== null ? sumRow.closingBalance : '—';
        cClose.font = { name: 'Calibri', size: 10, bold: true, color: { argb: COLORS.TEXT_DARK } };
        cClose.fill = sFill;
        cClose.alignment = { horizontal: 'right', vertical: 'middle' };
        applyAllBorders(cClose);

        ws.getRow(curRow).height = 20;
        curRow++;
      });

      // Clean visual separation between Financial Year sections
      if (secIdx < model.sections.length - 1) {
        ws.getRow(curRow).height = 14;
        curRow++;
        ws.getRow(curRow).height = 14;
        curRow++;
      }
    });
  }

  return wb;
}

/**
 * Generates and downloads a formatted Leave_Card_<EmployeeID>.xlsx file.
 */
export async function exportLeaveCardToExcel(model: EmployeeLeaveCardModel): Promise<string> {
  const wb = buildLeaveCardWorkbook(model);
  const filename = buildLeaveCardFilename(model.employeeInfo.employeeId);
  const buffer = await wb.xlsx.writeBuffer();

  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  return filename;
}
