import React, { useEffect, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Eye,
  FileDown,
  FileSpreadsheet,
  Filter,
  Search,
} from 'lucide-react';
import {
  formatDateId,
  formatMonthLabel,
  shiftIsoDate,
  shiftMonthKey,
} from '../lib/formatters';
import { exportTransfusionEpoExcel } from '../lib/excelExport';
import { exportTransfusionEpoPdf } from '../lib/transfusionEpoPdf';
import { useLiveClock } from '../hooks/useLiveClock';
import { useToast } from '../context/ToastContext';
import { LogbookDetailModal } from '../components/logbook/LogbookDetailModal';
import { ExportMenuButton } from '../components/ui/ExportMenuButton';
import { VerificationBadge } from '../components/ui/StatusBadge';
import type {
  LogbookEntry,
  LogbookFormTemplate,
  Machine,
  Patient,
  ShiftType,
  StaffDirectoryEntry,
} from '../types';

interface TransfusionEpoPageProps {
  logbooks: LogbookEntry[];
  patients: Patient[];
  machines?: Machine[];
  staffDirectory?: StaffDirectoryEntry[];
  formTemplate?: LogbookFormTemplate;
  archiveLoading?: boolean;
  onEnsureMonthLoaded?: (monthKey: string) => Promise<void> | void;
  onEnsureAllArchivesLoaded?: () => Promise<void> | void;
  onEnsureMonthDetailsLoaded?: (monthKey: string) => Promise<void> | void;
  onEnsureAllArchiveDetailsLoaded?: () => Promise<void> | void;
  onEnsureLogbookDetailsByIds?: (ids: string[]) => Promise<void> | void;
}

type PeriodMode = 'month' | 'date' | 'all';
type StatusFilterMode = 'ALL' | 'Approved' | 'Pending' | 'RevisionOrDraft';
type FocusFilterMode = 'ALL' | 'TRANSFUSION' | 'EPO' | 'REACTION';
type TableViewMode = 'sessions' | 'patients';

interface TransfusionEpoRow {
  entry: LogbookEntry;
  bedMachine: string;
  hasTransfusion: boolean;
  component: string;
  shortComponent: string;
  bloodGroup: string;
  bagCount: number;
  volumeMlText: string;
  volumeMlNum: number;
  bagNumber: string;
  reaction: string;
  hasReaction: boolean;
  transfusionNote: string;
  transfusionSummary: string;
  hasEpo: boolean;
  epoPreparation: string;
  epoDose: string;
  epoDoseIu: number;
  epoRoute: string;
  epoNote: string;
  epoSummary: string;
  combinedNote: string;
}

interface PatientSummaryRow {
  patientKey: string;
  patientName: string;
  patientRm: string;
  transfusionSessions: number;
  totalBags: number;
  totalVolumeMl: number;
  reactionCount: number;
  epoSessions: number;
  totalEpoIu: number;
  lastDate: string;
  lastComponent: string;
  lastEpo: string;
}

function parseBagCount(raw?: string): number {
  const n = Number(String(raw || '').trim());
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.round(n);
}

function parseVolumeMl(raw?: string): number {
  const match = String(raw || '')
    .trim()
    .replace(',', '.')
    .match(/(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  const n = Number(match[1]);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function parseEpoDoseIu(raw?: string): number {
  const text = String(raw || '').trim();
  if (!text) return 0;
  if (/mcg|ug|µg/i.test(text) && !/iu/i.test(text)) return 0;
  const cleaned = text.replace(/\./g, '').replace(',', '.');
  const match = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (!match) return 0;
  const n = Number(match[1]);
  if (!Number.isFinite(n) || n <= 0) return 0;
  // Treat plain numbers >= 500 or explicit IU as IU
  if (/iu/i.test(text) || n >= 500) return Math.round(n);
  return 0;
}

function extractShortComponent(component: string): string {
  const trimmed = component.trim();
  if (!trimmed) return 'PRC';
  const beforeParen = trimmed.split('(')[0].trim();
  return beforeParen || trimmed;
}

function isReactionPositive(reaction?: string): boolean {
  const r = (reaction || '').trim();
  return Boolean(r) && !/^tidak ada\b/i.test(r) && r !== '-';
}

function extractTransfusionEpoRow(
  entry: LogbookEntry,
  machineMap: Map<string, Machine>
): TransfusionEpoRow | null {
  const sec7 = entry.wizardDetails?.section7;
  if (!sec7) return null;
  const hasTransfusion = Boolean(sec7.transfusionGiven);
  const hasEpo = Boolean(sec7.epoGiven);
  if (!hasTransfusion && !hasEpo) return null;

  const mach = machineMap.get(entry.machineId);
  const bedMachine = entry.machineNumber || mach?.machineNumber || '-';

  const component = hasTransfusion
    ? sec7.transfusionComponent?.trim() || 'PRC (Packed Red Cell)'
    : '';
  const shortComponent = hasTransfusion ? extractShortComponent(component) : '';
  const bloodGroup = hasTransfusion ? sec7.transfusionBloodGroup?.trim() || '' : '';
  const bagCount = hasTransfusion ? parseBagCount(sec7.transfusionBagCount) : 0;
  const volumeMlText = hasTransfusion ? sec7.transfusionVolumeMl?.trim() || '' : '';
  const volumeMlNum = hasTransfusion ? parseVolumeMl(volumeMlText) : 0;
  const bagNumber = hasTransfusion ? sec7.transfusionBagNumber?.trim() || '' : '';
  const reaction = hasTransfusion
    ? sec7.transfusionReaction?.trim() || 'Tidak Ada Reaksi'
    : '';
  const hasReaction = hasTransfusion && isReactionPositive(reaction);
  const transfusionNote = hasTransfusion ? sec7.transfusionNote?.trim() || '' : '';

  let transfusionSummary = '-';
  if (hasTransfusion) {
    const parts = [
      shortComponent,
      bloodGroup || null,
      `${bagCount} kolf${volumeMlText ? ` (${volumeMlText})` : ''}`,
      bagNumber ? `No. ${bagNumber}` : null,
      hasReaction ? `Reaksi: ${reaction}` : null,
    ].filter(Boolean);
    transfusionSummary = parts.join(' · ');
  }

  const epoPreparation = hasEpo ? sec7.epoPreparation?.trim() || 'Epoetin Alfa' : '';
  const epoDose = hasEpo ? sec7.epoDose?.trim() || '' : '';
  const epoDoseIu = hasEpo ? parseEpoDoseIu(epoDose) : 0;
  const epoRoute = hasEpo ? sec7.epoRoute?.trim() || 'Subkutan (SC)' : '';
  const epoNote = hasEpo ? sec7.epoNote?.trim() || '' : '';

  let epoSummary = '-';
  if (hasEpo) {
    const parts = [epoPreparation, epoDose || null, epoRoute || null].filter(Boolean);
    epoSummary = parts.join(' · ');
  }

  const combinedNote = [
    transfusionNote ? `Transfusi: ${transfusionNote}` : '',
    epoNote ? `EPO: ${epoNote}` : '',
  ]
    .filter(Boolean)
    .join(' | ') || '-';

  return {
    entry,
    bedMachine,
    hasTransfusion,
    component,
    shortComponent,
    bloodGroup,
    bagCount,
    volumeMlText,
    volumeMlNum,
    bagNumber,
    reaction,
    hasReaction,
    transfusionNote,
    transfusionSummary,
    hasEpo,
    epoPreparation,
    epoDose,
    epoDoseIu,
    epoRoute,
    epoNote,
    epoSummary,
    combinedNote,
  };
}

export function TransfusionEpoPage({
  logbooks,
  patients,
  machines = [],
  staffDirectory = [],
  formTemplate,
  archiveLoading = false,
  onEnsureMonthLoaded,
  onEnsureAllArchivesLoaded,
  onEnsureMonthDetailsLoaded,
  onEnsureAllArchiveDetailsLoaded,
  onEnsureLogbookDetailsByIds,
}: TransfusionEpoPageProps) {
  const { showToast } = useToast();
  const { todayDate: liveTodayDate } = useLiveClock();

  const [periodMode, setPeriodMode] = useState<PeriodMode>('month');
  const [monthFilter, setMonthFilter] = useState(liveTodayDate.slice(0, 7));
  const [dateFilter, setDateFilter] = useState(liveTodayDate);
  const [shiftFilter, setShiftFilter] = useState<'ALL' | ShiftType>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilterMode>('ALL');
  const [focusMode, setFocusMode] = useState<FocusFilterMode>('ALL');
  const [itemFilter, setItemFilter] = useState<string>('ALL');
  const [viewMode, setViewMode] = useState<TableViewMode>('sessions');
  const [searchTerm, setSearchTerm] = useState('');
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [detailEntryId, setDetailEntryId] = useState<string | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  const machineMap = useMemo(() => new Map(machines.map((m) => [m.id, m])), [machines]);

  const detailEntry = useMemo(
    () => (detailEntryId ? logbooks.find((lb) => lb.id === detailEntryId) || null : null),
    [logbooks, detailEntryId]
  );

  // Hydrate month/archive details so wizardDetails.section7 is loaded
  useEffect(() => {
    if (periodMode === 'date' && dateFilter) {
      void (onEnsureMonthDetailsLoaded || onEnsureMonthLoaded)?.(dateFilter.slice(0, 7));
    } else if (periodMode === 'month' && monthFilter) {
      void (onEnsureMonthDetailsLoaded || onEnsureMonthLoaded)?.(monthFilter);
    } else if (periodMode === 'all') {
      void (onEnsureAllArchiveDetailsLoaded || onEnsureAllArchivesLoaded)?.();
    }
  }, [
    periodMode,
    monthFilter,
    dateFilter,
    onEnsureMonthLoaded,
    onEnsureAllArchivesLoaded,
    onEnsureMonthDetailsLoaded,
    onEnsureAllArchiveDetailsLoaded,
  ]);

  useEffect(() => {
    if (!onEnsureLogbookDetailsByIds) return;
    const missingIds = logbooks
      .filter((lb) => {
        if (lb.wizardDetails !== undefined) return false;
        if (periodMode === 'date' && dateFilter && lb.date !== dateFilter) return false;
        if (periodMode === 'month' && monthFilter && lb.monthKey !== monthFilter) return false;
        return true;
      })
      .map((lb) => lb.id);
    if (missingIds.length > 0) {
      void onEnsureLogbookDetailsByIds(missingIds);
    }
  }, [logbooks, periodMode, dateFilter, monthFilter, onEnsureLogbookDetailsByIds]);

  const scopedLogbooks = useMemo(() => {
    return logbooks.filter((lb) => {
      if (periodMode === 'date' && dateFilter && lb.date !== dateFilter) return false;
      if (periodMode === 'month' && monthFilter && lb.monthKey !== monthFilter) return false;
      if (shiftFilter !== 'ALL' && lb.shift !== shiftFilter) return false;
      return true;
    });
  }, [logbooks, periodMode, dateFilter, monthFilter, shiftFilter]);

  const verificationCounts = useMemo(() => {
    let all = 0;
    let approved = 0;
    let pendingOrOther = 0;
    let approvedTransfusion = 0;
    let approvedEpo = 0;
    let pendingTransfusion = 0;
    let pendingEpo = 0;

    for (const lb of scopedLogbooks) {
      const sec7 = lb.wizardDetails?.section7;
      if (!sec7 || (!sec7.transfusionGiven && !sec7.epoGiven)) continue;
      all += 1;
      if (lb.verificationStatus === 'Approved') {
        approved += 1;
        if (sec7.transfusionGiven) approvedTransfusion += 1;
        if (sec7.epoGiven) approvedEpo += 1;
      } else {
        pendingOrOther += 1;
        if (sec7.transfusionGiven) pendingTransfusion += 1;
        if (sec7.epoGiven) pendingEpo += 1;
      }
    }
    return {
      all,
      approved,
      pendingOrOther,
      approvedTransfusion,
      approvedEpo,
      pendingTransfusion,
      pendingEpo,
    };
  }, [scopedLogbooks]);

  const statusScopedLogbooks = useMemo(() => {
    if (statusFilter === 'ALL') return scopedLogbooks;
    if (statusFilter === 'Approved') {
      return scopedLogbooks.filter((lb) => lb.verificationStatus === 'Approved');
    }
    if (statusFilter === 'Pending') {
      return scopedLogbooks.filter((lb) => lb.verificationStatus === 'Pending');
    }
    return scopedLogbooks.filter(
      (lb) => lb.verificationStatus === 'Revision' || lb.verificationStatus === 'Draft'
    );
  }, [scopedLogbooks, statusFilter]);

  // Extract all matching transfusion / EPO sessions sorted newest first
  const allRows = useMemo(() => {
    const sorted = [...statusScopedLogbooks].sort((a, b) => {
      const dCmp = b.date.localeCompare(a.date);
      if (dCmp !== 0) return dCmp;
      const sOrder: Record<ShiftType, number> = { Pagi: 1, Siang: 2, Malam: 3 };
      const sCmp = (sOrder[a.shift] || 9) - (sOrder[b.shift] || 9);
      if (sCmp !== 0) return sCmp;
      return a.patientName.localeCompare(b.patientName);
    });
    const rows: TransfusionEpoRow[] = [];
    for (const lb of sorted) {
      const row = extractTransfusionEpoRow(lb, machineMap);
      if (row) rows.push(row);
    }
    return rows;
  }, [statusScopedLogbooks, machineMap]);

  const focusCounts = useMemo(() => {
    let transfusion = 0;
    let epo = 0;
    let reaction = 0;
    for (const r of allRows) {
      if (r.hasTransfusion) transfusion += 1;
      if (r.hasEpo) epo += 1;
      if (r.hasReaction) reaction += 1;
    }
    return { all: allRows.length, transfusion, epo, reaction };
  }, [allRows]);

  // Component & Blood Group Breakdown
  const componentBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { label: string; sessions: number; bags: number; volumeMl: number; patientIds: Set<string> }
    >();
    for (const r of allRows) {
      if (!r.hasTransfusion) continue;
      const key = r.shortComponent;
      const cur = map.get(key) || {
        label: r.component,
        sessions: 0,
        bags: 0,
        volumeMl: 0,
        patientIds: new Set<string>(),
      };
      cur.sessions += 1;
      cur.bags += r.bagCount;
      cur.volumeMl += r.volumeMlNum;
      cur.patientIds.add(r.entry.patientId);
      map.set(key, cur);
    }
    return Array.from(map.entries())
      .map(([key, v]) => ({
        key,
        label: v.label,
        sessions: v.sessions,
        bags: v.bags,
        volumeMl: v.volumeMl,
        patientCount: v.patientIds.size,
      }))
      .sort((a, b) => b.bags - a.bags || b.sessions - a.sessions);
  }, [allRows]);

  const bloodGroupSummary = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of allRows) {
      if (!r.hasTransfusion || !r.bloodGroup) continue;
      map.set(r.bloodGroup, (map.get(r.bloodGroup) || 0) + r.bagCount);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [allRows]);

  // EPO Preparation Breakdown
  const epoBreakdown = useMemo(() => {
    const map = new Map<
      string,
      { label: string; sessions: number; totalIu: number; patientIds: Set<string> }
    >();
    for (const r of allRows) {
      if (!r.hasEpo) continue;
      const key = r.epoPreparation;
      const cur = map.get(key) || {
        label: r.epoPreparation,
        sessions: 0,
        totalIu: 0,
        patientIds: new Set<string>(),
      };
      cur.sessions += 1;
      cur.totalIu += r.epoDoseIu;
      cur.patientIds.add(r.entry.patientId);
      map.set(key, cur);
    }
    return Array.from(map.entries())
      .map(([key, v]) => ({
        key,
        label: v.label,
        sessions: v.sessions,
        totalIu: v.totalIu,
        patientCount: v.patientIds.size,
      }))
      .sort((a, b) => b.sessions - a.sessions || b.totalIu - a.totalIu);
  }, [allRows]);

  const epoRouteSummary = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of allRows) {
      if (!r.hasEpo || !r.epoRoute) continue;
      const shortRoute = r.epoRoute.includes('(SC)')
        ? 'SC'
        : r.epoRoute.includes('(IV)')
        ? 'IV'
        : 'Intra-Dialyzer';
      map.set(shortRoute, (map.get(shortRoute) || 0) + 1);
    }
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [allRows]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return allRows.filter((r) => {
      if (focusMode === 'TRANSFUSION' && !r.hasTransfusion) return false;
      if (focusMode === 'EPO' && !r.hasEpo) return false;
      if (focusMode === 'REACTION' && !r.hasReaction) return false;
      if (itemFilter !== 'ALL') {
        if (itemFilter.startsWith('COMP:')) {
          const target = itemFilter.slice(5);
          if (!r.hasTransfusion || r.shortComponent !== target) return false;
        } else if (itemFilter.startsWith('EPO:')) {
          const target = itemFilter.slice(4);
          if (!r.hasEpo || r.epoPreparation !== target) return false;
        }
      }
      if (q) {
        const hit =
          r.entry.patientName.toLowerCase().includes(q) ||
          (r.entry.patientRm || '').toLowerCase().includes(q) ||
          r.bedMachine.toLowerCase().includes(q) ||
          r.component.toLowerCase().includes(q) ||
          r.bloodGroup.toLowerCase().includes(q) ||
          r.bagNumber.toLowerCase().includes(q) ||
          r.reaction.toLowerCase().includes(q) ||
          r.epoPreparation.toLowerCase().includes(q) ||
          r.epoDose.toLowerCase().includes(q) ||
          r.entry.nurseName.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [allRows, focusMode, itemFilter, searchTerm]);

  const summaryStats = useMemo(() => {
    let transfusionSessions = 0;
    let totalBags = 0;
    let totalVolumeMl = 0;
    let reactionCount = 0;
    let epoSessions = 0;
    let totalEpoIu = 0;
    const transfusedPatients = new Set<string>();
    const epoPatients = new Set<string>();
    const uniquePatients = new Set<string>();

    for (const r of filteredRows) {
      uniquePatients.add(r.entry.patientId || r.entry.patientName);
      if (r.hasTransfusion) {
        transfusionSessions += 1;
        totalBags += r.bagCount;
        totalVolumeMl += r.volumeMlNum;
        if (r.hasReaction) reactionCount += 1;
        transfusedPatients.add(r.entry.patientId || r.entry.patientName);
      }
      if (r.hasEpo) {
        epoSessions += 1;
        totalEpoIu += r.epoDoseIu;
        epoPatients.add(r.entry.patientId || r.entry.patientName);
      }
    }

    const reactionPct =
      transfusionSessions > 0
        ? Math.round((reactionCount / transfusionSessions) * 1000) / 10
        : 0;

    return {
      transfusionSessions,
      totalBags,
      totalVolumeMl,
      reactionCount,
      reactionPct,
      transfusedPatientCount: transfusedPatients.size,
      epoSessions,
      totalEpoIu,
      epoPatientCount: epoPatients.size,
      uniquePatientCount: uniquePatients.size,
    };
  }, [filteredRows]);

  const patientSummaries = useMemo<PatientSummaryRow[]>(() => {
    const map = new Map<string, PatientSummaryRow>();
    // filteredRows is sorted newest first, so first encountered component/EPO is latest
    for (const r of filteredRows) {
      const key = r.entry.patientId || `${r.entry.patientName}_${r.entry.patientRm}`;
      const cur = map.get(key) || {
        patientKey: key,
        patientName: r.entry.patientName,
        patientRm: r.entry.patientRm || '-',
        transfusionSessions: 0,
        totalBags: 0,
        totalVolumeMl: 0,
        reactionCount: 0,
        epoSessions: 0,
        totalEpoIu: 0,
        lastDate: r.entry.date,
        lastComponent: '-',
        lastEpo: '-',
      };

      if (r.hasTransfusion) {
        cur.transfusionSessions += 1;
        cur.totalBags += r.bagCount;
        cur.totalVolumeMl += r.volumeMlNum;
        if (r.hasReaction) cur.reactionCount += 1;
        if (cur.lastComponent === '-') {
          cur.lastComponent = `${r.shortComponent}${r.bloodGroup ? ` ${r.bloodGroup}` : ''} (${r.bagCount} kolf)`;
        }
      }

      if (r.hasEpo) {
        cur.epoSessions += 1;
        cur.totalEpoIu += r.epoDoseIu;
        if (cur.lastEpo === '-') {
          cur.lastEpo = `${r.epoPreparation}${r.epoDose ? ` ${r.epoDose}` : ''}`;
        }
      }

      map.set(key, cur);
    }

    return Array.from(map.values()).sort(
      (a, b) =>
        b.totalBags - a.totalBags ||
        b.epoSessions - a.epoSessions ||
        a.patientName.localeCompare(b.patientName)
    );
  }, [filteredRows]);

  const hasHistoricalMalam = useMemo(
    () => logbooks.some((item) => item.shift === 'Malam'),
    [logbooks]
  );

  const periodLabel =
    periodMode === 'date'
      ? formatDateId(dateFilter)
      : periodMode === 'month'
      ? formatMonthLabel(monthFilter)
      : 'Semua Periode Arsip';

  const statusLabel =
    statusFilter === 'ALL'
      ? 'Semua Status'
      : statusFilter === 'Approved'
      ? 'Khusus Approved'
      : statusFilter === 'Pending'
      ? 'Menunggu Verifikasi'
      : 'Revisi / Draft';

  const handleExportExcel = async () => {
    if (exportingExcel || filteredRows.length === 0) return;
    setExportingExcel(true);
    try {
      const suffix =
        periodMode === 'date' ? dateFilter : periodMode === 'month' ? monthFilter : 'semua-periode';
      const shiftLabel = shiftFilter === 'ALL' ? 'Semua Shift' : `Shift ${shiftFilter}`;

      const transfusionRows = filteredRows
        .filter((r) => r.hasTransfusion)
        .map((r) => ({
          date: r.entry.date,
          shift: r.entry.shift,
          bedMachine: r.bedMachine,
          patientName: r.entry.patientName,
          patientRm: r.entry.patientRm || '-',
          component: r.component,
          bloodGroup: r.bloodGroup || '-',
          bagCount: r.bagCount,
          volumeMl: r.volumeMlText || '-',
          bagNumber: r.bagNumber || '-',
          reaction: r.reaction,
          hasReaction: r.hasReaction,
          note: r.transfusionNote || '-',
          nurseName: r.entry.nurseName,
          verificationStatus: r.entry.verificationStatus,
        }));

      const epoRows = filteredRows
        .filter((r) => r.hasEpo)
        .map((r) => ({
          date: r.entry.date,
          shift: r.entry.shift,
          bedMachine: r.bedMachine,
          patientName: r.entry.patientName,
          patientRm: r.entry.patientRm || '-',
          preparation: r.epoPreparation,
          dose: r.epoDose || '-',
          route: r.epoRoute || '-',
          note: r.epoNote || '-',
          nurseName: r.entry.nurseName,
          verificationStatus: r.entry.verificationStatus,
        }));

      await exportTransfusionEpoExcel({
        filename: `REKAP-TRANSFUSI-EPO-HD-${suffix}`,
        periodLabel,
        shiftLabel,
        statusLabel,
        transfusionSessions: summaryStats.transfusionSessions,
        totalBags: summaryStats.totalBags,
        totalVolumeMl: summaryStats.totalVolumeMl,
        reactionCount: summaryStats.reactionCount,
        epoSessions: summaryStats.epoSessions,
        totalEpoIu: summaryStats.totalEpoIu,
        uniquePatients: summaryStats.uniquePatientCount,
        patientRows: patientSummaries,
        transfusionRows,
        epoRows,
      });
      showToast(
        `Rekap Transfusi & EPO (${filteredRows.length} sesi) berhasil diekspor ke Excel.`,
        'success'
      );
    } catch {
      showToast('Gagal mengekspor Rekap Transfusi & EPO ke Excel.', 'error');
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportPdf = () => {
    if (exportingPdf || filteredRows.length === 0) return;
    setExportingPdf(true);
    try {
      const suffix =
        periodMode === 'date' ? dateFilter : periodMode === 'month' ? monthFilter : 'semua-periode';

      exportTransfusionEpoPdf({
        filename: `REKAP-TRANSFUSI-EPO-HD-${suffix}`,
        periodLabel,
        statusLabel,
        transfusionSessions: summaryStats.transfusionSessions,
        totalBags: summaryStats.totalBags,
        totalVolumeMl: summaryStats.totalVolumeMl,
        reactionCount: summaryStats.reactionCount,
        epoSessions: summaryStats.epoSessions,
        totalEpoIu: summaryStats.totalEpoIu,
        uniquePatients: summaryStats.uniquePatientCount,
        componentBreakdown: componentBreakdown.map((c) => ({
          label: c.label,
          sessions: c.sessions,
          bags: c.bags,
        })),
        epoBreakdown: epoBreakdown.map((e) => ({
          label: e.label,
          sessions: e.sessions,
          totalIu: e.totalIu,
        })),
        sessions: filteredRows.map((r) => ({
          date: r.entry.date,
          shift: r.entry.shift,
          bedMachine: r.bedMachine,
          patientName: r.entry.patientName,
          patientRm: r.entry.patientRm || '-',
          transfusionSummary: r.transfusionSummary,
          hasReaction: r.hasReaction,
          epoSummary: r.epoSummary,
          clinicalNote: r.combinedNote,
          nurseName: r.entry.nurseName,
          verificationStatus: r.entry.verificationStatus,
        })),
        patientSummaries,
      });
      showToast('PDF Rekap Transfusi & EPO berhasil diunduh.', 'success');
    } catch {
      showToast('Gagal membuat PDF Rekap Transfusi & EPO.', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">
            Rekap Transfusi Darah &amp; Pemberian EPO
          </h2>
          <p className="text-xs text-slate-500">
            Rekapitulasi pemakaian produk darah dan eritropoietin unit HD · {periodLabel}
          </p>
        </div>

        <ExportMenuButton
          busy={exportingExcel || exportingPdf}
          busyLabel="Membuat..."
          items={[
            {
              id: 'pdf',
              label: exportingPdf ? 'Membuat PDF...' : 'Download PDF Rekap',
              hint: 'A4 Landscape · Detail & rekap per pasien',
              icon: FileDown,
              onClick: handleExportPdf,
              disabled: exportingPdf || filteredRows.length === 0,
              tone: 'sky',
            },
            {
              id: 'excel',
              label: exportingExcel ? 'Membuat Excel...' : 'Ekspor Excel (.xlsx)',
              hint: '3 sheet: Per Pasien, Transfusi, & EPO',
              icon: FileSpreadsheet,
              onClick: () => void handleExportExcel(),
              disabled: exportingExcel || filteredRows.length === 0,
              tone: 'emerald',
            },
          ]}
        />
      </div>

      {archiveLoading && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-medium text-[#0B5A8E]">
          Memuat data transfusi &amp; EPO dari arsip...
        </div>
      )}

      {/* Filter & Focus Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'date', label: 'Harian' },
                  { id: 'month', label: 'Bulanan' },
                  { id: 'all', label: 'Semua Arsip' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPeriodMode(m.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    periodMode === m.id
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(
                [
                  { id: 'ALL', label: `Semua (${focusCounts.all})` },
                  { id: 'TRANSFUSION', label: `Transfusi (${focusCounts.transfusion})` },
                  { id: 'EPO', label: `EPO (${focusCounts.epo})` },
                  { id: 'REACTION', label: `Reaksi (${focusCounts.reaction})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFocusMode(tab.id)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums ${
                    focusMode === tab.id
                      ? tab.id === 'REACTION' && focusCounts.reaction > 0
                        ? 'bg-rose-600 text-white shadow-sm'
                        : 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowMobileFilters((v) => !v)}
            className="sm:hidden inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700"
            aria-expanded={showMobileFilters}
          >
            <Filter className="h-3.5 w-3.5 text-[#0B5A8E]" />
            <span>Filter</span>
            {showMobileFilters ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <div
          className={`${
            showMobileFilters ? 'grid' : 'hidden sm:grid'
          } grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-12 border-t border-slate-100 pt-2.5`}
        >
          {/* Period Input */}
          <div className="lg:col-span-4">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              {periodMode === 'date'
                ? 'Tanggal Dinas'
                : periodMode === 'month'
                ? 'Bulan'
                : 'Cakupan Arsip'}
            </label>
            {periodMode === 'date' ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    const nextDate = shiftIsoDate(dateFilter, -1, liveTodayDate);
                    setDateFilter(nextDate);
                    setMonthFilter(nextDate.slice(0, 7));
                  }}
                  className="inline-flex h-[34px] w-8 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B5A8E]/40"
                  aria-label="Tanggal sebelumnya"
                  title="Hari sebelumnya"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <input
                  type="date"
                  aria-label="Filter Tanggal Transfusi EPO"
                  value={dateFilter}
                  onChange={(e) => {
                    const val = e.target.value;
                    setDateFilter(val);
                    if (val) setMonthFilter(val.slice(0, 7));
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-700 focus:border-[#0B5A8E] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    const nextDate = shiftIsoDate(dateFilter, 1, liveTodayDate);
                    setDateFilter(nextDate);
                    setMonthFilter(nextDate.slice(0, 7));
                  }}
                  className="inline-flex h-[34px] w-8 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B5A8E]/40"
                  aria-label="Tanggal berikutnya"
                  title="Hari berikutnya"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            ) : periodMode === 'month' ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    setMonthFilter((prev) =>
                      shiftMonthKey(prev, -1, liveTodayDate.slice(0, 7))
                    )
                  }
                  className="inline-flex h-[34px] w-8 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B5A8E]/40"
                  aria-label="Bulan sebelumnya"
                  title="Bulan sebelumnya"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <input
                  type="month"
                  aria-label="Filter Bulan Transfusi EPO"
                  value={monthFilter}
                  onChange={(e) => setMonthFilter(e.target.value)}
                  className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-700 focus:border-[#0B5A8E] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() =>
                    setMonthFilter((prev) =>
                      shiftMonthKey(prev, 1, liveTodayDate.slice(0, 7))
                    )
                  }
                  className="inline-flex h-[34px] w-8 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B5A8E]/40"
                  aria-label="Bulan berikutnya"
                  title="Bulan berikutnya"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">
                Seluruh Riwayat Tersimpan
              </div>
            )}
          </div>

          {/* Shift */}
          <div className="lg:col-span-2">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Shift</label>
            <select
              aria-label="Filter Shift Transfusi EPO"
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value as 'ALL' | ShiftType)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-[#0B5A8E] focus:outline-none"
            >
              <option value="ALL">Semua Shift</option>
              <option value="Pagi">Shift Pagi</option>
              <option value="Siang">Shift Siang</option>
              {hasHistoricalMalam && <option value="Malam">Shift Malam</option>}
            </select>
          </div>

          {/* Verification Status */}
          <div className="lg:col-span-3">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Status Logbook
            </label>
            <select
              aria-label="Filter Status Logbook Transfusi EPO"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilterMode)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-[#0B5A8E] focus:outline-none"
            >
              <option value="ALL">Semua Status ({verificationCounts.all})</option>
              <option value="Approved">Khusus Approved ({verificationCounts.approved})</option>
              <option value="Pending">
                Menunggu Verifikasi ({verificationCounts.pendingOrOther})
              </option>
              <option value="RevisionOrDraft">Revisi / Draft</option>
            </select>
          </div>

          {/* Search */}
          <div className="lg:col-span-3">
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Pencarian
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Pasien, RM, kantong, preparat..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Single-Surface Summary Strip */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-100">
          <div className="p-3.5 sm:p-4">
            <span className="text-[11px] font-medium text-slate-500">Transfusi Darah</span>
            <p className="mt-1 font-mono text-xl sm:text-2xl font-bold text-rose-700 tabular-nums">
              {summaryStats.totalBags}{' '}
              <span className="text-xs font-medium text-slate-500">kantong</span>
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {summaryStats.transfusionSessions} sesi · {summaryStats.transfusedPatientCount} pasien
              {summaryStats.totalVolumeMl > 0
                ? ` · ${summaryStats.totalVolumeMl.toLocaleString('id-ID')} mL`
                : ''}
            </p>
          </div>

          <div className="p-3.5 sm:p-4 border-l border-slate-100 lg:border-l-0">
            <span className="text-[11px] font-medium text-slate-500">Reaksi Transfusi</span>
            <p
              className={`mt-1 font-mono text-xl sm:text-2xl font-bold tabular-nums ${
                summaryStats.reactionCount > 0 ? 'text-rose-700' : 'text-emerald-700'
              }`}
            >
              {summaryStats.reactionCount}{' '}
              <span className="text-xs font-medium text-slate-500">kejadian</span>
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {summaryStats.transfusionSessions > 0
                ? `${summaryStats.reactionPct}% dari sesi transfusi`
                : 'Belum ada transfusi'}
            </p>
          </div>

          <div className="p-3.5 sm:p-4">
            <span className="text-[11px] font-medium text-slate-500">Pemberian EPO</span>
            <p className="mt-1 font-mono text-xl sm:text-2xl font-bold text-emerald-700 tabular-nums">
              {summaryStats.epoSessions}{' '}
              <span className="text-xs font-medium text-slate-500">injeksi</span>
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {summaryStats.epoPatientCount} pasien
              {summaryStats.totalEpoIu > 0
                ? ` · ${summaryStats.totalEpoIu.toLocaleString('id-ID')} IU`
                : ''}
            </p>
          </div>

          <div className="p-3.5 sm:p-4 border-l border-slate-100 lg:border-l-0">
            <span className="text-[11px] font-medium text-slate-500">Status Terverifikasi</span>
            <p className="mt-1 font-mono text-xl sm:text-2xl font-bold text-[#0B5A8E] tabular-nums">
              {verificationCounts.approved}{' '}
              <span className="text-xs font-medium text-slate-400">/ {verificationCounts.all}</span>
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              Approved: {verificationCounts.approvedTransfusion} transfusi ·{' '}
              {verificationCounts.approvedEpo} EPO
            </p>
          </div>
        </div>
      </div>

      {/* Component & EPO Breakdown Grid */}
      {(componentBreakdown.length > 0 || epoBreakdown.length > 0) && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-100">
            <div>
              <h3 className="text-xs font-bold text-slate-900">
                Rekap Komponen Darah &amp; Preparat EPO
              </h3>
              <p className="text-[11px] text-slate-500">
                Klik komponen atau preparat untuk menyaring daftar tindakan di bawah.
              </p>
            </div>
            {itemFilter !== 'ALL' && (
              <button
                type="button"
                onClick={() => setItemFilter('ALL')}
                className="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                Tampilkan Semua
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            {/* Komponen Darah */}
            <div className="divide-y divide-slate-100">
              <div className="flex items-center justify-between px-4 py-2 bg-slate-50/80 text-[11px]">
                <span className="font-bold text-slate-800">Produk &amp; Komponen Darah</span>
                {bloodGroupSummary.length > 0 && (
                  <span className="font-mono text-slate-500 tabular-nums truncate">
                    Gol:{' '}
                    {bloodGroupSummary.map(([bg, cnt]) => `${bg} (${cnt})`).join(' · ')}
                  </span>
                )}
              </div>
              {componentBreakdown.length === 0 ? (
                <p className="px-4 py-4 text-xs text-slate-500">
                  Belum ada catatan transfusi darah pada periode ini.
                </p>
              ) : (
                componentBreakdown.map((item) => {
                  const filterKey = `COMP:${item.key}`;
                  const active = itemFilter === filterKey;
                  const sharePct =
                    summaryStats.totalBags > 0
                      ? Math.round((item.bags / Math.max(1, componentBreakdown.reduce((s, x) => s + x.bags, 0))) * 100)
                      : 0;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() =>
                        setItemFilter((prev) => (prev === filterKey ? 'ALL' : filterKey))
                      }
                      className={`w-full text-left px-4 py-2.5 transition-colors ${
                        active ? 'bg-rose-50/80' : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span
                          className={`font-semibold truncate ${
                            active ? 'text-rose-800' : 'text-slate-900'
                          }`}
                        >
                          {item.label}
                        </span>
                        <span className="font-mono font-bold text-rose-700 tabular-nums shrink-0">
                          {item.bags} kantong ({item.sessions} sesi)
                        </span>
                      </div>
                      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-rose-600"
                          style={{ width: `${Math.min(100, Math.max(5, sharePct))}%` }}
                        />
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                        <span>{item.patientCount} pasien</span>
                        <span>
                          {item.volumeMl > 0
                            ? `${item.volumeMl.toLocaleString('id-ID')} mL`
                            : `${sharePct}% dari total kantong`}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {/* Preparat EPO */}
            <div className="divide-y divide-slate-100">
              <div className="flex items-center justify-between px-4 py-2 bg-slate-50/80 text-[11px]">
                <span className="font-bold text-slate-800">Preparat &amp; Rute EPO</span>
                {epoRouteSummary.length > 0 && (
                  <span className="font-mono text-slate-500 tabular-nums truncate">
                    Rute:{' '}
                    {epoRouteSummary.map(([rt, cnt]) => `${rt} (${cnt})`).join(' · ')}
                  </span>
                )}
              </div>
              {epoBreakdown.length === 0 ? (
                <p className="px-4 py-4 text-xs text-slate-500">
                  Belum ada catatan pemberian EPO pada periode ini.
                </p>
              ) : (
                epoBreakdown.map((item) => {
                  const filterKey = `EPO:${item.key}`;
                  const active = itemFilter === filterKey;
                  const totalAllEpo = Math.max(
                    1,
                    epoBreakdown.reduce((s, x) => s + x.sessions, 0)
                  );
                  const sharePct = Math.round((item.sessions / totalAllEpo) * 100);
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() =>
                        setItemFilter((prev) => (prev === filterKey ? 'ALL' : filterKey))
                      }
                      className={`w-full text-left px-4 py-2.5 transition-colors ${
                        active ? 'bg-emerald-50/80' : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span
                          className={`font-semibold truncate ${
                            active ? 'text-emerald-800' : 'text-slate-900'
                          }`}
                        >
                          {item.label}
                        </span>
                        <span className="font-mono font-bold text-emerald-700 tabular-nums shrink-0">
                          {item.sessions} injeksi ({sharePct}%)
                        </span>
                      </div>
                      <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-emerald-600"
                          style={{ width: `${Math.min(100, Math.max(5, sharePct))}%` }}
                        />
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                        <span>{item.patientCount} pasien</span>
                        <span>
                          {item.totalIu > 0
                            ? `Total dosis: ${item.totalIu.toLocaleString('id-ID')} IU`
                            : 'Dosis non-IU / kustom'}
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main Detail / Patient Recap Table Card */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="bg-[#0e3a53] px-4 py-2.5 text-white flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-xs sm:text-sm font-bold tracking-wide">
              {viewMode === 'sessions'
                ? 'Daftar Pemberian Transfusi Darah & EPO'
                : 'Rekap Kumulatif per Pasien'}
            </h3>
            <p className="text-[11px] text-sky-100 tabular-nums">
              {viewMode === 'sessions'
                ? `${filteredRows.length} sesi tercatat`
                : `${patientSummaries.length} pasien`}
            </p>
          </div>

          <div className="inline-flex items-center gap-1 rounded-lg bg-white/10 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('sessions')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'sessions'
                  ? 'bg-white text-[#0e3a53]'
                  : 'text-sky-100 hover:text-white'
              }`}
            >
              Detail Per Sesi
            </button>
            <button
              type="button"
              onClick={() => setViewMode('patients')}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                viewMode === 'patients'
                  ? 'bg-white text-[#0e3a53]'
                  : 'text-sky-100 hover:text-white'
              }`}
            >
              Rekap Per Pasien
            </button>
          </div>
        </div>

        {filteredRows.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            Belum ada catatan transfusi darah atau pemberian EPO yang sesuai dengan filter pada
            periode {periodLabel}.
          </div>
        ) : viewMode === 'sessions' ? (
          <>
            {/* Mobile Clinical Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredRows.map((row, idx) => (
                <div key={row.entry.id} className="p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">
                        #{idx + 1} · {row.entry.patientName}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        RM {row.entry.patientRm || '-'} · {row.bedMachine} ·{' '}
                        {formatDateId(row.entry.date)} · Shift {row.entry.shift}
                      </p>
                    </div>
                    <VerificationBadge status={row.entry.verificationStatus} />
                  </div>

                  <div className="space-y-1 text-[11px]">
                    {row.hasTransfusion && (
                      <p className={row.hasReaction ? 'font-semibold text-rose-700' : 'text-slate-800'}>
                        <span className="font-semibold text-rose-700">Transfusi: </span>
                        {row.transfusionSummary}
                      </p>
                    )}
                    {row.hasEpo && (
                      <p className="text-slate-800">
                        <span className="font-semibold text-emerald-700">EPO: </span>
                        {row.epoSummary}
                      </p>
                    )}
                    {row.combinedNote !== '-' && (
                      <p className="text-slate-500">{row.combinedNote}</p>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[11px] text-slate-500 truncate">
                      Perawat: <strong className="text-slate-700">{row.entry.nurseName}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setDetailEntryId(row.entry.id)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 shrink-0"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      Detail
                    </button>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Session Table */}
            <div className="hidden md:block max-h-[65vh] overflow-auto">
              <table className="w-full border-collapse text-xs text-slate-800">
                <thead className="sticky top-0 z-10">
                  <tr className="bg-[#1b4f6e] text-white text-[10px] uppercase tracking-wider">
                    <th className="border border-[#2d6687] px-2.5 py-2 text-center w-10">No</th>
                    <th className="border border-[#2d6687] px-2.5 py-2 text-left whitespace-nowrap">
                      Tanggal / Shift
                    </th>
                    <th className="border border-[#2d6687] px-2 py-2 text-center whitespace-nowrap">
                      Bed
                    </th>
                    <th className="border border-[#2d6687] px-3 py-2 text-left min-w-[170px]">
                      Nama Pasien / No. RM
                    </th>
                    <th className="border border-[#2d6687] px-3 py-2 text-left min-w-[220px]">
                      Transfusi Darah (Komponen, Kolf, Reaksi)
                    </th>
                    <th className="border border-[#2d6687] px-3 py-2 text-left min-w-[190px]">
                      Pemberian EPO (Preparat, Dosis, Rute)
                    </th>
                    <th className="border border-[#2d6687] px-3 py-2 text-left min-w-[180px]">
                      Catatan Klinis
                    </th>
                    <th className="border border-[#2d6687] px-2.5 py-2 text-left whitespace-nowrap">
                      Perawat
                    </th>
                    <th className="border border-[#2d6687] px-2.5 py-2 text-center whitespace-nowrap">
                      Status
                    </th>
                    <th className="border border-[#2d6687] px-2.5 py-2 text-center whitespace-nowrap">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredRows.map((row, idx) => (
                    <tr
                      key={row.entry.id}
                      className={`${
                        idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'
                      } hover:bg-sky-50/60 transition-colors`}
                    >
                      <td className="border border-slate-200 px-2.5 py-2 text-center font-mono font-semibold text-slate-700 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 whitespace-nowrap">
                        <div className="font-mono font-semibold text-slate-900">
                          {formatDateId(row.entry.date)}
                        </div>
                        <div className="text-[10.5px] text-slate-500">Shift {row.entry.shift}</div>
                      </td>
                      <td className="border border-slate-200 px-2 py-2 text-center font-mono font-semibold whitespace-nowrap">
                        {row.bedMachine}
                      </td>
                      <td className="border border-slate-200 px-3 py-2">
                        <div className="font-semibold text-slate-900">{row.entry.patientName}</div>
                        <div className="font-mono text-[10.5px] text-slate-500">
                          {row.entry.patientRm || '-'}
                        </div>
                      </td>
                      <td className="border border-slate-200 px-3 py-2">
                        {row.hasTransfusion ? (
                          <div className="space-y-0.5">
                            <div className="font-semibold text-slate-900">
                              {row.shortComponent}
                              {row.bloodGroup ? ` · ${row.bloodGroup}` : ''} ·{' '}
                              <span className="font-mono text-rose-700 tabular-nums">
                                {row.bagCount} kolf
                              </span>
                              {row.volumeMlText ? ` (${row.volumeMlText})` : ''}
                            </div>
                            <div className="text-[10.5px] text-slate-500">
                              {row.bagNumber ? `Kantong ${row.bagNumber} · ` : ''}
                              <span
                                className={
                                  row.hasReaction
                                    ? 'font-semibold text-rose-700'
                                    : 'text-slate-500'
                                }
                              >
                                {row.reaction}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                      <td className="border border-slate-200 px-3 py-2">
                        {row.hasEpo ? (
                          <div className="space-y-0.5">
                            <div className="font-semibold text-emerald-800">
                              {row.epoPreparation}
                              {row.epoDose ? ` · ${row.epoDose}` : ''}
                            </div>
                            <div className="text-[10.5px] text-slate-500">{row.epoRoute}</div>
                          </div>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-slate-700">
                        {row.combinedNote}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 whitespace-nowrap font-medium text-slate-900">
                        {row.entry.nurseName}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 text-center whitespace-nowrap">
                        <VerificationBadge status={row.entry.verificationStatus} />
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setDetailEntryId(row.entry.id)}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-semibold text-slate-700 hover:bg-slate-50"
                        >
                          <Eye className="h-3 w-3" />
                          Detail
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <>
            {/* Mobile Patient Recap Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {patientSummaries.map((p, idx) => (
                <div key={p.patientKey} className="p-3.5 space-y-1.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 truncate">
                        #{idx + 1} · {p.patientName}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">
                        RM {p.patientRm} · Terakhir {formatDateId(p.lastDate)}
                      </p>
                    </div>
                    {p.reactionCount > 0 && (
                      <span className="font-mono text-[11px] font-bold text-rose-700 shrink-0">
                        {p.reactionCount} reaksi
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-slate-700">
                    <span>
                      Transfusi: <strong className="text-rose-700">{p.totalBags} kolf</strong> (
                      {p.transfusionSessions} sesi)
                    </span>
                    <span>
                      EPO: <strong className="text-emerald-700">{p.epoSessions}x</strong>
                      {p.totalEpoIu > 0 ? ` (${p.totalEpoIu.toLocaleString('id-ID')} IU)` : ''}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Patient Recap Table */}
            <div className="hidden md:block max-h-[65vh] overflow-auto">
              <table className="w-full border-collapse text-xs text-slate-800">
                <thead className="sticky top-0 z-10">
                  <tr className="bg-[#1b4f6e] text-white text-[10px] uppercase tracking-wider">
                    <th className="border border-[#2d6687] px-2.5 py-2 text-center w-10">No</th>
                    <th className="border border-[#2d6687] px-3 py-2 text-left min-w-[180px]">
                      Nama Pasien
                    </th>
                    <th className="border border-[#2d6687] px-2.5 py-2 text-center whitespace-nowrap">
                      No. RM
                    </th>
                    <th className="border border-[#2d6687] px-2.5 py-2 text-center whitespace-nowrap">
                      Sesi Transfusi
                    </th>
                    <th className="border border-[#2d6687] px-2.5 py-2 text-center whitespace-nowrap">
                      Total Kantong
                    </th>
                    <th className="border border-[#2d6687] px-2.5 py-2 text-center whitespace-nowrap">
                      Volume (mL)
                    </th>
                    <th className="border border-[#2d6687] px-2.5 py-2 text-center whitespace-nowrap">
                      Reaksi
                    </th>
                    <th className="border border-[#2d6687] px-2.5 py-2 text-center whitespace-nowrap">
                      Sesi EPO
                    </th>
                    <th className="border border-[#2d6687] px-2.5 py-2 text-center whitespace-nowrap">
                      Total Dosis EPO (IU)
                    </th>
                    <th className="border border-[#2d6687] px-3 py-2 text-left min-w-[210px]">
                      Komponen / Preparat Terakhir
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {patientSummaries.map((p, idx) => (
                    <tr
                      key={p.patientKey}
                      className={`${
                        idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'
                      } hover:bg-sky-50/60 transition-colors`}
                    >
                      <td className="border border-slate-200 px-2.5 py-2 text-center font-mono font-semibold text-slate-700 tabular-nums">
                        {idx + 1}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 font-semibold text-slate-900">
                        {p.patientName}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 text-center font-mono text-slate-600 tabular-nums">
                        {p.patientRm}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 text-center font-mono tabular-nums">
                        {p.transfusionSessions || '-'}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 text-center font-mono font-semibold text-rose-700 tabular-nums">
                        {p.totalBags > 0 ? `${p.totalBags} kolf` : '-'}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 text-center font-mono tabular-nums">
                        {p.totalVolumeMl > 0 ? p.totalVolumeMl.toLocaleString('id-ID') : '-'}
                      </td>
                      <td
                        className={`border border-slate-200 px-2.5 py-2 text-center font-mono tabular-nums ${
                          p.reactionCount > 0 ? 'font-bold text-rose-700' : 'text-slate-400'
                        }`}
                      >
                        {p.reactionCount > 0 ? p.reactionCount : '-'}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 text-center font-mono font-semibold text-emerald-700 tabular-nums">
                        {p.epoSessions || '-'}
                      </td>
                      <td className="border border-slate-200 px-2.5 py-2 text-center font-mono tabular-nums">
                        {p.totalEpoIu > 0 ? `${p.totalEpoIu.toLocaleString('id-ID')} IU` : '-'}
                      </td>
                      <td className="border border-slate-200 px-3 py-2 text-slate-700">
                        {[p.lastComponent, p.lastEpo].filter((s) => s && s !== '-').join(' · ') || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {detailEntry && (
        <LogbookDetailModal
          entry={detailEntry}
          logbooks={logbooks}
          patients={patients}
          machines={machines}
          staffDirectory={staffDirectory}
          formTemplate={formTemplate}
          onClose={() => setDetailEntryId(null)}
        />
      )}
    </div>
  );
}
