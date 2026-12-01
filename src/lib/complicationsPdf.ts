import { jsPDF } from 'jspdf';
import { formatDateId } from './formatters';

export interface ComplicationPdfEpisode {
  date: string;
  shift: string;
  bedMachine: string;
  patientName: string;
  patientRm: string;
  detailText: string;
  time: string;
  advice: string;
  nurseName: string;
  verificationStatus: string;
}

export interface ComplicationPdfCategoryRow {
  category: string;
  count: number;
  pct: number;
  patientCount: number;
  approvedCount: number;
}

export interface ExportComplicationsPdfOptions {
  filename: string;
  periodLabel: string;
  statusLabel: string;
  totalEpisodes: number;
  affectedPatients: number;
  ratePct: number;
  totalActionsInScope: number;
  categories: ComplicationPdfCategoryRow[];
  episodes: ComplicationPdfEpisode[];
}

function pdfSafe(text: string): string {
  return (text || '')
    .replace(/\u2192/g, '->')
    .replace(/\u2022/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\xFF\n]/g, ' ');
}

function sanitizeFilename(title: string): string {
  const cleaned = (title || 'Data-Komplikasi-HD')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ');
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

export function exportComplicationsPdf(options: ExportComplicationsPdfOptions): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth(); // 297mm
  const pageH = doc.internal.pageSize.getHeight(); // 210mm
  const margin = 10;
  const contentW = pageW - margin * 2;
  const bottomLimit = pageH - 12;

  const drawPageHeader = (isFirst: boolean) => {
    doc.setFillColor(14, 58, 83);
    doc.rect(margin, margin, contentW, isFirst ? 18 : 12, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isFirst ? 11 : 9.5);
    doc.text(
      pdfSafe('REKAPITULASI KOMPLIKASI INTRA-HD UNIT HEMODIALISIS · RS HAPPY LAND'),
      margin + 4,
      margin + (isFirst ? 7 : 7.5)
    );

    if (isFirst) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.2);
      doc.text(
        pdfSafe(
          `Periode: ${options.periodLabel}  |  Status: ${options.statusLabel}  |  Total Kejadian: ${options.totalEpisodes}  |  Pasien Terdampak: ${options.affectedPatients} (${options.ratePct}% dari ${options.totalActionsInScope} tindakan)`
        ),
        margin + 4,
        margin + 13.5
      );
    }
  };

  drawPageHeader(true);
  let y = margin + 21;

  // Compact Category Breakdown Strip on Page 1
  if (options.categories.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.text(pdfSafe('Ringkasan per Jenis Komplikasi:'), margin, y + 3);
    y += 5;

    const topCats = options.categories.slice(0, 6);
    const colsPerRow = 3;
    const cellW = contentW / colsPerRow;
    const cellH = 7;

    topCats.forEach((cat, idx) => {
      const col = idx % colsPerRow;
      const row = Math.floor(idx / colsPerRow);
      const x = margin + col * cellW;
      const rowY = y + row * cellH;
      doc.setDrawColor(226, 232, 240);
      doc.setFillColor(248, 250, 252);
      doc.rect(x, rowY, cellW - 2, cellH - 1, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      doc.text(pdfSafe(cat.category), x + 2.5, rowY + 4.1);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(180, 28, 56);
      doc.text(
        pdfSafe(`${cat.count} kasus (${cat.pct}%)`),
        x + cellW - 4.5,
        rowY + 4.1,
        { align: 'right' }
      );
    });

    y += Math.ceil(topCats.length / colsPerRow) * cellH + 3;
  }

  // Detail Table
  const cols = [
    { label: 'No', width: 9, align: 'center' as const },
    { label: 'Tgl / Shift', width: 26, align: 'left' as const },
    { label: 'Bed', width: 15, align: 'center' as const },
    { label: 'Pasien / No. RM', width: 45, align: 'left' as const },
    { label: 'Komplikasi Intra-HD', width: 58, align: 'left' as const },
    { label: 'Jam', width: 14, align: 'center' as const },
    { label: 'Tindakan & Advis DPJP', width: 65, align: 'left' as const },
    { label: 'Perawat', width: 27, align: 'left' as const },
    { label: 'Status', width: 18, align: 'center' as const },
  ];

  const drawTableHead = () => {
    doc.setFillColor(27, 79, 110);
    doc.rect(margin, y, contentW, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.3);
    doc.setTextColor(255, 255, 255);
    let x = margin;
    for (const c of cols) {
      const textX = c.align === 'center' ? x + c.width / 2 : x + 2;
      doc.text(pdfSafe(c.label), textX, y + 4.9, {
        align: c.align === 'center' ? 'center' : 'left',
      });
      x += c.width;
    }
    y += 7.5;
  };

  drawTableHead();

  options.episodes.forEach((ep, idx) => {
    const patientLines = doc.splitTextToSize(
      pdfSafe(`${ep.patientName}\nRM ${ep.patientRm || '-'}`),
      cols[3].width - 4
    );
    const compLines = doc.splitTextToSize(pdfSafe(ep.detailText), cols[4].width - 4);
    const adviceLines = doc.splitTextToSize(pdfSafe(ep.advice || '-'), cols[6].width - 4);
    const nurseLines = doc.splitTextToSize(pdfSafe(ep.nurseName || '-'), cols[7].width - 4);
    const dateShiftLines = [pdfSafe(formatDateId(ep.date)), pdfSafe(`Shift ${ep.shift}`)];

    const maxLines = Math.max(
      dateShiftLines.length,
      patientLines.length,
      compLines.length,
      adviceLines.length,
      nurseLines.length,
      1
    );
    const rowH = Math.max(8, maxLines * 3.8 + 3);

    if (y + rowH > bottomLimit) {
      doc.addPage();
      drawPageHeader(false);
      y = margin + 15;
      drawTableHead();
    }

    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, contentW, rowH, 'F');
    }

    doc.setDrawColor(226, 232, 240);
    doc.line(margin, y + rowH, margin + contentW, y + rowH);

    let x = margin;
    doc.setFontSize(7.3);
    doc.setTextColor(30, 41, 59);

    // No
    doc.setFont('helvetica', 'bold');
    doc.text(String(idx + 1), x + cols[0].width / 2, y + 4.6, { align: 'center' });
    x += cols[0].width;

    // Tgl / Shift
    doc.setFont('helvetica', 'normal');
    doc.text(dateShiftLines, x + 2, y + 4.4);
    x += cols[1].width;

    // Bed
    doc.setFont('helvetica', 'bold');
    doc.text(pdfSafe(ep.bedMachine), x + cols[2].width / 2, y + 4.6, { align: 'center' });
    x += cols[2].width;

    // Pasien
    doc.setFont('helvetica', 'normal');
    doc.text(patientLines, x + 2, y + 4.4);
    x += cols[3].width;

    // Komplikasi
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(180, 28, 56);
    doc.text(compLines, x + 2, y + 4.4);
    doc.setTextColor(30, 41, 59);
    x += cols[4].width;

    // Jam
    doc.setFont('helvetica', 'normal');
    doc.text(pdfSafe(ep.time || '-'), x + cols[5].width / 2, y + 4.6, { align: 'center' });
    x += cols[5].width;

    // Advis
    doc.text(adviceLines, x + 2, y + 4.4);
    x += cols[6].width;

    // Perawat
    doc.text(nurseLines, x + 2, y + 4.4);
    x += cols[7].width;

    // Status
    doc.text(pdfSafe(ep.verificationStatus || '-'), x + cols[8].width / 2, y + 4.6, {
      align: 'center',
    });

    y += rowH;
  });

  // Page footer count
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      pdfSafe(`Dicetak dari HemoLog HDHL · Halaman ${p}/${totalPages}`),
      pageW - margin,
      pageH - 5,
      { align: 'right' }
    );
  }

  doc.save(sanitizeFilename(options.filename));
}
