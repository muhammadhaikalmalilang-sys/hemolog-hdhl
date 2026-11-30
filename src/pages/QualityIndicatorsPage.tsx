import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Droplets,
  ExternalLink,
  FileSpreadsheet,
  Filter,
  Gauge,
  Search,
  Target,
  X,
} from 'lucide-react';
import { formatDateId, formatMonthLabel } from '../lib/formatters';
import { exportQualityIndicatorsExcel } from '../lib/excelExport';
import { fetchLogbookWizardDetailsByIds } from '../lib/db';
import { useLiveClock } from '../hooks/useLiveClock';
import { useToast } from '../context/ToastContext';
import type {
  LogbookEntry,
  Machine,
  ShiftType,
} from '../types';

interface QualityIndicatorsPageProps {
  logbooks: LogbookEntry[];
  machines?: Machine[];
  archiveLoading?: boolean;
  onEnsureMonthLoaded?: (monthKey: string) => Promise<void> | void;
  onEnsureAllArchivesLoaded?: () => Promise<void> | void;
  onEnsureMonthDetailsLoaded?: (monthKey: string) => Promise<void> | void;
  onEnsureAllArchiveDetailsLoaded?: () => Promise<void> | void;
  onEnsureLogbookDetailsByIds?: (ids: string[]) => Promise<void> | void;
}

type PeriodMode = 'month' | 'date' | 'all';
type StatusFilterMode = 'Approved' | 'ALL' | 'Pending';
type IndicatorFocusMode = 'ALL' | 'UFG_BELOW_100' | 'KTV_BELOW_15' | 'QB_BELOW_200';

interface QualityRowItem {
  entry: LogbookEntry;
  bedMachine: string;
  targetUf: number;
  achievedUf: number;
  ufPct: number | null;
  ktv: number | null;
  qb: number | null;
}

function parsePositiveMetric(raw?: string | number | null): number | null {
  if (raw === undefined || raw === null) return null;
  const normalized = String(raw).trim().replace(',', '.');
  if (!normalized) return null;
  let num = Number(normalized);
  if (Number.isNaN(num)) {
    const match = normalized.match(/^(\d+(?:\.\d+)?)\s*(?:ml(?:\/mnt|\/menit)?|l\/mnt|x)?$/i);
    if (match) {
      num = Number(match[1]);
    }
  }
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

function computeQualitySummary(rows: QualityRowItem[]) {
  const totalSessions = rows.length;

  let ufMeasuredCount = 0;
  let ufPctSum = 0;
  let totalTargetUfMl = 0;
  let totalAchievedUfMl = 0;
  let ufTargetMetCount = 0;
  let ufTarget90Count = 0;

  let ktvFilledCount = 0;
  let ktvSum = 0;
  let ktvAdekuatCount = 0;
  let ktvOptimalCount = 0;
  let ktvTidakAdekuatCount = 0;
  let ktvMin: number | null = null;
  let ktvMax: number | null = null;

  let qbFilledCount = 0;
  let qbSum = 0;
  let qbGe200Count = 0;
  let qbGe250Count = 0;
  let qbMin: number | null = null;
  let qbMax: number | null = null;

  for (const row of rows) {
    totalTargetUfMl += row.targetUf;
    totalAchievedUfMl += row.achievedUf;
    if (row.ufPct !== null) {
      ufMeasuredCount += 1;
      ufPctSum += row.ufPct;
      if (row.achievedUf >= row.targetUf) ufTargetMetCount += 1;
      if (row.achievedUf >= row.targetUf * 0.9) ufTarget90Count += 1;
    }

    if (row.ktv !== null) {
      ktvFilledCount += 1;
      ktvSum += row.ktv;
      if (row.ktv >= 1.8) ktvAdekuatCount += 1;
      else if (row.ktv >= 1.5) ktvOptimalCount += 1;
      else ktvTidakAdekuatCount += 1;
      ktvMin = ktvMin === null ? row.ktv : Math.min(ktvMin, row.ktv);
      ktvMax = ktvMax === null ? row.ktv : Math.max(ktvMax, row.ktv);
    }

    if (row.qb !== null) {
      qbFilledCount += 1;
      qbSum += row.qb;
      if (row.qb >= 200) qbGe200Count += 1;
      if (row.qb >= 250) qbGe250Count += 1;
      qbMin = qbMin === null ? row.qb : Math.min(qbMin, row.qb);
      qbMax = qbMax === null ? row.qb : Math.max(qbMax, row.qb);
    }
  }

  return {
    totalSessions,
    ufMeasuredCount,
    totalTargetUfMl,
    totalAchievedUfMl,
    avgTargetUfMl: ufMeasuredCount > 0 ? totalTargetUfMl / ufMeasuredCount : null,
    avgAchievedUfMl: totalSessions > 0 ? totalAchievedUfMl / totalSessions : null,
    avgUfPct: ufMeasuredCount > 0 ? ufPctSum / ufMeasuredCount : null,
    ufTargetMetCount,
    ufTarget90Count,
    ktvFilledCount,
    avgKtv: ktvFilledCount > 0 ? ktvSum / ktvFilledCount : null,
    ktvAdekuatCount,
    ktvOptimalCount,
    ktvTidakAdekuatCount,
    ktvMin,
    ktvMax,
    qbFilledCount,
    avgQb: qbFilledCount > 0 ? qbSum / qbFilledCount : null,
    qbGe200Count,
    qbGe250Count,
    qbMin,
    qbMax,
  };
}

function formatLiters(ml: number): string {
  return (ml / 1000).toLocaleString('id-ID', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

export function QualityIndicatorsPage({
  logbooks,
  machines = [],
  archiveLoading = false,
  onEnsureMonthLoaded,
  onEnsureAllArchivesLoaded,
  onEnsureMonthDetailsLoaded,
  onEnsureAllArchiveDetailsLoaded,
  onEnsureLogbookDetailsByIds,
}: QualityIndicatorsPageProps) {
  const { showToast } = useToast();
  const { todayDate: liveTodayDate } = useLiveClock();

  const [periodMode, setPeriodMode] = useState<PeriodMode>('month');
  const [monthFilter, setMonthFilter] = useState(liveTodayDate.slice(0, 7));
  const [dateFilter, setDateFilter] = useState(liveTodayDate);
  const [shiftFilter, setShiftFilter] = useState<'ALL' | ShiftType>('ALL');
  const [statusFilter, setStatusFilter] = useState<StatusFilterMode>('Approved');
  const [focusFilter, setFocusFilter] = useState<IndicatorFocusMode>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [activeDataModal, setActiveDataModal] = useState<'UFG' | 'KTV' | 'QB' | null>(null);
  const [modalFilter, setModalFilter] = useState<string>('ALL');
  const [exportingExcel, setExportingExcel] = useState(false);

  const openDataModal = (type: 'UFG' | 'KTV' | 'QB') => {
    setModalFilter('ALL');
    setActiveDataModal(type);
  };

  const machineMap = useMemo(() => new Map(machines.map((m) => [m.id, m])), [machines]);

  // Hydrate selected month/archive along with wizard_details (for KT/V & QB)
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

  // Backfill any entries in the active scope whose wizardDetails are not yet loaded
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

  const hasHistoricalMalam = useMemo(
    () => logbooks.some((lb) => lb.shift === 'Malam'),
    [logbooks]
  );

  const periodAndShiftScoped = useMemo(() => {
    return logbooks.filter((lb) => {
      if (periodMode === 'date' && dateFilter && lb.date !== dateFilter) return false;
      if (periodMode === 'month' && monthFilter && lb.monthKey !== monthFilter) return false;
      if (shiftFilter !== 'ALL' && lb.shift !== shiftFilter) return false;
      return true;
    });
  }, [logbooks, periodMode, dateFilter, monthFilter, shiftFilter]);

  const statusCounts = useMemo(() => {
    let approved = 0;
    let pending = 0;
    for (const lb of periodAndShiftScoped) {
      if (lb.verificationStatus === 'Approved') approved += 1;
      else if (lb.verificationStatus === 'Pending') pending += 1;
    }
    return {
      all: periodAndShiftScoped.length,
      approved,
      pending,
    };
  }, [periodAndShiftScoped]);

  const statusScopedLogbooks = useMemo(() => {
    if (statusFilter === 'ALL') return periodAndShiftScoped;
    if (statusFilter === 'Approved') {
      return periodAndShiftScoped.filter((lb) => lb.verificationStatus === 'Approved');
    }
    return periodAndShiftScoped.filter((lb) => lb.verificationStatus === 'Pending');
  }, [periodAndShiftScoped, statusFilter]);

  const qualityRows = useMemo<QualityRowItem[]>(() => {
    return statusScopedLogbooks
      .map((entry) => {
        const mach = machineMap.get(entry.machineId);
        const bedMachine = entry.machineNumber || mach?.machineNumber || '-';
        const targetUf = Number(entry.ufGoal) || 0;
        const achievedUf = Number(entry.ufAchieved) || 0;
        const ufPct =
          targetUf > 0 ? Math.round((achievedUf / targetUf) * 1000) / 10 : null;
        const ktv = parsePositiveMetric(entry.wizardDetails?.section6?.ktv);
        const qb = parsePositiveMetric(entry.wizardDetails?.section3?.bfr);
        return {
          entry,
          bedMachine,
          targetUf,
          achievedUf,
          ufPct,
          ktv,
          qb,
        };
      })
      .sort((a, b) => {
        if (b.entry.date !== a.entry.date) return b.entry.date.localeCompare(a.entry.date);
        return (b.entry.startTime || '').localeCompare(a.entry.startTime || '');
      });
  }, [statusScopedLogbooks, machineMap]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return qualityRows.filter((row) => {
      if (focusFilter === 'UFG_BELOW_100') {
        if (row.ufPct === null || row.ufPct >= 100) return false;
      } else if (focusFilter === 'KTV_BELOW_15') {
        if (row.ktv === null || row.ktv >= 1.5) return false;
      } else if (focusFilter === 'QB_BELOW_200') {
        if (row.qb === null || row.qb >= 200) return false;
      }

      if (!q) return true;
      return (
        row.entry.patientName.toLowerCase().includes(q) ||
        (row.entry.patientRm || '').toLowerCase().includes(q) ||
        row.entry.nurseName.toLowerCase().includes(q) ||
        row.bedMachine.toLowerCase().includes(q)
      );
    });
  }, [qualityRows, focusFilter, searchTerm]);

  const summary = useMemo(() => computeQualitySummary(filteredRows), [filteredRows]);

  const breakdownRows = useMemo(() => {
    const groupByMonth = periodMode === 'all';
    const map = new Map<
      string,
      {
        key: string;
        label: string;
        sessions: number;
        achievedUfSum: number;
        ufSum: number;
        ufCount: number;
        ufMet: number;
        ktvSum: number;
        ktvCount: number;
        ktvAdekuat: number;
        ktvOptimal: number;
        qbSum: number;
        qbCount: number;
        qbGe200: number;
      }
    >();

    for (const row of filteredRows) {
      const key = groupByMonth ? row.entry.monthKey : row.entry.shift;
      const label = groupByMonth
        ? formatMonthLabel(row.entry.monthKey)
        : `Shift ${row.entry.shift}`;
      const existing = map.get(key) || {
        key,
        label,
        sessions: 0,
        achievedUfSum: 0,
        ufSum: 0,
        ufCount: 0,
        ufMet: 0,
        ktvSum: 0,
        ktvCount: 0,
        ktvAdekuat: 0,
        ktvOptimal: 0,
        qbSum: 0,
        qbCount: 0,
        qbGe200: 0,
      };
      existing.sessions += 1;
      existing.achievedUfSum += row.achievedUf;
      if (row.ufPct !== null) {
        existing.ufSum += row.ufPct;
        existing.ufCount += 1;
        if (row.achievedUf >= row.targetUf) existing.ufMet += 1;
      }
      if (row.ktv !== null) {
        existing.ktvSum += row.ktv;
        existing.ktvCount += 1;
        if (row.ktv >= 1.8) existing.ktvAdekuat += 1;
        else if (row.ktv >= 1.5) existing.ktvOptimal += 1;
      }
      if (row.qb !== null) {
        existing.qbSum += row.qb;
        existing.qbCount += 1;
        if (row.qb >= 200) existing.qbGe200 += 1;
      }
      map.set(key, existing);
    }

    const list = Array.from(map.values());
    if (groupByMonth) {
      return list.sort((a, b) => b.key.localeCompare(a.key));
    }
    const order: Record<string, number> = { Pagi: 0, Siang: 1, Malam: 2 };
    return list.sort((a, b) => (order[a.key] ?? 9) - (order[b.key] ?? 9));
  }, [filteredRows, periodMode]);

  const periodLabel = useMemo(() => {
    if (periodMode === 'date') return dateFilter ? formatDateId(dateFilter) : '-';
    if (periodMode === 'month') return monthFilter ? formatMonthLabel(monthFilter) : '-';
    return 'Semua Periode Tersimpan';
  }, [periodMode, dateFilter, monthFilter]);

  const modalCounts = useMemo(() => {
    let ufgTercapai = 0;
    let ufgTidakTercapai = 0;
    let ufgBelumDiisi = 0;
    let ktvAdekuat = 0;
    let ktvOptimal = 0;
    let ktvTidakAdekuat = 0;
    let ktvBelumDiisi = 0;
    let qbMemenuhi = 0;
    let qbDibawah200 = 0;

    for (const row of filteredRows) {
      if (row.ufPct === null) ufgBelumDiisi += 1;
      else if (row.achievedUf >= row.targetUf) ufgTercapai += 1;
      else ufgTidakTercapai += 1;

      if (row.ktv === null) {
        ktvBelumDiisi += 1;
      } else {
        if (row.ktv >= 1.8) ktvAdekuat += 1;
        else if (row.ktv >= 1.5) ktvOptimal += 1;
        else ktvTidakAdekuat += 1;
      }

      if (row.qb !== null) {
        if (row.qb >= 200) qbMemenuhi += 1;
        else qbDibawah200 += 1;
      }
    }

    return {
      ufgTercapai,
      ufgTidakTercapai,
      ufgBelumDiisi,
      ktvAdekuat,
      ktvOptimal,
      ktvTidakAdekuat,
      ktvBelumDiisi,
      qbMemenuhi,
      qbDibawah200,
    };
  }, [filteredRows]);

  const modalRows = useMemo(() => {
    if (!activeDataModal || modalFilter === 'ALL') return filteredRows;

    if (activeDataModal === 'UFG') {
      if (modalFilter === 'TERCAPAI') {
        return filteredRows.filter((r) => r.ufPct !== null && r.achievedUf >= r.targetUf);
      }
      if (modalFilter === 'TIDAK_TERCAPAI') {
        return filteredRows.filter((r) => r.ufPct !== null && r.achievedUf < r.targetUf);
      }
      if (modalFilter === 'BELUM_DIISI') {
        return filteredRows.filter((r) => r.ufPct === null);
      }
    }

    if (activeDataModal === 'KTV') {
      if (modalFilter === 'ADEKUAT') {
        return filteredRows.filter((r) => r.ktv !== null && r.ktv >= 1.8);
      }
      if (modalFilter === 'OPTIMAL') {
        return filteredRows.filter((r) => r.ktv !== null && r.ktv >= 1.5 && r.ktv < 1.8);
      }
      if (modalFilter === 'TIDAK_ADEKUAT') {
        return filteredRows.filter((r) => r.ktv !== null && r.ktv < 1.5);
      }
      if (modalFilter === 'BELUM_DIISI') {
        return filteredRows.filter((r) => r.ktv === null);
      }
    }

    if (activeDataModal === 'QB') {
      if (modalFilter === 'MEMENUHI') {
        return filteredRows.filter((r) => r.qb !== null && r.qb >= 200);
      }
      if (modalFilter === 'DIBAWAH_200') {
        return filteredRows.filter((r) => r.qb !== null && r.qb < 200);
      }
    }

    return filteredRows;
  }, [filteredRows, activeDataModal, modalFilter]);

  const handleExportExcel = async () => {
    if (filteredRows.length === 0) {
      showToast('Belum ada data indikator mutu untuk diekspor pada filter saat ini.', 'info');
      return;
    }
    setExportingExcel(true);
    try {
      const missingDetailIds = filteredRows
        .filter((row) => row.entry.wizardDetails === undefined)
        .map((row) => row.entry.id);

      let exportRows = filteredRows;
      if (missingDetailIds.length > 0) {
        const fetchedDetailsMap = await fetchLogbookWizardDetailsByIds(missingDetailIds);
        void onEnsureLogbookDetailsByIds?.(missingDetailIds);

        if (fetchedDetailsMap.size > 0) {
          exportRows = filteredRows.map((row) => {
            if (row.entry.wizardDetails !== undefined) return row;
            const hydratedDetails = fetchedDetailsMap.get(row.entry.id);
            if (!hydratedDetails) return row;
            return {
              ...row,
              entry: { ...row.entry, wizardDetails: hydratedDetails },
              ktv: parsePositiveMetric(hydratedDetails.section6?.ktv),
              qb: parsePositiveMetric(hydratedDetails.section3?.bfr),
            };
          });
        }
      }

      const exportSummary = computeQualitySummary(exportRows);
      const shiftLabel = shiftFilter === 'ALL' ? 'Semua Shift' : `Shift ${shiftFilter}`;
      const statusLabel =
        statusFilter === 'Approved'
          ? 'Khusus Terverifikasi (Approved)'
          : statusFilter === 'Pending'
          ? 'Menunggu Verifikasi (Pending)'
          : 'Semua Status';

      await exportQualityIndicatorsExcel({
        filename: `Indikator_Mutu_HD_${periodLabel.replace(/\s+/g, '_')}.xlsx`,
        periodLabel,
        shiftLabel,
        statusLabel,
        rows: exportRows,
        summary: exportSummary,
      });
      showToast('Laporan Indikator Mutu (.xlsx) berhasil diekspor.', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Gagal mengekspor Excel indikator mutu.',
        'error'
      );
    } finally {
      setExportingExcel(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-lg sm:text-xl font-bold text-slate-900">
            Indikator Mutu Unit Hemodialisa
          </h1>
          <p className="text-xs text-slate-500">
            Pemantauan capaian klinis UFG, KT/V, dan QB tindakan hemodialisis · {periodLabel}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void handleExportExcel()}
          disabled={exportingExcel || filteredRows.length === 0}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <FileSpreadsheet className="h-3.5 w-3.5" />
          {exportingExcel ? 'Menyiapkan Excel...' : 'Ekspor Excel (.xlsx)'}
        </button>
      </div>

      {archiveLoading && (
        <div className="rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-medium text-[#0B5A8E]">
          Memuat data indikator mutu dan detail KT/V &amp; QB dari arsip Supabase...
        </div>
      )}

      {/* Filter Panel */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
            <Filter className="h-3.5 w-3.5 text-[#0B5A8E]" />
            <span>Filter Indikator Mutu ({periodLabel})</span>
          </div>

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
                className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                  periodMode === m.id
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              {periodMode === 'date'
                ? 'Tanggal Tindakan'
                : periodMode === 'month'
                ? 'Bulan'
                : 'Cakupan Arsip'}
            </label>
            {periodMode === 'date' ? (
              <input
                type="date"
                aria-label="Filter Tanggal Indikator Mutu"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-700 focus:border-[#0B5A8E] focus:outline-none"
              />
            ) : periodMode === 'month' ? (
              <input
                type="month"
                aria-label="Filter Bulan Indikator Mutu"
                value={monthFilter}
                onChange={(e) => setMonthFilter(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-700 focus:border-[#0B5A8E] focus:outline-none"
              />
            ) : (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">
                Seluruh Riwayat Tersimpan
              </div>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">Shift</label>
            <select
              aria-label="Filter Shift Indikator Mutu"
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

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Status Logbook
            </label>
            <select
              aria-label="Filter Status Logbook Indikator Mutu"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as StatusFilterMode)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-[#0B5A8E] focus:outline-none"
            >
              <option value="Approved">Khusus Terverifikasi ({statusCounts.approved})</option>
              <option value="ALL">Semua Status ({statusCounts.all})</option>
              <option value="Pending">Menunggu Verifikasi ({statusCounts.pending})</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Fokus Capaian
            </label>
            <select
              aria-label="Filter Fokus Capaian Indikator Mutu"
              value={focusFilter}
              onChange={(e) => setFocusFilter(e.target.value as IndicatorFocusMode)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-[#0B5A8E] focus:outline-none"
            >
              <option value="ALL">Semua Tindakan</option>
              <option value="UFG_BELOW_100">UFG &lt; 100% Target</option>
              <option value="KTV_BELOW_15">KT/V &lt; 1.5 (Tidak Adekuat)</option>
              <option value="QB_BELOW_200">QB &lt; 200 mL/mnt</option>
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
              Pencarian
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Pasien, RM, perawat, mesin..."
                className="w-full rounded-lg border border-slate-300 bg-white pl-8 pr-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 3 Primary Quality Indicator KPI Cards */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {/* 1. UFG */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Capaian UFG (Ultrafiltration Goal)
                </p>
                <div className="mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                  <span className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                    {summary.avgAchievedUfMl !== null
                      ? `${Math.round(summary.avgAchievedUfMl).toLocaleString('id-ID')}`
                      : '-'}
                  </span>
                  {summary.avgAchievedUfMl !== null && (
                    <span className="text-sm font-semibold text-slate-500">mL</span>
                  )}
                  {summary.avgUfPct !== null && (
                    <span className="font-mono text-sm font-bold text-[#0B5A8E] tabular-nums">
                      ({summary.avgUfPct.toFixed(1)}%)
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Rata-rata UFG tercapai per sesi
                </p>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sky-50 text-[#0B5A8E]">
                <Droplets className="h-4.5 w-4.5" />
              </span>
            </div>

            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-[#0B5A8E] transition-all duration-300"
                style={{
                  width: `${
                    summary.avgUfPct !== null
                      ? Math.min(100, Math.max(4, summary.avgUfPct))
                      : 0
                  }%`,
                }}
              />
            </div>

            <div className="mt-3 space-y-1 text-xs text-slate-600">
              <div className="flex items-center justify-between">
                <span>Rata-rata Target UFG</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {summary.avgTargetUfMl !== null
                    ? `${Math.round(summary.avgTargetUfMl).toLocaleString('id-ID')} mL`
                    : '-'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Total Tercapai / Target</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {formatLiters(summary.totalAchievedUfMl)} / {formatLiters(summary.totalTargetUfMl)} L
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Capai ≥ 100% Target</span>
                <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                  {summary.ufTargetMetCount} / {summary.ufMeasuredCount} sesi
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-500">
                <span>Toleransi ≥ 90% Target</span>
                <span className="font-mono tabular-nums">
                  {summary.ufTarget90Count} / {summary.ufMeasuredCount} sesi
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => openDataModal('UFG')}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-bold uppercase tracking-wide text-[#0B5A8E] transition-colors hover:bg-sky-100 whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              BUKA DATA
            </button>
          </div>
        </div>

        {/* 2. KT/V */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Adekuasi Dialisis (KT/V)
                </p>
                <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {summary.avgKtv !== null ? summary.avgKtv.toFixed(2) : '-'}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">Rata-rata KT/V per sesi</p>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
                <Target className="h-4.5 w-4.5" />
              </span>
            </div>

            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-emerald-600 transition-all duration-300"
                style={{
                  width: `${
                    summary.avgKtv !== null
                      ? Math.min(100, Math.max(4, (summary.avgKtv / 1.8) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>

            <div className="mt-3 space-y-1 text-xs text-slate-600">
              <div className="flex items-center justify-between">
                <span>Adekuat (KT/V ≥ 1.8)</span>
                <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                  {summary.ktvAdekuatCount} / {summary.ktvFilledCount} sesi
                  {summary.ktvFilledCount > 0
                    ? ` (${Math.round((summary.ktvAdekuatCount / summary.ktvFilledCount) * 100)}%)`
                    : ''}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Optimal (KT/V 1.5 – 1.79)</span>
                <span className="font-mono font-semibold text-[#0B5A8E] tabular-nums">
                  {summary.ktvOptimalCount} / {summary.ktvFilledCount} sesi
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Tidak Adekuat (KT/V &lt; 1.5)</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    summary.ktvTidakAdekuatCount > 0 ? 'text-rose-700' : 'text-slate-500'
                  }`}
                >
                  {summary.ktvTidakAdekuatCount} / {summary.ktvFilledCount} sesi
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-500">
                <span>Kelengkapan Data (Rentang)</span>
                <span className="font-mono tabular-nums">
                  {summary.ktvFilledCount}/{summary.totalSessions}
                  {summary.ktvMin !== null && summary.ktvMax !== null
                    ? ` · ${summary.ktvMin.toFixed(2)}–${summary.ktvMax.toFixed(2)}`
                    : ''}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => openDataModal('KTV')}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold uppercase tracking-wide text-emerald-800 transition-colors hover:bg-emerald-100 whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              BUKA DATA
            </button>
          </div>
        </div>

        {/* 3. QB */}
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-5">
          <div>
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Quick of Blood (QB / BFR)
                </p>
                <p className="mt-2 font-mono text-2xl font-bold text-slate-900 tabular-nums">
                  {summary.avgQb !== null ? `${Math.round(summary.avgQb)}` : '-'}{' '}
                  {summary.avgQb !== null && (
                    <span className="text-sm font-semibold text-slate-500">mL/mnt</span>
                  )}
                </p>
                <p className="mt-0.5 text-[11px] text-slate-500">Rata-rata kecepatan aliran darah</p>
              </div>
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                <Gauge className="h-4.5 w-4.5" />
              </span>
            </div>

            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full bg-amber-500 transition-all duration-300"
                style={{
                  width: `${
                    summary.avgQb !== null
                      ? Math.min(100, Math.max(4, (summary.avgQb / 300) * 100))
                      : 0
                  }%`,
                }}
              />
            </div>

            <div className="mt-3 space-y-1 text-xs text-slate-600">
              <div className="flex items-center justify-between">
                <span>Sesi QB ≥ 200 mL/mnt</span>
                <span className="font-mono font-semibold text-emerald-700 tabular-nums">
                  {summary.qbGe200Count} / {summary.qbFilledCount} sesi
                  {summary.qbFilledCount > 0
                    ? ` (${Math.round((summary.qbGe200Count / summary.qbFilledCount) * 100)}%)`
                    : ''}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>Sesi QB ≥ 250 mL/mnt</span>
                <span className="font-mono font-semibold text-slate-900 tabular-nums">
                  {summary.qbGe250Count} / {summary.qbFilledCount} sesi
                </span>
              </div>
              <div className="flex items-center justify-between text-slate-500">
                <span>Kelengkapan Data (Rentang)</span>
                <span className="font-mono tabular-nums">
                  {summary.qbFilledCount}/{summary.totalSessions}
                  {summary.qbMin !== null && summary.qbMax !== null
                    ? ` · ${Math.round(summary.qbMin)}–${Math.round(summary.qbMax)}`
                    : ''}
                </span>
              </div>
            </div>
          </div>

          <div className="mt-4 border-t border-slate-100 pt-3">
            <button
              type="button"
              onClick={() => openDataModal('QB')}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold uppercase tracking-wide text-amber-800 transition-colors hover:bg-amber-100 whitespace-nowrap"
            >
              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
              BUKA DATA
            </button>
          </div>
        </div>
      </div>

      {/* Ringkasan Per Shift / Bulan */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#0B5A8E]" />
            <h2 className="font-display text-sm font-bold text-slate-900">
              {periodMode === 'all'
                ? 'Rekap Capaian Mutu per Bulan'
                : 'Rekap Capaian Mutu per Shift'}
            </h2>
          </div>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            Total: {summary.totalSessions} sesi
          </span>
        </div>

        {breakdownRows.length === 0 ? (
          <div className="rounded-lg border border-dashed border-slate-200 py-8 text-center text-xs text-slate-500">
            Tidak ada data tindakan hemodialisis yang sesuai dengan filter indikator mutu saat ini.
          </div>
        ) : (
          <>
            {/* Mobile Breakdown Cards */}
            <div className="md:hidden divide-y divide-slate-100">
              {breakdownRows.map((row) => {
                const avgUfMl =
                  row.sessions > 0 ? Math.round(row.achievedUfSum / row.sessions) : null;
                const avgUf = row.ufCount > 0 ? (row.ufSum / row.ufCount).toFixed(1) : null;
                const avgKtv = row.ktvCount > 0 ? (row.ktvSum / row.ktvCount).toFixed(2) : null;
                const avgQb = row.qbCount > 0 ? Math.round(row.qbSum / row.qbCount) : null;
                return (
                  <div key={row.key} className="p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-900">{row.label}</span>
                      <span className="font-mono text-[11px] font-semibold text-slate-600 tabular-nums">
                        {row.sessions} sesi
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-[11px]">
                      <div>
                        <span className="text-slate-400 block text-[10px]">Rata UFG</span>
                        <span className="font-mono font-bold text-[#0B5A8E] tabular-nums">
                          {avgUf !== null ? `${avgUf}%` : '-'}
                        </span>
                        <span className="block font-mono text-[10px] text-slate-500">
                          {avgUfMl !== null ? `${avgUfMl.toLocaleString('id-ID')} mL` : '-'} ({row.ufMet}/{row.ufCount})
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Rata KT/V</span>
                        <span className="font-mono font-bold text-emerald-700 tabular-nums">
                          {avgKtv !== null ? avgKtv : '-'}
                        </span>
                        <span className="block font-mono text-[10px] text-slate-500">
                          Adq {row.ktvAdekuat} · Opt {row.ktvOptimal}
                        </span>
                      </div>
                      <div>
                        <span className="text-slate-400 block text-[10px]">Rata QB</span>
                        <span className="font-mono font-bold text-amber-700 tabular-nums">
                          {avgQb !== null ? `${avgQb}` : '-'}
                        </span>
                        <span className="block font-mono text-[10px] text-slate-500">
                          ≥200: {row.qbGe200}/{row.qbCount}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Breakdown Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full border-collapse text-xs text-slate-800">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                    <th className="px-3 py-2 text-left">
                      {periodMode === 'all' ? 'Bulan' : 'Shift'}
                    </th>
                    <th className="px-3 py-2 text-center">Jumlah Sesi</th>
                    <th className="px-3 py-2 text-center">Rata-rata UFG</th>
                    <th className="px-3 py-2 text-center">Rata-rata % UFG</th>
                    <th className="px-3 py-2 text-center">Sesi Capai Target UFG</th>
                    <th className="px-3 py-2 text-center">Rata-rata KT/V</th>
                    <th className="px-3 py-2 text-center">Adekuat (≥ 1.8)</th>
                    <th className="px-3 py-2 text-center">Optimal (1.5–1.79)</th>
                    <th className="px-3 py-2 text-center">Rata-rata QB</th>
                    <th className="px-3 py-2 text-center">QB ≥ 200 mL/mnt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {breakdownRows.map((row) => {
                    const avgUfMl =
                      row.sessions > 0 ? Math.round(row.achievedUfSum / row.sessions) : null;
                    const avgUf = row.ufCount > 0 ? (row.ufSum / row.ufCount).toFixed(1) : null;
                    const avgKtv = row.ktvCount > 0 ? (row.ktvSum / row.ktvCount).toFixed(2) : null;
                    const avgQb = row.qbCount > 0 ? Math.round(row.qbSum / row.qbCount) : null;
                    return (
                      <tr key={row.key} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-semibold text-slate-900">{row.label}</td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                          {row.sessions}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono font-semibold text-slate-900 tabular-nums">
                          {avgUfMl !== null ? `${avgUfMl.toLocaleString('id-ID')} mL` : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono font-semibold text-[#0B5A8E] tabular-nums">
                          {avgUf !== null ? `${avgUf}%` : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                          {row.ufMet}/{row.ufCount}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono font-semibold text-emerald-700 tabular-nums">
                          {avgKtv !== null ? avgKtv : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                          {row.ktvAdekuat}/{row.ktvCount}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                          {row.ktvOptimal}/{row.ktvCount}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono font-semibold text-amber-700 tabular-nums">
                          {avgQb !== null ? `${avgQb} mL/mnt` : '-'}
                        </td>
                        <td className="px-3 py-2.5 text-center font-mono tabular-nums">
                          {row.qbGe200}/{row.qbCount}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Modal BUKA DATA per Indikator Mutu */}
      {activeDataModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-0 sm:p-5"
          onClick={() => setActiveDataModal(null)}
        >
          <div
            className="flex h-[100dvh] sm:h-auto sm:max-h-[88vh] w-full max-w-5xl flex-col overflow-hidden rounded-none sm:rounded-2xl border-0 sm:border border-slate-200 bg-white shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 bg-[#0e3a53] px-5 py-4 text-white">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold">
                  {activeDataModal === 'UFG'
                    ? 'Data Capaian UFG (Ultrafiltration Goal)'
                    : activeDataModal === 'KTV'
                    ? 'Data Adekuasi Dialisis (KT/V)'
                    : 'Data Quick of Blood (QB / BFR)'}
                </h3>
                <p className="mt-0.5 text-xs text-sky-100">
                  Periode: {periodLabel} · Total {filteredRows.length} sesi tindakan
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveDataModal(null)}
                aria-label="Tutup modal data indikator"
                className="rounded-lg p-1.5 text-sky-100 transition-colors hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Summary Strip */}
            <div className="grid grid-cols-2 gap-3 border-b border-slate-200 bg-slate-50 px-5 py-3 text-xs sm:grid-cols-4">
              {activeDataModal === 'UFG' && (
                <>
                  <div>
                    <span className="text-slate-500">Rata-rata UFG Tercapai</span>
                    <p className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">
                      {summary.avgAchievedUfMl !== null
                        ? `${Math.round(summary.avgAchievedUfMl).toLocaleString('id-ID')} mL`
                        : '-'}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Rata-rata Target UFG</span>
                    <p className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">
                      {summary.avgTargetUfMl !== null
                        ? `${Math.round(summary.avgTargetUfMl).toLocaleString('id-ID')} mL`
                        : '-'}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Rata-rata % UFG</span>
                    <p className="mt-0.5 font-mono font-bold text-[#0B5A8E] tabular-nums">
                      {summary.avgUfPct !== null ? `${summary.avgUfPct.toFixed(1)}%` : '-'}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Capai ≥ 100% Target</span>
                    <p className="mt-0.5 font-mono font-bold text-emerald-700 tabular-nums">
                      {summary.ufTargetMetCount} / {summary.ufMeasuredCount} sesi
                    </p>
                  </div>
                </>
              )}

              {activeDataModal === 'KTV' && (
                <>
                  <div>
                    <span className="text-slate-500">Rata-rata KT/V</span>
                    <p className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">
                      {summary.avgKtv !== null ? summary.avgKtv.toFixed(2) : '-'}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Adekuat (≥ 1.8)</span>
                    <p className="mt-0.5 font-mono font-bold text-emerald-700 tabular-nums">
                      {summary.ktvAdekuatCount} / {summary.ktvFilledCount} sesi
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Optimal (1.5 – 1.79)</span>
                    <p className="mt-0.5 font-mono font-bold text-[#0B5A8E] tabular-nums">
                      {summary.ktvOptimalCount} / {summary.ktvFilledCount} sesi
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Tidak Adekuat (&lt; 1.5)</span>
                    <p className="mt-0.5 font-mono font-bold text-rose-700 tabular-nums">
                      {summary.ktvTidakAdekuatCount} / {summary.ktvFilledCount} sesi
                    </p>
                  </div>
                </>
              )}

              {activeDataModal === 'QB' && (
                <>
                  <div>
                    <span className="text-slate-500">Rata-rata QB</span>
                    <p className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">
                      {summary.avgQb !== null ? `${Math.round(summary.avgQb)} mL/mnt` : '-'}
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">QB ≥ 200 mL/mnt</span>
                    <p className="mt-0.5 font-mono font-bold text-emerald-700 tabular-nums">
                      {summary.qbGe200Count} / {summary.qbFilledCount} sesi
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">QB ≥ 250 mL/mnt</span>
                    <p className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">
                      {summary.qbGe250Count} / {summary.qbFilledCount} sesi
                    </p>
                  </div>
                  <div>
                    <span className="text-slate-500">Data Terisi</span>
                    <p className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">
                      {summary.qbFilledCount} / {summary.totalSessions} sesi
                    </p>
                  </div>
                </>
              )}
            </div>

            {/* Filter Buttons inside Modal */}
            <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 border-b border-slate-200 bg-white px-4 py-2.5 sm:px-5">
              <div className="flex flex-nowrap overflow-x-auto pb-0.5 sm:pb-0 sm:flex-wrap items-center gap-1.5">
                {activeDataModal === 'UFG' &&
                  (
                    [
                      { id: 'ALL', label: `Semua (${filteredRows.length})` },
                      { id: 'TERCAPAI', label: `UFG Tercapai (${modalCounts.ufgTercapai})` },
                      { id: 'TIDAK_TERCAPAI', label: `Tidak Tercapai (${modalCounts.ufgTidakTercapai})` },
                      { id: 'BELUM_DIISI', label: `Belum Diisi (${modalCounts.ufgBelumDiisi})` },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setModalFilter(opt.id)}
                      className={`min-h-[38px] rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        modalFilter === opt.id
                          ? 'border-[#0B5A8E] bg-[#0B5A8E] text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}

                {activeDataModal === 'KTV' &&
                  (
                    [
                      { id: 'ALL', label: `Semua (${filteredRows.length})` },
                      { id: 'ADEKUAT', label: `Adekuat (${modalCounts.ktvAdekuat})` },
                      { id: 'OPTIMAL', label: `Optimal (${modalCounts.ktvOptimal})` },
                      { id: 'TIDAK_ADEKUAT', label: `Tidak Adekuat (${modalCounts.ktvTidakAdekuat})` },
                      { id: 'BELUM_DIISI', label: `Belum Diisi (${modalCounts.ktvBelumDiisi})` },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setModalFilter(opt.id)}
                      className={`min-h-[38px] rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        modalFilter === opt.id
                          ? 'border-emerald-700 bg-emerald-700 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}

                {activeDataModal === 'QB' &&
                  (
                    [
                      { id: 'ALL', label: `Semua (${filteredRows.length})` },
                      { id: 'MEMENUHI', label: `Memenuhi (${modalCounts.qbMemenuhi})` },
                      { id: 'DIBAWAH_200', label: `Di Bawah 200 (${modalCounts.qbDibawah200})` },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setModalFilter(opt.id)}
                      className={`min-h-[38px] rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        modalFilter === opt.id
                          ? 'border-amber-600 bg-amber-600 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
              </div>

              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                Menampilkan {modalRows.length} dari {filteredRows.length} sesi
              </span>
            </div>

            {/* Modal Table + Mobile Cards */}
            <div className="flex-1 overflow-auto">
              {modalRows.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  Belum ada data tindakan hemodialisis pada filter yang dipilih.
                </div>
              ) : (
                <>
                  <div className="md:hidden divide-y divide-slate-100">
                    {modalRows.map((row, idx) => (
                      <div key={row.entry.id} className="p-3.5 space-y-2 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 truncate">
                              #{idx + 1} · {row.entry.patientName}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">
                              RM {row.entry.patientRm || '-'} · {row.bedMachine}
                            </p>
                          </div>
                          <div className="text-right font-mono text-[11px] text-slate-500 shrink-0">
                            <div className="font-semibold text-slate-800">{formatDateId(row.entry.date)}</div>
                            <div>Shift {row.entry.shift}</div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-[11px]">
                          {activeDataModal === 'UFG' && (
                            <>
                              <div>
                                <span className="text-slate-400">UFG: </span>
                                <span className="font-mono font-bold text-slate-900">
                                  {row.achievedUf.toLocaleString('id-ID')}
                                </span>
                                <span className="font-mono text-slate-500">
                                  {' '}/ {row.targetUf.toLocaleString('id-ID')} mL
                                </span>
                              </div>
                              <span
                                className={`font-mono font-bold tabular-nums ${
                                  row.ufPct === null
                                    ? 'text-slate-400'
                                    : row.ufPct >= 100
                                    ? 'text-emerald-700'
                                    : row.ufPct >= 90
                                    ? 'text-[#0B5A8E]'
                                    : 'text-amber-700'
                                }`}
                              >
                                {row.ufPct !== null ? `${row.ufPct.toFixed(1)}%` : '-'}
                              </span>
                            </>
                          )}
                          {activeDataModal === 'KTV' && (
                            <>
                              <div>
                                <span className="text-slate-400">KT/V: </span>
                                <span className="font-mono font-bold text-slate-900">
                                  {row.ktv !== null ? row.ktv.toFixed(2) : '-'}
                                </span>
                              </div>
                              <span
                                className={`font-semibold ${
                                  row.ktv === null
                                    ? 'text-slate-400'
                                    : row.ktv >= 1.8
                                    ? 'text-emerald-700'
                                    : row.ktv >= 1.5
                                    ? 'text-[#0B5A8E]'
                                    : 'text-rose-700'
                                }`}
                              >
                                {row.ktv === null
                                  ? 'Belum Diisi'
                                  : row.ktv >= 1.8
                                  ? 'Adekuat (≥ 1.8)'
                                  : row.ktv >= 1.5
                                  ? 'Optimal (1.5–1.79)'
                                  : 'Tidak Adekuat (< 1.5)'}
                              </span>
                            </>
                          )}
                          {activeDataModal === 'QB' && (
                            <>
                              <div>
                                <span className="text-slate-400">QB: </span>
                                <span className="font-mono font-bold text-slate-900">
                                  {row.qb !== null ? `${Math.round(row.qb)} mL/mnt` : '-'}
                                </span>
                              </div>
                              <span
                                className={`font-semibold ${
                                  row.qb === null
                                    ? 'text-slate-400'
                                    : row.qb >= 250
                                    ? 'text-emerald-700'
                                    : row.qb >= 200
                                    ? 'text-[#0B5A8E]'
                                    : 'text-amber-700'
                                }`}
                              >
                                {row.qb === null
                                  ? 'Belum Diisi'
                                  : row.qb >= 250
                                  ? 'Optimal (≥ 250)'
                                  : row.qb >= 200
                                  ? 'Memenuhi (≥ 200)'
                                  : 'Di Bawah 200'}
                              </span>
                            </>
                          )}
                        </div>

                        <p className="text-[11px] text-slate-500">
                          Perawat: <strong className="text-slate-700">{row.entry.nurseName}</strong>
                        </p>
                      </div>
                    ))}
                  </div>

                  <table className="hidden md:table w-full border-collapse text-xs text-slate-800">
                  <thead className="sticky top-0 z-10">
                    <tr className="bg-[#1b4f6e] text-white text-[10px] uppercase tracking-wider">
                      <th className="border border-[#2d6687] px-2.5 py-2 text-center w-10">No</th>
                      <th className="border border-[#2d6687] px-3 py-2 text-left whitespace-nowrap">
                        Tanggal / Shift
                      </th>
                      <th className="border border-[#2d6687] px-2.5 py-2 text-center whitespace-nowrap">
                        Mesin
                      </th>
                      <th className="border border-[#2d6687] px-3 py-2 text-left min-w-[180px]">
                        Nama Pasien / No. RM
                      </th>
                      {activeDataModal === 'UFG' && (
                        <>
                          <th className="border border-[#2d6687] px-3 py-2 text-right whitespace-nowrap">
                            Target UFG
                          </th>
                          <th className="border border-[#2d6687] px-3 py-2 text-right whitespace-nowrap">
                            UFG Tercapai
                          </th>
                          <th className="border border-[#2d6687] px-3 py-2 text-center whitespace-nowrap">
                            % Capaian
                          </th>
                        </>
                      )}
                      {activeDataModal === 'KTV' && (
                        <>
                          <th className="border border-[#2d6687] px-3 py-2 text-center whitespace-nowrap">
                            Nilai KT/V
                          </th>
                          <th className="border border-[#2d6687] px-3 py-2 text-center whitespace-nowrap">
                            Kategori Adekuasi
                          </th>
                        </>
                      )}
                      {activeDataModal === 'QB' && (
                        <>
                          <th className="border border-[#2d6687] px-3 py-2 text-center whitespace-nowrap">
                            QB (mL/mnt)
                          </th>
                          <th className="border border-[#2d6687] px-3 py-2 text-center whitespace-nowrap">
                            Evaluasi Target
                          </th>
                        </>
                      )}
                      <th className="border border-[#2d6687] px-3 py-2 text-left whitespace-nowrap">
                        Perawat Pelaksana
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {modalRows.map((row, idx) => (
                      <tr
                        key={row.entry.id}
                        className={`${
                          idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'
                        } hover:bg-sky-50/60`}
                      >
                        <td className="border border-slate-200 px-2.5 py-2 text-center font-mono font-semibold text-slate-600 tabular-nums">
                          {idx + 1}
                        </td>
                        <td className="border border-slate-200 px-3 py-2 whitespace-nowrap">
                          <div className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatDateId(row.entry.date)}
                          </div>
                          <div className="text-[10.5px] text-slate-500">
                            Shift {row.entry.shift}
                          </div>
                        </td>
                        <td className="border border-slate-200 px-2.5 py-2 text-center font-mono font-semibold whitespace-nowrap">
                          {row.bedMachine}
                        </td>
                        <td className="border border-slate-200 px-3 py-2">
                          <div className="font-semibold text-slate-900">{row.entry.patientName}</div>
                          <div className="font-mono text-[10.5px] text-slate-500">
                            {row.entry.patientRm || '-'}
                          </div>
                        </td>

                        {activeDataModal === 'UFG' && (
                          <>
                            <td className="border border-slate-200 px-3 py-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                              {row.targetUf.toLocaleString('id-ID')} mL
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-right font-mono font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                              {row.achievedUf.toLocaleString('id-ID')} mL
                            </td>
                            <td
                              className={`border border-slate-200 px-3 py-2 text-center font-mono font-bold tabular-nums whitespace-nowrap ${
                                row.ufPct === null
                                  ? 'text-slate-400'
                                  : row.ufPct >= 100
                                  ? 'text-emerald-700'
                                  : row.ufPct >= 90
                                  ? 'text-[#0B5A8E]'
                                  : 'text-amber-700'
                              }`}
                            >
                              {row.ufPct !== null ? `${row.ufPct.toFixed(1)}%` : '-'}
                            </td>
                          </>
                        )}

                        {activeDataModal === 'KTV' && (
                          <>
                            <td
                              className={`border border-slate-200 px-3 py-2 text-center font-mono font-bold tabular-nums whitespace-nowrap ${
                                row.ktv === null
                                  ? 'text-slate-400'
                                  : row.ktv >= 1.8
                                  ? 'text-emerald-700'
                                  : row.ktv >= 1.5
                                  ? 'text-[#0B5A8E]'
                                  : 'text-rose-700'
                              }`}
                            >
                              {row.ktv !== null ? row.ktv.toFixed(2) : '-'}
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                              <span
                                className={`font-semibold ${
                                  row.ktv === null
                                    ? 'text-slate-400'
                                    : row.ktv >= 1.8
                                    ? 'text-emerald-700'
                                    : row.ktv >= 1.5
                                    ? 'text-[#0B5A8E]'
                                    : 'text-rose-700'
                                }`}
                              >
                                {row.ktv === null
                                  ? 'Belum Diisi'
                                  : row.ktv >= 1.8
                                  ? 'Adekuat (≥ 1.8)'
                                  : row.ktv >= 1.5
                                  ? 'Optimal (1.5 – 1.79)'
                                  : 'Tidak Adekuat (< 1.5)'}
                              </span>
                            </td>
                          </>
                        )}

                        {activeDataModal === 'QB' && (
                          <>
                            <td
                              className={`border border-slate-200 px-3 py-2 text-center font-mono font-bold tabular-nums whitespace-nowrap ${
                                row.qb === null
                                  ? 'text-slate-400'
                                  : row.qb >= 200
                                  ? 'text-slate-900'
                                  : 'text-amber-700'
                              }`}
                            >
                              {row.qb !== null ? `${Math.round(row.qb)} mL/mnt` : '-'}
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-center whitespace-nowrap">
                              <span
                                className={`font-semibold ${
                                  row.qb === null
                                    ? 'text-slate-400'
                                    : row.qb >= 250
                                    ? 'text-emerald-700'
                                    : row.qb >= 200
                                    ? 'text-[#0B5A8E]'
                                    : 'text-amber-700'
                                }`}
                              >
                                {row.qb === null
                                  ? 'Belum Diisi'
                                  : row.qb >= 250
                                  ? 'Optimal (≥ 250)'
                                  : row.qb >= 200
                                  ? 'Memenuhi (≥ 200)'
                                  : 'Di Bawah 200'}
                              </span>
                            </td>
                          </>
                        )}

                        <td className="border border-slate-200 px-3 py-2 whitespace-nowrap font-medium text-slate-900">
                          {row.entry.nurseName}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </>
              )}
            </div>

            {/* Modal Footer */}
            <div className="flex items-center justify-end border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setActiveDataModal(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
