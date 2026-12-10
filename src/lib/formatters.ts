import {
  findActiveVerificationUnlock,
  formatUnlockExpiryWibLabel,
} from './verificationUnlocks';
import type {
  LogbookEntry,
  Patient,
  PjShiftAssignmentEntry,
  ShiftType,
  StaffDirectoryEntry,
  VerificationStatus,
  VerificationUnlockRule,
} from '../types';

export interface WibDateTimeSnapshot {
  dateStr: string;
  monthKey: string;
  hour: number;
  minute: number;
  minutes: number;
  timeLabel: string;
}

export function getWibDateAndMinutes(nowInput: number | Date = Date.now()): WibDateTimeSnapshot {
  const dateObj = nowInput instanceof Date ? nowInput : new Date(nowInput);
  try {
    const formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Jakarta',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
    const parts = formatter.formatToParts(dateObj);
    const getPart = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value || '';
    const year = getPart('year');
    const month = getPart('month');
    const day = getPart('day');
    const rawHour = Number(getPart('hour'));
    const hour = rawHour === 24 ? 0 : rawHour;
    const minute = Number(getPart('minute'));
    if (year && month && day && Number.isFinite(hour) && Number.isFinite(minute)) {
      const hh = String(hour).padStart(2, '0');
      const mm = String(minute).padStart(2, '0');
      return {
        dateStr: `${year}-${month}-${day}`,
        monthKey: `${year}-${month}`,
        hour,
        minute,
        minutes: hour * 60 + minute,
        timeLabel: `${hh}.${mm} WIB`,
      };
    }
  } catch {
    // Fallback to UTC+7 offset calculation
  }
  const wibMs = dateObj.getTime() + 7 * 60 * 60 * 1000;
  const wibDate = new Date(wibMs);
  const year = String(wibDate.getUTCFullYear());
  const month = String(wibDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(wibDate.getUTCDate()).padStart(2, '0');
  const hour = wibDate.getUTCHours();
  const minute = wibDate.getUTCMinutes();
  return {
    dateStr: `${year}-${month}-${day}`,
    monthKey: `${year}-${month}`,
    hour,
    minute,
    minutes: hour * 60 + minute,
    timeLabel: `${String(hour).padStart(2, '0')}.${String(minute).padStart(2, '0')} WIB`,
  };
}

export function getTodayDateStr(): string {
  return getWibDateAndMinutes().dateStr;
}

export function getCurrentMonthKey(): string {
  return getWibDateAndMinutes().monthKey;
}

export const MONTH_NAMES_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export const MONTH_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agt',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

export function formatMonthLabel(monthKey: string): string {
  const [year, month] = monthKey.split('-');
  const idx = Number(month) - 1;
  if (idx >= 0 && idx < 12) {
    return `${MONTH_NAMES_ID[idx]} ${year}`;
  }
  return monthKey;
}

export function formatDateId(dateStr: string): string {
  if (!dateStr || !dateStr.includes('-')) return dateStr;
  const [year, month, day] = dateStr.split('-');
  const idx = Number(month) - 1;
  if (idx >= 0 && idx < 12) {
    return `${Number(day)} ${MONTH_SHORT_ID[idx]} ${year}`;
  }
  return dateStr;
}

export function formatFullDayDateId(dateStr?: string): string {
  const target = dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : getTodayDateStr();
  const [y, m, d] = target.split('-').map(Number);
  const localDate = new Date(y, m - 1, d);
  const dayName = DAY_NAMES_ID[localDate.getDay()] || 'Senin';
  const monthName = MONTH_NAMES_ID[m - 1] || '';
  return `${dayName}, ${d} ${monthName} ${y}`;
}

export function getCurrentShiftLabel(): 'Shift Pagi' | 'Shift Siang' | 'Shift Malam' {
  const { hour } = getWibDateAndMinutes();
  if (hour >= 6 && hour < 14) return 'Shift Pagi';
  return 'Shift Siang';
}

export function getDaysInMonth(monthKey: string): string[] {
  const [yearStr, monthStr] = monthKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  if (!year || !month) return [];
  const totalDays = new Date(year, month, 0).getDate();
  const days: string[] = [];
  for (let d = 1; d <= totalDays; d++) {
    days.push(`${yearStr}-${monthStr}-${String(d).padStart(2, '0')}`);
  }
  return days;
}

export type MonthlyPeriodMode = 'payroll_23_22' | 'calendar';

export interface MonthlyReportDayGroup {
  monthKey: string;
  label: string;
  dayCount: number;
}

export interface MonthlyReportPeriodMeta {
  mode: MonthlyPeriodMode;
  monthKey: string;
  days: string[];
  dayGroups: MonthlyReportDayGroup[];
  startDate: string;
  endDate: string;
  sourceMonthKeys: string[];
  periodLabel: string;
  periodRangeLabel: string;
  periodSlashLabel: string;
  periodUpperLabel: string;
  fileRangeTag: string;
  reportIdPrefix: 'monthly' | 'monthly_cutoff23';
}

export function getDefaultPayrollMonthKey(dateStr?: string): string {
  const target = dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : getTodayDateStr();
  const [yearStr, monthStr, dayStr] = target.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (!year || !month || !day) return target.slice(0, 7);
  if (day >= 23) {
    const nextYear = month === 12 ? year + 1 : year;
    const nextMonth = month === 12 ? 1 : month + 1;
    return `${nextYear}-${String(nextMonth).padStart(2, '0')}`;
  }
  return `${yearStr}-${monthStr}`;
}

export function getMonthlyReportPeriod(
  monthKey: string,
  mode: MonthlyPeriodMode = 'payroll_23_22'
): MonthlyReportPeriodMeta {
  const [yearStr, monthStr] = monthKey.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);

  if (!year || !month || month < 1 || month > 12) {
    const fallbackDays = getDaysInMonth(monthKey);
    return {
      mode,
      monthKey,
      days: fallbackDays,
      dayGroups: [{ monthKey, label: monthKey, dayCount: fallbackDays.length }],
      startDate: fallbackDays[0] || `${monthKey}-01`,
      endDate: fallbackDays[fallbackDays.length - 1] || `${monthKey}-31`,
      sourceMonthKeys: [monthKey],
      periodLabel: monthKey,
      periodRangeLabel: monthKey,
      periodSlashLabel: monthKey,
      periodUpperLabel: monthKey.toUpperCase(),
      fileRangeTag: '',
      reportIdPrefix: mode === 'payroll_23_22' ? 'monthly_cutoff23' : 'monthly',
    };
  }

  const currName = MONTH_NAMES_ID[month - 1] || monthStr;
  const currShort = MONTH_SHORT_ID[month - 1] || monthStr;

  if (mode === 'calendar') {
    const days = getDaysInMonth(monthKey);
    const totalDays = days.length;
    return {
      mode: 'calendar',
      monthKey,
      days,
      dayGroups: [
        {
          monthKey,
          label: `TANGGAL PELAKSANAAN TERVERIFIKASI (${currName.toUpperCase()} / ${year})`,
          dayCount: totalDays,
        },
      ],
      startDate: days[0] || `${monthKey}-01`,
      endDate: days[totalDays - 1] || `${monthKey}-${String(totalDays).padStart(2, '0')}`,
      sourceMonthKeys: [monthKey],
      periodLabel: `${currName} ${year}`,
      periodRangeLabel: `1 – ${totalDays} ${currShort} ${year}`,
      periodSlashLabel: `${currName} / ${year}`,
      periodUpperLabel: `${currName.toUpperCase()} / ${year}`,
      fileRangeTag: '',
      reportIdPrefix: 'monthly',
    };
  }

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevMonthKey = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
  const prevTotalDays = new Date(prevYear, prevMonth, 0).getDate();
  const prevShort = MONTH_SHORT_ID[prevMonth - 1] || String(prevMonth);

  const prevDays: string[] = [];
  for (let d = 23; d <= prevTotalDays; d++) {
    prevDays.push(`${prevMonthKey}-${String(d).padStart(2, '0')}`);
  }
  const currDays: string[] = [];
  for (let d = 1; d <= 22; d++) {
    currDays.push(`${monthKey}-${String(d).padStart(2, '0')}`);
  }

  const days = [...prevDays, ...currDays];
  const periodRangeLabel =
    prevYear === year
      ? `23 ${prevShort} – 22 ${currShort} ${year}`
      : `23 ${prevShort} ${prevYear} – 22 ${currShort} ${year}`;
  const fileRangeTag =
    prevYear === year
      ? `23 ${prevShort}-22 ${currShort} ${year}`
      : `23 ${prevShort} ${prevYear}-22 ${currShort} ${year}`;

  return {
    mode: 'payroll_23_22',
    monthKey,
    days,
    dayGroups: [
      {
        monthKey: prevMonthKey,
        label: `${prevShort.toUpperCase()} ${prevYear} (23–${prevTotalDays})`,
        dayCount: prevDays.length,
      },
      {
        monthKey,
        label: `${currShort.toUpperCase()} ${year} (1–22)`,
        dayCount: currDays.length,
      },
    ],
    startDate: prevDays[0],
    endDate: currDays[currDays.length - 1],
    sourceMonthKeys: [prevMonthKey, monthKey],
    periodLabel: `${currName} ${year}`,
    periodRangeLabel,
    periodSlashLabel: `${currName} / ${year} (${periodRangeLabel})`,
    periodUpperLabel: `${periodRangeLabel.toUpperCase()}`,
    fileRangeTag,
    reportIdPrefix: 'monthly_cutoff23',
  };
}


export const DAY_NAMES_ID = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
];

export function getDayNameId(dateStr?: string): string {
  if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split('-').map(Number);
    const localDate = new Date(y, m - 1, d);
    return DAY_NAMES_ID[localDate.getDay()] || 'Senin';
  }
  const today = getTodayDateStr();
  const [y, m, d] = today.split('-').map(Number);
  return DAY_NAMES_ID[new Date(y, m - 1, d).getDay()] || 'Senin';
}

export function shiftIsoDate(
  dateStr: string,
  deltaDays: number,
  fallbackDate?: string
): string {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)
    ? dateStr
    : fallbackDate && /^\d{4}-\d{2}-\d{2}$/.test(fallbackDate)
    ? fallbackDate
    : getTodayDateStr();
  const [y, m, d] = base.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const yy = String(utc.getUTCFullYear());
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(utc.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function shiftMonthKey(
  monthKey: string,
  deltaMonths: number,
  fallbackMonth?: string
): string {
  const base = /^\d{4}-\d{2}$/.test(monthKey)
    ? monthKey
    : fallbackMonth && /^\d{4}-\d{2}$/.test(fallbackMonth)
    ? fallbackMonth
    : getTodayDateStr().slice(0, 7);
  const [y, m] = base.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1 + deltaMonths, 1));
  const yy = String(utc.getUTCFullYear());
  const mm = String(utc.getUTCMonth() + 1).padStart(2, '0');
  return `${yy}-${mm}`;
}

export function isPatientScheduledOnDay(
  routineSchedule: string | undefined,
  dayName: string,
  shiftFilter: string = 'ALL'
): boolean {
  if (!routineSchedule) return false;
  const normalizedSchedule = routineSchedule
    .toLowerCase()
    .replace(/jum'at/g, 'jumat')
    .replace(/ahad/g, 'minggu');
  const normalizedDay = dayName.toLowerCase();

  const matchesDay =
    normalizedSchedule.includes(normalizedDay) ||
    normalizedSchedule.includes('setiap hari') ||
    normalizedSchedule.includes('harian');

  if (!matchesDay) return false;

  if (shiftFilter && shiftFilter !== 'ALL') {
    const targetShift = shiftFilter.toLowerCase();
    const mentionsAnyShift =
      normalizedSchedule.includes('pagi') ||
      normalizedSchedule.includes('siang') ||
      normalizedSchedule.includes('malam');
    if (mentionsAnyShift && !normalizedSchedule.includes(targetShift)) {
      return false;
    }
  }

  return true;
}

export function isRegularPatient(
  patient: { patientType?: string } | null | undefined
): boolean {
  if (!patient) return false;
  return patient.patientType !== 'Non-Reguler';
}

export function formatVerificationStatusLabel(status: VerificationStatus | string): string {
  switch (status) {
    case 'Pending':
      return 'Menunggu Verifikasi';
    case 'Revision':
      return 'Revisi';
    case 'Approved':
      return 'Approved';
    case 'Draft':
      return 'Draft';
    default:
      return String(status || 'Menunggu Verifikasi');
  }
}

export function extractShiftFromSchedule(
  routineSchedule: string | undefined
): 'Pagi' | 'Siang' | 'Malam' | null {
  if (!routineSchedule) return null;
  const s = routineSchedule.toLowerCase();
  const hasPagi = s.includes('pagi');
  const hasSiang = s.includes('siang');
  const hasMalam = s.includes('malam');
  if (hasPagi && !hasSiang && !hasMalam) return 'Pagi';
  if (hasSiang && !hasPagi && !hasMalam) return 'Siang';
  if (hasMalam && !hasPagi && !hasSiang) return 'Malam';
  return null;
}

export function clampString(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

export function parseTimestampMs(val: unknown): number | null {
  if (val === undefined || val === null) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (val instanceof Date) return Number.isFinite(val.getTime()) ? val.getTime() : null;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof val === 'object') {
    const obj = val as { toMillis?: () => number; seconds?: number };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000;
    }
  }
  return null;
}

export const SUBMISSION_WINDOW_WIB: Record<'Pagi' | 'Siang', { startMin: number; endMin: number; label: string }> = {
  Pagi: { startMin: 7 * 60, endMin: 17 * 60, label: '07.00 – 17.00 WIB' },
  Siang: { startMin: 12 * 60, endMin: 22 * 60, label: '12.00 – 22.00 WIB' },
};

export const VERIFICATION_WINDOW_WIB: Record<'Pagi' | 'Siang', { startMin: number; endMin: number; label: string }> = {
  Pagi: { startMin: 7 * 60, endMin: 18 * 60, label: '07.00 – 18.00 WIB' },
  Siang: { startMin: 12 * 60, endMin: 23 * 60, label: '12.00 – 23.00 WIB' },
};

const REVISION_GRACE_MS = 60 * 60 * 1000;

export interface LogbookSubmissionAccess {
  canSubmitPending: boolean;
  canEditRevision: boolean;
  isWithinNormalWindow: boolean;
  isRevisionGrace: boolean;
  revisionExpired: boolean;
  remainingRevisionMinutes: number | null;
  deadlineWibLabel: string | null;
  windowLabel: string;
  reason: string | null;
  unlockedByOverride?: boolean;
  unlockRule?: VerificationUnlockRule | null;
}

export function getLogbookSubmissionAccess(
  entryDate: string,
  shift: ShiftType,
  entry?: {
    id?: string;
    verificationStatus?: VerificationStatus;
    verifiedAt?: unknown;
    updatedAt?: unknown;
  } | null,
  nowMs: number = Date.now(),
  unlockRules: VerificationUnlockRule[] = []
): LogbookSubmissionAccess {
  const wib = getWibDateAndMinutes(nowMs);
  const normalWindowLabel =
    shift === 'Malam' ? '21.00 – 07.00 WIB' : SUBMISSION_WINDOW_WIB[shift].label;

  const isWithinNormalWindow =
    shift === 'Malam'
      ? entryDate === wib.dateStr
      : entryDate === wib.dateStr &&
        wib.minutes >= SUBMISSION_WINDOW_WIB[shift].startMin &&
        wib.minutes < SUBMISSION_WINDOW_WIB[shift].endMin;

  if (isWithinNormalWindow) {
    return {
      canSubmitPending: true,
      canEditRevision: true,
      isWithinNormalWindow: true,
      isRevisionGrace: false,
      revisionExpired: false,
      remainingRevisionMinutes: null,
      deadlineWibLabel: null,
      windowLabel: normalWindowLabel,
      reason: null,
      unlockedByOverride: false,
      unlockRule: null,
    };
  }

  const activeUnlock = findActiveVerificationUnlock(
    { id: entry?.id, date: entryDate, shift },
    unlockRules,
    nowMs
  );
  if (activeUnlock) {
    const expiryLabel = formatUnlockExpiryWibLabel(activeUnlock.expiresAt);
    return {
      canSubmitPending: true,
      canEditRevision: true,
      isWithinNormalWindow: false,
      isRevisionGrace: false,
      revisionExpired: false,
      remainingRevisionMinutes: null,
      deadlineWibLabel: null,
      windowLabel:
        activeUnlock.expiresAt === null
          ? 'Dibuka Admin (Tanpa Batas)'
          : `Dibuka Admin s/d ${expiryLabel}`,
      reason: null,
      unlockedByOverride: true,
      unlockRule: activeUnlock,
    };
  }

  if (shift === 'Malam') {
    return {
      canSubmitPending: false,
      canEditRevision: true,
      isWithinNormalWindow: false,
      isRevisionGrace: false,
      revisionExpired: false,
      remainingRevisionMinutes: null,
      deadlineWibLabel: null,
      windowLabel: normalWindowLabel,
      reason: `Pengajuan verifikasi hanya berlaku pada tanggal tindakan berjalan (${formatDateId(wib.dateStr)}).`,
      unlockedByOverride: false,
      unlockRule: null,
    };
  }

  const win = SUBMISSION_WINDOW_WIB[shift];

  if (entry?.verificationStatus === 'Revision') {
    const revStartMs = parseTimestampMs(entry.verifiedAt) ?? parseTimestampMs(entry.updatedAt);
    if (revStartMs !== null) {
      const deadlineMs = revStartMs + REVISION_GRACE_MS;
      const deadlineWib = getWibDateAndMinutes(deadlineMs);
      if (nowMs < deadlineMs) {
        const remainingMinutes = Math.max(1, Math.ceil((deadlineMs - nowMs) / 60000));
        return {
          canSubmitPending: true,
          canEditRevision: true,
          isWithinNormalWindow: false,
          isRevisionGrace: true,
          revisionExpired: false,
          remainingRevisionMinutes: remainingMinutes,
          deadlineWibLabel: deadlineWib.timeLabel,
          windowLabel: win.label,
          reason: null,
          unlockedByOverride: false,
          unlockRule: null,
        };
      }
      return {
        canSubmitPending: false,
        canEditRevision: false,
        isWithinNormalWindow: false,
        isRevisionGrace: false,
        revisionExpired: true,
        remainingRevisionMinutes: 0,
        deadlineWibLabel: deadlineWib.timeLabel,
        windowLabel: win.label,
        reason: `Batas waktu perbaikan revisi (1 jam sejak diminta revisi, berakhir pukul ${deadlineWib.timeLabel}) telah lewat. Logbook sudah tidak dapat diubah atau diajukan.`,
        unlockedByOverride: false,
        unlockRule: null,
      };
    }

    return {
      canSubmitPending: false,
      canEditRevision: false,
      isWithinNormalWindow: false,
      isRevisionGrace: false,
      revisionExpired: true,
      remainingRevisionMinutes: 0,
      deadlineWibLabel: null,
      windowLabel: win.label,
      reason: `Batas waktu perbaikan revisi di luar jam Shift ${shift} (${win.label}) telah berakhir.`,
      unlockedByOverride: false,
      unlockRule: null,
    };
  }

  const startLabel = shift === 'Pagi' ? '07.00 WIB' : '12.00 WIB';
  const closeLabel = shift === 'Pagi' ? '17.00 WIB' : '22.00 WIB';
  let reason: string;
  if (entryDate !== wib.dateStr) {
    reason = `Pengajuan verifikasi Shift ${shift} hanya dibuka pada tanggal berjalan (${formatDateId(wib.dateStr)}) pukul ${win.label}.`;
  } else if (wib.minutes < win.startMin) {
    reason = `Pengajuan verifikasi Shift ${shift} baru dibuka mulai pukul ${startLabel} (sekarang ${wib.timeLabel}).`;
  } else {
    reason = `Batas pengajuan verifikasi Shift ${shift} (${win.label}, ditutup tepat pukul ${closeLabel}) telah berakhir (sekarang ${wib.timeLabel}).`;
  }

  return {
    canSubmitPending: false,
    canEditRevision: true,
    isWithinNormalWindow: false,
    isRevisionGrace: false,
    revisionExpired: false,
    remainingRevisionMinutes: null,
    deadlineWibLabel: null,
    windowLabel: win.label,
    reason,
    unlockedByOverride: false,
    unlockRule: null,
  };
}

export interface LogbookVerificationAccess {
  allowed: boolean;
  windowLabel: string;
  reason: string | null;
  unlockedByOverride?: boolean;
  unlockRule?: VerificationUnlockRule | null;
}

export function isVerificationNormalWindowOpen(
  entryDate: string,
  shift: ShiftType,
  nowMs: number = Date.now()
): boolean {
  const wib = getWibDateAndMinutes(nowMs);
  if (shift === 'Malam') {
    return entryDate === wib.dateStr;
  }
  const win = VERIFICATION_WINDOW_WIB[shift];
  return entryDate === wib.dateStr && wib.minutes >= win.startMin && wib.minutes < win.endMin;
}

export function getLogbookVerificationAccess(
  entry: { id?: string; date: string; shift: ShiftType; nurseId?: string },
  verifierUser: { uid: string; role: string } | null | undefined,
  nowMs: number = Date.now(),
  unlockRules: VerificationUnlockRule[] = []
): LogbookVerificationAccess {
  if (!verifierUser) {
    return { allowed: false, windowLabel: '-', reason: 'Sesi pengguna tidak ditemukan.' };
  }
  if (verifierUser.role === 'Administrator') {
    return {
      allowed: false,
      windowLabel: '-',
      reason: 'Administrator tidak diperbolehkan memberikan verifikasi logbook.',
    };
  }
  if (
    verifierUser.role !== 'Kepala Ruang' &&
    verifierUser.role !== 'PJ Shift' &&
    verifierUser.role !== 'Koordinator Unit Hemodialisa'
  ) {
    return {
      allowed: false,
      windowLabel: '-',
      reason: 'Peran Anda tidak memiliki wewenang verifikasi logbook.',
    };
  }
  if (entry.nurseId && entry.nurseId === verifierUser.uid) {
    return {
      allowed: false,
      windowLabel: '-',
      reason: 'Penginput tidak dapat memverifikasi logbook miliknya sendiri.',
    };
  }

  const wib = getWibDateAndMinutes(nowMs);
  const normalWindowLabel =
    entry.shift === 'Malam' ? '21.00 – 07.00 WIB' : VERIFICATION_WINDOW_WIB[entry.shift].label;

  if (isVerificationNormalWindowOpen(entry.date, entry.shift, nowMs)) {
    return {
      allowed: true,
      windowLabel: normalWindowLabel,
      reason: null,
      unlockedByOverride: false,
      unlockRule: null,
    };
  }

  const activeUnlock = findActiveVerificationUnlock(entry, unlockRules, nowMs);
  if (activeUnlock) {
    const expiryLabel = formatUnlockExpiryWibLabel(activeUnlock.expiresAt);
    return {
      allowed: true,
      windowLabel:
        activeUnlock.expiresAt === null
          ? 'Dibuka Admin (Tanpa Batas)'
          : `Dibuka Admin s/d ${expiryLabel}`,
      reason: null,
      unlockedByOverride: true,
      unlockRule: activeUnlock,
    };
  }

  if (entry.shift === 'Malam') {
    return {
      allowed: false,
      windowLabel: normalWindowLabel,
      reason: `Verifikasi logbook hanya dapat dilakukan pada tanggal berjalan (${formatDateId(wib.dateStr)}).`,
      unlockedByOverride: false,
      unlockRule: null,
    };
  }

  const win = VERIFICATION_WINDOW_WIB[entry.shift];
  const startLabel = entry.shift === 'Pagi' ? '07.00 WIB' : '12.00 WIB';
  const closeLabel = entry.shift === 'Pagi' ? '18.00 WIB' : '23.00 WIB';
  let reason: string;
  if (entry.date !== wib.dateStr) {
    reason = `Verifikasi Shift ${entry.shift} hanya dibuka pada tanggal berjalan (${formatDateId(wib.dateStr)}) pukul ${win.label}.`;
  } else if (wib.minutes < win.startMin) {
    reason = `Verifikasi Shift ${entry.shift} baru dibuka mulai pukul ${startLabel} (sekarang ${wib.timeLabel}).`;
  } else {
    reason = `Batas waktu verifikasi Shift ${entry.shift} (${win.label}, ditutup tepat pukul ${closeLabel}) telah berakhir (sekarang ${wib.timeLabel}).`;
  }

  return {
    allowed: false,
    windowLabel: win.label,
    reason,
    unlockedByOverride: false,
    unlockRule: null,
  };
}

export function exportToCsv(filename: string, headers: string[], rows: (string | number)[][]): void {
  const escapeCell = (cell: string | number) => {
    const str = String(cell ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csvContent = [
    headers.map(escapeCell).join(','),
    ...rows.map((row) => row.map(escapeCell).join(',')),
  ].join('\n');

  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function isLogbookAssignedToVerifier(
  entry: {
    nurseId?: string;
    targetVerifierId?: string;
    targetVerifierRole?: string;
    verifiedBy?: string;
    verificationStatus?: string;
  },
  user: { uid: string; role: string } | null | undefined,
  staffDirectory?: { uid: string; role: string }[]
): boolean {
  if (!user) return false;
  if (
    user.role !== 'Kepala Ruang' &&
    user.role !== 'PJ Shift' &&
    user.role !== 'Koordinator Unit Hemodialisa'
  ) {
    return false;
  }

  const targetId = entry.targetVerifierId?.trim();

  if (user.role === 'Koordinator Unit Hemodialisa') {
    if (entry.verificationStatus === 'Approved' && entry.verifiedBy === user.uid) {
      return true;
    }
    const nurseStaff = entry.nurseId
      ? staffDirectory?.find((s) => s.uid === entry.nurseId)
      : undefined;
    const isInputByKaru = nurseStaff?.role === 'Kepala Ruang';
    if (nurseStaff && !isInputByKaru) {
      return false;
    }
    if (entry.targetVerifierRole === 'Koordinator Unit Hemodialisa') {
      if (targetId) {
        return targetId === user.uid;
      }
      return true;
    }
    if (!entry.targetVerifierRole && isInputByKaru) {
      return true;
    }
    return false;
  }

  if (targetId) {
    if (entry.verificationStatus === 'Approved') {
      return targetId === user.uid || entry.verifiedBy === user.uid;
    }
    return targetId === user.uid;
  }

  if (entry.targetVerifierRole) {
    return entry.targetVerifierRole === user.role;
  }

  return true;
}

export interface AutoVerificationTarget {
  targetVerifierRole: 'PJ Shift' | 'Kepala Ruang' | 'Koordinator Unit Hemodialisa';
  targetVerifierId: string;
  targetVerifierName: string;
  targetVerifierNip: string;
  isAssignedPjSubmitter: boolean;
  isFallbackToKaru: boolean;
  reasonText: string;
}

export function resolveAutoVerificationTarget({
  submitter,
  date,
  shift,
  staffDirectory,
  pjShiftAssignments,
}: {
  submitter: { uid?: string; role?: string } | null | undefined;
  date: string;
  shift: ShiftType;
  staffDirectory: StaffDirectoryEntry[];
  pjShiftAssignments: PjShiftAssignmentEntry[];
}): AutoVerificationTarget {
  const karu = staffDirectory.find((s) => s.isActive && s.role === 'Kepala Ruang');
  const coordinator = staffDirectory.find(
    (s) => s.isActive && s.role === 'Koordinator Unit Hemodialisa'
  );

  // 1. Kepala Ruang -> Koordinator Unit Hemodialisa
  if (submitter?.role === 'Kepala Ruang') {
    return {
      targetVerifierRole: 'Koordinator Unit Hemodialisa',
      targetVerifierId: coordinator?.uid || '',
      targetVerifierName: coordinator?.fullName || 'Koordinator Unit Hemodialisa',
      targetVerifierNip: coordinator?.nip || '-',
      isAssignedPjSubmitter: false,
      isFallbackToKaru: false,
      reasonText:
        'Pengajuan Kepala Ruang otomatis ditujukan kepada Koordinator Unit Hemodialisa.',
    };
  }

  const assignedPj = pjShiftAssignments.find((a) => a.date === date && a.shift === shift) || null;
  const submitterUid = submitter?.uid || '';

  // 2. PJ Shift yang sedang bertugas di tanggal & shift ini -> Kepala Ruang
  if (
    submitter?.role === 'PJ Shift' &&
    assignedPj &&
    assignedPj.pjNurseId &&
    assignedPj.pjNurseId === submitterUid
  ) {
    return {
      targetVerifierRole: 'Kepala Ruang',
      targetVerifierId: karu?.uid || '',
      targetVerifierName: karu?.fullName || 'Kepala Ruang',
      targetVerifierNip: karu?.nip || '-',
      isAssignedPjSubmitter: true,
      isFallbackToKaru: false,
      reasonText:
        'Anda bertugas sebagai PJ Shift pada tanggal & shift ini, sehingga verifikasi otomatis diajukan kepada Kepala Ruang.',
    };
  }

  // 3. Perawat Pelaksana & PJ Shift yang tidak bertugas -> PJ Shift yang bertugas di tanggal & shift ini
  if (assignedPj && assignedPj.pjNurseId && assignedPj.pjNurseId !== submitterUid) {
    const pjStaff = staffDirectory.find((s) => s.uid === assignedPj.pjNurseId);
    if (!pjStaff || pjStaff.isActive) {
      return {
        targetVerifierRole: 'PJ Shift',
        targetVerifierId: assignedPj.pjNurseId,
        targetVerifierName: pjStaff?.fullName || assignedPj.pjNurseName,
        targetVerifierNip: pjStaff?.nip || '-',
        isAssignedPjSubmitter: false,
        isFallbackToKaru: false,
        reasonText:
          'Verifikasi otomatis ditujukan kepada PJ Shift yang bertugas pada tanggal & shift ini.',
      };
    }
  }

  // 4. Opsi A Fallback -> Kepala Ruang apabila PJ Shift shift tersebut belum ditetapkan di Jadwal Dinas
  return {
    targetVerifierRole: 'Kepala Ruang',
    targetVerifierId: karu?.uid || '',
    targetVerifierName: karu?.fullName || 'Kepala Ruang',
    targetVerifierNip: karu?.nip || '-',
    isAssignedPjSubmitter: false,
    isFallbackToKaru: true,
    reasonText:
      'PJ Shift bertugas pada tanggal & shift ini belum ditetapkan di Jadwal Dinas, sehingga verifikasi otomatis dialihkan ke Kepala Ruang.',
  };
}

export function isLogbookCitoCase(
  entry: Pick<LogbookEntry, 'actionCategory' | 'wizardDetails'>
): boolean {
  if (entry.wizardDetails?.section3?.citoStatus === 'Ya') return true;
  if (/cito/i.test(entry.actionCategory || '')) return true;
  return false;
}

export function getCitoAssistantInfo(
  entry: Pick<LogbookEntry, 'nurseId' | 'actionCategory' | 'wizardDetails'>
): { uid: string; name: string } | null {
  const sec3 = entry.wizardDetails?.section3;
  const uid = (sec3?.citoAssistantNurseId || '').trim();
  if (!uid || uid === entry.nurseId) return null;
  if (sec3?.citoStatus === 'Tidak') return null;
  if (sec3?.citoStatus !== 'Ya' && !/cito/i.test(entry.actionCategory || '')) return null;
  const name = (sec3?.citoAssistantNurseName || '').trim() || 'Perawat Pendamping';
  return { uid, name };
}

export function isNurseCreditedOnLogbook(
  entry: Pick<LogbookEntry, 'nurseId' | 'actionCategory' | 'wizardDetails'>,
  nurseUid: string
): boolean {
  if (!nurseUid) return false;
  if (entry.nurseId === nurseUid) return true;
  const assistant = getCitoAssistantInfo(entry);
  return assistant?.uid === nurseUid;
}

export function formatLogbookNurseTeamLabel(
  entry: Pick<LogbookEntry, 'nurseId' | 'nurseName' | 'actionCategory' | 'wizardDetails'>
): string {
  const assistant = getCitoAssistantInfo(entry);
  if (!assistant) return entry.nurseName || '-';
  return `${entry.nurseName || '-'} + ${assistant.name} (Tim CITO)`;
}

export function getLogbookTreatmentClassification(
  entry: Pick<LogbookEntry, 'patientName' | 'actionCategory' | 'wizardDetails'>,
  patient?: Pick<Patient, 'notes' | 'routineSchedule'> | null
): { serviceStatus: 'Rawat Jalan' | 'Rawat Inap'; isCito: boolean } {
  const sec3 = entry.wizardDetails?.section3;
  const isInpatient =
    sec3?.serviceStatus === 'Rawat Inap' ||
    (sec3?.serviceStatus !== 'Rawat Jalan' &&
      (/icu|bangsal|ranap|rawat inap/i.test(entry.patientName || '') ||
        /rawat inap|cito/i.test(entry.actionCategory || '') ||
        /rawat inap/i.test(patient?.notes || '')));

  const isCito =
    sec3?.citoStatus === 'Ya' ||
    /cito|emergen|icu|igd/i.test(entry.actionCategory || '') ||
    (sec3?.citoStatus !== 'Tidak' && /cito/i.test(patient?.routineSchedule || ''));

  return {
    serviceStatus: isInpatient ? 'Rawat Inap' : 'Rawat Jalan',
    isCito,
  };
}


