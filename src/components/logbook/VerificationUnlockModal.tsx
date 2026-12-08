import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Lock,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { generateRecordId } from '../../lib/db';
import { clampString, formatDateId, getTodayDateStr } from '../../lib/formatters';
import { handleDbError, OperationType } from '../../lib/supabase';
import {
  formatUnlockExpiryWibLabel,
  getActiveVerificationUnlocks,
  saveVerificationUnlocks,
  VERIFICATION_UNLOCKS_DOC_ID,
} from '../../lib/verificationUnlocks';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { useLiveClock } from '../../hooks/useLiveClock';
import type { LogbookEntry, ShiftType, VerificationUnlockRule } from '../../types';

interface VerificationUnlockModalProps {
  logbooks: LogbookEntry[];
  unlockRules: VerificationUnlockRule[];
  defaultDate: string;
  defaultShift: ShiftType | 'ALL';
  targetEntry?: LogbookEntry | null;
  onClose: () => void;
}

const DURATION_OPTIONS: { value: string; label: string; hours: number | null }[] = [
  { value: '6', label: '6 Jam dari Sekarang', hours: 6 },
  { value: '12', label: '12 Jam dari Sekarang', hours: 12 },
  { value: '24', label: '24 Jam dari Sekarang (Disarankan)', hours: 24 },
  { value: '48', label: '48 Jam (2 Hari)', hours: 48 },
  { value: '72', label: '72 Jam (3 Hari)', hours: 72 },
  { value: '0', label: 'Tanpa Batas Waktu (Hingga Ditutup Manual)', hours: null },
];

export function VerificationUnlockModal({
  logbooks,
  unlockRules,
  defaultDate,
  defaultShift,
  targetEntry = null,
  onClose,
}: VerificationUnlockModalProps) {
  const { userProfile } = useAuth();
  const { showToast } = useToast();
  const { nowMs } = useLiveClock();

  const fallbackDate = defaultDate || targetEntry?.date || getTodayDateStr();
  const [scope, setScope] = useState<'entry' | 'date_shift'>(
    targetEntry ? 'entry' : 'date_shift'
  );
  const [selectedDate, setSelectedDate] = useState<string>(
    targetEntry?.date || fallbackDate
  );
  const [selectedShift, setSelectedShift] = useState<ShiftType | 'ALL'>(
    targetEntry ? targetEntry.shift : defaultShift
  );
  const [durationVal, setDurationVal] = useState<string>('24');
  const [reason, setReason] = useState<string>('');
  const [saving, setSaving] = useState(false);

  const activeRules = useMemo(
    () => getActiveVerificationUnlocks(unlockRules, nowMs),
    [unlockRules, nowMs]
  );

  const matchingStats = useMemo(() => {
    if (scope === 'entry' && targetEntry) {
      return {
        pendingCount: targetEntry.verificationStatus === 'Pending' ? 1 : 0,
        revisionCount: targetEntry.verificationStatus === 'Revision' ? 1 : 0,
        draftCount: targetEntry.verificationStatus === 'Draft' ? 1 : 0,
        approvedCount: targetEntry.verificationStatus === 'Approved' ? 1 : 0,
      };
    }

    let pendingCount = 0;
    let revisionCount = 0;
    let draftCount = 0;
    let approvedCount = 0;
    for (const lb of logbooks) {
      if (lb.date !== selectedDate) continue;
      if (selectedShift !== 'ALL' && lb.shift !== selectedShift) continue;
      if (lb.verificationStatus === 'Pending') pendingCount += 1;
      else if (lb.verificationStatus === 'Revision') revisionCount += 1;
      else if (lb.verificationStatus === 'Draft') draftCount += 1;
      else if (lb.verificationStatus === 'Approved') approvedCount += 1;
    }
    return { pendingCount, revisionCount, draftCount, approvedCount };
  }, [scope, targetEntry, logbooks, selectedDate, selectedShift]);

  const verifiableCount = matchingStats.pendingCount + matchingStats.revisionCount;

  const adminActor = {
    uid: userProfile?.uid || '',
    fullName: userProfile?.fullName || 'Administrator',
  };

  const handleOpenUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userProfile || userProfile.role !== 'Administrator') return;
    if (scope === 'date_shift' && !/^\d{4}-\d{2}-\d{2}$/.test(selectedDate)) {
      showToast('Pilih tanggal logbook yang valid terlebih dahulu.', 'error');
      return;
    }
    if (scope === 'entry' && !targetEntry) {
      showToast('Entri logbook target tidak ditemukan.', 'error');
      return;
    }

    const durationOpt = DURATION_OPTIONS.find((opt) => opt.value === durationVal);
    const hours = durationOpt ? durationOpt.hours : 24;
    const nowIso = new Date().toISOString();
    const expiresAt =
      hours === null ? null : new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();

    const newRule: VerificationUnlockRule =
      scope === 'entry' && targetEntry
        ? {
            id: generateRecordId(),
            scope: 'entry',
            logbookId: targetEntry.id,
            date: targetEntry.date,
            shift: targetEntry.shift,
            patientName: targetEntry.patientName,
            nurseName: targetEntry.nurseName,
            reason: clampString(reason, 200) || undefined,
            unlockedBy: adminActor.uid,
            unlockedByName: adminActor.fullName,
            unlockedAt: nowIso,
            expiresAt,
          }
        : {
            id: generateRecordId(),
            scope: 'date_shift',
            date: selectedDate,
            shift: selectedShift,
            reason: clampString(reason, 200) || undefined,
            unlockedBy: adminActor.uid,
            unlockedByName: adminActor.fullName,
            unlockedAt: nowIso,
            expiresAt,
          };

    // Replace existing rule with identical target so list stays clean
    const filteredExisting = activeRules.filter((r) => {
      if (newRule.scope === 'entry') {
        return !(r.scope === 'entry' && r.logbookId === newRule.logbookId);
      }
      return !(
        r.scope === 'date_shift' &&
        r.date === newRule.date &&
        (r.shift || 'ALL') === (newRule.shift || 'ALL')
      );
    });

    setSaving(true);
    try {
      await saveVerificationUnlocks([newRule, ...filteredExisting], adminActor);
      showToast(
        newRule.scope === 'entry'
          ? `Akses verifikasi dibuka untuk logbook ${targetEntry?.patientName} (${formatDateId(targetEntry?.date || '')}).`
          : `Akses verifikasi dibuka untuk tanggal ${formatDateId(selectedDate)}${
              selectedShift === 'ALL' ? ' (Semua Shift)' : ` (Shift ${selectedShift})`
            }.`,
        'success'
      );
      onClose();
    } catch (err) {
      showToast('Gagal menyimpan pembukaan akses verifikasi.', 'error');
      handleDbError(err, OperationType.WRITE, `form_templates/${VERIFICATION_UNLOCKS_DOC_ID}`);
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeRule = async (ruleId: string) => {
    if (!userProfile || userProfile.role !== 'Administrator') return;
    setSaving(true);
    try {
      const nextRules = activeRules.filter((r) => r.id !== ruleId);
      await saveVerificationUnlocks(nextRules, adminActor);
      showToast('Akses verifikasi susulan ditutup kembali.', 'info');
    } catch (err) {
      showToast('Gagal menutup akses verifikasi.', 'error');
      handleDbError(err, OperationType.WRITE, `form_templates/${VERIFICATION_UNLOCKS_DOC_ID}`);
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeAll = async () => {
    if (!userProfile || userProfile.role !== 'Administrator' || activeRules.length === 0) return;
    setSaving(true);
    try {
      await saveVerificationUnlocks([], adminActor);
      showToast('Semua akses verifikasi susulan telah ditutup.', 'info');
    } catch (err) {
      showToast('Gagal menutup semua akses verifikasi.', 'error');
      handleDbError(err, OperationType.WRITE, `form_templates/${VERIFICATION_UNLOCKS_DOC_ID}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 bg-slate-50/70">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
              <Unlock className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-base font-bold text-slate-900">
                Buka Verifikasi Logbook Terlewat
              </h3>
              <p className="mt-0.5 text-xs text-slate-600">
                Memberi akses sementara kepada Kepala Ruang, PJ Shift, dan Perawat Pelaksana untuk mengajukan ulang logbook Draft/Revisi yang terlewat, serta kepada verifikator untuk melakukan validasi di luar jam WIB.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 shrink-0"
            aria-label="Tutup modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="overflow-y-auto p-5 space-y-5">
          <form onSubmit={handleOpenUnlock} className="space-y-4">
            {targetEntry && (
              <div className="space-y-2">
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                  Cakupan Pembukaan Verifikasi
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setScope('entry')}
                    className={`rounded-lg border px-3 py-2.5 text-left text-xs transition-colors ${
                      scope === 'entry'
                        ? 'border-amber-500 bg-amber-50 text-amber-950 font-semibold'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold">Entri Logbook Ini Saja</div>
                    <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                      {targetEntry.patientName} · {formatDateId(targetEntry.date)}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('date_shift')}
                    className={`rounded-lg border px-3 py-2.5 text-left text-xs transition-colors ${
                      scope === 'date_shift'
                        ? 'border-amber-500 bg-amber-50 text-amber-950 font-semibold'
                        : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <div className="font-semibold">Seluruh Tanggal &amp; Shift</div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      Buka semua logbook terlewat per tanggal
                    </div>
                  </button>
                </div>
              </div>
            )}

            {scope === 'entry' && targetEntry ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">
                    {targetEntry.patientName} (RM {targetEntry.patientRm})
                  </span>
                  <span className="rounded-md bg-amber-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-amber-900">
                    {targetEntry.verificationStatus}
                  </span>
                </div>
                <div className="text-slate-600">
                  Perawat: <strong className="text-slate-800">{targetEntry.nurseName}</strong> ·{' '}
                  {formatDateId(targetEntry.date)} · Shift {targetEntry.shift}
                </div>
                {targetEntry.targetVerifierName && (
                  <div className="text-[11px] text-slate-500">
                    Verifikator Tujuan: <strong className="text-slate-700">{targetEntry.targetVerifierName}</strong> ({targetEntry.targetVerifierRole})
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                    Tanggal Logbook
                  </label>
                  <div className="relative">
                    <Calendar className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                    <input
                      type="date"
                      required
                      value={selectedDate}
                      onChange={(e) => setSelectedDate(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 font-mono text-xs text-slate-900 focus:border-[#0B5A8E] focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                    Shift
                  </label>
                  <select
                    value={selectedShift}
                    onChange={(e) => setSelectedShift(e.target.value as ShiftType | 'ALL')}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0B5A8E] focus:outline-none"
                  >
                    <option value="ALL">Semua Shift (Pagi, Siang, Malam)</option>
                    <option value="Pagi">Shift Pagi</option>
                    <option value="Siang">Shift Siang</option>
                    <option value="Malam">Shift Malam (On-Call/CITO)</option>
                  </select>
                </div>
              </div>
            )}

            {/* Live impact summary */}
            <div className="rounded-lg border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-xs text-slate-700 space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-[#0B5A8E] shrink-0" />
                <span>
                  Ditemukan{' '}
                  <strong className="font-mono text-slate-900 tabular-nums">
                    {verifiableCount}
                  </strong>{' '}
                  logbook menunggu verifikasi / revisi dan{' '}
                  <strong className="font-mono text-slate-900 tabular-nums">
                    {matchingStats.draftCount}
                  </strong>{' '}
                  logbook berstatus <strong>Draft</strong>
                  {scope === 'date_shift' && (
                    <>
                      {' '}
                      pada <strong>{formatDateId(selectedDate)}</strong>{' '}
                      ({selectedShift === 'ALL' ? 'Semua Shift' : `Shift ${selectedShift}`})
                    </>
                  )}
                  .
                </span>
              </div>
              {matchingStats.draftCount > 0 && (
                <div className="flex items-start gap-1.5 pl-6 text-[11px] text-[#0B5A8E]">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                  <span>
                    Selama akses dibuka, Kepala Ruang / PJ Shift / Perawat Pelaksana dapat melengkapi dan mengajukan verifikasi ulang untuk {matchingStats.draftCount} entri <strong>Draft</strong> tersebut, lalu verifikator dapat langsung memvalidasinya.
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                  Durasi Akses Dibuka
                </label>
                <div className="relative">
                  <Clock className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <select
                    value={durationVal}
                    onChange={(e) => setDurationVal(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 py-2 text-xs font-medium text-slate-900 focus:border-[#0B5A8E] focus:outline-none"
                  >
                    {DURATION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                  Catatan / Alasan (Opsional)
                </label>
                <input
                  type="text"
                  maxLength={200}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Contoh: Verifikator terlambat validasi shift"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#0B5A8E] focus:outline-none"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                disabled={saving}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-60"
              >
                <Unlock className="h-3.5 w-3.5" />
                {saving ? 'Menyimpan...' : 'Buka Akses Verifikasi'}
              </button>
            </div>
          </form>

          {/* Active Unlock Rules List */}
          <div className="border-t border-slate-200 pt-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wide text-slate-700">
                Akses Verifikasi Sedang Dibuka ({activeRules.length})
              </h4>
              {activeRules.length > 1 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleRevokeAll()}
                  className="text-[11px] font-semibold text-rose-600 hover:text-rose-700 hover:underline disabled:opacity-60"
                >
                  Tutup Semua Akses
                </button>
              )}
            </div>

            {activeRules.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-3.5 py-3 text-center text-xs text-slate-500">
                Belum ada pembukaan akses verifikasi susulan yang aktif saat ini.
              </p>
            ) : (
              <div className="space-y-2 max-h-56 overflow-y-auto pr-0.5">
                {activeRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50/50 p-3 text-xs sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-amber-200/80 px-1.5 py-0.5 text-[10px] font-bold uppercase text-amber-950">
                          {rule.scope === 'entry' ? 'Entri Khusus' : 'Tanggal & Shift'}
                        </span>
                        <span className="font-semibold text-slate-900">
                          {rule.scope === 'entry'
                            ? `${rule.patientName || 'Pasien'} · ${formatDateId(rule.date || '')} (${rule.shift || '-'})`
                            : `${formatDateId(rule.date || '')} · ${
                                !rule.shift || rule.shift === 'ALL'
                                  ? 'Semua Shift'
                                  : `Shift ${rule.shift}`
                              }`}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        {rule.scope === 'entry' && rule.nurseName && (
                          <span>Perawat: {rule.nurseName} · </span>
                        )}
                        <span className="font-mono">
                          Berlaku: {formatUnlockExpiryWibLabel(rule.expiresAt)}
                        </span>
                        <span> · Oleh {rule.unlockedByName}</span>
                      </div>
                      {rule.reason && (
                        <div className="text-[11px] italic text-slate-500">
                          Catatan: {rule.reason}
                        </div>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleRevokeRule(rule.id)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60 shrink-0"
                    >
                      {rule.expiresAt === null ? (
                        <Lock className="h-3 w-3" />
                      ) : (
                        <Trash2 className="h-3 w-3" />
                      )}
                      Tutup Akses
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
