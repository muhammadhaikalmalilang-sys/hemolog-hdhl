import { toFormTemplateRow, upsertRow } from './db';
import type {
  LogbookFormTemplate,
  ShiftType,
  VerificationUnlockRule,
} from '../types';

export const VERIFICATION_UNLOCKS_DOC_ID = 'verification_unlocks';

const SHORT_MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
];

function isValidShift(value: unknown): value is ShiftType | 'ALL' {
  return value === 'ALL' || value === 'Pagi' || value === 'Siang' || value === 'Malam';
}

export function parseVerificationUnlocks(raw: unknown): VerificationUnlockRule[] {
  if (!Array.isArray(raw)) return [];
  const parsed: VerificationUnlockRule[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const scope = obj.scope === 'entry' || obj.scope === 'date_shift' ? obj.scope : null;
    if (!id || !scope) continue;
    const logbookId = typeof obj.logbookId === 'string' ? obj.logbookId.trim() : undefined;
    const date = typeof obj.date === 'string' ? obj.date.trim() : undefined;
    const shift = isValidShift(obj.shift) ? obj.shift : 'ALL';
    if (scope === 'entry' && !logbookId) continue;
    if (scope === 'date_shift' && (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date))) continue;

    parsed.push({
      id,
      scope,
      logbookId,
      date,
      shift,
      patientName: typeof obj.patientName === 'string' ? obj.patientName : undefined,
      nurseName: typeof obj.nurseName === 'string' ? obj.nurseName : undefined,
      reason: typeof obj.reason === 'string' ? obj.reason : undefined,
      unlockedBy: typeof obj.unlockedBy === 'string' ? obj.unlockedBy : '',
      unlockedByName:
        typeof obj.unlockedByName === 'string' && obj.unlockedByName.trim()
          ? obj.unlockedByName
          : 'Administrator',
      unlockedAt:
        typeof obj.unlockedAt === 'string' ? obj.unlockedAt : new Date().toISOString(),
      expiresAt: typeof obj.expiresAt === 'string' && obj.expiresAt.trim() ? obj.expiresAt : null,
    });
  }
  return parsed.sort((a, b) => b.unlockedAt.localeCompare(a.unlockedAt));
}

export function isVerificationUnlockActive(
  rule: VerificationUnlockRule,
  nowMs: number = Date.now()
): boolean {
  if (rule.expiresAt === null) return true;
  const expMs = Date.parse(rule.expiresAt);
  if (!Number.isFinite(expMs)) return false;
  return nowMs < expMs;
}

export function getActiveVerificationUnlocks(
  rules: VerificationUnlockRule[],
  nowMs: number = Date.now()
): VerificationUnlockRule[] {
  return rules.filter((rule) => isVerificationUnlockActive(rule, nowMs));
}

export function findActiveVerificationUnlock(
  entry: { id?: string; date: string; shift: ShiftType },
  rules: VerificationUnlockRule[],
  nowMs: number = Date.now()
): VerificationUnlockRule | null {
  if (!rules || rules.length === 0) return null;

  // Prefer explicit entry-level unlock first
  if (entry.id) {
    const entryMatch = rules.find(
      (r) =>
        r.scope === 'entry' &&
        r.logbookId === entry.id &&
        isVerificationUnlockActive(r, nowMs)
    );
    if (entryMatch) return entryMatch;
  }

  // Otherwise check date + shift unlock
  const dateShiftMatch = rules.find(
    (r) =>
      r.scope === 'date_shift' &&
      r.date === entry.date &&
      (!r.shift || r.shift === 'ALL' || r.shift === entry.shift) &&
      isVerificationUnlockActive(r, nowMs)
  );
  return dateShiftMatch || null;
}

export function formatUnlockExpiryWibLabel(expiresAt: string | null): string {
  if (!expiresAt) return 'Tanpa Batas Waktu';
  const expMs = Date.parse(expiresAt);
  if (!Number.isFinite(expMs)) return '-';
  const wibDate = new Date(expMs + 7 * 60 * 60 * 1000);
  const day = wibDate.getUTCDate();
  const month = SHORT_MONTHS_ID[wibDate.getUTCMonth()] || '';
  const hh = String(wibDate.getUTCHours()).padStart(2, '0');
  const mm = String(wibDate.getUTCMinutes()).padStart(2, '0');
  return `${day} ${month} · ${hh}.${mm} WIB`;
}

export async function saveVerificationUnlocks(
  rules: VerificationUnlockRule[],
  adminUser: { uid: string; fullName: string }
): Promise<VerificationUnlockRule[]> {
  const nowMs = Date.now();
  // Prune already-expired rules on save to keep config compact
  const cleaned = rules
    .filter((r) => isVerificationUnlockActive(r, nowMs))
    .sort((a, b) => b.unlockedAt.localeCompare(a.unlockedAt));

  await upsertRow(
    'form_templates',
    toFormTemplateRow({
      id: VERIFICATION_UNLOCKS_DOC_ID,
      formTitle: 'Konfigurasi Buka Verifikasi Logbook',
      monthlyReportTitle: 'Buka Verifikasi Logbook Terlewat',
      sections: cleaned as unknown as LogbookFormTemplate['sections'],
      points: [],
      sectionCustomFields: {},
      updatedBy: adminUser.uid,
      updatedByName: adminUser.fullName,
    }),
    'id'
  );

  return cleaned;
}
