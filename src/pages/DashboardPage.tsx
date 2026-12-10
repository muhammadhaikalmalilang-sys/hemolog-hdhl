import { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  ClipboardList,
  Cpu,
  Database,
  FileCheck2,
  Plus,
  Users,
  UserSquare2,
  Clock,
  AlertTriangle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useLiveClock } from '../hooks/useLiveClock';
import {
  formatDateId,
  formatLogbookNurseTeamLabel,
  formatMonthLabel,
  getCitoAssistantInfo,
  getDayNameId,
  getLogbookTreatmentClassification,
  isLogbookAssignedToVerifier,
  isNurseCreditedOnLogbook,
  isPatientScheduledOnDay,
  isRegularPatient,
  MONTH_NAMES_ID,
} from '../lib/formatters';
import { seedInitialUnitData } from '../lib/seedData';
import { DialysisChart } from '../components/ui/DialysisChart';
import { MachineStatusBadge, ShiftBadge, VerificationBadge } from '../components/ui/StatusBadge';
import type {
  Doctor,
  LogbookEntry,
  Machine,
  MenuId,
  Patient,
  ScheduleEntry,
  StaffDirectoryEntry,
} from '../types';

interface DashboardPageProps {
  logbooks: LogbookEntry[];
  approvedLogbooks: LogbookEntry[];
  patients: Patient[];
  doctors: Doctor[];
  machines: Machine[];
  staffDirectory: StaffDirectoryEntry[];
  schedules: ScheduleEntry[];
  onNavigate: (menu: MenuId) => void;
  archiveLoading?: boolean;
  onEnsureMonthLoaded?: (monthKey: string) => Promise<void> | void;
}

export function DashboardPage({
  logbooks,
  approvedLogbooks,
  patients,
  doctors,
  machines,
  staffDirectory,
  onNavigate,
  archiveLoading = false,
  onEnsureMonthLoaded,
}: DashboardPageProps) {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const {
    todayDate: liveTodayDate,
    currentMonthKey: realCurrentMonthKey,
    currentShift: liveCurrentShift,
  } = useLiveClock();
  const [trackedMonthKey, setTrackedMonthKey] = useState(realCurrentMonthKey);
  const [realYearStr, realMonthStr] = realCurrentMonthKey.split('-');
  const realYear = Number(realYearStr);
  const realMonth = Number(realMonthStr);

  const [selectedYear, setSelectedYear] = useState<number>(realYear);
  const [selectedMonth, setSelectedMonth] = useState<number>(realMonth);
  const [seeding, setSeeding] = useState(false);
  const [seedFeedback, setSeedFeedback] = useState<string | null>(null);

  const selectedMonthKey = `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`;
  const selectedMonthName = MONTH_NAMES_ID[selectedMonth - 1] || '';

  useEffect(() => {
    if (realCurrentMonthKey !== trackedMonthKey) {
      const [prevY, prevM] = trackedMonthKey.split('-').map(Number);
      setTrackedMonthKey(realCurrentMonthKey);
      if (selectedYear === prevY && selectedMonth === prevM) {
        setSelectedYear(realYear);
        setSelectedMonth(realMonth);
      }
    }
  }, [realCurrentMonthKey, trackedMonthKey, realYear, realMonth, selectedYear, selectedMonth]);

  useEffect(() => {
    void onEnsureMonthLoaded?.(selectedMonthKey);
  }, [selectedMonthKey, onEnsureMonthLoaded]);

  const userUid = userProfile?.uid || '';
  const isAdmin = userProfile?.role === 'Administrator';
  const isCoordinator = userProfile?.role === 'Koordinator Unit Hemodialisa';
  const isManagerial =
    userProfile?.role === 'Managerial' || isCoordinator;
  const isClinical =
    userProfile?.role === 'Kepala Ruang' ||
    userProfile?.role === 'PJ Shift' ||
    userProfile?.role === 'Perawat Pelaksana';

  const availableYears = useMemo(() => {
    const years = new Set<number>([realYear - 1, realYear, realYear + 1]);
    for (const lb of logbooks) {
      const y = Number(lb.monthKey.slice(0, 4));
      if (y > 2000) years.add(y);
    }
    return Array.from(years).sort((a, b) => a - b);
  }, [logbooks, realYear]);

  const monthlyApprovedUnit = useMemo(
    () => approvedLogbooks.filter((l) => l.monthKey === selectedMonthKey),
    [approvedLogbooks, selectedMonthKey]
  );

  const monthlyApprovedPersonal = useMemo(
    () =>
      approvedLogbooks.filter(
        (l) => l.monthKey === selectedMonthKey && isNurseCreditedOnLogbook(l, userUid)
      ),
    [approvedLogbooks, selectedMonthKey, userUid]
  );

  const personalActiveDaysCount = useMemo(
    () => new Set(monthlyApprovedPersonal.map((l) => l.date)).size,
    [monthlyApprovedPersonal]
  );

  const unitActiveDaysCount = useMemo(
    () => new Set(monthlyApprovedUnit.map((l) => l.date)).size,
    [monthlyApprovedUnit]
  );

  const monthlyAllUnit = useMemo(
    () => logbooks.filter((l) => l.monthKey === selectedMonthKey),
    [logbooks, selectedMonthKey]
  );

  const patientMap = useMemo(() => {
    const map = new Map<string, Patient>();
    for (const p of patients) {
      map.set(p.id, p);
    }
    return map;
  }, [patients]);

  const treatmentBreakdown = useMemo(() => {
    let rawatJalan = 0;
    let rawatJalanApproved = 0;
    let rawatInap = 0;
    let rawatInapApproved = 0;
    let cito = 0;
    let citoApproved = 0;
    let citoRajal = 0;
    let citoRanap = 0;

    for (const item of monthlyAllUnit) {
      const pat = patientMap.get(item.patientId);
      const { serviceStatus, isCito } = getLogbookTreatmentClassification(item, pat);
      const isApproved = item.verificationStatus === 'Approved';

      if (serviceStatus === 'Rawat Inap') {
        rawatInap += 1;
        if (isApproved) rawatInapApproved += 1;
      } else {
        rawatJalan += 1;
        if (isApproved) rawatJalanApproved += 1;
      }

      if (isCito) {
        cito += 1;
        if (isApproved) citoApproved += 1;
        if (serviceStatus === 'Rawat Inap') citoRanap += 1;
        else citoRajal += 1;
      }
    }

    const total = monthlyAllUnit.length;
    const approvedTotal = monthlyApprovedUnit.length;
    const formatShare = (part: number) =>
      total > 0 ? `${Math.round((part / total) * 100)}%` : '0%';

    return {
      total,
      approvedTotal,
      rawatJalan,
      rawatJalanApproved,
      rawatJalanPct: formatShare(rawatJalan),
      rawatInap,
      rawatInapApproved,
      rawatInapPct: formatShare(rawatInap),
      cito,
      citoApproved,
      citoRajal,
      citoRanap,
      citoPct: formatShare(cito),
    };
  }, [monthlyAllUnit, monthlyApprovedUnit.length, patientMap]);

  const pendingCount = useMemo(
    () =>
      userProfile
        ? logbooks.filter(
            (l) =>
              l.verificationStatus === 'Pending' &&
              isLogbookAssignedToVerifier(l, userProfile, staffDirectory)
          ).length
        : 0,
    [logbooks, userProfile, staffDirectory]
  );

  const regularPatients = useMemo(
    () => patients.filter((p) => isRegularPatient(p)),
    [patients]
  );

  const nonRegularPatientsCount = useMemo(
    () => patients.filter((p) => !isRegularPatient(p)).length,
    [patients]
  );

  const activePatientsCount = useMemo(
    () => regularPatients.filter((p) => p.status === 'Aktif').length,
    [regularPatients]
  );

  const activeStaffCount = useMemo(
    () => staffDirectory.filter((s) => s.isActive).length,
    [staffDirectory]
  );

  const readyMachinesCount = useMemo(
    () => machines.filter((m) => m.status === 'Ready' || m.status === 'In Use').length,
    [machines]
  );

  const complicationRate = useMemo(() => {
    if (monthlyApprovedUnit.length === 0) return '0.0';
    const withComp = monthlyApprovedUnit.filter(
      (l) =>
        l.complications &&
        l.complications.toLowerCase() !== 'tidak ada' &&
        l.complications.trim() !== '-'
    ).length;
    return ((withComp / monthlyApprovedUnit.length) * 100).toFixed(1);
  }, [monthlyApprovedUnit]);

  const topNurseSummary = useMemo(() => {
    const counts = new Map<string, { name: string; count: number; ufTotal: number }>();
    for (const item of monthlyApprovedUnit) {
      const existing = counts.get(item.nurseId) || { name: item.nurseName, count: 0, ufTotal: 0 };
      existing.count += 1;
      existing.ufTotal += Number(item.ufAchieved || 0);
      counts.set(item.nurseId, existing);

      const assistant = getCitoAssistantInfo(item);
      if (assistant && assistant.uid !== item.nurseId) {
        const asstExisting = counts.get(assistant.uid) || {
          name: assistant.name,
          count: 0,
          ufTotal: 0,
        };
        asstExisting.count += 1;
        asstExisting.ufTotal += Number(item.ufAchieved || 0);
        counts.set(assistant.uid, asstExisting);
      }
    }
    return Array.from(counts.values()).sort((a, b) => b.count - a.count).slice(0, 5);
  }, [monthlyApprovedUnit]);

  const shiftProgress = useMemo(() => {
    const dayName = getDayNameId(liveTodayDate);
    const scheduled = regularPatients.filter(
      (p) => p.status === 'Aktif' && isPatientScheduledOnDay(p.routineSchedule, dayName, liveCurrentShift)
    );
    const scheduledIds = new Set(scheduled.map((p) => p.id));
    const slotLogs = logbooks.filter(
      (l) => l.date === liveTodayDate && l.shift === liveCurrentShift
    );
    const coveredScheduledIds = new Set(
      slotLogs.filter((l) => scheduledIds.has(l.patientId)).map((l) => l.patientId)
    );
    const approvedCount = slotLogs.filter((l) => l.verificationStatus === 'Approved').length;
    const pendingVerifyCount = slotLogs.filter((l) => l.verificationStatus === 'Pending').length;
    const draftCount = slotLogs.filter(
      (l) => l.verificationStatus === 'Draft' || l.verificationStatus === 'Revision'
    ).length;
    const totalScheduled = scheduled.length;
    const inputtedScheduled = coveredScheduledIds.size;
    const remainingScheduled = Math.max(0, totalScheduled - inputtedScheduled);
    const pct =
      totalScheduled > 0
        ? Math.min(100, Math.round((inputtedScheduled / totalScheduled) * 100))
        : slotLogs.length > 0
        ? 100
        : 0;

    return {
      dayName,
      totalScheduled,
      inputtedScheduled,
      remainingScheduled,
      totalSlotLogs: slotLogs.length,
      approvedCount,
      pendingVerifyCount,
      draftCount,
      pct,
    };
  }, [regularPatients, logbooks, liveTodayDate, liveCurrentShift]);

  if (!userProfile) return null;

  const handleSeedMaster = async () => {
    setSeeding(true);
    setSeedFeedback(null);
    try {
      await seedInitialUnitData({
        machinesCount: machines.length,
        doctorsCount: doctors.length,
        patientsCount: patients.length,
        categoriesCount: 0,
        userId: userProfile.uid,
        userName: userProfile.fullName,
      });
      const msg =
        'Data master awal (dokter, mesin HD, kategori tindakan, pasien & jadwal awal) berhasil disimpan ke Supabase.';
      setSeedFeedback(msg);
      showToast(msg, 'success');
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Gagal menyimpan data awal.';
      setSeedFeedback(errMsg);
      showToast(errMsg, 'error');
    } finally {
      setSeeding(false);
    }
  };

  const needsInitialMasterSeed =
    isAdmin && patients.length === 0 && doctors.length === 0 && machines.length === 0;

  return (
    <div className="space-y-5">
      {/* Top Section Title & Month/Year Period Filter Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <h2 className="font-display text-lg sm:text-xl font-bold uppercase tracking-tight text-slate-900">
          DASHBOARD
        </h2>

        <div className="flex flex-wrap items-center gap-2.5">
          {needsInitialMasterSeed && (
            <button
              type="button"
              disabled={seeding}
              onClick={handleSeedMaster}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white/95 px-3.5 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-white disabled:opacity-60"
            >
              <Database className="h-3.5 w-3.5 text-[#0B5A8E]" />
              {seeding ? 'Menginisialisasi...' : 'Isi Data Master Awal'}
            </button>
          )}

          {isClinical && (
            <button
              type="button"
              onClick={() => onNavigate('logbook')}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0B5A8E] px-3.5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#094a75]"
            >
              <Plus className="h-3.5 w-3.5" />
              Input Logbook HD
            </button>
          )}

          {/* Month / Year Filter Pill Bar */}
          <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white/95 px-3 py-1.5 shadow-sm">
            <Calendar className="h-3.5 w-3.5 text-slate-500 shrink-0" />
            <select
              aria-label="Pilih Bulan Fokus"
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(Number(e.target.value))}
              className="bg-transparent text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer"
            >
              {MONTH_NAMES_ID.map((name, idx) => {
                const mNum = idx + 1;
                const isCurrent = selectedYear === realYear && mNum === realMonth;
                return (
                  <option key={name} value={mNum}>
                    {name}
                    {isCurrent ? ' (Berjalan)' : ''}
                  </option>
                );
              })}
            </select>
            <span className="text-xs text-slate-300">/</span>
            <select
              aria-label="Pilih Tahun Fokus"
              value={selectedYear}
              onChange={(e) => setSelectedYear(Number(e.target.value))}
              className="bg-transparent font-mono text-xs font-semibold text-slate-800 focus:outline-none cursor-pointer tabular-nums"
            >
              {availableYears.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {archiveLoading && (
        <div className="rounded-xl border border-sky-200 bg-sky-50/90 px-4 py-2 text-xs font-medium text-[#0B5A8E]">
          Memuat arsip data periode {selectedMonthName} {selectedYear}...
        </div>
      )}

      {seedFeedback && (
        <div className="rounded-xl border border-teal-200 bg-teal-50/95 px-4 py-3 text-xs font-medium text-teal-800 shadow-sm">
          {seedFeedback}
        </div>
      )}

      {needsInitialMasterSeed && !seedFeedback && (
        <div className="rounded-2xl border border-sky-200 bg-white/95 backdrop-blur-sm p-4 text-sm text-sky-900 shadow-sm flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <p className="font-semibold">Database Master Unit Hemodialisa Masih Kosong</p>
            <p className="text-xs text-sky-800 mt-0.5">
              Klik tombol di samping untuk mengisi data awal Dokter DPJP, Mesin HD, Pasien, dan
              Kategori Tindakan ke database Supabase agar perawat langsung dapat menginput logbook.
            </p>
          </div>
          <button
            type="button"
            disabled={seeding}
            onClick={handleSeedMaster}
            className="shrink-0 rounded-lg bg-[#0B5A8E] px-4 py-2 text-xs font-semibold text-white hover:bg-[#094a75]"
          >
            {seeding ? 'Memproses...' : 'Inisialisasi Data Master'}
          </button>
        </div>
      )}

      {(isClinical || isAdmin) && (
        <div className="rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-xs space-y-2">
          <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between text-xs">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-bold text-slate-900">
                Shift {liveCurrentShift} ({formatDateId(liveTodayDate)})
              </span>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-700">
                {shiftProgress.totalScheduled > 0 ? (
                  <>
                    <strong className="text-[#0B5A8E]">
                      {shiftProgress.inputtedScheduled}/{shiftProgress.totalScheduled}
                    </strong>{' '}
                    terinput
                    {shiftProgress.remainingScheduled > 0 && (
                      <span className="text-amber-700 font-semibold">
                        {' '}({shiftProgress.remainingScheduled} sisa)
                      </span>
                    )}
                  </>
                ) : (
                  <>
                    <strong className="text-[#0B5A8E]">{shiftProgress.totalSlotLogs}</strong> logbook
                  </>
                )}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-slate-600">
              <span className="text-emerald-700 font-semibold">
                Approved: {shiftProgress.approvedCount}
              </span>
              <span className="text-amber-700 font-semibold">
                Pending: {shiftProgress.pendingVerifyCount}
              </span>
              {shiftProgress.draftCount > 0 && (
                <span>Draft/Revisi: {shiftProgress.draftCount}</span>
              )}
              {isClinical && shiftProgress.remainingScheduled > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate('logbook')}
                  className="font-sans font-semibold text-[#0B5A8E] hover:underline"
                >
                  Lanjut Input &rarr;
                </button>
              )}
            </div>
          </div>

          <div className="h-1 w-full overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-[#0B5A8E] transition-all duration-300"
              style={{ width: `${shiftProgress.pct}%` }}
            />
          </div>
        </div>
      )}

      {(userProfile.role === 'Kepala Ruang' ||
        userProfile.role === 'PJ Shift' ||
        userProfile.role === 'Koordinator Unit Hemodialisa') &&
        pendingCount > 0 && (
          <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="flex items-center gap-2 text-xs text-amber-900">
              <Clock className="h-4 w-4 text-amber-600 shrink-0" />
              <span>
                <strong className="font-semibold">{pendingCount} logbook</strong> menunggu verifikasi Anda
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('verifikasi')}
              className="shrink-0 rounded-lg bg-amber-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
            >
              Buka Verifikasi
            </button>
          </div>
        )}

      {/* KPI Row by Role */}
      {isClinical && (
        <div className="grid grid-cols-1 gap-3 sm:gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-xs">
            <p className="text-xs font-medium text-slate-500">
              Treatment Dikelola Pribadi ({selectedMonthName})
            </p>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-mono text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
                {monthlyApprovedPersonal.length}
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                sesi · {personalActiveDaysCount} hari dinas
              </span>
            </div>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-xs">
            <p className="text-xs font-medium text-slate-500">
              Total Treatment Unit HD ({selectedMonthName})
            </p>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="font-mono text-2xl sm:text-3xl font-bold text-slate-900 tabular-nums">
                {monthlyApprovedUnit.length}
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                sesi · {unitActiveDaysCount} hari layanan
              </span>
            </div>
          </div>
        </div>
      )}

      {isAdmin && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Staf Aktif</span>
              <Users className="h-4 w-4 text-teal-600" />
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {activeStaffCount}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Mesin HD Siap</span>
              <Cpu className="h-4 w-4 text-[#0B5A8E]" />
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {readyMachinesCount}{' '}
              <span className="text-sm font-normal text-slate-400">/ {machines.length}</span>
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Pasien Reguler</span>
              <UserSquare2 className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {activePatientsCount}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              dari {regularPatients.length} terdaftar
              {nonRegularPatientsCount > 0 ? ` · ${nonRegularPatientsCount} non-reguler` : ''}
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Logbook ({selectedMonthName})</span>
              <FileCheck2 className="h-4 w-4 text-indigo-600" />
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {monthlyAllUnit.length}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {monthlyApprovedUnit.length} approved · {pendingCount} pending
            </p>
          </div>
        </div>
      )}

      {isManagerial && (
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">
                Approved ({selectedMonthName})
              </span>
              <CheckCircle2 className="h-4 w-4 text-teal-600" />
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {monthlyApprovedUnit.length}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              dari {monthlyAllUnit.length} entri
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Kesiapan Mesin</span>
              <Cpu className="h-4 w-4 text-[#0B5A8E]" />
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {machines.length > 0 ? Math.round((readyMachinesCount / machines.length) * 100) : 0}%
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {readyMachinesCount}/{machines.length} unit
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Rasio Komplikasi</span>
              <AlertTriangle className="h-4 w-4 text-amber-600" />
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {complicationRate}%
            </p>
          </div>

          <div className="rounded-xl border border-slate-200/90 bg-white p-4 shadow-xs">
            <div className="flex items-center justify-between text-slate-500">
              <span className="text-xs font-medium">Pasien Aktif</span>
              <UserSquare2 className="h-4 w-4 text-emerald-600" />
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold text-slate-900 tabular-nums">
              {activePatientsCount}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {doctors.filter((d) => d.status === 'Aktif').length} DPJP aktif
            </p>
          </div>
        </div>
      )}

      {/* Detail Treatmen: Total Logbook Pasien (Rawat Jalan, Rawat Inap, CITO) */}
      <div className="rounded-xl border border-slate-200/90 bg-white p-4 sm:p-5 shadow-xs space-y-3.5">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <ClipboardList className="h-4 w-4 text-[#0B5A8E] shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Detail Treatmen ({selectedMonthName} {selectedYear})
              </h3>
              <p className="text-[11px] text-slate-500">
                Total logbook pasien berdasarkan jenis layanan dan urgensi CITO
              </p>
            </div>
          </div>

          <div className="font-mono text-xs text-slate-600 tabular-nums">
            Total Logbook:{' '}
            <strong className="text-slate-900">{treatmentBreakdown.total}</strong>
            {treatmentBreakdown.total > 0 && (
              <span className="text-slate-400">
                {' '}
                · {treatmentBreakdown.approvedTotal} terverifikasi
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-sky-200/80 bg-sky-50/45 px-4 py-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Rawat Jalan</span>
              <span className="font-mono text-[11px] font-semibold text-[#0B5A8E] tabular-nums">
                {treatmentBreakdown.rawatJalanPct}
              </span>
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold text-[#0B5A8E] tabular-nums">
              {treatmentBreakdown.rawatJalan}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {treatmentBreakdown.rawatJalanApproved} terverifikasi · pasien poli/reguler
            </p>
          </div>

          <div className="rounded-lg border border-indigo-200/80 bg-indigo-50/45 px-4 py-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Rawat Inap</span>
              <span className="font-mono text-[11px] font-semibold text-indigo-700 tabular-nums">
                {treatmentBreakdown.rawatInapPct}
              </span>
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold text-indigo-700 tabular-nums">
              {treatmentBreakdown.rawatInap}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {treatmentBreakdown.rawatInapApproved} terverifikasi · bangsal/ICU/IGD
            </p>
          </div>

          <div className="rounded-lg border border-rose-200/80 bg-rose-50/45 px-4 py-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">CITO</span>
              <span className="font-mono text-[11px] font-semibold text-rose-600 tabular-nums">
                {treatmentBreakdown.citoPct}
              </span>
            </div>
            <p className="mt-1.5 font-mono text-2xl font-bold text-rose-600 tabular-nums">
              {treatmentBreakdown.cito}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 tabular-nums">
              {treatmentBreakdown.cito > 0
                ? `${treatmentBreakdown.citoApproved} terverifikasi · ${treatmentBreakdown.citoRajal} Rajal, ${treatmentBreakdown.citoRanap} Ranap`
                : '0 terverifikasi · tindakan darurat/on-call'}
            </p>
          </div>
        </div>
      </div>

      {/* 12-Month Dialysis Chart with Focused Month */}
      <DialysisChart
        logbooks={isClinical || isCoordinator ? approvedLogbooks : logbooks}
        year={selectedYear}
        focusedMonth={selectedMonth}
        onSelectMonth={setSelectedMonth}
        primarySeriesLabel={isClinical ? 'Pribadi' : 'Terverifikasi'}
        secondarySeriesLabel={isClinical ? 'Unit HD' : 'Total Unit'}
        primaryMatchUserId={isClinical ? userProfile.uid : undefined}
        singleSeriesOnly={isCoordinator}
        subtitle={
          isCoordinator
            ? `Volume dialisis terverifikasi tahun ${selectedYear} (fokus: ${selectedMonthName}).`
            : undefined
        }
      />

      {/* Bottom Split Section: Machine Status / Nurse Performance & Recent Logbooks */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {isManagerial ? (
          <div className="rounded-2xl border border-slate-200/80 bg-white/95 backdrop-blur-sm p-5 shadow-sm lg:col-span-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Performa Perawat ({formatMonthLabel(selectedMonthKey)})
              </h3>
              <button
                type="button"
                onClick={() => onNavigate('laporan_bulanan')}
                className="text-xs font-semibold text-[#0B5A8E] hover:underline"
              >
                Lihat Semua
              </button>
            </div>
            {topNurseSummary.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">
                Belum ada tindakan terverifikasi pada bulan {formatMonthLabel(selectedMonthKey)}.
              </p>
            ) : (
              <div className="mt-4 divide-y divide-slate-100">
                {topNurseSummary.map((n) => (
                  <div key={n.name} className="flex items-center justify-between py-2.5 text-sm">
                    <span className="font-medium text-slate-800 truncate pr-3">{n.name}</span>
                    <div className="text-right shrink-0">
                      <span className="font-mono text-xs font-semibold text-[#0B5A8E] tabular-nums">
                        {n.count} tindakan
                      </span>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="font-mono text-xs text-slate-500 tabular-nums">
                        {(n.ufTotal / 1000).toFixed(1)} L UF
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200/80 bg-white/95 backdrop-blur-sm p-5 shadow-sm lg:col-span-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Status Mesin Hemodialisa</h3>
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => onNavigate('data_mesin')}
                  className="text-xs font-semibold text-[#0B5A8E] hover:underline"
                >
                  Kelola Mesin
                </button>
              )}
            </div>
            {machines.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">Belum ada data mesin HD terdaftar.</p>
            ) : (
              <div className="mt-4 divide-y divide-slate-100">
                {machines.slice(0, 6).map((m) => (
                  <div key={m.id} className="flex items-center justify-between py-2.5">
                    <div className="min-w-0 pr-3">
                      <p className="font-mono text-xs font-semibold text-slate-900">
                        {m.machineNumber} ·{' '}
                        <span className="font-sans font-normal text-slate-600">{m.brand}</span>
                      </p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {m.roomZone || 'Unit HD'}
                      </p>
                    </div>
                    <MachineStatusBadge status={m.status} />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="rounded-2xl border border-slate-200/80 bg-white/95 backdrop-blur-sm p-5 shadow-sm lg:col-span-7">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">Tindakan Logbook Terbaru</h3>
            <button
              type="button"
              onClick={() =>
                onNavigate(
                  isAdmin
                    ? 'master_logbook'
                    : isManagerial
                    ? 'laporan_pasien'
                    : userProfile.role === 'Perawat Pelaksana'
                    ? 'riwayat'
                    : 'logbook'
                )
              }
              className="text-xs font-semibold text-[#0B5A8E] hover:underline"
            >
              Lihat Detail
            </button>
          </div>
          {logbooks.length === 0 ? (
            <div className="mt-6 rounded-xl border border-dashed border-slate-200 p-6 text-center">
              <p className="text-sm font-medium text-slate-700">Belum ada catatan logbook</p>
              <p className="mt-1 text-xs text-slate-500">
                Data logbook tindakan hemodialisa akan tampil secara real-time di sini.
              </p>
            </div>
          ) : (
            <>
              <div className="mt-4 md:hidden divide-y divide-slate-100">
                {logbooks.slice(0, 6).map((item) => (
                  <div key={item.id} className="py-2.5 space-y-1.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900 truncate">{item.patientName}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {formatDateId(item.date)} · {item.machineNumber}
                        </p>
                      </div>
                      <VerificationBadge status={item.verificationStatus} />
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-600">
                      <span className="truncate">Perawat: {formatLogbookNurseTeamLabel(item)}</span>
                      <ShiftBadge shift={item.shift} />
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-4 hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="pb-2.5 font-semibold">Tanggal</th>
                      <th className="pb-2.5 font-semibold">Pasien</th>
                      <th className="pb-2.5 font-semibold">Mesin</th>
                      <th className="pb-2.5 font-semibold">Shift</th>
                      <th className="pb-2.5 font-semibold">Perawat</th>
                      <th className="pb-2.5 font-semibold text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {logbooks.slice(0, 6).map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {formatDateId(item.date)}
                        </td>
                        <td className="py-2.5 font-medium text-slate-900">{item.patientName}</td>
                        <td className="py-2.5 font-mono text-slate-600">{item.machineNumber}</td>
                        <td className="py-2.5">
                          <ShiftBadge shift={item.shift} />
                        </td>
                        <td className="py-2.5 text-slate-600">{formatLogbookNurseTeamLabel(item)}</td>
                        <td className="py-2.5 text-right">
                          <VerificationBadge status={item.verificationStatus} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
