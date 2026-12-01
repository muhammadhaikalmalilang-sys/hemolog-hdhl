import { jsPDF } from 'jspdf';
import { formatDateId } from './formatters';

export interface TransfusionEpoPdfSessionRow {
  date: string;
  shift: string;
  bedMachine: string;
  patientName: string;
  patientRm: string;
  transfusionSummary: string;
  hasReaction: boolean;
  epoSummary: string;
  clinicalNote: string;
  nurseName: string;
  verificationStatus: string;
}

export interface TransfusionEpoPdfPatientRow {
  patientName: string;
  patientRm: string;
  transfusionSessions: number;
  totalBags: number;
  totalVolumeMl: number;
  reactionCount: number;
  epoSessions: number;
  totalEpoIu: number;
  lastComponent: string;
  lastEpo: string;
}

export interface ExportTransfusionEpoPdfOptions {
  filename: string;
  periodLabel: string;
  statusLabel: string;
  transfusionSessions: number;
  totalBags: number;
  totalVolumeMl: number;
  reactionCount: number;
  epoSessions: number;
  totalEpoIu: number;
  uniquePatients: number;
  componentBreakdown: Array<{ label: string; sessions: number; bags: number }>;
  epoBreakdown: Array<{ label: string; sessions: number; totalIu: number }>;
  sessions: TransfusionEpoPdfSessionRow[];
  patientSummaries: TransfusionEpoPdfPatientRow[];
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
  const cleaned = (title || 'Rekap-Transfusi-EPO-HD')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ');
  return cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
}

export function exportTransfusionEpoPdf(options: ExportTransfusionEpoPdfOptions): void {
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth(); // 297mm
  const pageH = doc.internal.pageSize.getHeight(); // 210mm
  const margin = 10;
  const contentW = pageW - margin * 2;
  const bottomLimit = pageH - 12;

  const drawPageHeader = (isFirst: boolean, subtitle?: string) => {
    doc.setFillColor(14, 58, 83);
    doc.rect(margin, margin, contentW, isFirst ? 18 : 12, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(isFirst ? 11 : 9.5);
    doc.text(
      pdfSafe(
        subtitle ||
          'REKAPITULASI TRANSFUSI DARAH & PEMBERIAN EPO UNIT HEMODIALISIS · RS HAPPY LAND'
      ),
      margin + 4,
      margin + (isFirst ? 7 : 7.5)
    );

    if (isFirst) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.1);
      const volStr =
        options.totalVolumeMl > 0 ? ` (${options.totalVolumeMl.toLocaleString('id-ID')} mL)` : '';
      const iuStr =
        options.totalEpoIu > 0 ? ` (${options.totalEpoIu.toLocaleString('id-ID')} IU)` : '';
      doc.text(
        pdfSafe(
          `Periode: ${options.periodLabel}  |  Status: ${options.statusLabel}  |  Transfusi: ${options.transfusionSessions} sesi (${options.totalBags} kantong${volStr})  |  Reaksi: ${options.reactionCount}  |  EPO: ${options.epoSessions} injeksi${iuStr}  |  Pasien: ${options.uniquePatients}`
        ),
        margin + 4,
        margin + 13.5
      );
    }
  };

  drawPageHeader(true);
  let y = margin + 21;

  // Compact Aggregate Summary Strip on Page 1
  const leftRows = options.componentBreakdown.slice(0, 4);
  const rightRows = options.epoBreakdown.slice(0, 4);
  if (leftRows.length > 0 || rightRows.length > 0) {
    const halfW = (contentW - 4) / 2;
    const maxRows = Math.max(leftRows.length, rightRows.length, 1);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    doc.text(pdfSafe('Ringkasan Komponen Darah:'), margin, y + 3);
    doc.text(pdfSafe('Ringkasan Preparat EPO:'), margin + halfW + 4, y + 3);
    y += 4.5;

    for (let i = 0; i < maxRows; i++) {
      const rowY = y + i * 6.5;
      const l = leftRows[i];
      if (l) {
        doc.setDrawColor(226, 232, 240);
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, rowY, halfW, 5.8, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.4);
        doc.setTextColor(15, 23, 42);
        doc.text(pdfSafe(l.label), margin + 2.5, rowY + 3.9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(180, 28, 56);
        doc.text(
          pdfSafe(`${l.sessions} sesi · ${l.bags} kantong`),
          margin + halfW - 2.5,
          rowY + 3.9,
          { align: 'right' }
        );
      }

      const r = rightRows[i];
      if (r) {
        const rx = margin + halfW + 4;
        doc.setDrawColor(226, 232, 240);
        doc.setFillColor(248, 250, 252);
        doc.rect(rx, rowY, halfW, 5.8, 'FD');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.4);
        doc.setTextColor(15, 23, 42);
        doc.text(pdfSafe(r.label), rx + 2.5, rowY + 3.9);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(4, 120, 87);
        doc.text(
          pdfSafe(
            r.totalIu > 0
              ? `${r.sessions} injeksi · ${r.totalIu.toLocaleString('id-ID')} IU`
              : `${r.sessions} injeksi`
          ),
          rx + halfW - 2.5,
          rowY + 3.9,
          { align: 'right' }
        );
      }
    }

    y += maxRows * 6.5 + 3.5;
  }

  // Detail Session Table
  const cols = [
    { label: 'No', width: 9, align: 'center' as const },
    { label: 'Tgl / Shift', width: 25, align: 'left' as const },
    { label: 'Bed', width: 14, align: 'center' as const },
    { label: 'Pasien / No. RM', width: 42, align: 'left' as const },
    { label: 'Transfusi Darah', width: 64, align: 'left' as const },
    { label: 'Pemberian EPO', width: 52, align: 'left' as const },
    { label: 'Catatan Klinis', width: 32, align: 'left' as const },
    { label: 'Perawat', width: 22, align: 'left' as const },
    { label: 'Status', width: 17, align: 'center' as const },
  ];

  const drawTableHead = () => {
    doc.setFillColor(27, 79, 110);
    doc.rect(margin, y, contentW, 7.5, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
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

  options.sessions.forEach((row, idx) => {
    const patientLines = doc.splitTextToSize(
      pdfSafe(`${row.patientName}\nRM ${row.patientRm || '-'}`),
      cols[3].width - 4
    );
    const transLines = doc.splitTextToSize(pdfSafe(row.transfusionSummary || '-'), cols[4].width - 4);
    const epoLines = doc.splitTextToSize(pdfSafe(row.epoSummary || '-'), cols[5].width - 4);
    const noteLines = doc.splitTextToSize(pdfSafe(row.clinicalNote || '-'), cols[6].width - 4);
    const nurseLines = doc.splitTextToSize(pdfSafe(row.nurseName || '-'), cols[7].width - 4);
    const dateShiftLines = [pdfSafe(formatDateId(row.date)), pdfSafe(`Shift ${row.shift}`)];

    const maxLines = Math.max(
      dateShiftLines.length,
      patientLines.length,
      transLines.length,
      epoLines.length,
      noteLines.length,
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
    doc.setFontSize(7.2);
    doc.setTextColor(30, 41, 59);

    doc.setFont('helvetica', 'bold');
    doc.text(String(idx + 1), x + cols[0].width / 2, y + 4.6, { align: 'center' });
    x += cols[0].width;

    doc.setFont('helvetica', 'normal');
    doc.text(dateShiftLines, x + 2, y + 4.4);
    x += cols[1].width;

    doc.setFont('helvetica', 'bold');
    doc.text(pdfSafe(row.bedMachine), x + cols[2].width / 2, y + 4.6, { align: 'center' });
    x += cols[2].width;

    doc.setFont('helvetica', 'normal');
    doc.text(patientLines, x + 2, y + 4.4);
    x += cols[3].width;

    if (row.hasReaction) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(180, 28, 56);
    } else if (row.transfusionSummary !== '-') {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
    } else {
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
    }
    doc.text(transLines, x + 2, y + 4.4);
    doc.setTextColor(30, 41, 59);
    x += cols[4].width;

    if (row.epoSummary !== '-') {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(4, 120, 87);
    } else {
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(100, 116, 139);
    }
    doc.text(epoLines, x + 2, y + 4.4);
    doc.setTextColor(30, 41, 59);
    doc.setFont('helvetica', 'normal');
    x += cols[5].width;

    doc.text(noteLines, x + 2, y + 4.4);
    x += cols[6].width;

    doc.text(nurseLines, x + 2, y + 4.4);
    x += cols[7].width;

    doc.text(pdfSafe(row.verificationStatus || '-'), x + cols[8].width / 2, y + 4.6, {
      align: 'center',
    });

    y += rowH;
  });

  // Patient Recap Section (if space or new page)
  if (options.patientSummaries.length > 0) {
    if (y + 28 > bottomLimit) {
      doc.addPage();
      drawPageHeader(
        false,
        `REKAPITULASI PER PASIEN TRANSFUSI DARAH & EPO · ${options.periodLabel}`
      );
      y = margin + 15;
    } else {
      y += 6;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(14, 58, 83);
      doc.text(pdfSafe('Rekapitulasi Kumulatif per Pasien'), margin, y + 3);
      y += 5;
    }

    const pCols = [
      { label: 'No', width: 9, align: 'center' as const },
      { label: 'Nama Pasien', width: 58, align: 'left' as const },
      { label: 'No. RM', width: 24, align: 'center' as const },
      { label: 'Sesi Transfusi', width: 25, align: 'center' as const },
      { label: 'Total Kantong', width: 25, align: 'center' as const },
      { label: 'Volume (mL)', width: 25, align: 'center' as const },
      { label: 'Reaksi', width: 18, align: 'center' as const },
      { label: 'Sesi EPO', width: 22, align: 'center' as const },
      { label: 'Total EPO (IU)', width: 29, align: 'center' as const },
      { label: 'Preparat / Komponen Terakhir', width: 42, align: 'left' as const },
    ];

    const drawPatientHead = () => {
      doc.setFillColor(27, 79, 110);
      doc.rect(margin, y, contentW, 7.2, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.1);
      doc.setTextColor(255, 255, 255);
      let px = margin;
      for (const c of pCols) {
        const textX = c.align === 'center' ? px + c.width / 2 : px + 2;
        doc.text(pdfSafe(c.label), textX, y + 4.7, {
          align: c.align === 'center' ? 'center' : 'left',
        });
        px += c.width;
      }
      y += 7.2;
    };

    drawPatientHead();

    options.patientSummaries.forEach((ps, idx) => {
      const lastSummary = [ps.lastComponent, ps.lastEpo].filter((s) => s && s !== '-').join(' | ') || '-';
      const lastLines = doc.splitTextToSize(pdfSafe(lastSummary), pCols[9].width - 4);
      const rowH = Math.max(7.5, lastLines.length * 3.6 + 2.8);

      if (y + rowH > bottomLimit) {
        doc.addPage();
        drawPageHeader(
          false,
          `REKAPITULASI PER PASIEN TRANSFUSI DARAH & EPO · ${options.periodLabel}`
        );
        y = margin + 15;
        drawPatientHead();
      }

      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y, contentW, rowH, 'F');
      }
      doc.setDrawColor(226, 232, 240);
      doc.line(margin, y + rowH, margin + contentW, y + rowH);

      let px = margin;
      doc.setFontSize(7.2);
      doc.setTextColor(30, 41, 59);
      doc.setFont('helvetica', 'bold');
      doc.text(String(idx + 1), px + pCols[0].width / 2, y + 4.5, { align: 'center' });
      px += pCols[0].width;

      doc.text(pdfSafe(ps.patientName), px + 2, y + 4.5);
      px += pCols[1].width;

      doc.setFont('helvetica', 'normal');
      doc.text(pdfSafe(ps.patientRm || '-'), px + pCols[2].width / 2, y + 4.5, { align: 'center' });
      px += pCols[2].width;

      doc.text(String(ps.transfusionSessions || '-'), px + pCols[3].width / 2, y + 4.5, {
        align: 'center',
      });
      px += pCols[3].width;

      doc.text(ps.totalBags > 0 ? `${ps.totalBags} kolf` : '-', px + pCols[4].width / 2, y + 4.5, {
        align: 'center',
      });
      px += pCols[4].width;

      doc.text(
        ps.totalVolumeMl > 0 ? `${ps.totalVolumeMl.toLocaleString('id-ID')}` : '-',
        px + pCols[5].width / 2,
        y + 4.5,
        { align: 'center' }
      );
      px += pCols[5].width;

      doc.text(ps.reactionCount > 0 ? String(ps.reactionCount) : '-', px + pCols[6].width / 2, y + 4.5, {
        align: 'center',
      });
      px += pCols[6].width;

      doc.text(String(ps.epoSessions || '-'), px + pCols[7].width / 2, y + 4.5, {
        align: 'center',
      });
      px += pCols[7].width;

      doc.text(
        ps.totalEpoIu > 0 ? `${ps.totalEpoIu.toLocaleString('id-ID')} IU` : '-',
        px + pCols[8].width / 2,
        y + 4.5,
        { align: 'center' }
      );
      px += pCols[8].width;

      doc.text(lastLines, px + 2, y + 4.4);

      y += rowH;
    });
  }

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
