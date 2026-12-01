import type { IntraTtvObservationItem, LogbookEntry } from '../types';

export type ClinicalAlertSeverity = 'critical' | 'warning';

export interface ClinicalAlert {
  id: string;
  code:
    | 'idwg_high'
    | 'hypotension'
    | 'bp_drop'
    | 'hypertension_severe'
    | 'low_ktv'
    | 'low_qb'
    | 'uf_gap'
    | 'low_spo2'
    | 'complication';
  severity: ClinicalAlertSeverity;
  shortLabel: string;
  title: string;
  detail: string;
  stepHint?: number;
}

export interface ClinicalAlertInput {
  preWeight?: number | string | null;
  dryWeight?: number | string | null;
  preSystolic?: number | string | null;
  preDiastolic?: number | string | null;
  postSystolic?: number | string | null;
  postDiastolic?: number | string | null;
  intraObservations?: Array<Pick<IntraTtvObservationItem, 'time' | 'systolic' | 'diastolic' | 'spo2'>>;
  preSpo2?: number | string | null;
  postSpo2?: number | string | null;
  bfr?: number | string | null;
  ufGoal?: number | string | null;
  ufAchieved?: number | string | null;
  hasUfAchievedInput?: boolean;
  ktv?: number | string | null;
  hasComplication?: boolean;
  complicationSummary?: string;
}

function parseNumeric(val: number | string | null | undefined): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : null;
  }
  const cleaned = val.trim().replace(',', '.');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

export function parseBpPair(bp: string | undefined | null): {
  systolic: number | null;
  diastolic: number | null;
} {
  const raw = (bp || '').trim();
  if (!raw) return { systolic: null, diastolic: null };
  const parts = raw.split('/');
  if (parts.length >= 2) {
    return {
      systolic: parseNumeric(parts[0]),
      diastolic: parseNumeric(parts[1]),
    };
  }
  return {
    systolic: parseNumeric(raw),
    diastolic: null,
  };
}

export function evaluateClinicalAlerts(input: ClinicalAlertInput): ClinicalAlert[] {
  const alerts: ClinicalAlert[] = [];

  // 1. IDWG terhadap BB Kering (> 5% critical, > 3.5% warning)
  const preW = parseNumeric(input.preWeight);
  const dryW = parseNumeric(input.dryWeight);
  if (preW !== null && dryW !== null && preW > 0 && dryW > 0) {
    const idwgKg = preW - dryW;
    const idwgPct = (idwgKg / dryW) * 100;
    if (idwgPct > 5 || idwgKg >= 4) {
      alerts.push({
        id: 'idwg_high_crit',
        code: 'idwg_high',
        severity: 'critical',
        shortLabel: `IDWG ${idwgPct.toFixed(1)}%`,
        title: `IDWG Tinggi (+${idwgKg.toFixed(1)} kg · ${idwgPct.toFixed(1)}% BB Kering)`,
        detail:
          'Melebihi batas aman 5% BB kering — waspadai risiko overload cairan dan hipotensi intradialitik.',
        stepHint: 3,
      });
    } else if (idwgPct > 3.5) {
      alerts.push({
        id: 'idwg_high_warn',
        code: 'idwg_high',
        severity: 'warning',
        shortLabel: `IDWG ${idwgPct.toFixed(1)}%`,
        title: `IDWG Meningkat (+${idwgKg.toFixed(1)} kg · ${idwgPct.toFixed(1)}% BB Kering)`,
        detail: 'Mendekati ambang batas 5% — pantau toleransi penarikan UF secara berkala.',
        stepHint: 3,
      });
    }
  }

  // 2. Tekanan Darah: Hipotensi / Penurunan TD Intra-Post / Hipertensi Berat
  const preSys = parseNumeric(input.preSystolic);
  const preDia = parseNumeric(input.preDiastolic);
  const postSys = parseNumeric(input.postSystolic);
  const postDia = parseNumeric(input.postDiastolic);

  const bpReadings: Array<{ label: string; sys: number | null; dia: number | null; step: number }> = [];
  if (preSys !== null || preDia !== null) {
    bpReadings.push({ label: 'Pre HD', sys: preSys, dia: preDia, step: 3 });
  }
  for (const obs of input.intraObservations || []) {
    const sys = parseNumeric(obs.systolic);
    const dia = parseNumeric(obs.diastolic);
    if (sys !== null || dia !== null) {
      const timeLabel = obs.time?.trim() ? `Intra ${obs.time.trim()}` : 'Intra HD';
      bpReadings.push({ label: timeLabel, sys, dia, step: 4 });
    }
  }
  if (postSys !== null || postDia !== null) {
    bpReadings.push({ label: 'Post HD', sys: postSys, dia: postDia, step: 6 });
  }

  let lowestIntraPost: { label: string; sys: number; dia: number | null; step: number } | null = null;
  let highestSevereBp: { label: string; sys: number; dia: number | null; step: number } | null = null;

  for (const reading of bpReadings) {
    if (reading.step >= 4 && reading.sys !== null) {
      if (!lowestIntraPost || reading.sys < lowestIntraPost.sys) {
        lowestIntraPost = {
          label: reading.label,
          sys: reading.sys,
          dia: reading.dia,
          step: reading.step,
        };
      }
    }
    if (
      (reading.sys !== null && reading.sys >= 180) ||
      (reading.dia !== null && reading.dia >= 110)
    ) {
      if (!highestSevereBp || (reading.sys || 0) > highestSevereBp.sys) {
        highestSevereBp = {
          label: reading.label,
          sys: reading.sys ?? 0,
          dia: reading.dia,
          step: reading.step,
        };
      }
    }
  }

  if (lowestIntraPost && lowestIntraPost.sys < 90) {
    const bpText = `${lowestIntraPost.sys}/${lowestIntraPost.dia ?? '-'} mmHg`;
    alerts.push({
      id: 'hypotension',
      code: 'hypotension',
      severity: 'critical',
      shortLabel: `TD ${lowestIntraPost.sys}/${lowestIntraPost.dia ?? '-'}`,
      title: `Hipotensi Terdeteksi (${lowestIntraPost.label}: ${bpText})`,
      detail: 'Tekanan darah sistolik di bawah 90 mmHg — evaluasi gejala & advis dokter DPJP.',
      stepHint: lowestIntraPost.step,
    });
  } else if (preSys !== null && preSys >= 100 && lowestIntraPost) {
    const drop = preSys - lowestIntraPost.sys;
    if (drop >= 25) {
      alerts.push({
        id: 'bp_drop',
        code: 'bp_drop',
        severity: drop >= 35 || lowestIntraPost.sys < 100 ? 'critical' : 'warning',
        shortLabel: `TD -${Math.round(drop)} mmHg`,
        title: `Penurunan TD Signifikan (-${Math.round(drop)} mmHg pada ${lowestIntraPost.label})`,
        detail: `Sistolik turun dari ${preSys} ke ${lowestIntraPost.sys} mmHg — pantau tanda hipotensi intradialitik.`,
        stepHint: lowestIntraPost.step,
      });
    }
  }

  if (highestSevereBp) {
    const bpText = `${highestSevereBp.sys || '-'}/${highestSevereBp.dia ?? '-'} mmHg`;
    alerts.push({
      id: 'hypertension_severe',
      code: 'hypertension_severe',
      severity: 'warning',
      shortLabel: `TD Tinggi ${highestSevereBp.sys}/${highestSevereBp.dia ?? '-'}`,
      title: `Tekanan Darah Tinggi (${highestSevereBp.label}: ${bpText})`,
      detail: 'TD mencapai >= 180/110 mmHg — pastikan evaluasi kondisi klinis & antihipertensi pasien.',
      stepHint: highestSevereBp.step,
    });
  }

  // 3. Saturasi O2 Rendah (< 92%)
  const spo2Candidates: Array<{ val: number; label: string; step: number }> = [];
  const preSpo2 = parseNumeric(input.preSpo2);
  if (preSpo2 !== null && preSpo2 > 0) spo2Candidates.push({ val: preSpo2, label: 'Pre HD', step: 3 });
  for (const obs of input.intraObservations || []) {
    const v = parseNumeric(obs.spo2);
    if (v !== null && v > 0) {
      spo2Candidates.push({
        val: v,
        label: obs.time?.trim() ? `Intra ${obs.time.trim()}` : 'Intra HD',
        step: 4,
      });
    }
  }
  const postSpo2 = parseNumeric(input.postSpo2);
  if (postSpo2 !== null && postSpo2 > 0) spo2Candidates.push({ val: postSpo2, label: 'Post HD', step: 6 });

  const lowSpo2 = spo2Candidates
    .filter((c) => c.val < 92)
    .sort((a, b) => a.val - b.val)[0];
  if (lowSpo2) {
    alerts.push({
      id: 'low_spo2',
      code: 'low_spo2',
      severity: 'critical',
      shortLabel: `SpO2 ${lowSpo2.val}%`,
      title: `Saturasi Oksigen Rendah (${lowSpo2.label}: ${lowSpo2.val}%)`,
      detail: 'SpO₂ < 92% — cek oksigenasi, posisi pasien, dan lapor DPJP/dokter jaga.',
      stepHint: lowSpo2.step,
    });
  }

  // 4. QB / BFR Suboptimal (< 200 mL/mnt)
  const bfr = parseNumeric(input.bfr);
  if (bfr !== null && bfr > 0 && bfr < 200) {
    alerts.push({
      id: 'low_qb',
      code: 'low_qb',
      severity: 'warning',
      shortLabel: `QB ${bfr}`,
      title: `Quick of Blood (QB) Rendah (${bfr} mL/mnt)`,
      detail: 'Di bawah target mutu minimal unit (>= 200 mL/mnt) — cek kelancaran akses vaskular.',
      stepHint: 3,
    });
  }

  // 5. Adekuasi Dialisis Kt/V < 1.2
  const ktv = parseNumeric(input.ktv);
  if (ktv !== null && ktv > 0 && ktv < 1.2) {
    alerts.push({
      id: 'low_ktv',
      code: 'low_ktv',
      severity: 'warning',
      shortLabel: `Kt/V ${ktv.toFixed(2)}`,
      title: `Adekuasi Dialisis Kt/V Di Bawah Target (${ktv.toFixed(2)})`,
      detail: 'Target adekuasi hemodialisis >= 1,20 — evaluasi durasi dialisis, QB, dan dialiser.',
      stepHint: 6,
    });
  }

  // 6. Gap Target vs Capaian UFG >= 500 mL
  const ufGoal = parseNumeric(input.ufGoal);
  const ufAchieved = parseNumeric(input.ufAchieved);
  const checkUfGap = input.hasUfAchievedInput ?? (ufAchieved !== null && ufAchieved > 0);
  if (checkUfGap && ufGoal !== null && ufGoal > 0 && ufAchieved !== null && ufGoal - ufAchieved >= 500) {
    alerts.push({
      id: 'uf_gap',
      code: 'uf_gap',
      severity: 'warning',
      shortLabel: `UFG -${Math.round(ufGoal - ufAchieved)} mL`,
      title: `Capaian UFG Tertinggal ${Math.round(ufGoal - ufAchieved).toLocaleString('id-ID')} mL`,
      detail: `Tercapai ${Math.round(ufAchieved).toLocaleString('id-ID')} mL dari target ${Math.round(ufGoal).toLocaleString('id-ID')} mL.`,
      stepHint: 6,
    });
  }

  // 7. Komplikasi Intra-HD aktif
  if (input.hasComplication) {
    const summary = (input.complicationSummary || 'Komplikasi Intra-HD').trim();
    alerts.push({
      id: 'complication',
      code: 'complication',
      severity: 'critical',
      shortLabel: 'Komplikasi',
      title: `Terdapat Komplikasi Intra-HD (${summary})`,
      detail: 'Pastikan jam kejadian, parameter klinis, dan advis dokter DPJP (TBAK) terisi lengkap.',
      stepHint: 4,
    });
  }

  return alerts;
}

export function evaluateLogbookClinicalAlerts(entry: LogbookEntry): ClinicalAlert[] {
  const sec3 = entry.wizardDetails?.section3;
  const sec4 = entry.wizardDetails?.section4;
  const sec6 = entry.wizardDetails?.section6;

  const preBp = parseBpPair(entry.preBp);
  const postBp = parseBpPair(entry.postBp);

  const intraObservations: Array<
    Pick<IntraTtvObservationItem, 'time' | 'systolic' | 'diastolic' | 'spo2'>
  > = [];
  if (sec4?.intraObservations && sec4.intraObservations.length > 0) {
    for (const obs of sec4.intraObservations) {
      intraObservations.push({
        time: obs.time || '',
        systolic: obs.systolic || '',
        diastolic: obs.diastolic || '',
        spo2: obs.spo2 || '',
      });
    }
  } else if (sec4?.intraSystolicBp || sec4?.intraDiastolicBp) {
    intraObservations.push({
      time: sec4.intraObsTime || '',
      systolic: sec4.intraSystolicBp || '',
      diastolic: sec4.intraDiastolicBp || '',
      spo2: '',
    });
  }

  const incidents = sec4?.complicationIncidents || [];
  const rawComp = (entry.complications || '').trim();
  const hasComplication =
    incidents.length > 0 ||
    (Boolean(rawComp) && !/^tidak ada\b/i.test(rawComp) && rawComp !== '-');

  const complicationSummary =
    incidents.length > 0
      ? incidents.map((i) => i.type).filter(Boolean).join(', ')
      : rawComp;

  return evaluateClinicalAlerts({
    preWeight: entry.preWeight,
    dryWeight: sec3?.dryWeight,
    preSystolic: preBp.systolic,
    preDiastolic: preBp.diastolic,
    postSystolic: postBp.systolic,
    postDiastolic: postBp.diastolic,
    intraObservations,
    preSpo2: sec3?.preSpo2,
    postSpo2: sec6?.postSpo2,
    bfr: sec3?.bfr,
    ufGoal: entry.ufGoal,
    ufAchieved: entry.ufAchieved,
    hasUfAchievedInput: entry.ufAchieved > 0,
    ktv: sec6?.ktv,
    hasComplication,
    complicationSummary,
  });
}
