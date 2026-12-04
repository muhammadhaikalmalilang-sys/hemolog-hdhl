import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Eye,
  FileDown,
  FileEdit,
  FileSpreadsheet,
  Plus,
  Printer,
  Search,
  Smartphone,
  X,
} from 'lucide-react';
import { handleDbError, OperationType } from '../lib/supabase';
import { generateRecordId, insertRow, toReportRow } from '../lib/db';
import {
  clampString,
  formatDateId,
  formatFullDayDateId,
  formatMonthLabel,
  getCitoAssistantInfo,
  getDayNameId,
  shiftIsoDate,
} from '../lib/formatters';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { useLiveClock } from '../hooks/useLiveClock';
import { useF4OnePagePrint } from '../hooks/useF4OnePagePrint';
import {
  exportPatientServicesMobilePdf,
  exportPatientServicesPdf,
  exportPatientSoapMobilePdf,
  exportPatientSoapPdf,
} from '../lib/patientReportPdf';
import { exportPatientServicesExcel, exportPatientSoapExcel } from '../lib/excelExport';
import { LogbookDetailModal } from '../components/logbook/LogbookDetailModal';
import { ExportMenuButton } from '../components/ui/ExportMenuButton';
import {
  PatientTrendChart,
  type PatientTrendPoint,
} from '../components/reports/PatientTrendChart';
import { parseBpPair } from '../lib/clinicalAlerts';
import type {
  DoctorScheduleEntry,
  LogbookEntry,
  LogbookFormTemplate,
  Machine,
  Patient,
  PjShiftAssignmentEntry,
  ReportEntry,
  ShiftType,
  StaffDirectoryEntry,
} from '../types';

interface PatientReportsPageProps {
  patients: Patient[];
  logbooks: LogbookEntry[];
  reports: ReportEntry[];
  machines?: Machine[];
  doctorSchedules?: DoctorScheduleEntry[];
  staffDirectory?: StaffDirectoryEntry[];
  pjShiftAssignments?: PjShiftAssignmentEntry[];
  formTemplate?: LogbookFormTemplate;
  archiveLoading?: boolean;
  onEnsureMonthLoaded?: (monthKey: string) => Promise<void> | void;
  onEnsureAllArchivesLoaded?: () => Promise<void> | void;
  onEnsureMonthDetailsLoaded?: (monthKey: string) => Promise<void> | void;
  onEnsureAllArchiveDetailsLoaded?: () => Promise<void> | void;
  onEnsureLogbookDetailsByIds?: (ids: string[]) => Promise<void> | void;
}

function calcDurationHours(startTime: string, endTime: string): number | null {
  const m1 = /^(\d{1,2}):(\d{2})$/.exec(startTime?.trim() || '');
  const m2 = /^(\d{1,2}):(\d{2})$/.exec(endTime?.trim() || '');
  if (!m1 || !m2) return null;
  const startMin = Number(m1[1]) * 60 + Number(m1[2]);
  let endMin = Number(m2[1]) * 60 + Number(m2[2]);
  if (endMin < startMin) endMin += 24 * 60;
  const diff = (endMin - startMin) / 60;
  return diff > 0 ? Number(diff.toFixed(1)) : null;
}

function formatNumId(val: number | null | undefined, decimals = 1): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '-';
  return val.toLocaleString('id-ID', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function formatIntId(val: number | null | undefined): string {
  if (val === null || val === undefined || Number.isNaN(val)) return '-';
  return Math.round(val).toLocaleString('id-ID');
}

function getShiftRangeLabel(shift: ShiftType): string {
  if (shift === 'Pagi') return 'Pagi (07.00 - 14.00 WIB)';
  if (shift === 'Siang') return 'Siang (12.00 - 19.00 WIB)';
  return 'Malam (21.00 - 07.00 WIB)';
}

const SHIFT_SORT_ORDER: Record<ShiftType, number> = {
  Pagi: 1,
  Siang: 2,
  Malam: 3,
};

export function PatientReportsPage({
  patients,
  logbooks,
  reports,
  machines = [],
  doctorSchedules = [],
  staffDirectory = [],
  pjShiftAssignments = [],
  formTemplate,
  archiveLoading = false,
  onEnsureMonthLoaded,
  onEnsureAllArchivesLoaded,
  onEnsureMonthDetailsLoaded,
  onEnsureAllArchiveDetailsLoaded,
  onEnsureLogbookDetailsByIds,
}: PatientReportsPageProps) {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const sheetRef = useRef<HTMLDivElement>(null);
  const { todayDate: liveTodayDate, currentShift: liveCurrentShift } = useLiveClock();
  const [todayDate, setTodayDate] = useState(liveTodayDate);
  const [selectedPatientId, setSelectedPatientId] = useState('ALL');
  const [monthFilter, setMonthFilter] = useState(liveTodayDate.slice(0, 7));
  const [dateFilter, setDateFilter] = useState(liveTodayDate);
  const [shiftFilter, setShiftFilter] = useState<ShiftType>(liveCurrentShift);
  const [hasManualShift, setHasManualShift] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState<'services' | 'soap'>('services');

  const printShiftLabel = `SHIFT ${shiftFilter.toUpperCase()}`;
  const printDateLabel = /^\d{4}-\d{2}-\d{2}$/.test(dateFilter)
    ? `${getDayNameId(dateFilter).toUpperCase()} ${dateFilter.slice(8, 10)}-${dateFilter.slice(5, 7)}-${dateFilter.slice(0, 4)}`
    : /^\d{4}-\d{2}$/.test(monthFilter)
    ? `${monthFilter.slice(5, 7)}-${monthFilter.slice(0, 4)}`
    : 'SEMUA';
  const printDocumentTitle = `REGISTER ${printShiftLabel} ${printDateLabel}`;

  const { handlePrint } = useF4OnePagePrint({
    orientation: 'landscape',
    sheetRef,
    maxPages: 2,
    documentTitle: printDocumentTitle,
  });
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [downloadingMobilePdf, setDownloadingMobilePdf] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  useEffect(() => {
    if (liveTodayDate !== todayDate) {
      setTodayDate(liveTodayDate);
      setDateFilter((prev) => (prev === todayDate ? liveTodayDate : prev));
      setMonthFilter((prev) =>
        prev === todayDate.slice(0, 7) ? liveTodayDate.slice(0, 7) : prev
      );
      setSoapDate((prev) => (prev === todayDate ? liveTodayDate : prev));
    }
  }, [liveTodayDate, todayDate]);

  useEffect(() => {
    if (!hasManualShift) {
      setShiftFilter(liveCurrentShift);
    }
  }, [liveCurrentShift, hasManualShift]);

  useEffect(() => {
    if (dateFilter) {
      void onEnsureMonthLoaded?.(dateFilter.slice(0, 7));
    } else if (monthFilter) {
      void (onEnsureMonthDetailsLoaded || onEnsureMonthLoaded)?.(monthFilter);
    } else {
      void (onEnsureAllArchiveDetailsLoaded || onEnsureAllArchivesLoaded)?.();
    }
  }, [
    dateFilter,
    monthFilter,
    onEnsureMonthLoaded,
    onEnsureAllArchivesLoaded,
    onEnsureMonthDetailsLoaded,
    onEnsureAllArchiveDetailsLoaded,
  ]);

  useEffect(() => {
    if (!dateFilter || !onEnsureLogbookDetailsByIds) return;
    const missingIds = logbooks
      .filter((lb) => lb.date === dateFilter && lb.wizardDetails === undefined)
      .map((lb) => lb.id);
    if (missingIds.length > 0) {
      void onEnsureLogbookDetailsByIds(missingIds);
    }
  }, [dateFilter, logbooks, onEnsureLogbookDetailsByIds]);

  const [detailEntryId, setDetailEntryId] = useState<string | null>(null);
  const detailEntry = useMemo(
    () => (detailEntryId ? logbooks.find((item) => item.id === detailEntryId) || null : null),
    [logbooks, detailEntryId]
  );
  const [showSoapModal, setShowSoapModal] = useState(false);
  const [showComplicationsModal, setShowComplicationsModal] = useState(false);
  const [soapPatientId, setSoapPatientId] = useState('');
  const [soapDate, setSoapDate] = useState(liveTodayDate);
  const [soapS, setSoapS] = useState('');
  const [soapO, setSoapO] = useState('');
  const [soapA, setSoapA] = useState('');
  const [soapP, setSoapP] = useState('');
  const [medicalOrder, setMedicalOrder] = useState('');
  const [saving, setSaving] = useState(false);

  const isNurseView = userProfile?.role === 'Perawat Pelaksana';

  const machineMap = useMemo(() => new Map(machines.map((m) => [m.id, m])), [machines]);
  const patientMap = useMemo(() => new Map(patients.map((p) => [p.id, p])), [patients]);

  // All logbooks (including Draft, Pending, Revision, Approved) matching date/month, patient & search query
  const periodServices = useMemo(() => {
    return logbooks.filter((item) => {
      if (selectedPatientId !== 'ALL' && item.patientId !== selectedPatientId) return false;
      if (dateFilter) {
        if (item.date !== dateFilter) return false;
      } else if (monthFilter && item.monthKey !== monthFilter) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const assistant = getCitoAssistantInfo(item);
        const hit =
          item.patientName.toLowerCase().includes(q) ||
          item.patientRm.toLowerCase().includes(q) ||
          item.doctorName.toLowerCase().includes(q) ||
          item.nurseName.toLowerCase().includes(q) ||
          Boolean(assistant && assistant.name.toLowerCase().includes(q)) ||
          item.machineNumber.toLowerCase().includes(q) ||
          item.nursingNotes.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [logbooks, selectedPatientId, dateFilter, monthFilter, searchTerm]);

  const shiftCounts = useMemo(() => {
    const counts = { Pagi: 0, Siang: 0, Malam: 0 };
    for (const item of periodServices) {
      if (item.shift === 'Pagi' || item.shift === 'Siang' || item.shift === 'Malam') {
        counts[item.shift] += 1;
      }
    }
    return counts;
  }, [periodServices]);

  const hasHistoricalMalam = useMemo(
    () => shiftCounts.Malam > 0 || shiftFilter === 'Malam' || liveCurrentShift === 'Malam',
    [shiftCounts.Malam, shiftFilter, liveCurrentShift]
  );

  const selectedPatientObj = useMemo(
    () => (selectedPatientId !== 'ALL' ? patientMap.get(selectedPatientId) || null : null),
    [selectedPatientId, patientMap]
  );

  const patientTrendSummary = useMemo(() => {
    if (selectedPatientId === 'ALL' || periodServices.length === 0) return null;

    const idwgValues: number[] = [];
    const ufGoals: number[] = [];
    const ufAchieveds: number[] = [];
    const durations: number[] = [];
    const ktvs: number[] = [];
    let complicationCount = 0;
    let lastComplication = '';
    let transfusionCount = 0;
    let epoCount = 0;

    const sortedPeriod = [...periodServices].sort((a, b) => a.date.localeCompare(b.date));
    for (const s of sortedPeriod) {
      const sec3 = s.wizardDetails?.section3;
      const sec4 = s.wizardDetails?.section4;
      const sec6 = s.wizardDetails?.section6;
      const sec7 = s.wizardDetails?.section7;

      if (sec3?.dryWeight && sec3.dryWeight > 0 && s.preWeight > 0) {
        idwgValues.push(s.preWeight - sec3.dryWeight);
      }
      if (s.ufGoal > 0) ufGoals.push(Number(s.ufGoal));
      if (s.ufAchieved >= 0) ufAchieveds.push(Number(s.ufAchieved));

      const parsedDur = sec3?.dialysisDurationHours
        ? Number(String(sec3.dialysisDurationHours).replace(',', '.'))
        : NaN;
      const dur =
        !Number.isNaN(parsedDur) && parsedDur > 0
          ? parsedDur
          : calcDurationHours(s.startTime, s.endTime);
      if (dur !== null) durations.push(dur);

      const parsedKtv = sec6?.ktv ? Number(String(sec6.ktv).replace(',', '.')) : NaN;
      if (!Number.isNaN(parsedKtv) && parsedKtv > 0) ktvs.push(parsedKtv);

      const hasComp =
        (sec4?.complicationIncidents?.length || 0) > 0 ||
        (Boolean(s.complications) &&
          !/^tidak ada\b/i.test(s.complications.trim()) &&
          s.complications.trim() !== '-');
      if (hasComp) {
        complicationCount += 1;
        lastComplication =
          sec4?.complicationIncidents?.[0]?.type || s.complications || 'Komplikasi Intra-HD';
      }
      if (sec7?.transfusionGiven) transfusionCount += 1;
      if (sec7?.epoGiven) epoCount += 1;
    }

    const avgOf = (arr: number[]) =>
      arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null;

    return {
      sessionsCount: sortedPeriod.length,
      avgIdwg: avgOf(idwgValues),
      avgUfGoal: avgOf(ufGoals),
      avgUfAchieved: avgOf(ufAchieveds),
      avgDuration: avgOf(durations),
      avgKtv: avgOf(ktvs),
      complicationCount,
      lastComplication,
      transfusionCount,
      epoCount,
    };
  }, [selectedPatientId, periodServices]);

  const patientTrendPoints = useMemo<PatientTrendPoint[]>(() => {
    if (selectedPatientId === 'ALL' || periodServices.length === 0) return [];
    const sorted = [...periodServices].sort((a, b) => {
      const dCmp = a.date.localeCompare(b.date);
      if (dCmp !== 0) return dCmp;
      return (SHIFT_SORT_ORDER[a.shift] || 9) - (SHIFT_SORT_ORDER[b.shift] || 9);
    });

    return sorted.map((s) => {
      const sec3 = s.wizardDetails?.section3;
      const sec4 = s.wizardDetails?.section4;
      const sec6 = s.wizardDetails?.section6;
      const dryW = sec3?.dryWeight && sec3.dryWeight > 0 ? sec3.dryWeight : null;
      const preW = s.preWeight > 0 ? s.preWeight : null;
      const postW = s.postWeight > 0 ? s.postWeight : null;
      const idwgKg = preW !== null && dryW !== null ? preW - dryW : null;

      const preBp = parseBpPair(s.preBp);
      const postBp = parseBpPair(s.postBp);

      let intraMinSys: number | null = null;
      let intraMinDia: number | null = null;
      if (sec4?.intraObservations && sec4.intraObservations.length > 0) {
        for (const obs of sec4.intraObservations) {
          const sys = obs.systolic?.trim() ? Number(obs.systolic.trim()) : NaN;
          const dia = obs.diastolic?.trim() ? Number(obs.diastolic.trim()) : NaN;
          if (!Number.isNaN(sys) && sys > 0) {
            if (intraMinSys === null || sys < intraMinSys) {
              intraMinSys = sys;
              intraMinDia = !Number.isNaN(dia) && dia > 0 ? dia : null;
            }
          }
        }
      } else if (sec4?.intraSystolicBp?.trim()) {
        const sys = Number(sec4.intraSystolicBp.trim());
        const dia = sec4.intraDiastolicBp?.trim() ? Number(sec4.intraDiastolicBp.trim()) : NaN;
        if (!Number.isNaN(sys) && sys > 0) {
          intraMinSys = sys;
          intraMinDia = !Number.isNaN(dia) && dia > 0 ? dia : null;
        }
      }

      const parsedKtv = sec6?.ktv ? Number(String(sec6.ktv).replace(',', '.')) : NaN;
      const hasComplication =
        (sec4?.complicationIncidents?.length || 0) > 0 ||
        (Boolean(s.complications) &&
          !/^tidak ada\b/i.test(s.complications.trim()) &&
          s.complications.trim() !== '-');

      return {
        id: s.id,
        date: s.date,
        shift: s.shift,
        preWeight: preW,
        postWeight: postW,
        dryWeight: dryW,
        idwgKg,
        preSys: preBp.systolic,
        preDia: preBp.diastolic,
        intraMinSys,
        intraMinDia,
        postSys: postBp.systolic,
        postDia: postBp.diastolic,
        ufGoal: s.ufGoal > 0 ? Number(s.ufGoal) : null,
        ufAchieved: s.ufAchieved >= 0 ? Number(s.ufAchieved) : null,
        ktv: !Number.isNaN(parsedKtv) && parsedKtv > 0 ? parsedKtv : null,
        hasComplication,
      };
    });
  }, [selectedPatientId, periodServices]);

  const shiftFilteredServices = useMemo(() => {
    return periodServices.filter((item) => item.shift === shiftFilter);
  }, [periodServices, shiftFilter]);

  const nurseBreakdown = useMemo(() => {
    const map = new Map<string, { nurseId: string; nurseName: string; count: number }>();
    const addNurseCount = (uid: string, name: string) => {
      const existing = map.get(uid);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(uid, {
          nurseId: uid,
          nurseName: name || 'Perawat HD',
          count: 1,
        });
      }
    };
    for (const item of shiftFilteredServices) {
      addNurseCount(item.nurseId, item.nurseName || 'Perawat HD');
      const assistant = getCitoAssistantInfo(item);
      if (assistant && assistant.uid !== item.nurseId) {
        addNurseCount(assistant.uid, assistant.name);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.nurseName.localeCompare(b.nurseName));
  }, [shiftFilteredServices]);

  const filteredServices = useMemo(() => {
    const getBedLabel = (entry: LogbookEntry) =>
      (entry.machineNumber || machineMap.get(entry.machineId)?.machineNumber || '').trim();

    return [...shiftFilteredServices].sort((a, b) => {
      const dCmp = a.date.localeCompare(b.date);
      if (dCmp !== 0) return dCmp;
      const sCmp = (SHIFT_SORT_ORDER[a.shift] || 9) - (SHIFT_SORT_ORDER[b.shift] || 9);
      if (sCmp !== 0) return sCmp;
      const bedA = getBedLabel(a);
      const bedB = getBedLabel(b);
      if (bedA && !bedB) return -1;
      if (!bedA && bedB) return 1;
      const mCmp = bedA.localeCompare(bedB, 'id', { numeric: true, sensitivity: 'base' });
      if (mCmp !== 0) return mCmp;
      const tCmp = a.startTime.localeCompare(b.startTime);
      if (tCmp !== 0) return tCmp;
      return a.patientName.localeCompare(b.patientName);
    });
  }, [shiftFilteredServices, machineMap]);

  const statusBreakdown = useMemo(() => {
    let approved = 0;
    let pending = 0;
    let revision = 0;
    let draft = 0;
    for (const item of filteredServices) {
      if (item.verificationStatus === 'Approved') approved += 1;
      else if (item.verificationStatus === 'Revision') revision += 1;
      else if (item.verificationStatus === 'Draft') draft += 1;
      else pending += 1;
    }
    return { approved, pending, revision, draft };
  }, [filteredServices]);

  const filteredSoap = useMemo(() => {
    return reports.filter((r) => {
      if (r.reportType !== 'patient_care') return false;
      if (selectedPatientId !== 'ALL' && r.patientId !== selectedPatientId) return false;
      if (dateFilter) {
        if (r.date !== dateFilter) return false;
      } else if (monthFilter && r.monthKey !== monthFilter) {
        return false;
      }
      if (searchTerm.trim()) {
        const q = searchTerm.toLowerCase();
        const hit =
          (r.patientName || '').toLowerCase().includes(q) ||
          (r.soapAssessment || '').toLowerCase().includes(q) ||
          r.authorName.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [reports, selectedPatientId, dateFilter, monthFilter, searchTerm]);

  // Build normalized table rows aligned to PDF layout
  const tableRows = useMemo(() => {
    return filteredServices.map((s) => {
      const pat = patientMap.get(s.patientId);
      const mach = machineMap.get(s.machineId);
      const sec2 = s.wizardDetails?.section2;
      const sec3 = s.wizardDetails?.section3;
      const sec4 = s.wizardDetails?.section4;
      const sec6 = s.wizardDetails?.section6;
      const sec7 = s.wizardDetails?.section7;

      const parsedSec3Duration = sec3?.dialysisDurationHours
        ? Number(String(sec3.dialysisDurationHours).replace(',', '.'))
        : NaN;
      const durationHours =
        !Number.isNaN(parsedSec3Duration) && parsedSec3Duration > 0
          ? parsedSec3Duration
          : calcDurationHours(s.startTime, s.endTime);
      const dryWeight = sec3?.dryWeight && sec3.dryWeight > 0 ? sec3.dryWeight : null;
      const qbVal = sec3?.bfr ? Number(sec3.bfr) : null;
      const qdVal = sec3?.dfr ? Number(sec3.dfr) : null;

      const isInpatient =
        sec3?.serviceStatus === 'Rawat Inap' ||
        (sec3?.serviceStatus !== 'Rawat Jalan' &&
          (/icu|bangsal|ranap|rawat inap/i.test(s.patientName) ||
            /rawat inap|cito/i.test(s.actionCategory) ||
            /rawat inap/i.test(pat?.notes || '')));
      const rawStatus = sec3?.serviceStatus || (isInpatient ? 'Rawat Inap' : 'Rawat Jalan');
      const statusRawat =
        rawStatus === 'Rawat Inap' ? 'RI' : rawStatus === 'Rawat Jalan' ? 'RJ' : rawStatus;

      const roomCategory =
        sec3?.patientCategory ||
        mach?.roomZone ||
        (/isolasi/i.test(s.actionCategory) ? s.actionCategory : 'Reguler');

      const bedMachine = s.machineNumber || mach?.machineNumber || '-';

      const accessLabel =
        s.vascularAccess === 'CDL' || s.vascularAccess === 'CVC'
          ? 'CDL'
          : s.vascularAccess === 'Femoral'
          ? 'FEMORAL'
          : s.vascularAccess === 'AV Fistula' || s.vascularAccess === 'AV Shunt'
          ? 'CIMINO'
          : s.vascularAccess || '-';
      const accessNote =
        accessLabel === 'CDL'
          ? sec3?.cdlNote?.trim() || sec3?.accessDetailNote?.trim() || ''
          : accessLabel === 'FEMORAL'
          ? sec3?.femoralNote?.trim() || sec3?.accessDetailNote?.trim() || ''
          : accessLabel === 'CIMINO'
          ? sec3?.ciminoNote?.trim() || sec3?.accessDetailNote?.trim() || ''
          : sec3?.accessDetailNote?.trim() || '';
      const isAccessChecked = s.wizardDetails?.spoChecklist?.['3.6']
        ? s.wizardDetails.spoChecklist['3.6'] === 'DIKERJAKAN'
        : Boolean(s.vascularAccess);
      const vascularAccessLabel = isAccessChecked ? accessLabel : '-';
      const vascularAccessNote = isAccessChecked ? accessNote : '';
      const vascularAccessDisplay = vascularAccessNote
        ? `${vascularAccessLabel} (${vascularAccessNote})`
        : vascularAccessLabel;

      const heparinDisplay =
        sec2?.loadingDose && s.heparinType !== 'Bebas Heparin'
          ? `${s.heparinType} (${sec2.loadingDose})`
          : s.heparinType;

      const hasComplication =
        Boolean(s.complications) &&
        !/^tidak ada\b/i.test(s.complications.trim()) &&
        s.complications.trim() !== '-';

      const structuredIncidents = sec4?.complicationIncidents || [];
      let complicationLines: string[] = [];
      let compTimeLines: string[] = [];
      let dpjpAdviceLines: string[] = [];

      if (structuredIncidents.length > 0) {
        complicationLines = structuredIncidents.map((inc) => {
          const bpVal = inc.bp?.trim();
          const detailVal = inc.clinicalDetail?.trim();
          if (bpVal) return `${inc.type} (TD ${bpVal})`;
          if (detailVal) return `${inc.type} (${detailVal})`;
          return inc.type;
        });
        compTimeLines = structuredIncidents.map((inc) => inc.time?.trim() || s.endTime || '-');
        const hasAnyAdvice = structuredIncidents.some((inc) => Boolean(inc.doctorAdvice?.trim()));
        dpjpAdviceLines = hasAnyAdvice
          ? structuredIncidents.map((inc) => inc.doctorAdvice?.trim() || '-')
          : [s.nursingNotes?.trim() || '-'];
      } else if (hasComplication) {
        const raw = s.complications.trim();
        const semiSplit = raw
          .split(/\s*[;\n]+\s*/)
          .map((item) => item.trim())
          .filter((item) => item && !/^tidak ada\b/i.test(item) && item !== '-');
        const splitItems =
          semiSplit.length > 1
            ? semiSplit
            : raw
                .split(/,\s*(?![^(]*\))/)
                .map((item) => item.trim())
                .filter((item) => item && !/^tidak ada\b/i.test(item) && item !== '-');

        complicationLines = splitItems.length > 0 ? splitItems : [raw];
        compTimeLines = [s.endTime || '-'];
        const rawAdvice = (sec4?.effectiveCommunicationNotes?.trim() || s.nursingNotes?.trim() || '-');
        const adviceSplit = rawAdvice
          .split(/\s*[;\n]+\s*/)
          .map((item) => item.trim())
          .filter(Boolean);
        dpjpAdviceLines = adviceSplit.length > 1 ? adviceSplit : [rawAdvice];
      } else {
        complicationLines = ['Tidak ada'];
        compTimeLines = ['-'];
        dpjpAdviceLines = ['-'];
      }

      const compTime = compTimeLines.join(', ');
      const dpjpAdviceDisplay = dpjpAdviceLines.join('; ');

      const transfusionGiven = sec7 ? sec7.transfusionGiven : null;
      const transfusionParts: string[] = [];
      if (sec7?.transfusionGiven) {
        if (sec7.transfusionComponent?.trim()) {
          const countPart = sec7.transfusionBagCount?.trim() ? ` ${sec7.transfusionBagCount.trim()} kolf` : '';
          transfusionParts.push(`${sec7.transfusionComponent.trim()}${countPart}`);
        } else if (sec7.transfusionBagCount?.trim()) {
          transfusionParts.push(`${sec7.transfusionBagCount.trim()} kolf`);
        }
        if (sec7.transfusionBloodGroup?.trim()) {
          transfusionParts.push(`Gol. ${sec7.transfusionBloodGroup.trim()}`);
        }
        if (sec7.transfusionVolumeMl?.trim()) {
          transfusionParts.push(sec7.transfusionVolumeMl.trim());
        }
        if (sec7.transfusionBagNumber?.trim()) {
          transfusionParts.push(`No. ${sec7.transfusionBagNumber.trim()}`);
        }
        if (sec7.transfusionReaction?.trim() && sec7.transfusionReaction.trim() !== 'Tidak Ada Reaksi') {
          transfusionParts.push(`Reaksi: ${sec7.transfusionReaction.trim()}`);
        }
        if (sec7.transfusionNote?.trim()) {
          transfusionParts.push(sec7.transfusionNote.trim());
        }
      }
      const transfusionNote = transfusionParts.join(' · ');
      const transfusionDisplay =
        transfusionGiven === null
          ? '-'
          : transfusionGiven
          ? transfusionNote
            ? `Ya (${transfusionNote})`
            : 'Ya'
          : 'Tidak';

      const epoGiven = sec7 ? sec7.epoGiven : null;
      const epoParts: string[] = [];
      if (sec7?.epoGiven) {
        const prepDose = [sec7.epoPreparation?.trim(), sec7.epoDose?.trim()].filter(Boolean).join(' ');
        if (prepDose) epoParts.push(prepDose);
        if (sec7.epoRoute?.trim()) epoParts.push(sec7.epoRoute.trim());
        if (sec7.epoNote?.trim()) epoParts.push(sec7.epoNote.trim());
      }
      const epoNote = epoParts.join(' · ');
      const epoDisplay =
        epoGiven === null ? '-' : epoGiven ? (epoNote ? `Ya (${epoNote})` : 'Ya') : 'Tidak';

      const intraBpLines: string[] = [];
      if (sec4?.intraObservations && sec4.intraObservations.length > 0) {
        for (const obs of sec4.intraObservations) {
          const sys = obs.systolic?.trim() || '';
          const dia = obs.diastolic?.trim() || '';
          const bp = sys && dia ? `${sys}/${dia}` : sys || dia;
          if (!bp) continue;
          const timeStr = obs.time?.trim() || '';
          intraBpLines.push(timeStr ? `${timeStr}: ${bp}` : bp);
        }
      }
      if (intraBpLines.length === 0) {
        const sys = sec4?.intraSystolicBp?.trim() || '';
        const dia = sec4?.intraDiastolicBp?.trim() || '';
        const bp = sys && dia ? `${sys}/${dia}` : sys || dia;
        if (bp) {
          const timeStr = sec4?.intraObsTime?.trim() || '';
          intraBpLines.push(timeStr ? `${timeStr}: ${bp}` : bp);
        }
      }

      return {
        entry: s,
        statusRawat,
        roomCategory,
        bedMachine,
        vascularAccessLabel,
        vascularAccessNote,
        vascularAccessDisplay,
        durationHours,
        dryWeight,
        qbVal: qbVal && !Number.isNaN(qbVal) ? qbVal : null,
        qdVal: qdVal && !Number.isNaN(qdVal) ? qdVal : null,
        heparinDisplay,
        ktvDisplay: sec6?.ktv?.trim() || '-',
        intraBpLines,
        hasComplication,
        complicationLines,
        compTimeLines,
        dpjpAdviceLines,
        compTime,
        dpjpAdviceDisplay,
        transfusionGiven,
        transfusionNote,
        transfusionDisplay,
        epoGiven,
        epoNote,
        epoDisplay,
      };
    });
  }, [filteredServices, patientMap, machineMap]);

  // Summary row ("TOTAL & RATA-RATA")
  const summaryStats = useMemo(() => {
    if (tableRows.length === 0) return null;
    const avg = (nums: (number | null)[]) => {
      const valid = nums.filter((n): n is number => n !== null && !Number.isNaN(n));
      if (valid.length === 0) return null;
      return valid.reduce((a, b) => a + b, 0) / valid.length;
    };

    const avgDurasi = avg(tableRows.map((r) => r.durationHours));
    const avgDry = avg(tableRows.map((r) => r.dryWeight));
    const avgPreW = avg(tableRows.map((r) => r.entry.preWeight));
    const avgPostW = avg(tableRows.map((r) => r.entry.postWeight));
    const avgQb = avg(tableRows.map((r) => r.qbVal));
    const avgQd = avg(tableRows.map((r) => r.qdVal));
    const totalTargetUf = tableRows.reduce((acc, r) => acc + (Number(r.entry.ufGoal) || 0), 0);
    const totalAchievedUf = tableRows.reduce(
      (acc, r) => acc + (Number(r.entry.ufAchieved) || 0),
      0
    );

    const transfusionCount = tableRows.filter((r) => r.transfusionGiven === true).length;
    const epoCount = tableRows.filter((r) => r.epoGiven === true).length;

    return {
      avgDurasi,
      avgDry,
      avgPreW,
      avgPostW,
      avgQb,
      avgQd,
      totalTargetUf,
      totalAchievedUf,
      transfusionCount,
      epoCount,
    };
  }, [tableRows]);

  const complicationRecords = useMemo(() => {
    const items: Array<{
      id: string;
      entryId: string;
      patientName: string;
      patientRm: string;
      bedMachine: string;
      complication: string;
      time: string;
      advice: string;
    }> = [];
    for (const row of tableRows) {
      if (!row.hasComplication) continue;
      const count = row.complicationLines.length;
      for (let i = 0; i < count; i++) {
        const adv =
          i === count - 1 && row.dpjpAdviceLines.length > count
            ? row.dpjpAdviceLines.slice(i).join('; ')
            : row.dpjpAdviceLines[i] ||
              (row.dpjpAdviceLines.length === 1 ? row.dpjpAdviceLines[0] : '-');
        items.push({
          id: `${row.entry.id}-c-${i}`,
          entryId: row.entry.id,
          patientName: row.entry.patientName,
          patientRm: row.entry.patientRm || '-',
          bedMachine: row.bedMachine,
          complication: row.complicationLines[i] || '-',
          time: row.compTimeLines[i] || row.compTimeLines[0] || '-',
          advice: adv || '-',
        });
      }
    }
    return items;
  }, [tableRows]);

  const patientClassificationCounts = useMemo(() => {
    let rawatJalan = 0;
    let rawatInap = 0;
    let isolasi = 0;
    for (const r of tableRows) {
      if (r.statusRawat === 'RI') rawatInap += 1;
      else rawatJalan += 1;
      if (/isolasi|hep/i.test(r.roomCategory)) isolasi += 1;
    }
    return { rawatJalan, rawatInap, isolasi };
  }, [tableRows]);

  // Dynamic Header Metadata (matching PDF banner & Page 2 Staff summary)
  const bannerMeta = useMemo(() => {
    const kaRuang =
      staffDirectory.find((s) => s.isActive && s.role === 'Kepala Ruang')?.fullName ||
      'Kepala Ruang HD';
    const assignedPjBanner = dateFilter
      ? pjShiftAssignments.find((a) => a.date === dateFilter && a.shift === shiftFilter)
          ?.pjNurseName || ''
      : '';
    const pjFromEntries = filteredServices.find((s) => s.targetVerifierRole === 'PJ Shift')
      ?.targetVerifierName;
    const pjShift =
      assignedPjBanner ||
      pjFromEntries ||
      staffDirectory.find((s) => s.isActive && s.role === 'PJ Shift')?.fullName ||
      'PJ Shift HD';

    const matchingDocSchedules = doctorSchedules.filter((d) => {
      if (dateFilter && d.date !== dateFilter) return false;
      if (!dateFilter && monthFilter && !d.date.startsWith(monthFilter)) return false;
      return d.shift === shiftFilter;
    });
    const scheduledDpjp = Array.from(
      new Set(matchingDocSchedules.map((d) => d.dpjpDoctorName).filter(Boolean))
    );
    const scheduledDuty = Array.from(
      new Set(matchingDocSchedules.map((d) => d.dutyDoctorName).filter(Boolean))
    );
    const uniqueDoctors = Array.from(
      new Set(filteredServices.map((s) => s.doctorName).filter(Boolean))
    );
    const logbookDutyDoctors = Array.from(
      new Set(filteredServices.map((s) => s.dutyDoctorName).filter(Boolean))
    );

    const dpjpLabel =
      uniqueDoctors.length > 0
        ? uniqueDoctors.join(', ')
        : scheduledDpjp.length > 0
        ? scheduledDpjp.join(', ')
        : '-';
    const dutyDoctorLabel =
      scheduledDuty.join(', ') || logbookDutyDoctors.join(', ') || '-';

    const dateLabel = dateFilter
      ? formatFullDayDateId(dateFilter)
      : monthFilter
      ? `Periode ${formatMonthLabel(monthFilter)}`
      : 'Semua Periode';

    return {
      shiftLabel: getShiftRangeLabel(shiftFilter),
      dateLabel,
      pjShift,
      dpjpLabel,
      dutyDoctorLabel,
      kaRuang,
    };
  }, [
    staffDirectory,
    pjShiftAssignments,
    doctorSchedules,
    filteredServices,
    dateFilter,
    monthFilter,
    shiftFilter,
  ]);

  const handleOpenSoapModal = () => {
    setSoapPatientId(selectedPatientId !== 'ALL' ? selectedPatientId : patients[0]?.id || '');
    setSoapDate(liveTodayDate);
    setSoapS('');
    setSoapO('');
    setSoapA('');
    setSoapP('');
    setMedicalOrder('');
    setShowSoapModal(true);
  };

  const handleSaveSoap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile) return;
    const pat = patients.find((p) => p.id === soapPatientId);
    if (!pat) return;

    setSaving(true);
    try {
      await insertRow(
        'reports',
        toReportRow({
          id: generateRecordId(),
          reportType: 'patient_care',
          date: soapDate,
          monthKey: soapDate.slice(0, 7),
          authorId: userProfile.uid,
          authorName: clampString(userProfile.fullName, 120),
          authorRole: userProfile.role,
          patientId: pat.id,
          patientName: clampString(pat.fullName, 120),
          patientRm: clampString(pat.mrn, 40),
          soapSubjective: clampString(soapS || '-', 800),
          soapObjective: clampString(soapO || '-', 800),
          soapAssessment: clampString(soapA || '-', 800),
          soapPlan: clampString(soapP || '-', 800),
          medicalOrder: clampString(medicalOrder || '-', 800),
        })
      );
      setShowSoapModal(false);
      showToast(`Catatan SOAP ${pat.fullName} berhasil disimpan.`, 'success');
    } catch (err) {
      showToast('Gagal menyimpan catatan SOAP pasien.', 'error');
      handleDbError(err, OperationType.CREATE, 'reports');
    } finally {
      setSaving(false);
    }
  };

  const handleExportExcel = async () => {
    if (exportingExcel) return;
    setExportingExcel(true);
    try {
      const excelMeta = {
        ...bannerMeta,
        nurseCount: nurseBreakdown.length,
      };
      if (activeTab === 'soap') {
        await exportPatientSoapExcel({
          filename: `${printDocumentTitle}-SOAP`,
          notes: filteredSoap,
          meta: excelMeta,
        });
        showToast(
          `Catatan SOAP (${filteredSoap.length} catatan) berhasil diekspor ke Excel.`,
          'success'
        );
      } else {
        await exportPatientServicesExcel({
          filename: printDocumentTitle,
          rows: tableRows,
          summaryStats,
          meta: excelMeta,
          complicationRecords,
          patientClassificationCounts,
        });
        showToast(
          `Laporan detail pasien (${tableRows.length} baris) berhasil diekspor ke Excel.`,
          'success'
        );
      }
    } catch {
      showToast('Gagal mengekspor laporan pasien ke Excel.', 'error');
    } finally {
      setExportingExcel(false);
    }
  };

  const handleDownloadPatientPdf = () => {
    if (downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const pdfMeta = {
        ...bannerMeta,
        nurseCount: nurseBreakdown.length,
      };
      if (activeTab === 'soap') {
        exportPatientSoapPdf({
          notes: filteredSoap,
          meta: pdfMeta,
          filename: `${printDocumentTitle}-SOAP`,
        });
      } else {
        exportPatientServicesPdf({
          rows: tableRows,
          summaryStats,
          meta: pdfMeta,
          filename: printDocumentTitle,
        });
      }
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handleDownloadPatientMobilePdf = () => {
    if (downloadingMobilePdf) return;
    setDownloadingMobilePdf(true);
    try {
      const pdfMeta = {
        ...bannerMeta,
        nurseCount: nurseBreakdown.length,
      };
      if (activeTab === 'soap') {
        exportPatientSoapMobilePdf({
          notes: filteredSoap,
          meta: pdfMeta,
          filename: `${printDocumentTitle}-SOAP-Mobile`,
        });
      } else {
        exportPatientServicesMobilePdf({
          rows: tableRows,
          summaryStats,
          meta: pdfMeta,
          filename: `${printDocumentTitle}-Mobile`,
        });
      }
    } finally {
      setDownloadingMobilePdf(false);
    }
  };

  return (
    <div className="space-y-4 print:space-y-0">
      {/* Top Toolbar */}
      <div className="no-print flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-display text-lg font-bold text-slate-900">
            {isNurseView
              ? 'Laporan Pelayanan & Perkembangan Pasien'
              : 'Laporan Pelayanan Pasien'}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ExportMenuButton
            busy={downloadingPdf || downloadingMobilePdf || exportingExcel}
            busyLabel="Menyiapkan..."
            items={[
              {
                id: 'print',
                label: 'Cetak Langsung',
                hint: 'F4 Landscape (1–2 halaman)',
                icon: Printer,
                onClick: handlePrint,
              },
              {
                id: 'pdf-a3',
                label: downloadingPdf ? 'Membuat PDF...' : 'Download PDF Resmi',
                hint: 'Layout A3 Landscape',
                icon: FileDown,
                onClick: handleDownloadPatientPdf,
                disabled: downloadingPdf,
              },
              {
                id: 'pdf-mobile',
                label: downloadingMobilePdf ? 'Membuat PDF...' : 'PDF Mobile',
                hint: 'Portrait ringkas untuk HP',
                icon: Smartphone,
                onClick: handleDownloadPatientMobilePdf,
                disabled: downloadingMobilePdf,
                tone: 'sky',
              },
              {
                id: 'excel',
                label: exportingExcel ? 'Membuat Excel...' : 'Ekspor Excel (.xlsx)',
                hint: 'Spreadsheet detail pelayanan',
                icon: FileSpreadsheet,
                onClick: () => void handleExportExcel(),
                disabled: exportingExcel,
                tone: 'emerald',
              },
            ]}
          />
          {userProfile?.role !== 'Managerial' &&
            userProfile?.role !== 'Koordinator Unit Hemodialisa' && (
            <button
              type="button"
              onClick={handleOpenSoapModal}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#0B5A8E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#094a75] whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              Catatan SOAP
            </button>
          )}
        </div>
      </div>

      {archiveLoading && (
        <div className="no-print rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-xs font-medium text-[#0B5A8E]">
          Memuat arsip laporan pelayanan pasien...
        </div>
      )}

      {/* Filters */}
      <div className="no-print rounded-xl border border-slate-200 bg-white p-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-12">
        <div className="lg:col-span-3">
          <label
            htmlFor="patient-report-patient"
            className="block text-[11px] font-semibold text-slate-600 mb-1"
          >
            Pasien
          </label>
          <select
            id="patient-report-patient"
            aria-label="Filter Pasien"
            value={selectedPatientId}
            onChange={(e) => setSelectedPatientId(e.target.value)}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 focus:border-[#0B5A8E] focus:outline-none"
          >
            <option value="ALL">Semua Pasien Hemodialisa</option>
            {patients.map((p) => (
              <option key={p.id} value={p.id}>
                {p.fullName} ({p.mrn}){p.patientType === 'Non-Reguler' ? ' [Non-Reguler]' : ''}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-2">
          <label
            htmlFor="patient-report-month"
            className="block text-[11px] font-semibold text-slate-600 mb-1"
          >
            Bulan
          </label>
          <input
            id="patient-report-month"
            type="month"
            aria-label="Filter Bulan"
            value={monthFilter}
            onChange={(e) => {
              setMonthFilter(e.target.value);
              setDateFilter('');
            }}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-700 focus:border-[#0B5A8E] focus:outline-none"
          />
        </div>

        <div className="lg:col-span-4">
          <label
            htmlFor="patient-report-date"
            className="block text-[11px] font-semibold text-slate-600 mb-1"
          >
            Tanggal Dinas
          </label>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => {
                const base =
                  dateFilter ||
                  (monthFilter && monthFilter === todayDate.slice(0, 7)
                    ? todayDate
                    : monthFilter
                    ? `${monthFilter}-01`
                    : todayDate);
                const nextDate = shiftIsoDate(base, -1, todayDate);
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
              id="patient-report-date"
              type="date"
              aria-label="Filter Tanggal Spesifik"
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
                const base =
                  dateFilter ||
                  (monthFilter && monthFilter === todayDate.slice(0, 7)
                    ? todayDate
                    : monthFilter
                    ? `${monthFilter}-01`
                    : todayDate);
                const nextDate = shiftIsoDate(base, 1, todayDate);
                setDateFilter(nextDate);
                setMonthFilter(nextDate.slice(0, 7));
              }}
              className="inline-flex h-[34px] w-8 shrink-0 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0B5A8E]/40"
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
                title="Tampilkan seluruh bulan"
              >
                Sebulan
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setDateFilter(todayDate);
                  setMonthFilter(todayDate.slice(0, 7));
                }}
                className="h-[34px] rounded-lg border border-slate-300 px-2.5 text-[11px] font-semibold text-[#0B5A8E] hover:bg-sky-50 shrink-0 whitespace-nowrap"
                title="Kembali ke hari aktif"
              >
                Hari Ini
              </button>
            )}
          </div>
        </div>

        <div className="lg:col-span-3">
          <label
            htmlFor="patient-report-search"
            className="block text-[11px] font-semibold text-slate-600 mb-1"
          >
            Pencarian
          </label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              id="patient-report-search"
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Cari pasien, RM, perawat, mesin..."
              className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Patient Clinical Trend Summary Card (shown when filtering 1 patient) */}
      {selectedPatientObj && (
        <div className="no-print rounded-xl border border-slate-200 bg-white p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
            <div>
              <h3 className="text-xs font-bold text-slate-900">
                Ringkasan Tren Klinis: {selectedPatientObj.fullName}{' '}
                <span className="font-mono font-normal text-slate-500">
                  ({selectedPatientObj.mrn})
                </span>
              </h3>
              <p className="text-[11px] text-slate-500">
                Periode{' '}
                {dateFilter
                  ? formatDateId(dateFilter)
                  : monthFilter
                  ? formatMonthLabel(monthFilter)
                  : 'Semua Waktu'}{' '}
                · Akses: {selectedPatientObj.vascularAccess} · Jadwal:{' '}
                {selectedPatientObj.routineSchedule}
              </p>
            </div>
            {dateFilter && (
              <button
                type="button"
                onClick={() => setDateFilter('')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-semibold text-[#0B5A8E] hover:bg-sky-50"
              >
                Lihat Tren 1 Bulan ({formatMonthLabel(monthFilter)})
              </button>
            )}
          </div>

          {!patientTrendSummary ? (
            <p className="text-xs text-slate-500">
              Belum ada sesi dialisis tercatat untuk {selectedPatientObj.fullName} pada periode ini.
            </p>
          ) : (
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs">
                <div>
                  <p className="text-[11px] text-slate-500">Jumlah Sesi</p>
                  <p className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">
                    {patientTrendSummary.sessionsCount} Sesi
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Rata-rata IDWG</p>
                  <p className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">
                    {patientTrendSummary.avgIdwg !== null
                      ? `${patientTrendSummary.avgIdwg >= 0 ? '+' : ''}${formatNumId(
                          patientTrendSummary.avgIdwg,
                          1
                        )} kg`
                      : '-'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Rata-rata UF / Target</p>
                  <p className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">
                    {patientTrendSummary.avgUfAchieved !== null
                      ? `${formatIntId(patientTrendSummary.avgUfAchieved)} / ${formatIntId(
                          patientTrendSummary.avgUfGoal
                        )} ml`
                      : '-'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Durasi &amp; Kt/V</p>
                  <p className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">
                    {patientTrendSummary.avgDuration !== null
                      ? `${formatNumId(patientTrendSummary.avgDuration, 1)} jam`
                      : '-'}{' '}
                    ·{' '}
                    {patientTrendSummary.avgKtv !== null
                      ? formatNumId(patientTrendSummary.avgKtv, 2)
                      : '-'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Komplikasi Intra-HD</p>
                  <p
                    className={`mt-0.5 font-mono font-bold tabular-nums ${
                      patientTrendSummary.complicationCount > 0 ? 'text-rose-700' : 'text-emerald-700'
                    }`}
                  >
                    {patientTrendSummary.complicationCount > 0
                      ? `${patientTrendSummary.complicationCount}x (${patientTrendSummary.lastComplication})`
                      : 'Nihil'}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Transfusi &amp; EPO</p>
                  <p className="mt-0.5 font-mono font-bold text-slate-900 tabular-nums">
                    {patientTrendSummary.transfusionCount} Transfusi · {patientTrendSummary.epoCount}{' '}
                    EPO
                  </p>
                </div>
              </div>

              <PatientTrendChart
                points={patientTrendPoints}
                patientName={selectedPatientObj.fullName}
                isSingleDayMode={Boolean(dateFilter)}
                onExpandToMonth={() => setDateFilter('')}
              />
            </div>
          )}
        </div>
      )}

      {/* Quick Shift Switcher & Contributing Nurses Summary */}
      {activeTab === 'services' && (
        <div className="no-print rounded-xl border border-slate-200 bg-white px-4 py-3 space-y-2.5">
          <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
              {(
                [
                  { id: 'Pagi', label: 'Shift Pagi', count: shiftCounts.Pagi },
                  { id: 'Siang', label: 'Shift Siang', count: shiftCounts.Siang },
                  ...(hasHistoricalMalam
                    ? [{ id: 'Malam' as const, label: 'Shift Malam', count: shiftCounts.Malam }]
                    : []),
                ] as const
              ).map((opt) => {
                const active = shiftFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setHasManualShift(true);
                      setShiftFilter(opt.id);
                    }}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}{' '}
                    <span className="font-mono tabular-nums text-[11px] text-slate-500">
                      ({opt.count})
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600 font-mono tabular-nums">
              <span>
                Total:{' '}
                <strong className="text-slate-900">{filteredServices.length} logbook</strong>
              </span>
              <span>
                Perawat:{' '}
                <strong className="text-slate-900">{nurseBreakdown.length} orang</strong>
              </span>
              <span className="text-emerald-700">
                Approved: <strong>{statusBreakdown.approved}</strong>
              </span>
              <span className="text-amber-700">
                Menunggu Verifikasi: <strong>{statusBreakdown.pending}</strong>
              </span>
              {statusBreakdown.draft > 0 && (
                <span className="text-slate-600">
                  Draft: <strong>{statusBreakdown.draft}</strong>
                </span>
              )}
              {statusBreakdown.revision > 0 && (
                <span className="text-rose-700">
                  Revisi: <strong>{statusBreakdown.revision}</strong>
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Tabs & Komplikasi Button */}
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 w-fit">
          <button
            type="button"
            onClick={() => setActiveTab('services')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'services' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Tabel Logbook Detail Pasien ({tableRows.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('soap')}
            className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'soap' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
            }`}
          >
            Catatan Perkembangan SOAP ({filteredSoap.length})
          </button>
        </div>

        <button
          type="button"
          onClick={() => setShowComplicationsModal(true)}
          title="Lihat Daftar Komplikasi Intra-HD, Advis DPJP & Staff Bertugas"
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
            complicationRecords.length > 0
              ? 'border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <AlertTriangle className="h-4 w-4" />
          Komplikasi
          <span
            className={`ml-0.5 rounded px-1.5 py-0.5 font-mono text-[11px] font-bold tabular-nums ${
              complicationRecords.length > 0
                ? 'bg-rose-600 text-white'
                : 'bg-slate-200 text-slate-700'
            }`}
          >
            {complicationRecords.length}
          </span>
        </button>
      </div>

      {activeTab === 'services' ? (
        <div
          ref={sheetRef}
          className="f4-print-sheet f4-patient-landscape rounded-xl border border-slate-300 bg-white shadow-sm overflow-hidden"
        >
          {/* Dark Clinical Banner Matching PDF */}
          <div className="f4-banner bg-[#0e3a53] px-4 py-3 text-white border-b border-slate-700">
            <h3 className="font-display text-xs sm:text-sm font-bold tracking-wide uppercase">
              LOGBOOK DETAIL PELAYANAN ASUHAN KEPERAWATAN &amp; MEDIS PASIEN HEMODIALISIS
            </h3>
            <p className="mt-1 text-[11px] text-sky-100 leading-relaxed">
              <span className="font-semibold">Shift:</span> {bannerMeta.shiftLabel} &nbsp;|&nbsp;{' '}
              <span className="font-semibold">Hari/Tanggal:</span> {bannerMeta.dateLabel}{' '}
              &nbsp;|&nbsp; <span className="font-semibold">PJ Shift:</span> {bannerMeta.pjShift}{' '}
              &nbsp;|&nbsp; <span className="font-semibold">DPJP:</span> {bannerMeta.dpjpLabel}{' '}
              &nbsp;|&nbsp; <span className="font-semibold">Ka. Ruang:</span> {bannerMeta.kaRuang}{' '}
              &nbsp;|&nbsp; <span className="font-semibold">Total Logbook:</span>{' '}
              {tableRows.length} pasien ({nurseBreakdown.length} perawat)
            </p>
          </div>

          {tableRows.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">
              Belum ada logbook yang diinput perawat untuk tanggal dan shift yang dipilih.
            </div>
          ) : (
            <div className="f4-scroll-wrap max-h-[72vh] overflow-y-auto overflow-x-hidden">
              {/* Mobile Responsive Card View (< 768px) — Zero Horizontal Scroll */}
              <div className="no-print md:hidden divide-y divide-slate-200">
                {tableRows.map((row, rowIdx) => {
                  const s = row.entry;
                  const isIsolasi = /isolasi|hep/i.test(row.roomCategory);
                  const statusTone =
                    s.verificationStatus === 'Approved'
                      ? 'text-emerald-700'
                      : s.verificationStatus === 'Revision'
                      ? 'text-rose-700'
                      : s.verificationStatus === 'Draft'
                      ? 'text-slate-600'
                      : 'text-amber-700';
                  const statusShort =
                    s.verificationStatus === 'Approved'
                      ? 'Approved'
                      : s.verificationStatus === 'Revision'
                      ? 'Revisi'
                      : s.verificationStatus === 'Draft'
                      ? 'Draft'
                      : 'Pending';

                  return (
                    <div
                      key={s.id}
                      className={`p-3.5 space-y-2.5 text-xs ${
                        rowIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50/70'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
                            <span className="font-bold text-[#0e3a53]">Bed {row.bedMachine}</span>
                            <span>·</span>
                            <span className="font-semibold text-slate-700">{row.statusRawat}</span>
                            <span>·</span>
                            <span className={isIsolasi ? 'font-bold text-amber-700' : ''}>
                              {row.roomCategory}
                            </span>
                          </div>
                          <div className="mt-0.5 font-semibold text-slate-900 text-sm">
                            {s.patientName}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500 tabular-nums">
                            RM {s.patientRm}
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span className={`text-[11px] font-semibold ${statusTone}`}>
                            {statusShort}
                          </span>
                          <button
                            type="button"
                            onClick={() => setDetailEntryId(s.id)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Detail
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] border-t border-slate-100 pt-2">
                        <div>
                          <span className="text-slate-500">Akses / Durasi: </span>
                          <span className="font-semibold text-slate-800">
                            {row.vascularAccessLabel}
                          </span>
                          {row.vascularAccessNote ? ` (${row.vascularAccessNote})` : ''} ·{' '}
                          <span className="font-mono tabular-nums">
                            {formatNumId(row.durationHours, 1)} jam
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">BB (Pre/Post/Krg): </span>
                          <span className="font-mono tabular-nums font-medium text-slate-800">
                            {formatNumId(s.preWeight, 1)} / {formatNumId(s.postWeight, 1)} /{' '}
                            {formatNumId(row.dryWeight, 1)} kg
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Qb/Qd &amp; Heparin: </span>
                          <span className="font-mono tabular-nums text-slate-800">
                            {row.qbVal !== null ? formatIntId(row.qbVal) : '-'}/
                            {row.qdVal !== null ? formatIntId(row.qdVal) : '-'}
                          </span>{' '}
                          · {row.heparinDisplay}
                        </div>
                        <div>
                          <span className="text-slate-500">UF &amp; Kt/V: </span>
                          <span className="font-mono tabular-nums text-slate-800">
                            {formatIntId(s.ufGoal)} / {formatIntId(s.ufAchieved)} ml
                          </span>{' '}
                          · Kt/V {row.ktvDisplay}
                        </div>
                        <div>
                          <span className="text-slate-500">TD Pre / Post: </span>
                          <span className="font-mono tabular-nums text-slate-800">
                            {s.preBp || '-'} / {s.postBp || '-'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500">Perawat: </span>
                          <span className="font-medium text-slate-800">{s.nurseName}</span> (Shift{' '}
                          {s.shift})
                          {(() => {
                            const asst = getCitoAssistantInfo(s);
                            if (!asst) return null;
                            return (
                              <span className="block text-[10.5px] font-semibold text-rose-700">
                                + {asst.name} (Tim CITO)
                              </span>
                            );
                          })()}
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-500">TD Intra HD: </span>
                          <span className="font-mono tabular-nums text-slate-800">
                            {row.intraBpLines.length > 0 ? row.intraBpLines.join(' · ') : '-'}
                          </span>
                        </div>
                        <div className="col-span-2">
                          <span className="text-slate-500">Transfusi / EPO: </span>
                          <span className="text-slate-800">
                            Trf {row.transfusionDisplay} · EPO {row.epoDisplay}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop & Print Fluid Table — Fits 100% Width Without Horizontal Scroll */}
              <table className="hidden md:table print:table w-full md:table-fixed print:table-auto border-collapse text-[10.5px] text-slate-800">
                <colgroup>
                  <col className="w-[4.5%]" />
                  <col className="w-[11.5%]" />
                  <col className="w-[6.0%]" />
                  <col className="w-[7.5%]" />
                  <col className="w-[8.0%]" />
                  <col className="w-[8.5%]" />
                  <col className="w-[8.0%]" />
                  <col className="w-[4.0%]" />
                  <col className="w-[6.0%]" />
                  <col className="w-[8.5%]" />
                  <col className="w-[6.0%]" />
                  <col className="w-[7.5%]" />
                  <col className="w-[7.0%]" />
                  <col className="no-print w-[7.0%]" />
                </colgroup>
                <thead className="sticky top-0 z-20">
                  {/* Row 1: Grouped Category Headers */}
                  <tr className="bg-[#1b4f6e] text-white text-[9.5px] uppercase tracking-wide leading-tight">
                    <th
                      rowSpan={2}
                      className="border border-[#2d6687] px-1 py-1.5 text-center font-bold whitespace-normal break-words"
                    >
                      NO. BED
                    </th>
                    <th
                      rowSpan={2}
                      className="border border-[#2d6687] px-1.5 py-1.5 text-left font-bold whitespace-normal break-words"
                    >
                      NAMA PASIEN / NO. RM
                    </th>
                    <th
                      rowSpan={2}
                      className="border border-[#2d6687] px-1 py-1.5 text-center font-bold whitespace-normal break-words"
                    >
                      STATUS &amp; RUANG
                    </th>
                    <th
                      rowSpan={2}
                      className="border border-[#2d6687] px-1 py-1.5 text-left font-bold whitespace-normal break-words"
                    >
                      AKSES &amp; DURASI
                    </th>
                    <th
                      colSpan={2}
                      className="border border-[#2d6687] px-1 py-1 text-center font-bold whitespace-normal"
                    >
                      BERAT BADAN &amp; ALIRAN
                    </th>
                    <th
                      colSpan={2}
                      className="border border-[#2d6687] px-1 py-1 text-center font-bold whitespace-normal"
                    >
                      ULTRAFILTRASI &amp; ADEKUASI
                    </th>
                    <th
                      colSpan={3}
                      className="border border-[#2d6687] px-1 py-1 text-center font-bold whitespace-normal"
                    >
                      TANDA VITAL (HEMODINAMIK)
                    </th>
                    <th
                      rowSpan={2}
                      className="border border-[#2d6687] px-1 py-1.5 text-center font-bold whitespace-normal break-words"
                    >
                      TRANSFUSI &amp; EPO
                    </th>
                    <th
                      rowSpan={2}
                      className="border border-[#2d6687] px-1 py-1.5 text-left font-bold whitespace-normal break-words"
                    >
                      PERAWAT
                    </th>
                    <th
                      rowSpan={2}
                      className="no-print border border-[#2d6687] px-1 py-1.5 text-center font-bold whitespace-normal break-words"
                    >
                      STATUS &amp; AKSI
                    </th>
                  </tr>

                  {/* Row 2: Specific Sub-Columns */}
                  <tr className="bg-[#236084] text-white text-[9px] uppercase tracking-wide leading-tight">
                    <th className="border border-[#34759b] px-1 py-1 text-center font-semibold whitespace-normal break-words">
                      BB PRE / POST / KRG (KG)
                    </th>
                    <th className="border border-[#34759b] px-1 py-1 text-center font-semibold whitespace-normal break-words">
                      QB/QD &amp; HEPARIN
                    </th>

                    <th className="border border-[#34759b] px-1 py-1 text-center font-semibold whitespace-normal break-words">
                      TARGET / CAPAIAN (ML)
                    </th>
                    <th className="border border-[#34759b] px-1 py-1 text-center font-semibold whitespace-normal break-words">
                      KT/V
                    </th>

                    <th className="border border-[#34759b] px-1 py-1 text-center font-semibold whitespace-normal break-words">
                      TD PRE (MMHG)
                    </th>
                    <th className="border border-[#34759b] px-1 py-1 text-center font-semibold whitespace-normal break-words">
                      TD INTRA HD (MMHG)
                    </th>
                    <th className="border border-[#34759b] px-1 py-1 text-center font-semibold whitespace-normal break-words">
                      TD POST (MMHG)
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {tableRows.map((row, rowIdx) => {
                    const s = row.entry;
                    const isIsolasi = /isolasi|hep/i.test(row.roomCategory);
                    const stickyBg = rowIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50';

                    return (
                      <tr
                        key={s.id}
                        className={`${stickyBg} hover:bg-sky-50/60 transition-colors align-top`}
                      >
                        {/* 1. NO. BED / MESIN */}
                        <td className="f4-col-fit border border-slate-200 px-1 py-1.5 text-center font-mono font-semibold tabular-nums break-words">
                          {row.bedMachine}
                        </td>

                        {/* 2. NAMA PASIEN / NO. RM */}
                        <td className="f4-col-flex border border-slate-200 px-1.5 py-1.5 whitespace-normal break-words">
                          <div className="font-medium text-slate-900 leading-snug">
                            {s.patientName}
                          </div>
                          <div className="f4-patient-sub font-mono text-[9.5px] text-slate-500 tabular-nums mt-0.5">
                            {s.patientRm}
                          </div>
                        </td>

                        {/* 3. STATUS & RUANG */}
                        <td className="f4-col-flex border border-slate-200 px-1 py-1.5 text-center whitespace-normal break-words">
                          <div className="font-semibold text-slate-900">{row.statusRawat}</div>
                          <div
                            className={`f4-patient-sub text-[9.5px] leading-tight mt-0.5 ${
                              isIsolasi ? 'font-bold text-slate-900' : 'text-slate-600'
                            }`}
                          >
                            {row.roomCategory}
                          </div>
                        </td>

                        {/* 4. AKSES VASKULAR & DURASI */}
                        <td className="f4-col-flex border border-slate-200 px-1.5 py-1.5 whitespace-normal break-words">
                          <div className="font-semibold text-slate-900 leading-tight">
                            {row.vascularAccessLabel}
                          </div>
                          {row.vascularAccessNote && (
                            <div className="f4-patient-sub text-[9.5px] text-slate-500 leading-tight">
                              {row.vascularAccessNote}
                            </div>
                          )}
                          <div className="f4-patient-sub font-mono text-[9.5px] text-slate-600 tabular-nums mt-0.5">
                            {formatNumId(row.durationHours, 1)} jam
                          </div>
                        </td>

                        {/* 5. BB PRE / POST / KERING */}
                        <td className="f4-col-flex border border-slate-200 px-1 py-1.5 font-mono text-[10px] tabular-nums">
                          <div className="space-y-0.5 leading-tight">
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[9px] font-sans text-slate-400">Pre</span>
                              <span>{formatNumId(s.preWeight, 1)}</span>
                            </div>
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[9px] font-sans text-slate-400">Post</span>
                              <span>{formatNumId(s.postWeight, 1)}</span>
                            </div>
                            <div className="flex items-center justify-between gap-1">
                              <span className="text-[9px] font-sans text-slate-400">Krg</span>
                              <span>{formatNumId(row.dryWeight, 1)}</span>
                            </div>
                          </div>
                        </td>

                        {/* 6. QB/QD & HEPARIN */}
                        <td className="f4-col-flex border border-slate-200 px-1 py-1.5 text-center whitespace-normal break-words">
                          <div className="font-mono text-[10px] tabular-nums text-slate-900 leading-tight">
                            {row.qbVal !== null ? formatIntId(row.qbVal) : '-'}/
                            {row.qdVal !== null ? formatIntId(row.qdVal) : '-'}
                          </div>
                          <div className="f4-patient-sub text-[9.5px] text-slate-600 leading-tight mt-0.5 break-words">
                            {row.heparinDisplay}
                          </div>
                        </td>

                        {/* 7. TARGET & CAPAIAN UF */}
                        <td className="f4-col-flex border border-slate-200 px-1 py-1.5 font-mono text-[10px] tabular-nums">
                          <div className="space-y-0.5 leading-tight">
                            <div className="flex items-center justify-between gap-1 text-slate-600">
                              <span className="text-[9px] font-sans text-slate-400">Tgt</span>
                              <span>{formatIntId(s.ufGoal)}</span>
                            </div>
                            <div className="flex items-center justify-between gap-1 font-semibold text-slate-900">
                              <span className="text-[9px] font-sans font-normal text-slate-400">
                                Cap
                              </span>
                              <span>{formatIntId(s.ufAchieved)}</span>
                            </div>
                          </div>
                        </td>

                        {/* 8. KT/V */}
                        <td className="f4-col-fit border border-slate-200 px-1 py-1.5 text-center font-mono tabular-nums text-slate-700">
                          {row.ktvDisplay}
                        </td>

                        {/* 9. TD PRE */}
                        <td className="f4-col-fit border border-slate-200 px-1 py-1.5 text-center font-mono text-[10px] tabular-nums">
                          {s.preBp || '-'}
                        </td>

                        {/* 10. TD INTRA HD */}
                        <td className="f4-col-flex border border-slate-200 px-1 py-1.5 text-center font-mono text-[9.5px] tabular-nums break-words">
                          {row.intraBpLines.length > 0 ? (
                            <div className="space-y-0.5 leading-tight">
                              {row.intraBpLines.map((line, lineIdx) => (
                                <div key={lineIdx}>{line}</div>
                              ))}
                            </div>
                          ) : (
                            '-'
                          )}
                        </td>

                        {/* 11. TD POST */}
                        <td className="f4-col-fit border border-slate-200 px-1 py-1.5 text-center font-mono text-[10px] tabular-nums">
                          {s.postBp || '-'}
                        </td>

                        {/* 12. TRANSFUSI & EPO */}
                        <td
                          className={`f4-col-flex border border-slate-200 px-1 py-1.5 text-[9.5px] leading-tight whitespace-normal break-words ${
                            row.transfusionGiven === true
                              ? 'bg-rose-50/50'
                              : row.epoGiven === true
                              ? 'bg-teal-50/50'
                              : ''
                          }`}
                        >
                          <div className="space-y-0.5">
                            <div>
                              <span className="text-slate-400">Trf: </span>
                              {row.transfusionGiven === null ? (
                                <span className="text-slate-400">-</span>
                              ) : row.transfusionGiven ? (
                                <span className="font-semibold text-rose-700">
                                  Ya{row.transfusionNote ? ` (${row.transfusionNote})` : ''}
                                </span>
                              ) : (
                                <span className="text-slate-600">Tdk</span>
                              )}
                            </div>
                            <div>
                              <span className="text-slate-400">EPO: </span>
                              {row.epoGiven === null ? (
                                <span className="text-slate-400">-</span>
                              ) : row.epoGiven ? (
                                <span className="font-semibold text-teal-700">
                                  Ya{row.epoNote ? ` (${row.epoNote})` : ''}
                                </span>
                              ) : (
                                <span className="text-slate-600">Tdk</span>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* 13. PERAWAT PELAKSANA */}
                        <td className="f4-col-flex border border-slate-200 px-1.5 py-1.5 whitespace-normal break-words">
                          <div className="font-medium text-slate-900 leading-tight">
                            {s.nurseName}
                          </div>
                          {(() => {
                            const asst = getCitoAssistantInfo(s);
                            if (!asst) return null;
                            return (
                              <div className="f4-patient-sub text-[9.5px] font-semibold text-rose-700 leading-tight mt-0.5">
                                + {asst.name} (Tim CITO)
                              </div>
                            );
                          })()}
                          <div className="f4-patient-sub text-[9.5px] font-mono text-slate-500 mt-0.5">
                            Shift {s.shift}
                          </div>
                        </td>

                        {/* 14. STATUS & AKSI */}
                        <td className="no-print border border-slate-200 px-1 py-1.5 text-center">
                          <div className="flex flex-col items-center gap-1">
                            {s.verificationStatus === 'Approved' ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-emerald-700">
                                <CheckCircle2 className="h-3 w-3 shrink-0" />
                                <span>Approved</span>
                              </span>
                            ) : s.verificationStatus === 'Revision' ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-rose-700">
                                <AlertTriangle className="h-3 w-3 shrink-0" />
                                <span>Revisi</span>
                              </span>
                            ) : s.verificationStatus === 'Draft' ? (
                              <span className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-slate-600">
                                <FileEdit className="h-3 w-3 shrink-0" />
                                <span>Draft</span>
                              </span>
                            ) : (
                              <span
                                title="Menunggu Verifikasi"
                                className="inline-flex items-center gap-0.5 text-[10px] font-semibold text-amber-700"
                              >
                                <Clock className="h-3 w-3 shrink-0" />
                                <span>Pending</span>
                              </span>
                            )}
                            <button
                              type="button"
                              onClick={() => setDetailEntryId(s.id)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"
                              title="Lihat Detail Lengkap 8 Bagian"
                            >
                              <Eye className="h-3 w-3 shrink-0" />
                              <span>Detail</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>

                {summaryStats && (
                  <tfoot>
                    <tr className="bg-slate-100 font-bold text-slate-900">
                      <td
                        colSpan={2}
                        className="border border-slate-300 px-1.5 py-2 text-center uppercase tracking-wide whitespace-normal"
                      >
                        TOTAL &amp; RATA-RATA
                      </td>
                      <td className="border border-slate-300 px-1 py-2 text-center text-[9.5px] font-semibold text-slate-500">
                        Ringkasan Shift
                      </td>
                      <td className="border border-slate-300 px-1.5 py-2 text-center font-mono text-[10px] tabular-nums">
                        {formatNumId(summaryStats.avgDurasi, 1)} jam
                      </td>
                      <td className="border border-slate-300 px-1 py-1.5 font-mono text-[9.5px] tabular-nums">
                        <div className="space-y-0.5 leading-tight">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[8.5px] font-sans font-normal text-slate-500">
                              Pre
                            </span>
                            <span>{formatNumId(summaryStats.avgPreW, 1)}</span>
                          </div>
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[8.5px] font-sans font-normal text-slate-500">
                              Post
                            </span>
                            <span>{formatNumId(summaryStats.avgPostW, 1)}</span>
                          </div>
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[8.5px] font-sans font-normal text-slate-500">
                              Krg
                            </span>
                            <span>{formatNumId(summaryStats.avgDry, 1)}</span>
                          </div>
                        </div>
                      </td>
                      <td className="border border-slate-300 px-1 py-2 text-center font-mono text-[10px] tabular-nums">
                        {summaryStats.avgQb !== null ? formatIntId(summaryStats.avgQb) : '-'} /{' '}
                        {summaryStats.avgQd !== null ? formatIntId(summaryStats.avgQd) : '-'}
                      </td>
                      <td className="border border-slate-300 px-1 py-1.5 font-mono text-[9.5px] tabular-nums">
                        <div className="space-y-0.5 leading-tight">
                          <div className="flex items-center justify-between gap-1 text-slate-600">
                            <span className="text-[8.5px] font-sans font-normal">Tgt</span>
                            <span>{formatIntId(summaryStats.totalTargetUf)}</span>
                          </div>
                          <div className="flex items-center justify-between gap-1 text-slate-900">
                            <span className="text-[8.5px] font-sans font-normal">Cap</span>
                            <span>{formatIntId(summaryStats.totalAchievedUf)}</span>
                          </div>
                        </div>
                      </td>
                      <td className="border border-slate-300 px-1 py-2 text-center">-</td>
                      <td className="border border-slate-300 px-1 py-2 text-center">-</td>
                      <td className="border border-slate-300 px-1 py-2 text-center">-</td>
                      <td className="border border-slate-300 px-1 py-2 text-center">-</td>
                      <td className="border border-slate-300 px-1 py-1.5 text-center font-mono text-[9.5px] tabular-nums leading-tight">
                        <div>
                          Trf:{' '}
                          {summaryStats.transfusionCount > 0
                            ? `${summaryStats.transfusionCount} Ya`
                            : '-'}
                        </div>
                        <div>
                          EPO: {summaryStats.epoCount > 0 ? `${summaryStats.epoCount} Ya` : '-'}
                        </div>
                      </td>
                      <td className="border border-slate-300 px-1 py-2 text-center">-</td>
                      <td className="no-print border border-slate-300 px-1 py-2 text-center">-</td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          )}
        </div>
      ) : (
        <div ref={sheetRef} className="f4-print-sheet f4-patient-landscape space-y-3">
          {filteredSoap.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
              Belum ada catatan perkembangan SOAP untuk periode ini.
            </div>
          ) : (
            <div className="f4-soap-grid space-y-3">
              {filteredSoap.map((r) => (
                <div key={r.id} className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                  <div>
                    <h3 className="font-display text-sm font-bold text-slate-900">
                      {r.patientName}{' '}
                      <span className="font-mono font-normal text-slate-500">({r.patientRm})</span>
                    </h3>
                    <p className="text-xs text-slate-500">
                      {formatDateId(r.date)} · Dicatat oleh {r.authorName} ({r.authorRole})
                    </p>
                  </div>
                </div>
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                  <div className="rounded-lg bg-slate-50 p-3">
                    <span className="font-semibold text-slate-800">S (Subjektif):</span>
                    <p className="mt-1 text-slate-600">{r.soapSubjective}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <span className="font-semibold text-slate-800">O (Objektif):</span>
                    <p className="mt-1 text-slate-600">{r.soapObjective}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <span className="font-semibold text-slate-800">A (Asesmen):</span>
                    <p className="mt-1 text-slate-600">{r.soapAssessment}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-3">
                    <span className="font-semibold text-slate-800">P (Plan / Intervensi):</span>
                    <p className="mt-1 text-slate-600">{r.soapPlan}</p>
                  </div>
                </div>
                {r.medicalOrder && r.medicalOrder !== '-' && (
                  <div className="mt-3 rounded-lg border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
                    <strong>Instruksi / Order Medis DPJP: </strong>
                    {r.medicalOrder}
                  </div>
                )}
              </div>
            ))}
            </div>
          )}
        </div>
      )}

      {/* Modal Komplikasi Intra-HD, Advis DPJP & Staff Bertugas */}
      {showComplicationsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-0 sm:p-4 overflow-y-auto">
          <div className="flex h-[100dvh] sm:h-auto w-full max-w-5xl flex-col rounded-none sm:rounded-xl border-0 sm:border border-slate-200 bg-white shadow-xl my-0 sm:my-8 overflow-hidden">
            <div className="flex items-start justify-between gap-3 bg-[#0e3a53] px-4 py-3.5 sm:px-5 sm:py-4 text-white shrink-0">
              <div>
                <h3 className="font-display text-sm sm:text-base font-bold uppercase tracking-wide">
                  Komplikasi, Tatalaksana &amp; Advis DPJP
                </h3>
                <p className="mt-0.5 text-[11px] text-sky-100">
                  Shift: {bannerMeta.shiftLabel} &nbsp;|&nbsp; Hari/Tanggal: {bannerMeta.dateLabel}{' '}
                  &nbsp;|&nbsp; {complicationRecords.length} kejadian intra-HD
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowComplicationsModal(false)}
                className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg p-1.5 text-sky-100 hover:bg-white/10 shrink-0"
                aria-label="Tutup modal komplikasi"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 p-3.5 sm:p-5 space-y-4 sm:space-y-5 sm:max-h-[78vh] overflow-y-auto">
              {complicationRecords.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-8 text-center text-xs text-slate-500">
                  Tidak ada komplikasi intra-HD yang tercatat pada shift / periode yang dipilih.
                </div>
              ) : (
                <>
                  <div className="md:hidden space-y-2.5">
                    {complicationRecords.map((item, idx) => (
                      <div
                        key={item.id}
                        className="rounded-lg border border-slate-200 bg-white p-3 space-y-2 text-xs shadow-2xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold text-slate-900 truncate">
                              #{idx + 1} · {item.patientName}
                            </p>
                            <p className="font-mono text-[11px] text-slate-500">
                              RM {item.patientRm} · Bed {item.bedMachine}
                            </p>
                          </div>
                          <span className="font-mono text-[11px] font-semibold text-slate-700 shrink-0">
                            {item.time}
                          </span>
                        </div>
                        <div className="rounded-md bg-rose-50 px-2.5 py-2 space-y-1">
                          <p className="font-semibold text-rose-700">{item.complication}</p>
                          <p className="text-[11px] text-slate-700">{item.advice}</p>
                        </div>
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() => {
                              setShowComplicationsModal(false);
                              setDetailEntryId(item.entryId);
                            }}
                            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            Lihat Detail
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="hidden md:block overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full border-collapse text-xs text-slate-800">
                      <thead>
                        <tr className="bg-[#236084] text-white text-[10.5px] uppercase tracking-wider">
                          <th className="border border-[#34759b] px-2.5 py-2 text-center w-10">No</th>
                          <th className="border border-[#34759b] px-3 py-2 text-left min-w-[180px]">
                            Nama Pasien / No. RM
                          </th>
                          <th className="border border-[#34759b] px-3 py-2 text-left min-w-[220px]">
                            Komplikasi Intra-HD
                          </th>
                          <th className="border border-[#34759b] px-2.5 py-2 text-center w-20">Jam</th>
                          <th className="border border-[#34759b] px-3 py-2 text-left min-w-[240px]">
                            Tindakan &amp; Advis Medis DPJP
                          </th>
                          <th className="border border-[#34759b] px-2.5 py-2 text-center w-20">
                            Aksi
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {complicationRecords.map((item, idx) => (
                          <tr
                            key={item.id}
                            className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'}
                          >
                            <td className="border border-slate-200 px-2.5 py-2 text-center font-mono font-bold text-slate-700">
                              {idx + 1}
                            </td>
                            <td className="border border-slate-200 px-3 py-2">
                              <div className="font-semibold text-slate-900">{item.patientName}</div>
                              <div className="font-mono text-[10.5px] text-slate-500">
                                {item.patientRm} · Bed {item.bedMachine}
                              </div>
                            </td>
                            <td className="border border-slate-200 px-3 py-2 font-semibold text-rose-700">
                              {item.complication}
                            </td>
                            <td className="border border-slate-200 px-2.5 py-2 text-center font-mono font-semibold text-slate-800 whitespace-nowrap">
                              {item.time}
                            </td>
                            <td className="border border-slate-200 px-3 py-2 text-slate-800">
                              {item.advice}
                            </td>
                            <td className="border border-slate-200 px-2.5 py-2 text-center">
                              <button
                                type="button"
                                onClick={() => {
                                  setShowComplicationsModal(false);
                                  setDetailEntryId(item.entryId);
                                }}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-50"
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
              )}

              {/* Staff Bertugas & Total Pasien */}
              <div className="overflow-hidden rounded-lg border border-slate-300">
                <div className="bg-[#1b4f6e] px-4 py-2 text-center text-[11px] font-bold uppercase tracking-wider text-white">
                  Staff Bertugas &amp; Total Pasien
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 text-xs">
                  <div className="divide-y divide-slate-200 border-b md:border-b-0 md:border-r border-slate-200">
                    <div className="flex">
                      <div className="w-36 shrink-0 bg-[#236084] px-3 py-2 font-bold text-white">
                        DOKTER DPJP
                      </div>
                      <div className="flex-1 px-3 py-2 font-semibold text-slate-900">
                        {bannerMeta.dpjpLabel}
                      </div>
                    </div>
                    <div className="flex">
                      <div className="w-36 shrink-0 bg-[#236084] px-3 py-2 font-bold text-white">
                        DOKTER UMUM
                      </div>
                      <div className="flex-1 px-3 py-2 font-semibold text-slate-900">
                        {bannerMeta.dutyDoctorLabel}
                      </div>
                    </div>
                    <div className="flex">
                      <div className="w-36 shrink-0 bg-[#236084] px-3 py-2 font-bold text-white">
                        KEPALA RUANG
                      </div>
                      <div className="flex-1 px-3 py-2 font-semibold text-slate-900">
                        {bannerMeta.kaRuang}
                      </div>
                    </div>
                    <div className="flex">
                      <div className="w-36 shrink-0 bg-[#236084] px-3 py-2 font-bold text-white">
                        PJ SHIFT
                      </div>
                      <div className="flex-1 px-3 py-2 font-semibold text-slate-900">
                        {bannerMeta.pjShift}
                      </div>
                    </div>
                  </div>
                  <div className="divide-y divide-slate-200 flex flex-col justify-stretch">
                    <div className="flex flex-1">
                      <div className="w-36 shrink-0 bg-[#236084] px-3 py-3 font-bold text-white flex items-center justify-center text-center">
                        TOTAL PERAWAT
                      </div>
                      <div className="flex-1 px-3 py-3 font-bold text-sm text-slate-900 flex items-center justify-center">
                        {nurseBreakdown.length} PERAWAT
                      </div>
                    </div>
                    <div className="flex flex-1">
                      <div className="w-36 shrink-0 bg-[#236084] px-3 py-3 font-bold text-white flex items-center justify-center text-center">
                        TOTAL PASIEN
                      </div>
                      <div className="flex-1 px-3 py-3 font-bold text-slate-900 flex flex-col items-center justify-center gap-0.5 text-center">
                        <span>{patientClassificationCounts.rawatJalan} PASIEN RAWAT JALAN</span>
                        <span>{patientClassificationCounts.rawatInap} PASIEN RAWAT INAP</span>
                        {patientClassificationCounts.isolasi > 0 && (
                          <span className="text-[11px] font-semibold text-slate-600">
                            ({patientClassificationCounts.isolasi} Pasien Ruang Isolasi)
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex justify-end border-t border-slate-200 bg-slate-50 px-5 py-3">
              <button
                type="button"
                onClick={() => setShowComplicationsModal(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
              >
                Tutup
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Logbook Detail 8-Part Modal */}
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

      {/* Modal Add SOAP Note */}
      {showSoapModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-xl my-8">
            <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
              <h3 className="font-display text-base font-bold text-slate-900">
                Tambah Catatan Perkembangan Pasien (SOAP)
              </h3>
              <button
                type="button"
                onClick={() => setShowSoapModal(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSaveSoap} className="p-6 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Pasien</label>
                  <select
                    required
                    value={soapPatientId}
                    onChange={(e) => setSoapPatientId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-[#0B5A8E] focus:outline-none"
                  >
                    <option value="">-- Pilih Pasien --</option>
                    {patients.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.fullName} ({p.mrn})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Tanggal</label>
                  <input
                    type="date"
                    required
                    value={soapDate}
                    onChange={(e) => setSoapDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm focus:border-[#0B5A8E] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Subjektif (Keluhan Pasien)
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={soapS}
                    onChange={(e) => setSoapS(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Objektif (TTV, Lab, Akses)
                  </label>
                  <textarea
                    rows={3}
                    required
                    value={soapO}
                    onChange={(e) => setSoapO(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Asesmen Keperawatan</label>
                  <textarea
                    rows={3}
                    required
                    value={soapA}
                    onChange={(e) => setSoapA(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Plan / Intervensi</label>
                  <textarea
                    rows={3}
                    required
                    value={soapP}
                    onChange={(e) => setSoapP(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">Instruksi Medis DPJP</label>
                <input
                  type="text"
                  value={medicalOrder}
                  onChange={(e) => setMedicalOrder(e.target.value)}
                  placeholder="Contoh: Lanjut jadwal HD 2x/minggu, evaluasi Hb berkala"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs focus:border-[#0B5A8E] focus:outline-none"
                />
              </div>

              <div className="flex justify-end gap-2.5 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setShowSoapModal(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-[#0B5A8E] px-5 py-2 font-semibold text-white hover:bg-[#094a75] disabled:opacity-60"
                >
                  {saving ? 'Menyimpan...' : 'Simpan Catatan SOAP'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
