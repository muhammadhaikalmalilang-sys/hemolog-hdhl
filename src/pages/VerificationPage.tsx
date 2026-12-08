import { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  Pencil,
  Search,
  Unlock,
  X,
} from 'lucide-react';
import { handleDbError, OperationType } from '../lib/supabase';
import { toLogbookRow, updateRowByColumn, updateRowsByColumnValues } from '../lib/db';
import { evaluateLogbookClinicalAlerts, type ClinicalAlert } from '../lib/clinicalAlerts';
import {
  clampString,
  formatDateId,
  formatFullDayDateId,
  getCitoAssistantInfo,
  getLogbookVerificationAccess,
  isLogbookAssignedToVerifier,
  shiftIsoDate,
  VERIFICATION_WINDOW_WIB,
} from '../lib/formatters';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useLiveClock } from '../hooks/useLiveClock';
import { DEFAULT_LOGBOOK_TEMPLATE, mergeWithDefaultTemplate } from '../lib/logbookTemplate';
import { ShiftBadge, VerificationBadge } from '../components/ui/StatusBadge';

const LazyLogbookWizardModal = lazy(() =>
  import('../components/logbook/LogbookWizardModal').then((m) => ({
    default: m.LogbookWizardModal,
  }))
);
import type {
  ActionCategory,
  Doctor,
  LogbookEntry,
  LogbookFormTemplate,
  LogbookLock,
  Machine,
  MachineLock,
  Patient,
  StaffDirectoryEntry,
  VerificationStatus,
  VerificationUnlockRule,
} from '../types';

interface VerificationPageProps {
  logbooks: LogbookEntry[];
  logbookLocks: LogbookLock[];
  machineLocks: MachineLock[];
  patients: Patient[];
  doctors: Doctor[];
  machines: Machine[];
  actionCategories: ActionCategory[];
  staffDirectory: StaffDirectoryEntry[];
  formTemplate?: LogbookFormTemplate;
  verificationUnlocks?: VerificationUnlockRule[];
  archiveLoading?: boolean;
  onEnsureMonthLoaded?: (monthKey: string) => Promise<void> | void;
  onEnsureAllArchivesLoaded?: () => Promise<void> | void;
  onEnsureLogbookDetailsByIds?: (ids: string[]) => Promise<void> | void;
}

export function VerificationPage({
  logbooks,
  logbookLocks,
  machineLocks,
  patients,
  doctors,
  machines,
  actionCategories,
  staffDirectory,
  formTemplate,
  verificationUnlocks = [],
  archiveLoading = false,
  onEnsureMonthLoaded,
  onEnsureAllArchivesLoaded,
  onEnsureLogbookDetailsByIds,
}: VerificationPageProps) {
  const { authUser, userProfile } = useAuth();
  const { showToast } = useToast();
  const { todayDate: liveTodayDate, nowMs, wibTimeLabel } = useLiveClock();
  const [todayDate, setTodayDate] = useState(liveTodayDate);
  const [dateFilter, setDateFilter] = useState(liveTodayDate);
  const [shiftFilter, setShiftFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState<'Pending' | 'Revision' | 'Approved' | 'ALL'>('Pending');
  const [priorityFilter, setPriorityFilter] = useState<
    'ALL' | 'COMPLICATION' | 'CLINICAL_ALERT' | 'SPO_INCOMPLETE'
  >('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [editingWizardEntryId, setEditingWizardEntryId] = useState<string | null>(null);
  const [reopenReviewEntryId, setReopenReviewEntryId] = useState<string | null>(null);
  const [editSuccessMsg, setEditSuccessMsg] = useState<string | null>(null);
  const [verificationNote, setVerificationNote] = useState('');
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchApproving, setBatchApproving] = useState(false);

  const visibleSpoIds = useMemo(() => {
    const tpl = mergeWithDefaultTemplate(formTemplate || DEFAULT_LOGBOOK_TEMPLATE);
    return tpl.points
      .filter((p) => p.step >= 1 && p.step <= 6 && p.visible !== false)
      .map((p) => p.id);
  }, [formTemplate]);

  const hasHistoricalMalam = useMemo(
    () => logbooks.some((l) => l.shift === 'Malam') || shiftFilter === 'Malam',
    [logbooks, shiftFilter]
  );

  useEffect(() => {
    if (liveTodayDate !== todayDate) {
      setTodayDate(liveTodayDate);
      setDateFilter((prev) => (prev === todayDate ? liveTodayDate : prev));
    }
  }, [liveTodayDate, todayDate]);

  useEffect(() => {
    if (dateFilter) {
      void onEnsureMonthLoaded?.(dateFilter.slice(0, 7));
    } else if (statusFilter === 'Approved') {
      void onEnsureAllArchivesLoaded?.();
    }
  }, [dateFilter, statusFilter, onEnsureMonthLoaded, onEnsureAllArchivesLoaded]);

  useEffect(() => {
    if (!onEnsureLogbookDetailsByIds) return;
    const targetItems = dateFilter
      ? logbooks.filter((lb) => lb.date === dateFilter && lb.wizardDetails === undefined)
      : logbooks
          .filter(
            (lb) =>
              (lb.verificationStatus === 'Pending' || lb.verificationStatus === 'Revision') &&
              lb.wizardDetails === undefined
          )
          .slice(0, 60);
    const missingIds = targetItems.map((lb) => lb.id);
    if (missingIds.length > 0) {
      void onEnsureLogbookDetailsByIds(missingIds);
    }
  }, [dateFilter, logbooks, onEnsureLogbookDetailsByIds]);

  const selectedEntry = useMemo(
    () => (selectedEntryId ? logbooks.find((item) => item.id === selectedEntryId) || null : null),
    [logbooks, selectedEntryId]
  );

  const editingWizardEntry = useMemo(
    () =>
      editingWizardEntryId ? logbooks.find((item) => item.id === editingWizardEntryId) || null : null,
    [logbooks, editingWizardEntryId]
  );

  const isAdminUser = userProfile?.role === 'Administrator';
  const canEditBeforeVerify =
    userProfile?.role === 'PJ Shift' ||
    userProfile?.role === 'Kepala Ruang' ||
    userProfile?.role === 'Koordinator Unit Hemodialisa';

  const totalAssignedPendingCount = useMemo(
    () =>
      logbooks.filter(
        (item) =>
          isLogbookAssignedToVerifier(item, userProfile, staffDirectory) &&
          item.verificationStatus === 'Pending'
      ).length,
    [logbooks, userProfile, staffDirectory]
  );

  const unlockedAssignedEntries = useMemo(() => {
    if (!userProfile || isAdminUser || verificationUnlocks.length === 0) return [];
    return logbooks.filter((item) => {
      if (item.verificationStatus !== 'Pending' && item.verificationStatus !== 'Revision') {
        return false;
      }
      if (!isLogbookAssignedToVerifier(item, userProfile, staffDirectory)) return false;
      const access = getLogbookVerificationAccess(
        item,
        userProfile,
        nowMs,
        verificationUnlocks
      );
      return Boolean(access.allowed && access.unlockedByOverride);
    });
  }, [logbooks, userProfile, isAdminUser, staffDirectory, nowMs, verificationUnlocks]);

  const baseQueueItems = useMemo(() => {
    return logbooks.filter((item) => {
      if (!isLogbookAssignedToVerifier(item, userProfile, staffDirectory)) return false;
      if (dateFilter && item.date !== dateFilter) return false;
      if (statusFilter === 'ALL') {
        if (item.verificationStatus === 'Approved' || item.verificationStatus === 'Draft') {
          return false;
        }
      } else if (item.verificationStatus !== statusFilter) {
        return false;
      }
      if (shiftFilter !== 'ALL' && item.shift !== shiftFilter) return false;
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const assistant = getCitoAssistantInfo(item);
        const hit =
          item.nurseName.toLowerCase().includes(q) ||
          Boolean(assistant && assistant.name.toLowerCase().includes(q)) ||
          item.patientName.toLowerCase().includes(q) ||
          item.machineNumber.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [logbooks, userProfile, staffDirectory, dateFilter, statusFilter, shiftFilter, searchTerm]);

  const queueMetaMap = useMemo(() => {
    const map = new Map<
      string,
      {
        alerts: ClinicalAlert[];
        hasComplication: boolean;
        hasClinicalAlert: boolean;
        spoDoneCount: number;
        spoTotal: number;
        spoIncomplete: boolean;
      }
    >();
    for (const item of baseQueueItems) {
      const alerts = evaluateLogbookClinicalAlerts(item);
      const hasComplication =
        (item.wizardDetails?.section4?.complicationIncidents?.length || 0) > 0 ||
        (Boolean(item.complications) &&
          !/^tidak ada\b/i.test(item.complications.trim()) &&
          item.complications.trim() !== '-');
      const checklist = item.wizardDetails?.spoChecklist || {};
      const spoDoneCount = visibleSpoIds.filter((id) => checklist[id] === 'DIKERJAKAN').length;
      const spoTotal = visibleSpoIds.length;
      const hasSpoChecklist = Object.keys(checklist).length > 0;
      const spoIncomplete = hasSpoChecklist && spoDoneCount < spoTotal;
      map.set(item.id, {
        alerts,
        hasComplication,
        hasClinicalAlert: alerts.length > 0,
        spoDoneCount,
        spoTotal,
        spoIncomplete,
      });
    }
    return map;
  }, [baseQueueItems, visibleSpoIds]);

  const priorityCounts = useMemo(() => {
    let complication = 0;
    let clinicalAlert = 0;
    let spoIncomplete = 0;
    for (const item of baseQueueItems) {
      const meta = queueMetaMap.get(item.id);
      if (!meta) continue;
      if (meta.hasComplication) complication += 1;
      if (meta.hasClinicalAlert) clinicalAlert += 1;
      if (meta.spoIncomplete) spoIncomplete += 1;
    }
    return {
      all: baseQueueItems.length,
      complication,
      clinicalAlert,
      spoIncomplete,
    };
  }, [baseQueueItems, queueMetaMap]);

  const queueItems = useMemo(() => {
    const filtered = baseQueueItems.filter((item) => {
      if (priorityFilter === 'ALL') return true;
      const meta = queueMetaMap.get(item.id);
      if (!meta) return false;
      if (priorityFilter === 'COMPLICATION') return meta.hasComplication;
      if (priorityFilter === 'CLINICAL_ALERT') return meta.hasClinicalAlert;
      if (priorityFilter === 'SPO_INCOMPLETE') return meta.spoIncomplete;
      return true;
    });

    // Prioritize items with clinical alerts / complications / incomplete SPO at top
    return [...filtered].sort((a, b) => {
      const metaA = queueMetaMap.get(a.id);
      const metaB = queueMetaMap.get(b.id);
      const scoreA =
        (metaA?.alerts.some((al) => al.severity === 'critical') ? 4 : 0) +
        (metaA?.hasClinicalAlert ? 2 : 0) +
        (metaA?.spoIncomplete ? 1 : 0);
      const scoreB =
        (metaB?.alerts.some((al) => al.severity === 'critical') ? 4 : 0) +
        (metaB?.hasClinicalAlert ? 2 : 0) +
        (metaB?.spoIncomplete ? 1 : 0);
      if (scoreB !== scoreA) return scoreB - scoreA;
      return b.date.localeCompare(a.date);
    });
  }, [baseQueueItems, priorityFilter, queueMetaMap]);

  const approvableQueueItems = useMemo(
    () =>
      queueItems.filter(
        (item) =>
          item.verificationStatus !== 'Approved' &&
          getLogbookVerificationAccess(item, userProfile, nowMs, verificationUnlocks).allowed
      ),
    [queueItems, userProfile, nowMs, verificationUnlocks]
  );

  useEffect(() => {
    const validIds = new Set(approvableQueueItems.map((i) => i.id));
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set(Array.from(prev).filter((id) => validIds.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [approvableQueueItems]);

  const handleOpenEditWizard = (entry: LogbookEntry, fromReviewModal: boolean) => {
    setEditSuccessMsg(null);
    if (fromReviewModal) {
      setReopenReviewEntryId(entry.id);
      setSelectedEntryId(null);
    } else {
      setReopenReviewEntryId(null);
    }
    setEditingWizardEntryId(entry.id);
  };

  const handleVerify = async (entry: LogbookEntry, nextStatus: VerificationStatus, note?: string) => {
    if (!authUser || !userProfile || !entry.id) return;
    const access = getLogbookVerificationAccess(
      entry,
      userProfile,
      Date.now(),
      verificationUnlocks
    );
    if (!access.allowed) {
      showToast(access.reason || 'Tidak dapat memverifikasi di luar jam operasional WIB.', 'error');
      return;
    }
    const targetStatus: VerificationStatus = nextStatus === 'Approved' ? 'Approved' : 'Revision';
    const verifierName =
      clampString(
        userProfile.fullName || authUser.displayName || authUser.email || 'Verifikator',
        120
      ) || 'Verifikator';
    setProcessingId(entry.id);
    try {
      await updateRowByColumn(
        'logbook',
        'id',
        entry.id,
        toLogbookRow({
          verificationStatus: targetStatus,
          verifiedBy: authUser.uid,
          verifiedByName: verifierName,
          verificationNote: clampString(note || '', 500),
          verifiedAt: new Date().toISOString(),
        })
      );
      setSelectedEntryId(null);
      setVerificationNote('');
      setEditSuccessMsg(null);
      showToast(
        targetStatus === 'Approved'
          ? `Logbook ${entry.patientName} berhasil disetujui.`
          : `Permintaan revisi untuk ${entry.patientName} berhasil dikirim.`,
        'success'
      );
    } catch (err) {
      showToast('Gagal menyimpan status verifikasi logbook.', 'error');
      handleDbError(err, OperationType.UPDATE, `logbook/${entry.id}`);
    } finally {
      setProcessingId(null);
    }
  };

  const handleBatchApprove = async () => {
    if (!authUser || !userProfile || selectedIds.size === 0 || batchApproving) return;
    if (userProfile.role === 'Administrator') {
      showToast('Administrator tidak diperbolehkan memberikan verifikasi.', 'error');
      return;
    }
    const now = Date.now();
    const targets = approvableQueueItems.filter(
      (item) =>
        selectedIds.has(item.id) &&
        getLogbookVerificationAccess(item, userProfile, now, verificationUnlocks).allowed
    );
    if (targets.length === 0) {
      showToast('Tidak ada logbook terpilih yang masih berada dalam jam verifikasi WIB.', 'error');
      return;
    }

    const verifierName =
      clampString(
        userProfile.fullName || authUser.displayName || authUser.email || 'Verifikator',
        120
      ) || 'Verifikator';

    setBatchApproving(true);
    try {
      await updateRowsByColumnValues(
        'logbook',
        'id',
        targets.map((entry) => entry.id),
        toLogbookRow({
          verificationStatus: 'Approved',
          verifiedBy: authUser.uid,
          verifiedByName: verifierName,
          verificationNote: 'Sesuai standar asuhan HD',
          verifiedAt: new Date().toISOString(),
        })
      );
      setSelectedIds(new Set());
      showToast(`${targets.length} logbook berhasil disetujui sekaligus.`, 'success');
    } catch (err) {
      showToast('Gagal menyetujui beberapa logbook terpilih.', 'error');
      handleDbError(err, OperationType.UPDATE, 'logbook');
    } finally {
      setBatchApproving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <h2 className="font-display text-lg font-bold text-slate-900">
          Verifikasi Logbook Tindakan
        </h2>
        <p className="text-xs text-slate-500">
          Jam Verifikasi WIB: Pagi <span className="font-mono font-semibold text-slate-700">{VERIFICATION_WINDOW_WIB.Pagi.label}</span>
          {' · '}Siang <span className="font-mono font-semibold text-slate-700">{VERIFICATION_WINDOW_WIB.Siang.label}</span>
          {' · '}Sekarang <span className="font-mono font-semibold text-[#0B5A8E]">{wibTimeLabel}</span>
        </p>
      </div>

      {isAdminUser && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-medium text-rose-800">
          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
          <span>
            Akun Administrator tidak memiliki wewenang untuk memberikan verifikasi logbook.
          </span>
        </div>
      )}

      {unlockedAssignedEntries.length > 0 && (
        <div className="flex flex-col gap-2 rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <Unlock className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">
                Akses Verifikasi Susulan Dibuka Administrator ({unlockedAssignedEntries.length} logbook)
              </p>
              <p className="mt-0.5 text-[11px] text-amber-800">
                Logbook terlewat pada tanggal{' '}
                {Array.from(new Set(unlockedAssignedEntries.map((i) => formatDateId(i.date))))
                  .slice(0, 4)
                  .join(', ')}{' '}
                kini dapat diperiksa dan disetujui.
              </p>
            </div>
          </div>
          {(dateFilter !== '' || shiftFilter !== 'ALL' || statusFilter === 'Approved' || priorityFilter !== 'ALL') && (
            <button
              type="button"
              onClick={() => {
                setDateFilter('');
                setShiftFilter('ALL');
                setStatusFilter('ALL');
                setPriorityFilter('ALL');
                setSearchTerm('');
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 shrink-0 whitespace-nowrap"
            >
              Tampilkan Antrian Dibuka
            </button>
          )}
        </div>
      )}

      {editSuccessMsg && !selectedEntry && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            {editSuccessMsg}
          </span>
          <button
            type="button"
            onClick={() => setEditSuccessMsg(null)}
            className="rounded p-1 text-emerald-600 hover:bg-emerald-100"
            aria-label="Tutup pemberitahuan"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Filters + Priority Filter */}
      <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5">
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-12">
          <div className="relative xl:col-span-3">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Cari perawat, pasien, mesin..."
              className="w-full rounded-lg border border-slate-300 pl-9 pr-3 py-2 text-xs focus:border-teal-600 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-1 xl:col-span-4">
            <button
              type="button"
              onClick={() => setDateFilter((prev) => shiftIsoDate(prev, -1, todayDate))}
              className="inline-flex h-[34px] w-8 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40"
              aria-label="Tanggal sebelumnya"
              title="Hari sebelumnya"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <input
              type="date"
              aria-label="Filter Tanggal Verifikasi"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setDateFilter((prev) => shiftIsoDate(prev, 1, todayDate))}
              className="inline-flex h-[34px] w-8 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600/40"
              aria-label="Tanggal berikutnya"
              title="Hari berikutnya"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            {dateFilter ? (
              <button
                type="button"
                onClick={() => setDateFilter('')}
                className="h-[34px] rounded-lg border border-slate-300 px-2.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 shrink-0 whitespace-nowrap"
                title="Tampilkan semua tanggal"
              >
                Semua
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setDateFilter(todayDate)}
                className="h-[34px] rounded-lg border border-slate-300 px-2.5 text-[11px] font-semibold text-teal-700 hover:bg-teal-50 shrink-0 whitespace-nowrap"
                title="Kembali ke hari aktif"
              >
                Hari Ini
              </button>
            )}
          </div>
          <select
            value={shiftFilter}
            onChange={(e) => setShiftFilter(e.target.value)}
            className="xl:col-span-2 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
          >
            <option value="ALL">Semua Shift</option>
            <option value="Pagi">Shift Pagi</option>
            <option value="Siang">Shift Siang</option>
            {hasHistoricalMalam && <option value="Malam">Shift Malam</option>}
          </select>
          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value as 'Pending' | 'Revision' | 'Approved' | 'ALL')
            }
            className="xl:col-span-3 rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-700 focus:border-teal-600 focus:outline-none"
          >
            <option value="Pending">Menunggu Verifikasi</option>
            <option value="Revision">Dalam Revisi</option>
            <option value="Approved">Terverifikasi</option>
            <option value="ALL">Semua Belum Approved</option>
          </select>
        </div>

        {/* Priority Filter Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5">
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
            {(
              [
                { id: 'ALL', label: 'Semua', count: priorityCounts.all },
                { id: 'CLINICAL_ALERT', label: 'Peringatan Klinis', count: priorityCounts.clinicalAlert },
                { id: 'COMPLICATION', label: 'Ada Komplikasi', count: priorityCounts.complication },
                { id: 'SPO_INCOMPLETE', label: 'SPO Belum Lengkap', count: priorityCounts.spoIncomplete },
              ] as const
            ).map((opt) => {
              const active = priorityFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPriorityFilter(opt.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span
                    className={`font-mono tabular-nums ${
                      opt.id === 'CLINICAL_ALERT' && opt.count > 0
                        ? 'text-rose-700'
                        : opt.id === 'COMPLICATION' && opt.count > 0
                        ? 'text-rose-700'
                        : opt.id === 'SPO_INCOMPLETE' && opt.count > 0
                        ? 'text-amber-700'
                        : 'text-slate-400'
                    }`}
                  >
                    ({opt.count})
                  </span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-2 text-[11px] text-slate-500">
            <span>
              <strong className="text-slate-700">
                {dateFilter ? formatFullDayDateId(dateFilter) : 'Semua Tanggal'}
              </strong>
              {archiveLoading && (
                <span className="ml-1.5 font-medium text-[#0B5A8E]">(Memuat...)</span>
              )}
            </span>
            {dateFilter && dateFilter !== todayDate && (
              <button
                type="button"
                onClick={() => setDateFilter(todayDate)}
                className="font-semibold text-teal-700 hover:underline"
              >
                Hari Ini ({formatDateId(todayDate)})
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Batch Approval Bar */}
      {approvableQueueItems.length > 0 && selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-teal-50/90 px-4 py-2.5 text-xs">
          <span className="font-semibold text-teal-900">
            {selectedIds.size} logbook dipilih untuk disetujui
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
            >
              Batal Pilih
            </button>
            <button
              type="button"
              disabled={batchApproving}
              onClick={handleBatchApprove}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-1.5 font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {batchApproving ? 'Menyetujui...' : `Setujui Terpilih (${selectedIds.size})`}
            </button>
          </div>
        </div>
      )}

      {/* Queue Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        {queueItems.length === 0 ? (
          <div className="p-10 text-center">
            <CheckCircle2 className="mx-auto h-8 w-8 text-teal-600" />
            <p className="mt-2 text-sm font-semibold text-slate-900">
              {statusFilter === 'Approved'
                ? 'Belum ada logbook terverifikasi pada filter ini'
                : 'Tidak ada antrian logbook untuk diverifikasi'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {statusFilter === 'Approved'
                ? 'Ubah tanggal atau shift untuk melihat logbook yang sudah diverifikasi.'
                : 'Seluruh logbook pada filter ini telah divalidasi.'}
            </p>
            {totalAssignedPendingCount > 0 && (dateFilter || shiftFilter !== 'ALL' || statusFilter !== 'Pending') && (
              <button
                type="button"
                onClick={() => {
                  setDateFilter('');
                  setShiftFilter('ALL');
                  setStatusFilter('Pending');
                  setSearchTerm('');
                }}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#0B5A8E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#094a75]"
              >
                Tampilkan Semua Tanggal &amp; Shift ({totalAssignedPendingCount} Menunggu Verifikasi)
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Queue Card View */}
            <div className="md:hidden divide-y divide-slate-100">
              {approvableQueueItems.length > 0 && (
                <div className="flex items-center justify-between bg-slate-50 px-3.5 py-2.5 text-xs">
                  <label className="inline-flex min-h-[36px] items-center gap-2.5 font-semibold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={
                        approvableQueueItems.length > 0 &&
                        approvableQueueItems.every((i) => selectedIds.has(i.id))
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedIds(new Set(approvableQueueItems.map((i) => i.id)));
                        } else {
                          setSelectedIds(new Set());
                        }
                      }}
                      className="h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                    />
                    <span>Pilih Semua ({approvableQueueItems.length})</span>
                  </label>
                  {selectedIds.size > 0 && (
                    <span className="font-mono text-[11px] font-bold text-[#0B5A8E]">
                      {selectedIds.size} dipilih
                    </span>
                  )}
                </div>
              )}

              {queueItems.map((item) => {
                const verAccess = getLogbookVerificationAccess(
                  item,
                  userProfile,
                  nowMs,
                  verificationUnlocks
                );
                const canEditItem =
                  canEditBeforeVerify &&
                  verAccess.allowed &&
                  (item.verificationStatus === 'Pending' || item.verificationStatus === 'Revision');
                const isApprovable =
                  item.verificationStatus !== 'Approved' && verAccess.allowed;
                const itemMeta = queueMetaMap.get(item.id);
                const hasComplication = itemMeta?.hasComplication ?? false;
                const spoDoneCount = itemMeta?.spoDoneCount ?? 0;
                const spoTotal = itemMeta?.spoTotal ?? visibleSpoIds.length;
                const spoIncomplete = itemMeta?.spoIncomplete ?? false;
                const clinicalAlerts = itemMeta?.alerts ?? [];

                return (
                  <div key={item.id} className="p-3.5 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-2.5 min-w-0">
                        {isApprovable && (
                          <input
                            type="checkbox"
                            aria-label={`Pilih ${item.patientName}`}
                            checked={selectedIds.has(item.id)}
                            onChange={(e) => {
                              setSelectedIds((prev) => {
                                const next = new Set(prev);
                                if (e.target.checked) next.add(item.id);
                                else next.delete(item.id);
                                return next;
                              });
                            }}
                            className="mt-1 h-4.5 w-4.5 shrink-0 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                          />
                        )}
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">{item.patientName}</p>
                          <p className="text-[11px] text-slate-500">
                            {item.actionCategory} · {item.machineNumber}
                          </p>
                          <p className="font-mono text-[11px] text-slate-500 mt-0.5">
                            {formatDateId(item.date)} · {item.nurseName}
                          </p>
                          {(() => {
                            const asst = getCitoAssistantInfo(item);
                            if (!asst) return null;
                            return (
                              <p className="text-[11px] font-semibold text-rose-700 mt-0.5">
                                Tim CITO: + {asst.name}
                              </p>
                            );
                          })()}
                        </div>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <VerificationBadge status={item.verificationStatus} />
                        <ShiftBadge shift={item.shift} />
                        {verAccess.allowed && verAccess.unlockedByOverride && (
                          <span
                            title={verAccess.windowLabel}
                            className="inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
                          >
                            <Unlock className="h-2.5 w-2.5 shrink-0" />
                            Dibuka Admin
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="font-mono text-[11px] text-slate-600 space-y-0.5 border-t border-slate-100 pt-2 tabular-nums">
                      <div>
                        BB {item.preWeight} → {item.postWeight} kg · UF{' '}
                        <strong className="text-slate-900">{item.ufAchieved}</strong>/{item.ufGoal} ml
                      </div>
                      <div>
                        TD {item.preBp || '-'} → {item.postBp || '-'} · DPJP: {item.doctorName}
                      </div>
                      {(hasComplication || spoIncomplete || clinicalAlerts.length > 0) && (
                        <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-sans">
                          {clinicalAlerts
                            .filter((al) => al.code !== 'complication')
                            .slice(0, 3)
                            .map((al) => (
                              <span
                                key={al.id}
                                title={al.title}
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  al.severity === 'critical' ? 'text-rose-700' : 'text-amber-700'
                                }`}
                              >
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                {al.shortLabel}
                              </span>
                            ))}
                          {hasComplication && (
                            <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                              <AlertTriangle className="h-3 w-3 shrink-0" />
                              Komplikasi ({item.complications || 'Intra-HD'})
                            </span>
                          )}
                          {spoIncomplete && (
                            <span className="font-semibold text-amber-700">
                              SPO {spoDoneCount}/{spoTotal}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedEntryId(item.id);
                          setVerificationNote(item.verificationNote || '');
                          setEditSuccessMsg(null);
                        }}
                        className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Periksa
                      </button>
                      {canEditItem && (
                        <button
                          type="button"
                          onClick={() => handleOpenEditWizard(item, false)}
                          className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-sky-300 bg-sky-50 px-3 text-xs font-semibold text-sky-700 hover:bg-sky-100"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          Ubah
                        </button>
                      )}
                      {isApprovable && (
                        <button
                          type="button"
                          disabled={processingId === item.id || batchApproving}
                          onClick={() => handleVerify(item, 'Approved', 'Sesuai standar asuhan HD')}
                          className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-teal-600 px-3 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Setujui
                        </button>
                      )}
                      {item.verificationStatus !== 'Approved' && !verAccess.allowed && (
                        <span
                          title={verAccess.reason || undefined}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-500"
                        >
                          <Clock className="h-3 w-3 text-slate-400" />
                          Tutup ({verAccess.windowLabel})
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table View */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                  <tr>
                    {approvableQueueItems.length > 0 && (
                      <th className="w-10 px-3 py-3 text-center">
                        <input
                          type="checkbox"
                          aria-label="Pilih semua logbook"
                          checked={
                            approvableQueueItems.length > 0 &&
                            approvableQueueItems.every((i) => selectedIds.has(i.id))
                          }
                          onChange={(e) => {
                            if (e.target.checked) {
                              setSelectedIds(new Set(approvableQueueItems.map((i) => i.id)));
                            } else {
                              setSelectedIds(new Set());
                            }
                          }}
                          className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                        />
                      </th>
                    )}
                    <th className="px-4 py-3 font-semibold">Tanggal</th>
                    <th className="px-4 py-3 font-semibold">Perawat</th>
                    <th className="px-4 py-3 font-semibold">Pasien &amp; Tindakan</th>
                    <th className="px-4 py-3 font-semibold">Ringkasan Klinis</th>
                    <th className="px-4 py-3 font-semibold">Status</th>
                    <th className="px-4 py-3 font-semibold text-right">Aksi Verifikasi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {queueItems.map((item) => {
                    const verAccess = getLogbookVerificationAccess(
                      item,
                      userProfile,
                      nowMs,
                      verificationUnlocks
                    );
                    const canEditItem =
                      canEditBeforeVerify &&
                      verAccess.allowed &&
                      (item.verificationStatus === 'Pending' || item.verificationStatus === 'Revision');
                    const isApprovable =
                      item.verificationStatus !== 'Approved' && verAccess.allowed;
                    const itemMeta = queueMetaMap.get(item.id);
                    const hasComplication = itemMeta?.hasComplication ?? false;
                    const spoDoneCount = itemMeta?.spoDoneCount ?? 0;
                    const spoTotal = itemMeta?.spoTotal ?? visibleSpoIds.length;
                    const spoIncomplete = itemMeta?.spoIncomplete ?? false;
                    const clinicalAlerts = itemMeta?.alerts ?? [];

                    return (
                      <tr key={item.id} className="hover:bg-slate-50">
                        {approvableQueueItems.length > 0 && (
                          <td className="w-10 px-3 py-3 text-center">
                            {isApprovable && (
                              <input
                                type="checkbox"
                                aria-label={`Pilih ${item.patientName}`}
                                checked={selectedIds.has(item.id)}
                                onChange={(e) => {
                                  setSelectedIds((prev) => {
                                    const next = new Set(prev);
                                    if (e.target.checked) next.add(item.id);
                                    else next.delete(item.id);
                                    return next;
                                  });
                                }}
                                className="h-3.5 w-3.5 rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                              />
                            )}
                          </td>
                        )}
                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="font-mono font-semibold text-slate-900 tabular-nums">
                            {formatDateId(item.date)}
                          </div>
                          <div className="mt-1">
                            <ShiftBadge shift={item.shift} />
                          </div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">{item.nurseName}</div>
                          {(() => {
                            const asst = getCitoAssistantInfo(item);
                            if (!asst) return null;
                            return (
                              <div className="text-[11px] font-semibold text-rose-700 mt-0.5">
                                + {asst.name} (Tim CITO)
                              </div>
                            );
                          })()}
                          <div className="font-mono text-[11px] text-slate-500">{item.nurseNip}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-900">{item.patientName}</div>
                          <div className="text-[11px] text-slate-500">
                            {item.actionCategory} · {item.machineNumber}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            DPJP: {item.doctorName}
                            {item.dutyDoctorName ? ` · Jaga: ${item.dutyDoctorName}` : ''}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono text-[11px] tabular-nums text-slate-700">
                          <div>
                            BB: {item.preWeight} &rarr; {item.postWeight} kg · UF:{' '}
                            <strong className="text-slate-900">{item.ufAchieved}</strong>/{item.ufGoal} ml
                          </div>
                          <div>
                            TD: {item.preBp || '-'} &rarr; {item.postBp || '-'}
                          </div>
                          {(hasComplication || spoIncomplete || clinicalAlerts.length > 0) && (
                            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-sans text-[11px]">
                              {clinicalAlerts
                                .filter((al) => al.code !== 'complication')
                                .slice(0, 3)
                                .map((al) => (
                                  <span
                                    key={al.id}
                                    title={al.title}
                                    className={`inline-flex items-center gap-1 font-semibold ${
                                      al.severity === 'critical'
                                        ? 'text-rose-700'
                                        : 'text-amber-700'
                                    }`}
                                  >
                                    <AlertTriangle className="h-3 w-3 shrink-0" />
                                    {al.shortLabel}
                                  </span>
                                ))}
                              {hasComplication && (
                                <span className="inline-flex items-center gap-1 font-semibold text-rose-700">
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  Ada Komplikasi ({item.complications || 'Intra-HD'})
                                </span>
                              )}
                              {spoIncomplete && (
                                <span className="font-semibold text-amber-700">
                                  SPO {spoDoneCount}/{spoTotal}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <VerificationBadge status={item.verificationStatus} />
                          {item.verificationStatus === 'Approved' && item.verifiedByName && (
                            <p className="mt-1 text-[10px] text-emerald-700 font-medium">
                              Diverifikasi: {item.verifiedByName}
                            </p>
                          )}
                          {item.targetVerifierName && (
                            <p className="mt-1 text-[10px] text-slate-500">
                              Tujuan: {item.targetVerifierName}
                            </p>
                          )}
                          {verAccess.allowed && verAccess.unlockedByOverride && (
                            <div
                              title={verAccess.windowLabel}
                              className="mt-1 inline-flex items-center gap-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900"
                            >
                              <Unlock className="h-2.5 w-2.5 shrink-0" />
                              {verAccess.windowLabel}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedEntryId(item.id);
                                setVerificationNote(item.verificationNote || '');
                                setEditSuccessMsg(null);
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Periksa
                            </button>
                            {canEditItem && (
                              <button
                                type="button"
                                onClick={() => handleOpenEditWizard(item, false)}
                                className="inline-flex items-center gap-1 rounded-md border border-sky-300 bg-sky-50 px-2.5 py-1.5 text-xs font-semibold text-sky-700 hover:bg-sky-100"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                                Ubah
                              </button>
                            )}
                            {isApprovable && (
                              <button
                                type="button"
                                disabled={processingId === item.id || batchApproving}
                                onClick={() => handleVerify(item, 'Approved', 'Sesuai standar asuhan HD')}
                                className="inline-flex items-center gap-1 rounded-md bg-teal-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-60"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                Setujui
                              </button>
                            )}
                            {item.verificationStatus !== 'Approved' && !verAccess.allowed && (
                              <span
                                title={verAccess.reason || undefined}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-medium text-slate-500"
                              >
                                <Clock className="h-3 w-3 text-slate-400" />
                                Tutup ({verAccess.windowLabel})
                              </span>
                            )}
                          </div>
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

      {/* Review & Verify Modal (Exact 7-Part Logbook Wizard Model) */}
      {selectedEntry && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
              <div className="rounded-xl border border-slate-200 bg-white px-6 py-4 text-xs font-semibold text-slate-700 shadow-lg">
                Memuat formulir verifikasi...
              </div>
            </div>
          }
        >
          <LazyLogbookWizardModal
            editingEntry={selectedEntry}
            readOnly={true}
            initialPatientId={selectedEntry.patientId}
            initialMachineId={selectedEntry.machineId}
            initialDate={selectedEntry.date}
            initialShift={selectedEntry.shift}
            initialDoctorId={selectedEntry.doctorId}
            initialDutyDoctorId={selectedEntry.dutyDoctorId}
            initialDutyDoctorName={selectedEntry.dutyDoctorName}
            logbooks={logbooks}
            logbookLocks={logbookLocks}
            machineLocks={machineLocks}
            patients={patients}
            doctors={doctors}
            machines={machines}
            actionCategories={actionCategories}
            staffDirectory={staffDirectory}
            formTemplate={formTemplate}
            verificationUnlocks={verificationUnlocks}
            verifierReview={{
              canEdit: Boolean(
                canEditBeforeVerify &&
                  getLogbookVerificationAccess(
                    selectedEntry,
                    userProfile,
                    nowMs,
                    verificationUnlocks
                  ).allowed &&
                  (selectedEntry.verificationStatus === 'Pending' ||
                    selectedEntry.verificationStatus === 'Revision')
              ),
              note: verificationNote,
              onNoteChange: setVerificationNote,
              processing: processingId === selectedEntry.id,
              editSuccessMsg,
              onSwitchToEdit: () => handleOpenEditWizard(selectedEntry, true),
              onRequestRevision: () =>
                handleVerify(
                  selectedEntry,
                  'Revision',
                  verificationNote.trim() || 'Mohon lengkapi catatan tindakan.'
                ),
              onApprove: () =>
                handleVerify(
                  selectedEntry,
                  'Approved',
                  verificationNote.trim() || 'Terverifikasi sesuai standar HD'
                ),
            }}
            onClose={() => {
              setSelectedEntryId(null);
              setEditSuccessMsg(null);
            }}
          />
        </Suspense>
      )}

      {/* Verifier Logbook Edit Wizard Modal */}
      {editingWizardEntry && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4">
              <div className="rounded-xl border border-slate-200 bg-white px-6 py-4 text-xs font-semibold text-slate-700 shadow-lg">
                Memuat formulir edit verifikator...
              </div>
            </div>
          }
        >
          <LazyLogbookWizardModal
            editingEntry={editingWizardEntry}
            verifierEditMode={true}
            initialPatientId={editingWizardEntry.patientId}
            initialMachineId={editingWizardEntry.machineId}
            initialDate={editingWizardEntry.date}
            initialShift={editingWizardEntry.shift}
            initialDoctorId={editingWizardEntry.doctorId}
            initialDutyDoctorId={editingWizardEntry.dutyDoctorId}
            initialDutyDoctorName={editingWizardEntry.dutyDoctorName}
            logbooks={logbooks}
            logbookLocks={logbookLocks}
            machineLocks={machineLocks}
            patients={patients}
            doctors={doctors}
            machines={machines}
            actionCategories={actionCategories}
            staffDirectory={staffDirectory}
            formTemplate={formTemplate}
            verificationUnlocks={verificationUnlocks}
            onSaved={() => {
              const msg = `Perubahan logbook ${editingWizardEntry.patientName} berhasil disimpan.`;
              setEditSuccessMsg(msg);
              showToast(msg, 'success');
            }}
            onClose={() => {
              const toReopen = reopenReviewEntryId;
              setEditingWizardEntryId(null);
              setReopenReviewEntryId(null);
              if (toReopen) {
                setSelectedEntryId(toReopen);
              }
            }}
          />
        </Suspense>
      )}
    </div>
  );
}

