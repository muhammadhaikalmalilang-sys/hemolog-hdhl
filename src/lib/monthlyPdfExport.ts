import { jsPDF } from 'jspdf';
import { sanitizePdfFilename } from '../hooks/useF4OnePagePrint';

// Indonesian F4 / Folio Landscape dimensions in mm
const F4_PAGE_W = 330;
const F4_PAGE_H = 215;
const MARGIN_X = 6;
const MARGIN_TOP = 6;
const MARGIN_BOTTOM = 9;
const CONTENT_W = F4_PAGE_W - MARGIN_X * 2; // 318 mm
const MAX_Y = F4_PAGE_H - MARGIN_BOTTOM; // 206 mm

export interface MonthlyPdfDayGroup {
  label: string;
  dayCount: number;
}

export interface MonthlyPdfSection {
  title: string;
  items: Array<{
    id: string;
    category: string;
    description: string;
    standard: string;
    dailyValues: number[];
    total: number;
    pct: number;
    keterangan: string;
  }>;
}

export interface MonthlyPdfCustomRow {
  no: string;
  category: string;
  description: string;
  standard: string;
  dailyDisplay: string[];
  totalDisplay: string;
  pctDisplay: string;
  keterangan: string;
}

export interface MonthlyPdfSignatureInfo {
  signed: boolean;
  signerName: string;
  metaLine: string;
  sigCode?: string;
  fallbackName: string;
  nip: string;
}

export interface MonthlyPdfStaffPayload {
  reportTitle: string;
  staffName: string;
  staffNip: string;
  staffRoleLabel: string;
  staffRoleSignatureTitle: string;
  verifierRoleTitle: string;
  unsignedVerifierLabel: string;
  monthSlashLabel: string;
  periodRangeLabel: string;
  activeWorkDays: number;
  verifiedPatientCount: number;
  shiftSummaryText: string;
  daysInMonth: string[];
  dayGroups: MonthlyPdfDayGroup[];
  dayActiveFlags: boolean[];
  dailyPatientCounts: number[];
  dailyPatientEntries: Array<{
    dateLabel: string;
    patientNames: string[];
  }>;
  sections: MonthlyPdfSection[];
  customRows: MonthlyPdfCustomRow[];
  dailyGrandTotals: number[];
  grandTotal: number;
  grandPct: number;
  maxGrandTotal: number;
  nurseSignature: MonthlyPdfSignatureInfo;
  verifierSignature: MonthlyPdfSignatureInfo;
}

/**
 * Normalizes Unicode glyphs outside standard PDF WinAnsi encoding so Helvetica
 * always renders crisp, readable characters without glyph corruption.
 */
function safePdfText(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  return String(raw)
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/≠/g, '!=')
    .replace(/±/g, '+/-')
    .replace(/×/g, 'x')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/•/g, '-')
    .replace(/✓/g, 'OK')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, ' ')
    .trim();
}

type RGB = [number, number, number];

const COLOR_NAVY: RGB = [30, 58, 95];
const COLOR_NAVY_ALT: RGB = [22, 75, 117];
const COLOR_NAVY_LIGHT: RGB = [39, 75, 122];
const COLOR_TEAL_HEADER: RGB = [15, 107, 118];
const COLOR_SUMMARY_BG: RGB = [238, 244, 251];
const COLOR_SECTION_BG: RGB = [227, 237, 247];
const COLOR_TEAL_CELL_BG: RGB = [240, 253, 250];
const COLOR_SKY_CELL_BG: RGB = [240, 249, 255];
const COLOR_AMBER_BG: RGB = [255, 250, 240];
const COLOR_WHITE: RGB = [255, 255, 255];
const COLOR_BORDER: RGB = [148, 163, 184];
const COLOR_BORDER_LIGHT: RGB = [203, 213, 225];
const COLOR_AMBER_SPLIT: RGB = [252, 211, 77];
const COLOR_TEXT_DARK: RGB = [15, 23, 42];
const COLOR_TEXT_MUTED: RGB = [71, 85, 105];
const COLOR_TEXT_TEAL: RGB = [17, 94, 89];
const COLOR_TEXT_NAVY: RGB = [14, 78, 120];
const COLOR_SIG_SKY_BG: RGB = [240, 249, 255];
const COLOR_SIG_SKY_BORDER: RGB = [125, 211, 252];
const COLOR_SIG_EMERALD_BG: RGB = [236, 253, 245];
const COLOR_SIG_EMERALD_BORDER: RGB = [110, 231, 183];
const COLOR_TEXT_EMERALD: RGB = [4, 120, 87];

interface ColLayout {
  noX: number;
  noW: number;
  catX: number;
  catW: number;
  descX: number;
  descW: number;
  spoX: number;
  spoW: number;
  daysX: number;
  dayW: number;
  totX: number;
  totW: number;
  pctX: number;
  pctW: number;
  ketX: number;
  ketW: number;
}

function buildColumnLayout(dayCount: number): ColLayout {
  const noW = 8.5;
  const catW = 29;
  const spoW = 38;
  const dayW = 4.6;
  const totW = 11;
  const pctW = 12;
  const ketW = 16;
  const daysTotalW = dayCount * dayW;
  const descW = CONTENT_W - (noW + catW + spoW + daysTotalW + totW + pctW + ketW);

  const noX = MARGIN_X;
  const catX = noX + noW;
  const descX = catX + catW;
  const spoX = descX + descW;
  const daysX = spoX + spoW;
  const totX = daysX + daysTotalW;
  const pctX = totX + totW;
  const ketX = pctX + pctW;

  return {
    noX,
    noW,
    catX,
    catW,
    descX,
    descW,
    spoX,
    spoW,
    daysX,
    dayW,
    totX,
    totW,
    pctX,
    pctW,
    ketX,
    ketW,
  };
}

function setFill(doc: jsPDF, rgb: RGB) {
  doc.setFillColor(rgb[0], rgb[1], rgb[2]);
}

function setDraw(doc: jsPDF, rgb: RGB) {
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
}

function setTextCol(doc: jsPDF, rgb: RGB) {
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
}

function drawStaffHeader(doc: jsPDF, data: MonthlyPdfStaffPayload): number {
  let y = MARGIN_TOP + 3.8;

  // Title
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  setTextCol(doc, COLOR_TEXT_DARK);
  doc.text(safePdfText(data.reportTitle).toUpperCase(), F4_PAGE_W / 2, y, {
    align: 'center',
  });
  y += 4.3;

  doc.setFontSize(8.5);
  setTextCol(doc, COLOR_TEXT_MUTED);
  doc.text(
    'UNIT PELAYANAN HEMODIALISIS (DIALYSIS CENTER) - RS HAPPY LAND MEDICAL CENTRE',
    F4_PAGE_W / 2,
    y,
    { align: 'center' }
  );
  y += 2.2;

  setDraw(doc, COLOR_NAVY);
  doc.setLineWidth(0.55);
  doc.line(MARGIN_X, y, MARGIN_X + CONTENT_W, y);
  y += 3.8;

  // Metadata 2-column block
  const leftX = MARGIN_X;
  const leftLabelW = 28;
  const rightX = MARGIN_X + CONTENT_W / 2 + 4;
  const rightLabelW = 34;

  const leftRows: Array<[string, string, boolean]> = [
    ['Nama Staff', safePdfText(data.staffName).toUpperCase(), true],
    ['NIP / NIRA', safePdfText(data.staffNip || '-'), false],
    ['Jabatan / Akses', safePdfText(data.staffRoleLabel), false],
  ];
  const rightRows: Array<[string, string, boolean]> = [
    ['Bulan / Periode', safePdfText(data.monthSlashLabel), true],
    [
      'Rekap Terverifikasi',
      `${data.activeWorkDays} Hari Kerja · ${data.verifiedPatientCount} Pasien Kelolaan Disahkan`,
      true,
    ],
    ['Jumlah Shift', safePdfText(data.shiftSummaryText), false],
  ];

  doc.setFontSize(8);
  setTextCol(doc, COLOR_TEXT_DARK);
  for (let i = 0; i < 3; i++) {
    const rowY = y + i * 3.8;
    const [lLabel, lVal, lBold] = leftRows[i];
    doc.setFont('helvetica', 'bold');
    doc.text(lLabel, leftX, rowY);
    doc.text(':', leftX + leftLabelW, rowY);
    doc.setFont('helvetica', lBold ? 'bold' : 'normal');
    doc.text(lVal, leftX + leftLabelW + 2.5, rowY, { maxWidth: CONTENT_W / 2 - leftLabelW - 4 });

    const [rLabel, rVal, rBold] = rightRows[i];
    doc.setFont('helvetica', 'bold');
    doc.text(rLabel, rightX, rowY);
    doc.text(':', rightX + rightLabelW, rowY);
    doc.setFont('helvetica', rBold ? 'bold' : 'normal');
    doc.text(rVal, rightX + rightLabelW + 2.5, rowY, {
      maxWidth: CONTENT_W / 2 - rightLabelW - 6,
    });
  }

  return y + 3 * 3.8 + 1.2;
}

function drawContinuationBanner(doc: jsPDF, data: MonthlyPdfStaffPayload): number {
  const y = MARGIN_TOP + 3.2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  setTextCol(doc, COLOR_NAVY);
  doc.text(
    safePdfText(
      `LANJUTAN LAPORAN BULANAN - ${data.staffName.toUpperCase()} (NIP: ${data.staffNip || '-'})`
    ),
    MARGIN_X,
    y
  );
  doc.setFont('helvetica', 'normal');
  setTextCol(doc, COLOR_TEXT_MUTED);
  doc.text(safePdfText(data.monthSlashLabel), MARGIN_X + CONTENT_W, y, { align: 'right' });

  setDraw(doc, COLOR_NAVY);
  doc.setLineWidth(0.35);
  doc.line(MARGIN_X, y + 1.4, MARGIN_X + CONTENT_W, y + 1.4);
  return y + 3;
}

function drawTableHeader(
  doc: jsPDF,
  data: MonthlyPdfStaffPayload,
  cols: ColLayout,
  startY: number,
  includePatientSummaryRow: boolean
): number {
  const row1H = 5.6;
  const row2H = 5.4;
  const totalHeadH = row1H + row2H;

  doc.setLineWidth(0.2);

  // Left spanning headers (rowSpan = 2)
  const fixedCols: Array<{ x: number; w: number; label: string; align: 'center' | 'left' }> = [
    { x: cols.noX, w: cols.noW, label: 'NO', align: 'center' },
    { x: cols.catX, w: cols.catW, label: 'KATEGORI FASE\nASUHAN', align: 'left' },
    {
      x: cols.descX,
      w: cols.descW,
      label: 'URAIAN KEGIATAN SPESIFIK PERAWAT HEMODIALISIS',
      align: 'left',
    },
    { x: cols.spoX, w: cols.spoW, label: 'STANDAR SPO /\nINDIKATOR MUTU', align: 'left' },
  ];

  for (const fc of fixedCols) {
    setFill(doc, COLOR_NAVY);
    setDraw(doc, COLOR_BORDER);
    doc.rect(fc.x, startY, fc.w, totalHeadH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    setTextCol(doc, COLOR_WHITE);
    const lines = doc.splitTextToSize(fc.label, fc.w - 2.4) as string[];
    const textBlockH = lines.length * 3.1;
    const baseY = startY + (totalHeadH - textBlockH) / 2 + 2.4;
    lines.forEach((ln, idx) => {
      doc.text(
        ln,
        fc.align === 'center' ? fc.x + fc.w / 2 : fc.x + 1.3,
        baseY + idx * 3.1,
        { align: fc.align }
      );
    });
  }

  // Month Group headers (row 1 above days)
  let groupCursorX = cols.daysX;
  data.dayGroups.forEach((grp, gIdx) => {
    const grpW = grp.dayCount * cols.dayW;
    setFill(doc, gIdx > 0 ? COLOR_NAVY_ALT : COLOR_NAVY);
    setDraw(doc, COLOR_BORDER);
    doc.rect(groupCursorX, startY, grpW, row1H, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    setTextCol(doc, COLOR_WHITE);
    doc.text(safePdfText(grp.label).toUpperCase(), groupCursorX + grpW / 2, startY + 3.8, {
      align: 'center',
    });
    if (gIdx > 0) {
      setDraw(doc, COLOR_AMBER_SPLIT);
      doc.setLineWidth(0.5);
      doc.line(groupCursorX, startY, groupCursorX, startY + row1H);
      doc.setLineWidth(0.2);
    }
    groupCursorX += grpW;
  });

  // Day numbers (row 2)
  data.daysInMonth.forEach((dateStr, idx) => {
    const x = cols.daysX + idx * cols.dayW;
    const dayNum = Number(dateStr.slice(8, 10));
    const isActive = data.dayActiveFlags[idx];
    const isSplitBoundary = idx > 0 && dayNum === 1 && data.dayGroups.length > 1;

    setFill(doc, isActive ? COLOR_TEAL_HEADER : COLOR_NAVY_LIGHT);
    setDraw(doc, COLOR_BORDER);
    doc.rect(x, startY + row1H, cols.dayW, row2H, 'FD');

    if (isSplitBoundary) {
      setDraw(doc, COLOR_AMBER_SPLIT);
      doc.setLineWidth(0.5);
      doc.line(x, startY + row1H, x, startY + totalHeadH);
      doc.setLineWidth(0.2);
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    setTextCol(doc, COLOR_WHITE);
    doc.text(
      String(Number.isFinite(dayNum) && dayNum > 0 ? dayNum : idx + 1),
      x + cols.dayW / 2,
      startY + row1H + 3.7,
      { align: 'center' }
    );
  });

  // Right spanning headers (rowSpan = 2)
  const rightCols: Array<{ x: number; w: number; label: string }> = [
    { x: cols.totX, w: cols.totW, label: 'TOTAL' },
    { x: cols.pctX, w: cols.pctW, label: '%\nCAPAIAN' },
    { x: cols.ketX, w: cols.ketW, label: 'KETERANGAN' },
  ];

  for (const rc of rightCols) {
    setFill(doc, COLOR_NAVY);
    setDraw(doc, COLOR_BORDER);
    doc.rect(rc.x, startY, rc.w, totalHeadH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    setTextCol(doc, COLOR_WHITE);
    const lines = doc.splitTextToSize(rc.label, rc.w - 1.5) as string[];
    const textBlockH = lines.length * 3;
    const baseY = startY + (totalHeadH - textBlockH) / 2 + 2.3;
    lines.forEach((ln, idx) => {
      doc.text(ln, rc.x + rc.w / 2, baseY + idx * 3, { align: 'center' });
    });
  }

  let curY = startY + totalHeadH;

  if (includePatientSummaryRow) {
    const sumH = 5.4;
    const labelSpanW = cols.noW + cols.catW + cols.descW;
    setFill(doc, COLOR_SUMMARY_BG);
    setDraw(doc, COLOR_BORDER);
    doc.rect(cols.noX, curY, labelSpanW, sumH, 'FD');
    doc.rect(cols.spoX, curY, cols.spoW, sumH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    setTextCol(doc, COLOR_NAVY);
    doc.text(
      'JUMLAH PASIEN KELOLAAN TERVERIFIKASI PER HARI',
      cols.noX + labelSpanW - 1.8,
      curY + 3.7,
      { align: 'right' }
    );
    doc.setFont('helvetica', 'normal');
    setTextCol(doc, COLOR_TEXT_MUTED);
    doc.text('Harian', cols.spoX + cols.spoW / 2, curY + 3.7, { align: 'center' });

    data.dailyPatientCounts.forEach((cnt, idx) => {
      const x = cols.daysX + idx * cols.dayW;
      setFill(doc, cnt > 0 ? COLOR_TEAL_CELL_BG : COLOR_SUMMARY_BG);
      setDraw(doc, COLOR_BORDER);
      doc.rect(x, curY, cols.dayW, sumH, 'FD');
      if (cnt > 0) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.2);
        setTextCol(doc, COLOR_TEXT_TEAL);
        doc.text(String(cnt), x + cols.dayW / 2, curY + 3.7, { align: 'center' });
      }
    });

    setFill(doc, COLOR_SUMMARY_BG);
    setDraw(doc, COLOR_BORDER);
    doc.rect(cols.totX, curY, cols.totW, sumH, 'FD');
    doc.rect(cols.pctX, curY, cols.pctW, sumH, 'FD');
    doc.rect(cols.ketX, curY, cols.ketW, sumH, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    setTextCol(doc, COLOR_NAVY);
    doc.text(String(data.verifiedPatientCount), cols.totX + cols.totW / 2, curY + 3.7, {
      align: 'center',
    });
    doc.text('-', cols.pctX + cols.pctW / 2, curY + 3.7, { align: 'center' });
    doc.setFontSize(6.5);
    doc.text('Pasien Sah', cols.ketX + cols.ketW / 2, curY + 3.7, { align: 'center' });

    curY += sumH;
  }

  return curY;
}

function drawSectionRow(doc: jsPDF, title: string, y: number): number {
  const h = 5.4;
  setFill(doc, COLOR_SECTION_BG);
  setDraw(doc, COLOR_BORDER);
  doc.setLineWidth(0.2);
  doc.rect(MARGIN_X, y, CONTENT_W, h, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  setTextCol(doc, COLOR_NAVY);
  doc.text(safePdfText(title).toUpperCase(), MARGIN_X + 2, y + 3.8);
  return y + h;
}

interface PreparedRow {
  noLines: string[];
  catLines: string[];
  descLines: string[];
  spoLines: string[];
  ketLines: string[];
  height: number;
  dailyStrs: string[];
  dailyActive: boolean[];
  totalStr: string;
  pctStr: string;
  accentBg: RGB;
  accentText: RGB;
}

function prepareActivityRow(
  doc: jsPDF,
  cols: ColLayout,
  input: {
    no: string;
    category: string;
    description: string;
    standard: string;
    dailyStrs: string[];
    dailyActive: boolean[];
    totalStr: string;
    pctStr: string;
    keterangan: string;
    accentBg: RGB;
    accentText: RGB;
  }
): PreparedRow {
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);

  const noLines = doc.splitTextToSize(safePdfText(input.no), cols.noW - 1.6) as string[];
  const catLines = doc.splitTextToSize(safePdfText(input.category), cols.catW - 2.4) as string[];
  const descLines = doc.splitTextToSize(
    safePdfText(input.description),
    cols.descW - 2.6
  ) as string[];
  const spoLines = doc.splitTextToSize(safePdfText(input.standard), cols.spoW - 2.4) as string[];
  const ketLines = doc.splitTextToSize(safePdfText(input.keterangan), cols.ketW - 1.8) as string[];

  const maxLines = Math.max(
    noLines.length,
    catLines.length,
    descLines.length,
    spoLines.length,
    ketLines.length,
    1
  );
  const lineH = 3.25;
  const height = Math.max(5.5, maxLines * lineH + 2.2);

  return {
    noLines,
    catLines,
    descLines,
    spoLines,
    ketLines,
    height,
    dailyStrs: input.dailyStrs,
    dailyActive: input.dailyActive,
    totalStr: safePdfText(input.totalStr),
    pctStr: safePdfText(input.pctStr),
    accentBg: input.accentBg,
    accentText: input.accentText,
  };
}

function drawActivityRow(
  doc: jsPDF,
  cols: ColLayout,
  row: PreparedRow,
  y: number,
  rowIdx: number
): number {
  const h = row.height;
  const baseBg: RGB = rowIdx % 2 === 0 ? COLOR_WHITE : [250, 252, 255];
  const lineH = 3.25;
  const textStartY = y + 3.4;

  doc.setLineWidth(0.18);
  setDraw(doc, COLOR_BORDER_LIGHT);

  // NO
  setFill(doc, baseBg);
  doc.rect(cols.noX, y, cols.noW, h, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.3);
  setTextCol(doc, COLOR_TEXT_DARK);
  row.noLines.forEach((ln, idx) =>
    doc.text(ln, cols.noX + cols.noW / 2, textStartY + idx * lineH, { align: 'center' })
  );

  // CATEGORY
  setFill(doc, baseBg);
  doc.rect(cols.catX, y, cols.catW, h, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  setTextCol(doc, COLOR_TEXT_DARK);
  row.catLines.forEach((ln, idx) => doc.text(ln, cols.catX + 1.3, textStartY + idx * lineH));

  // DESCRIPTION
  setFill(doc, baseBg);
  doc.rect(cols.descX, y, cols.descW, h, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.3);
  setTextCol(doc, COLOR_TEXT_DARK);
  row.descLines.forEach((ln, idx) => doc.text(ln, cols.descX + 1.3, textStartY + idx * lineH));

  // SPO STANDARD
  setFill(doc, baseBg);
  doc.rect(cols.spoX, y, cols.spoW, h, 'FD');
  doc.setFont('helvetica', 'italic');
  doc.setFontSize(7);
  setTextCol(doc, COLOR_TEXT_MUTED);
  row.spoLines.forEach((ln, idx) => doc.text(ln, cols.spoX + 1.3, textStartY + idx * lineH));

  // DAILY VALUES
  const midY = y + h / 2 + 1;
  row.dailyStrs.forEach((valStr, dIdx) => {
    const x = cols.daysX + dIdx * cols.dayW;
    const active = row.dailyActive[dIdx];
    setFill(doc, active ? row.accentBg : baseBg);
    doc.rect(x, y, cols.dayW, h, 'FD');
    if (active && valStr) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(valStr.length > 2 ? 6.4 : 7.3);
      setTextCol(doc, row.accentText);
      doc.text(valStr, x + cols.dayW / 2, midY, { align: 'center' });
    }
  });

  // TOTAL
  setFill(doc, baseBg);
  doc.rect(cols.totX, y, cols.totW, h, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  setTextCol(doc, COLOR_TEXT_DARK);
  doc.text(row.totalStr, cols.totX + cols.totW / 2, midY, { align: 'center' });

  // % CAPAIAN
  setFill(doc, baseBg);
  doc.rect(cols.pctX, y, cols.pctW, h, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.3);
  setTextCol(doc, COLOR_TEXT_DARK);
  doc.text(row.pctStr, cols.pctX + cols.pctW / 2, midY, { align: 'center' });

  // KETERANGAN
  setFill(doc, baseBg);
  doc.rect(cols.ketX, y, cols.ketW, h, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  setTextCol(doc, COLOR_TEXT_MUTED);
  const ketBlockH = row.ketLines.length * 2.9;
  const ketStartY = y + (h - ketBlockH) / 2 + 2.2;
  row.ketLines.forEach((ln, idx) =>
    doc.text(ln, cols.ketX + cols.ketW / 2, ketStartY + idx * 2.9, { align: 'center' })
  );

  return y + h;
}

function drawTotalFooterRow(doc: jsPDF, data: MonthlyPdfStaffPayload, cols: ColLayout, y: number): number {
  const h = 6;
  const labelSpanW = cols.noW + cols.catW + cols.descW;

  doc.setLineWidth(0.22);
  setDraw(doc, COLOR_BORDER);
  setFill(doc, COLOR_SUMMARY_BG);
  doc.rect(cols.noX, y, labelSpanW, h, 'FD');
  doc.rect(cols.spoX, y, cols.spoW, h, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  setTextCol(doc, COLOR_NAVY);
  doc.text(
    'TOTAL NILAI KEGIATAN TERVERIFIKASI PER HARI',
    cols.noX + labelSpanW - 1.8,
    y + 4,
    { align: 'right' }
  );
  doc.setFont('helvetica', 'normal');
  setTextCol(doc, COLOR_TEXT_MUTED);
  doc.text('Akumulasi', cols.spoX + cols.spoW / 2, y + 4, { align: 'center' });

  data.dailyGrandTotals.forEach((val, idx) => {
    const x = cols.daysX + idx * cols.dayW;
    setFill(doc, val > 0 ? [224, 242, 254] : COLOR_SUMMARY_BG);
    doc.rect(x, y, cols.dayW, h, 'FD');
    if (val > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      setTextCol(doc, COLOR_TEXT_NAVY);
      doc.text(String(val), x + cols.dayW / 2, y + 4, { align: 'center' });
    }
  });

  setFill(doc, COLOR_SUMMARY_BG);
  doc.rect(cols.totX, y, cols.totW, h, 'FD');
  doc.rect(cols.pctX, y, cols.pctW, h, 'FD');
  doc.rect(cols.ketX, y, cols.ketW, h, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  setTextCol(doc, COLOR_TEXT_DARK);
  doc.text(String(data.grandTotal), cols.totX + cols.totW / 2, y + 4, { align: 'center' });
  doc.text(`${data.grandPct}%`, cols.pctX + cols.pctW / 2, y + 4, { align: 'center' });
  doc.setFontSize(6.6);
  doc.text(`Maks: ${data.maxGrandTotal}`, cols.ketX + cols.ketW / 2, y + 4, { align: 'center' });

  return y + h;
}

function renderStaffReportToPdf(
  doc: jsPDF,
  data: MonthlyPdfStaffPayload,
  startOnNewPage: boolean
): void {
  if (startOnNewPage) {
    doc.addPage([F4_PAGE_H, F4_PAGE_W], 'landscape');
  }

  const cols = buildColumnLayout(data.daysInMonth.length);
  const pageNumbersForStaff: number[] = [];

  const registerCurrentPage = () => {
    pageNumbersForStaff.push(doc.getNumberOfPages());
  };

  registerCurrentPage();
  let curY = drawStaffHeader(doc, data);
  curY = drawTableHeader(doc, data, cols, curY, true);

  const openContinuationPage = () => {
    doc.addPage([F4_PAGE_H, F4_PAGE_W], 'landscape');
    registerCurrentPage();
    const contY = drawContinuationBanner(doc, data);
    return drawTableHeader(doc, data, cols, contY, false);
  };

  // Draw SPO Sections
  for (const section of data.sections) {
    const preparedRows = section.items.map((item) =>
      prepareActivityRow(doc, cols, {
        no: item.id,
        category: item.category,
        description: item.description,
        standard: item.standard,
        dailyStrs: item.dailyValues.map((v) => (v > 0 ? String(v) : '')),
        dailyActive: item.dailyValues.map((v) => v > 0),
        totalStr: String(item.total),
        pctStr: `${item.pct}%`,
        keterangan: item.keterangan,
        accentBg: COLOR_TEAL_CELL_BG,
        accentText: COLOR_TEXT_TEAL,
      })
    );

    const minFirstHeight = 5.4 + (preparedRows[0]?.height ?? 5.5);
    if (curY + minFirstHeight > MAX_Y) {
      curY = openContinuationPage();
    }
    curY = drawSectionRow(doc, section.title, curY);

    preparedRows.forEach((row, idx) => {
      if (curY + row.height > MAX_Y) {
        curY = openContinuationPage();
      }
      curY = drawActivityRow(doc, cols, row, curY, idx);
    });
  }

  // Draw Custom TTV / Additional Template Rows
  if (data.customRows.length > 0) {
    const preparedCustom = data.customRows.map((crow) =>
      prepareActivityRow(doc, cols, {
        no: crow.no,
        category: crow.category,
        description: crow.description,
        standard: crow.standard,
        dailyStrs: crow.dailyDisplay,
        dailyActive: crow.dailyDisplay.map((d) => Boolean(d)),
        totalStr: crow.totalDisplay,
        pctStr: crow.pctDisplay,
        keterangan: crow.keterangan,
        accentBg: COLOR_SKY_CELL_BG,
        accentText: COLOR_TEXT_NAVY,
      })
    );

    const minCustomH = 5.4 + (preparedCustom[0]?.height ?? 5.5);
    if (curY + minCustomH > MAX_Y) {
      curY = openContinuationPage();
    }
    curY = drawSectionRow(
      doc,
      'REKAPITULASI PENGINPUTAN TTV & KOLOM TAMBAHAN (SESUAI TEMPLATE LOGBOOK)',
      curY
    );

    preparedCustom.forEach((row, idx) => {
      if (curY + row.height > MAX_Y) {
        curY = openContinuationPage();
      }
      curY = drawActivityRow(doc, cols, row, curY, idx);
    });
  }

  // Draw Total Footer Row
  if (curY + 6 > MAX_Y) {
    curY = openContinuationPage();
  }
  curY = drawTotalFooterRow(doc, data, cols, curY);
  curY += 3;

  // Draw Readable Patient Names Summary Block (3-column grid so every name is 7.5pt clear)
  const activePatientDays = data.dailyPatientEntries.filter((d) => d.patientNames.length > 0);
  const gridCols = 3;
  const cellW = CONTENT_W / gridCols;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);

  const patientBlocks = activePatientDays.map((entry) => {
    const lineText = `${safePdfText(entry.dateLabel)}: ${entry.patientNames
      .map((n) => safePdfText(n))
      .join(', ')}`;
    const wrapped = doc.splitTextToSize(lineText, cellW - 4) as string[];
    return { wrapped, h: Math.max(4.6, wrapped.length * 3.1 + 1.6) };
  });

  const patientHeaderH = 5.2;
  const rowsOfBlocks: Array<{ items: typeof patientBlocks; rowH: number }> = [];
  for (let i = 0; i < patientBlocks.length; i += gridCols) {
    const slice = patientBlocks.slice(i, i + gridCols);
    const rowH = Math.max(...slice.map((s) => s.h));
    rowsOfBlocks.push({ items: slice, rowH });
  }

  const minPatientH = patientHeaderH + (rowsOfBlocks[0]?.rowH ?? 5.5);
  if (curY + minPatientH > MAX_Y) {
    doc.addPage([F4_PAGE_H, F4_PAGE_W], 'landscape');
    registerCurrentPage();
    curY = drawContinuationBanner(doc, data) + 1;
  }

  // Patient block header
  setFill(doc, COLOR_AMBER_BG);
  setDraw(doc, COLOR_BORDER);
  doc.setLineWidth(0.2);
  doc.rect(MARGIN_X, curY, CONTENT_W, patientHeaderH, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.4);
  setTextCol(doc, COLOR_NAVY);
  doc.text(
    `DAFTAR PASIEN KELOLAAN TERVERIFIKASI PER TANGGAL (${data.verifiedPatientCount} PASIEN DISAHKAN)`,
    MARGIN_X + 2,
    curY + 3.6
  );
  curY += patientHeaderH;

  if (rowsOfBlocks.length === 0) {
    setFill(doc, COLOR_WHITE);
    setDraw(doc, COLOR_BORDER_LIGHT);
    doc.rect(MARGIN_X, curY, CONTENT_W, 5.5, 'FD');
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(7.2);
    setTextCol(doc, COLOR_TEXT_MUTED);
    doc.text(
      'Belum ada pasien kelolaan berstatus Approved pada periode ini.',
      MARGIN_X + 2,
      curY + 3.8
    );
    curY += 5.5;
  } else {
    for (const blockRow of rowsOfBlocks) {
      if (curY + blockRow.rowH > MAX_Y) {
        doc.addPage([F4_PAGE_H, F4_PAGE_W], 'landscape');
        registerCurrentPage();
        curY = drawContinuationBanner(doc, data) + 1;
      }
      for (let c = 0; c < gridCols; c++) {
        const bx = MARGIN_X + c * cellW;
        setFill(doc, COLOR_WHITE);
        setDraw(doc, COLOR_BORDER_LIGHT);
        doc.rect(bx, curY, cellW, blockRow.rowH, 'FD');
        const cellItem = blockRow.items[c];
        if (cellItem) {
          doc.setFontSize(7.1);
          setTextCol(doc, COLOR_TEXT_DARK);
          cellItem.wrapped.forEach((ln, lIdx) => {
            doc.setFont('helvetica', lIdx === 0 ? 'bold' : 'normal');
            // Render entire line cleanly
            if (lIdx === 0) {
              const colonIdx = ln.indexOf(':');
              if (colonIdx > 0) {
                const prefix = ln.slice(0, colonIdx + 1);
                const rest = ln.slice(colonIdx + 1);
                doc.setFont('helvetica', 'bold');
                doc.text(prefix, bx + 1.8, curY + 3.3);
                const prefixW = doc.getTextWidth(prefix);
                doc.setFont('helvetica', 'normal');
                doc.text(rest, bx + 1.8 + prefixW, curY + 3.3);
                return;
              }
            }
            doc.setFont('helvetica', 'normal');
            doc.text(ln, bx + 1.8, curY + 3.3 + lIdx * 3.1);
          });
        }
      }
      curY += blockRow.rowH;
    }
  }

  // Digital Signature Block (keep together ~34mm)
  const sigBlockH = 34;
  curY += 4.5;
  if (curY + sigBlockH > MAX_Y) {
    doc.addPage([F4_PAGE_H, F4_PAGE_W], 'landscape');
    registerCurrentPage();
    curY = drawContinuationBanner(doc, data) + 2;
  }

  const sigColW = (CONTENT_W - 14) / 2;
  const sigBoxes: Array<{
    x: number;
    topLabel: string;
    roleTitle: string;
    sig: MonthlyPdfSignatureInfo;
    badgeHeader: string;
    unsignedLabel: string;
    bg: RGB;
    border: RGB;
    accent: RGB;
  }> = [
    {
      x: MARGIN_X,
      topLabel: 'Mengetahui & Menyatakan,',
      roleTitle: data.staffRoleSignatureTitle,
      sig: data.nurseSignature,
      badgeHeader: 'PENGESAHAN DIGITAL SAH',
      unsignedLabel: 'Belum disahkan secara digital',
      bg: COLOR_SIG_SKY_BG,
      border: COLOR_SIG_SKY_BORDER,
      accent: COLOR_TEXT_NAVY,
    },
    {
      x: MARGIN_X + sigColW + 14,
      topLabel: 'Diverifikasi & Disahkan oleh,',
      roleTitle: data.verifierRoleTitle,
      sig: data.verifierSignature,
      badgeHeader: 'DISETUJUI & DISAHKAN DIGITAL',
      unsignedLabel: data.unsignedVerifierLabel,
      bg: COLOR_SIG_EMERALD_BG,
      border: COLOR_SIG_EMERALD_BORDER,
      accent: COLOR_TEXT_EMERALD,
    },
  ];

  for (const box of sigBoxes) {
    const cx = box.x + sigColW / 2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    setTextCol(doc, COLOR_TEXT_DARK);
    doc.text(safePdfText(box.topLabel), cx, curY + 3.2, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.text(safePdfText(box.roleTitle), cx, curY + 7.2, { align: 'center' });

    const cardW = 76;
    const cardH = 14.5;
    const cardX = cx - cardW / 2;
    const cardY = curY + 9;

    if (box.sig.signed) {
      setFill(doc, box.bg);
      setDraw(doc, box.border);
      doc.setLineWidth(0.3);
      doc.roundedRect(cardX, cardY, cardW, cardH, 1.5, 1.5, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      setTextCol(doc, box.accent);
      doc.text(box.badgeHeader, cx, cardY + 3.6, { align: 'center' });

      doc.setFontSize(8);
      setTextCol(doc, COLOR_TEXT_DARK);
      doc.text(safePdfText(box.sig.signerName), cx, cardY + 7.4, {
        align: 'center',
        maxWidth: cardW - 4,
      });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      setTextCol(doc, box.accent);
      doc.text(safePdfText(box.sig.metaLine), cx, cardY + 10.7, {
        align: 'center',
        maxWidth: cardW - 4,
      });

      if (box.sig.sigCode) {
        setTextCol(doc, COLOR_TEXT_MUTED);
        doc.setFontSize(6.4);
        doc.text(safePdfText(box.sig.sigCode), cx, cardY + 13.5, { align: 'center' });
      }
    } else {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7.5);
      setTextCol(doc, COLOR_TEXT_MUTED);
      doc.text(safePdfText(box.unsignedLabel), cx, cardY + 8, { align: 'center' });
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    setTextCol(doc, COLOR_TEXT_DARK);
    doc.text(`( ${safePdfText(box.sig.fallbackName).toUpperCase()} )`, cx, curY + 27.8, {
      align: 'center',
    });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    setTextCol(doc, COLOR_TEXT_MUTED);
    doc.text(`NIP/NIRA: ${safePdfText(box.sig.nip || '-')}`, cx, curY + 31.6, {
      align: 'center',
    });
  }

  // Stamp clean page footers for this staff section
  const staffTotalPages = pageNumbersForStaff.length;
  pageNumbersForStaff.forEach((pageNum, idx) => {
    doc.setPage(pageNum);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    setTextCol(doc, COLOR_TEXT_MUTED);
    doc.text(
      safePdfText(
        `HemoLog HDHL · ${data.staffName} · Periode ${data.periodRangeLabel}`
      ),
      MARGIN_X,
      F4_PAGE_H - 4
    );
    doc.text(
      `Hal ${idx + 1} / ${staffTotalPages}`,
      F4_PAGE_W - MARGIN_X,
      F4_PAGE_H - 4,
      { align: 'right' }
    );
  });
}

export function exportSingleStaffMonthlyPdf(
  payload: MonthlyPdfStaffPayload,
  filename: string
): void {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [F4_PAGE_H, F4_PAGE_W],
    compress: true,
  });
  renderStaffReportToPdf(doc, payload, false);
  doc.save(sanitizePdfFilename(filename));
}

export async function exportAllStaffMonthlyPdf(
  payloads: MonthlyPdfStaffPayload[],
  filename: string,
  onProgress?: (current: number, total: number) => void
): Promise<void> {
  if (payloads.length === 0) return;

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [F4_PAGE_H, F4_PAGE_W],
    compress: true,
  });

  for (let i = 0; i < payloads.length; i++) {
    onProgress?.(i + 1, payloads.length);
    renderStaffReportToPdf(doc, payloads[i], i > 0);
    // Micro-yield every 4 staff so browser UI stays smooth even for large units
    if ((i + 1) % 4 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  doc.save(sanitizePdfFilename(filename));
}

export interface MonthlyPdfRecapRow {
  fullName: string;
  nip: string;
  roleLabel: string;
  activeDays: number;
  patientCount: number;
  grandTotal: number;
  maxGrandTotal: number;
  pct: number;
  approvalStatus: 'Sah Final' | 'Menunggu Ka. Ruang' | 'Menunggu Koord. Unit' | 'Belum Disahkan';
}

export interface MonthlyPdfRecapInput {
  monthSlashLabel: string;
  periodRangeLabel: string;
  spoPointCount: number;
  rows: MonthlyPdfRecapRow[];
}

export function exportMonthlyRecapPdf(
  input: MonthlyPdfRecapInput,
  filename: string
): void {
  const marginX = 10;
  const marginTop = 9;
  const marginBottom = 11;
  const contentW = F4_PAGE_W - marginX * 2; // 310 mm
  const maxY = F4_PAGE_H - marginBottom; // 204 mm

  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'mm',
    format: [F4_PAGE_H, F4_PAGE_W],
    compress: true,
  });

  // Column widths summing strictly to 310 mm
  const cols = [
    { key: 'no', label: 'NO', w: 12, align: 'center' as const },
    { key: 'name', label: 'NAMA PERAWAT & NIP', w: 78, align: 'left' as const },
    { key: 'role', label: 'JABATAN', w: 48, align: 'center' as const },
    { key: 'days', label: 'HARI DISAHKAN', w: 28, align: 'center' as const },
    { key: 'patients', label: 'PASIEN KELOLAAN', w: 32, align: 'center' as const },
    { key: 'spo', label: 'NILAI SPO / MAKS', w: 34, align: 'center' as const },
    { key: 'pct', label: '% CAPAIAN', w: 28, align: 'center' as const },
    { key: 'status', label: 'STATUS PENGESAHAN', w: 50, align: 'center' as const },
  ];

  const colX: number[] = [];
  let cx = marginX;
  for (const c of cols) {
    colX.push(cx);
    cx += c.w;
  }

  const totalPatients = input.rows.reduce((sum, r) => sum + r.patientCount, 0);
  const sahFinalCount = input.rows.filter((r) => r.approvalStatus === 'Sah Final').length;
  const scoredRows = input.rows.filter((r) => r.maxGrandTotal > 0);
  const avgPct =
    scoredRows.length > 0
      ? Math.round(scoredRows.reduce((sum, r) => sum + r.pct, 0) / scoredRows.length)
      : 0;

  const drawRecapHeader = (isContinuation: boolean): number => {
    let y = marginTop + 4;
    if (!isContinuation) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13.5);
      setTextCol(doc, COLOR_TEXT_DARK);
      doc.text(
        safePdfText(
          `DAFTAR REKAPITULASI CAPAIAN LOGBOOK SELURUH PERAWAT (${input.monthSlashLabel.toUpperCase()})`
        ),
        F4_PAGE_W / 2,
        y,
        { align: 'center' }
      );
      y += 5;

      doc.setFontSize(9.5);
      setTextCol(doc, COLOR_TEXT_MUTED);
      doc.text(
        'UNIT PELAYANAN HEMODIALISIS (DIALYSIS CENTER) - RS HAPPY LAND MEDICAL CENTRE',
        F4_PAGE_W / 2,
        y,
        { align: 'center' }
      );
      y += 3;

      setDraw(doc, COLOR_NAVY);
      doc.setLineWidth(0.6);
      doc.line(marginX, y, marginX + contentW, y);
      y += 5;

      // Summary Metadata Strip
      setFill(doc, COLOR_SUMMARY_BG);
      setDraw(doc, COLOR_BORDER_LIGHT);
      doc.setLineWidth(0.25);
      doc.roundedRect(marginX, y - 3.5, contentW, 8.5, 1.5, 1.5, 'FD');

      doc.setFontSize(8.8);
      doc.setFont('helvetica', 'bold');
      setTextCol(doc, COLOR_NAVY);
      doc.text(
        safePdfText(`Periode: ${input.periodRangeLabel} (${input.spoPointCount} Poin SPO)`),
        marginX + 4,
        y + 2
      );
      doc.text(
        safePdfText(
          `Total Staf: ${input.rows.length} Perawat  ·  Total Tindakan Sah: ${totalPatients} Pasien  ·  Rata-rata Capaian: ${avgPct}%  ·  Sah Final: ${sahFinalCount}/${input.rows.length}`
        ),
        marginX + contentW - 4,
        y + 2,
        { align: 'right' }
      );
      y += 7.5;
    } else {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      setTextCol(doc, COLOR_NAVY);
      doc.text(
        safePdfText(
          `LANJUTAN DAFTAR REKAPITULASI CAPAIAN LOGBOOK SELURUH PERAWAT (${input.monthSlashLabel})`
        ),
        marginX,
        y
      );
      y += 3;
      setDraw(doc, COLOR_NAVY);
      doc.setLineWidth(0.4);
      doc.line(marginX, y, marginX + contentW, y);
      y += 3;
    }

    // Table Header
    const headH = 10;
    doc.setLineWidth(0.25);
    cols.forEach((col, i) => {
      setFill(doc, COLOR_NAVY_ALT);
      setDraw(doc, [39, 96, 141]);
      doc.rect(colX[i], y, col.w, headH, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      setTextCol(doc, COLOR_WHITE);
      const tx = col.align === 'left' ? colX[i] + 3 : colX[i] + col.w / 2;
      doc.text(col.label, tx, y + 6.2, { align: col.align });
    });

    return y + headH;
  };

  let curY = drawRecapHeader(false);

  if (input.rows.length === 0) {
    setFill(doc, COLOR_WHITE);
    setDraw(doc, COLOR_BORDER_LIGHT);
    doc.rect(marginX, curY, contentW, 14, 'FD');
    doc.setFont('helvetica', 'italic');
    doc.setFontSize(9.5);
    setTextCol(doc, COLOR_TEXT_MUTED);
    doc.text('Belum ada data perawat pada direktori unit.', F4_PAGE_W / 2, curY + 8.5, {
      align: 'center',
    });
    curY += 14;
  } else {
    input.rows.forEach((item, idx) => {
      const rowH = 11.5;
      if (curY + rowH > maxY) {
        doc.addPage([F4_PAGE_H, F4_PAGE_W], 'landscape');
        curY = drawRecapHeader(true);
      }

      const rowBg: RGB = idx % 2 === 0 ? COLOR_WHITE : [248, 250, 252];
      const hasScore = item.maxGrandTotal > 0;
      doc.setLineWidth(0.2);
      setDraw(doc, COLOR_BORDER_LIGHT);

      // Draw base cells
      cols.forEach((col, i) => {
        setFill(doc, rowBg);
        doc.rect(colX[i], curY, col.w, rowH, 'FD');
      });

      // 0: NO
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      setTextCol(doc, COLOR_TEXT_MUTED);
      doc.text(String(idx + 1), colX[0] + cols[0].w / 2, curY + 7, { align: 'center' });

      // 1: NAMA PERAWAT & NIP
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.2);
      setTextCol(doc, COLOR_TEXT_DARK);
      doc.text(safePdfText(item.fullName).toUpperCase(), colX[1] + 3, curY + 4.8, {
        maxWidth: cols[1].w - 6,
      });
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      setTextCol(doc, COLOR_TEXT_MUTED);
      doc.text(`NIP: ${safePdfText(item.nip || '-')}`, colX[1] + 3, curY + 9.2, {
        maxWidth: cols[1].w - 6,
      });

      // 2: JABATAN
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.8);
      setTextCol(doc, COLOR_TEXT_DARK);
      doc.text(safePdfText(item.roleLabel), colX[2] + cols[2].w / 2, curY + 6.8, {
        align: 'center',
        maxWidth: cols[2].w - 4,
      });

      // 3: HARI DISAHKAN
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.text(`${item.activeDays} Hari`, colX[3] + cols[3].w / 2, curY + 6.8, {
        align: 'center',
      });

      // 4: PASIEN KELOLAAN
      doc.text(`${item.patientCount} Pasien`, colX[4] + cols[4].w / 2, curY + 6.8, {
        align: 'center',
      });

      // 5: NILAI SPO / MAKS
      doc.setFont('helvetica', 'normal');
      doc.text(
        hasScore ? `${item.grandTotal} / ${item.maxGrandTotal}` : '-',
        colX[5] + cols[5].w / 2,
        curY + 6.8,
        { align: 'center' }
      );

      // 6: % CAPAIAN (pill badge)
      if (hasScore) {
        const pctBg: RGB =
          item.pct >= 90 ? [236, 253, 245] : item.pct >= 75 ? [240, 249, 255] : [255, 251, 235];
        const pctFg: RGB =
          item.pct >= 90 ? [4, 120, 87] : item.pct >= 75 ? [11, 90, 142] : [180, 83, 9];
        const badgeW = 16;
        const badgeH = 6.2;
        const bx = colX[6] + (cols[6].w - badgeW) / 2;
        const by = curY + (rowH - badgeH) / 2;
        setFill(doc, pctBg);
        setDraw(doc, pctFg);
        doc.setLineWidth(0.2);
        doc.roundedRect(bx, by, badgeW, badgeH, 1.2, 1.2, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9);
        setTextCol(doc, pctFg);
        doc.text(`${item.pct}%`, colX[6] + cols[6].w / 2, curY + 6.9, { align: 'center' });
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(9);
        setTextCol(doc, COLOR_TEXT_MUTED);
        doc.text('-', colX[6] + cols[6].w / 2, curY + 6.8, { align: 'center' });
      }

      // 7: STATUS PENGESAHAN
      if (item.approvalStatus === 'Sah Final') {
        const bw = 38;
        const bh = 6.2;
        const bx = colX[7] + (cols[7].w - bw) / 2;
        const by = curY + (rowH - bh) / 2;
        setFill(doc, COLOR_SIG_EMERALD_BG);
        setDraw(doc, COLOR_SIG_EMERALD_BORDER);
        doc.setLineWidth(0.25);
        doc.roundedRect(bx, by, bw, bh, 1.2, 1.2, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        setTextCol(doc, COLOR_TEXT_EMERALD);
        doc.text('Sah Final', colX[7] + cols[7].w / 2, curY + 6.8, { align: 'center' });
      } else if (
        item.approvalStatus === 'Menunggu Ka. Ruang' ||
        item.approvalStatus === 'Menunggu Koord. Unit'
      ) {
        const bw = 42;
        const bh = 6.2;
        const bx = colX[7] + (cols[7].w - bw) / 2;
        const by = curY + (rowH - bh) / 2;
        setFill(doc, COLOR_SIG_SKY_BG);
        setDraw(doc, COLOR_SIG_SKY_BORDER);
        doc.setLineWidth(0.25);
        doc.roundedRect(bx, by, bw, bh, 1.2, 1.2, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.2);
        setTextCol(doc, COLOR_TEXT_NAVY);
        doc.text(safePdfText(item.approvalStatus), colX[7] + cols[7].w / 2, curY + 6.8, {
          align: 'center',
        });
      } else {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        setTextCol(doc, COLOR_TEXT_MUTED);
        doc.text('Belum Disahkan', colX[7] + cols[7].w / 2, curY + 6.8, { align: 'center' });
      }

      curY += rowH;
    });

    // Summary Totals Footer Row
    const totH = 9.5;
    if (curY + totH > maxY) {
      doc.addPage([F4_PAGE_H, F4_PAGE_W], 'landscape');
      curY = drawRecapHeader(true);
    }
    doc.setLineWidth(0.25);
    setDraw(doc, COLOR_BORDER);

    const spanLabelW = cols[0].w + cols[1].w + cols[2].w + cols[3].w;
    setFill(doc, COLOR_SUMMARY_BG);
    doc.rect(colX[0], curY, spanLabelW, totH, 'FD');
    doc.rect(colX[4], curY, cols[4].w, totH, 'FD');
    doc.rect(colX[5], curY, cols[5].w, totH, 'FD');
    doc.rect(colX[6], curY, cols[6].w, totH, 'FD');
    doc.rect(colX[7], curY, cols[7].w, totH, 'FD');

    const totalSpoVal = input.rows.reduce((sum, r) => sum + r.grandTotal, 0);
    const totalSpoMax = input.rows.reduce((sum, r) => sum + r.maxGrandTotal, 0);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    setTextCol(doc, COLOR_NAVY);
    doc.text(
      `TOTAL / REKAPITULASI UNIT (${input.rows.length} STAF)`,
      colX[0] + spanLabelW - 4,
      curY + 6,
      { align: 'right' }
    );
    doc.text(`${totalPatients} Pasien`, colX[4] + cols[4].w / 2, curY + 6, { align: 'center' });
    doc.text(
      totalSpoMax > 0 ? `${totalSpoVal} / ${totalSpoMax}` : '-',
      colX[5] + cols[5].w / 2,
      curY + 6,
      { align: 'center' }
    );
    doc.text(`${avgPct}% (Rata)`, colX[6] + cols[6].w / 2, curY + 6, { align: 'center' });
    doc.text(`${sahFinalCount} / ${input.rows.length} Sah Final`, colX[7] + cols[7].w / 2, curY + 6, {
      align: 'center',
    });
  }

  // Stamp crisp page footers
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    setTextCol(doc, COLOR_TEXT_MUTED);
    doc.text(
      safePdfText(
        `HemoLog HDHL · Rekapitulasi Capaian Logbook Seluruh Perawat · Periode ${input.periodRangeLabel}`
      ),
      marginX,
      F4_PAGE_H - 5
    );
    doc.text(`Hal ${p} / ${totalPages}`, F4_PAGE_W - marginX, F4_PAGE_H - 5, {
      align: 'right',
    });
  }

  doc.save(sanitizePdfFilename(filename));
}

