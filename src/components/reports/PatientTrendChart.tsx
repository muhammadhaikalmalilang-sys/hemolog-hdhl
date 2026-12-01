import React, { useMemo, useState } from 'react';
import { formatDateId } from '../../lib/formatters';

export interface PatientTrendPoint {
  id: string;
  date: string;
  shift: string;
  preWeight: number | null;
  postWeight: number | null;
  dryWeight: number | null;
  idwgKg: number | null;
  preSys: number | null;
  preDia: number | null;
  intraMinSys: number | null;
  intraMinDia: number | null;
  postSys: number | null;
  postDia: number | null;
  ufGoal: number | null;
  ufAchieved: number | null;
  ktv: number | null;
  hasComplication: boolean;
}

type ChartMetricTab = 'weight' | 'bp' | 'adequacy';

interface PatientTrendChartProps {
  points: PatientTrendPoint[];
  patientName: string;
  onExpandToMonth?: () => void;
  isSingleDayMode?: boolean;
}

function shortDateTick(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  return `${dateStr.slice(8, 10)}/${dateStr.slice(5, 7)}`;
}

export function PatientTrendChart({
  points,
  patientName,
  onExpandToMonth,
  isSingleDayMode = false,
}: PatientTrendChartProps) {
  const [tab, setTab] = useState<ChartMetricTab>('weight');
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const visiblePoints = useMemo(() => {
    if (points.length <= 18) return points;
    return points.slice(-18);
  }, [points]);

  const selectedIndex =
    activeIdx !== null && activeIdx >= 0 && activeIdx < visiblePoints.length
      ? activeIdx
      : visiblePoints.length - 1;
  const activePoint = visiblePoints[selectedIndex] || null;

  const svgW = 680;
  const svgH = 210;
  const padL = 44;
  const padR = 18;
  const padT = 18;
  const padB = 28;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  const getX = (idx: number, total: number) => {
    if (total <= 1) return padL + plotW / 2;
    return padL + (idx / (total - 1)) * plotW;
  };

  // Compute y bounds per metric
  const chartDomain = useMemo(() => {
    const nums: number[] = [];
    if (tab === 'weight') {
      for (const p of visiblePoints) {
        if (p.preWeight !== null) nums.push(p.preWeight);
        if (p.postWeight !== null) nums.push(p.postWeight);
        if (p.dryWeight !== null) nums.push(p.dryWeight);
      }
      if (nums.length === 0) return { min: 40, max: 80, step: 10 };
      const rawMin = Math.min(...nums);
      const rawMax = Math.max(...nums);
      const pad = Math.max(1.5, (rawMax - rawMin) * 0.25);
      const min = Math.floor((rawMin - pad) * 2) / 2;
      const max = Math.ceil((rawMax + pad) * 2) / 2;
      return { min, max: max > min ? max : min + 5, step: 0 };
    }
    if (tab === 'bp') {
      for (const p of visiblePoints) {
        if (p.preSys !== null) nums.push(p.preSys);
        if (p.intraMinSys !== null) nums.push(p.intraMinSys);
        if (p.postSys !== null) nums.push(p.postSys);
      }
      if (nums.length === 0) return { min: 70, max: 180, step: 20 };
      const rawMin = Math.min(...nums, 85);
      const rawMax = Math.max(...nums, 145);
      const min = Math.max(40, Math.floor((rawMin - 10) / 10) * 10);
      const max = Math.ceil((rawMax + 10) / 10) * 10;
      return { min, max: max > min ? max : min + 40, step: 20 };
    }
    // adequacy: Kt/V primary scale (0 - 2.2) + UFG normalized bars
    for (const p of visiblePoints) {
      if (p.ktv !== null) nums.push(p.ktv);
    }
    const maxKtv = Math.max(1.8, ...(nums.length ? nums : [1.4]));
    return { min: 0, max: Number((Math.ceil(maxKtv * 5) / 5).toFixed(1)), step: 0.4 };
  }, [tab, visiblePoints]);

  const getY = (val: number) => {
    const span = chartDomain.max - chartDomain.min || 1;
    const ratio = (val - chartDomain.min) / span;
    return padT + plotH - ratio * plotH;
  };

  const buildPolyline = (vals: Array<number | null>) => {
    const coords: string[] = [];
    vals.forEach((v, idx) => {
      if (v === null) return;
      coords.push(`${getX(idx, visiblePoints.length).toFixed(1)},${getY(v).toFixed(1)}`);
    });
    return coords.join(' ');
  };

  const yTicks = useMemo(() => {
    const count = 4;
    const ticks: number[] = [];
    const span = chartDomain.max - chartDomain.min;
    for (let i = 0; i <= count; i++) {
      ticks.push(chartDomain.min + (span * i) / count);
    }
    return ticks;
  }, [chartDomain]);

  if (visiblePoints.length === 0) return null;

  return (
    <div className="pt-3 border-t border-slate-100 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          {(
            [
              { id: 'weight', label: 'BB & IDWG (kg)' },
              { id: 'bp', label: 'Tekanan Darah' },
              { id: 'adequacy', label: 'UFG & Kt/V' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                tab === item.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
          {tab === 'weight' && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#0B5A8E]" />
                BB Pre
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-teal-600" />
                BB Post
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-0.5 w-3 border-t border-dashed border-slate-400" />
                BB Kering
              </span>
            </>
          )}
          {tab === 'bp' && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#0B5A8E]" />
                Sistolik Pre
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-rose-600" />
                Intra Terendah
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-teal-600" />
                Sistolik Post
              </span>
            </>
          )}
          {tab === 'adequacy' && (
            <>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-xs bg-sky-200 border border-sky-400" />
                UFG Tercapai
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-[#0B5A8E]" />
                Kt/V (Target ≥ 1,2)
              </span>
            </>
          )}
        </div>
      </div>

      {/* Responsive SVG Chart */}
      <div className="w-full overflow-x-auto">
        <svg
          viewBox={`0 0 ${svgW} ${svgH}`}
          className="w-full min-w-[460px] h-auto select-none"
          role="img"
          aria-label={`Grafik tren klinis ${patientName}`}
        >
          {/* Grid lines */}
          {yTicks.map((tick, i) => {
            const y = getY(tick);
            return (
              <g key={i}>
                <line
                  x1={padL}
                  y1={y}
                  x2={svgW - padR}
                  y2={y}
                  stroke="#e2e8f0"
                  strokeWidth="1"
                />
                <text
                  x={padL - 6}
                  y={y + 3}
                  textAnchor="end"
                  className="fill-slate-400 text-[9.5px] font-mono"
                >
                  {tab === 'adequacy'
                    ? tick.toFixed(1)
                    : tab === 'weight'
                    ? tick.toFixed(1)
                    : Math.round(tick)}
                </text>
              </g>
            );
          })}

          {/* Threshold reference lines */}
          {tab === 'bp' && 90 >= chartDomain.min && 90 <= chartDomain.max && (
            <g>
              <line
                x1={padL}
                y1={getY(90)}
                x2={svgW - padR}
                y2={getY(90)}
                stroke="#f43f5e"
                strokeWidth="1"
                strokeDasharray="4 3"
                opacity="0.7"
              />
              <text
                x={svgW - padR - 2}
                y={getY(90) - 3}
                textAnchor="end"
                className="fill-rose-500 text-[8.5px] font-mono"
              >
                Batas Hipotensi 90
              </text>
            </g>
          )}

          {tab === 'adequacy' && (
            <g>
              <line
                x1={padL}
                y1={getY(1.2)}
                x2={svgW - padR}
                y2={getY(1.2)}
                stroke="#0d9488"
                strokeWidth="1.2"
                strokeDasharray="4 3"
              />
              <text
                x={svgW - padR - 2}
                y={getY(1.2) - 4}
                textAnchor="end"
                className="fill-teal-700 text-[8.5px] font-mono font-semibold"
              >
                Target Kt/V 1.20
              </text>

              {/* UFG background bars scaled against 5000 mL max height */}
              {visiblePoints.map((p, idx) => {
                if (p.ufAchieved === null) return null;
                const x = getX(idx, visiblePoints.length);
                const barW = Math.min(22, Math.max(10, plotW / Math.max(visiblePoints.length * 2.2, 4)));
                const ufHeight = Math.min(1, Math.max(0, p.ufAchieved / 5000)) * plotH;
                const barY = padT + plotH - ufHeight;
                return (
                  <rect
                    key={`uf-${p.id}`}
                    x={x - barW / 2}
                    y={barY}
                    width={barW}
                    height={ufHeight}
                    rx="2"
                    fill={idx === selectedIndex ? '#bae6fd' : '#e0f2fe'}
                    stroke="#7dd3fc"
                    strokeWidth="0.75"
                  />
                );
              })}
            </g>
          )}

          {/* Metric Lines */}
          {tab === 'weight' && (
            <>
              <polyline
                fill="none"
                stroke="#94a3b8"
                strokeWidth="1.3"
                strokeDasharray="4 3"
                points={buildPolyline(visiblePoints.map((p) => p.dryWeight))}
              />
              <polyline
                fill="none"
                stroke="#0B5A8E"
                strokeWidth="2"
                points={buildPolyline(visiblePoints.map((p) => p.preWeight))}
              />
              <polyline
                fill="none"
                stroke="#0d9488"
                strokeWidth="2"
                points={buildPolyline(visiblePoints.map((p) => p.postWeight))}
              />
            </>
          )}

          {tab === 'bp' && (
            <>
              <polyline
                fill="none"
                stroke="#0B5A8E"
                strokeWidth="2"
                points={buildPolyline(visiblePoints.map((p) => p.preSys))}
              />
              <polyline
                fill="none"
                stroke="#e11d48"
                strokeWidth="2"
                points={buildPolyline(visiblePoints.map((p) => p.intraMinSys))}
              />
              <polyline
                fill="none"
                stroke="#0d9488"
                strokeWidth="1.8"
                strokeDasharray="3 2"
                points={buildPolyline(visiblePoints.map((p) => p.postSys))}
              />
            </>
          )}

          {tab === 'adequacy' && (
            <polyline
              fill="none"
              stroke="#0B5A8E"
              strokeWidth="2.2"
              points={buildPolyline(visiblePoints.map((p) => p.ktv))}
            />
          )}

          {/* Data Points & Interactive Hit Areas */}
          {visiblePoints.map((p, idx) => {
            const x = getX(idx, visiblePoints.length);
            const isSel = idx === selectedIndex;

            const showTick =
              visiblePoints.length <= 10 ||
              idx === 0 ||
              idx === visiblePoints.length - 1 ||
              idx % Math.ceil(visiblePoints.length / 8) === 0;

            return (
              <g
                key={p.id}
                className="cursor-pointer"
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => setActiveIdx(idx)}
              >
                {isSel && (
                  <line
                    x1={x}
                    y1={padT}
                    x2={x}
                    y2={padT + plotH}
                    stroke="#0B5A8E"
                    strokeWidth="1"
                    strokeDasharray="2 2"
                    opacity="0.45"
                  />
                )}

                {tab === 'weight' && (
                  <>
                    {p.preWeight !== null && (
                      <circle
                        cx={x}
                        cy={getY(p.preWeight)}
                        r={isSel ? 4.5 : 3}
                        fill={p.hasComplication ? '#e11d48' : '#0B5A8E'}
                        stroke="#ffffff"
                        strokeWidth="1.2"
                      />
                    )}
                    {p.postWeight !== null && (
                      <circle
                        cx={x}
                        cy={getY(p.postWeight)}
                        r={isSel ? 4 : 2.8}
                        fill="#0d9488"
                        stroke="#ffffff"
                        strokeWidth="1.2"
                      />
                    )}
                  </>
                )}

                {tab === 'bp' && (
                  <>
                    {p.preSys !== null && (
                      <circle
                        cx={x}
                        cy={getY(p.preSys)}
                        r={isSel ? 4 : 2.8}
                        fill="#0B5A8E"
                        stroke="#ffffff"
                        strokeWidth="1.2"
                      />
                    )}
                    {p.intraMinSys !== null && (
                      <circle
                        cx={x}
                        cy={getY(p.intraMinSys)}
                        r={isSel ? 4.5 : 3}
                        fill="#e11d48"
                        stroke="#ffffff"
                        strokeWidth="1.2"
                      />
                    )}
                    {p.postSys !== null && (
                      <circle
                        cx={x}
                        cy={getY(p.postSys)}
                        r={isSel ? 4 : 2.8}
                        fill="#0d9488"
                        stroke="#ffffff"
                        strokeWidth="1.2"
                      />
                    )}
                  </>
                )}

                {tab === 'adequacy' && p.ktv !== null && (
                  <circle
                    cx={x}
                    cy={getY(p.ktv)}
                    r={isSel ? 4.5 : 3}
                    fill={p.ktv < 1.2 ? '#d97706' : '#0B5A8E'}
                    stroke="#ffffff"
                    strokeWidth="1.2"
                  />
                )}

                {showTick && (
                  <text
                    x={x}
                    y={svgH - 8}
                    textAnchor="middle"
                    className={`text-[9px] font-mono ${
                      isSel ? 'fill-[#0B5A8E] font-bold' : 'fill-slate-400'
                    }`}
                  >
                    {shortDateTick(p.date)}
                  </text>
                )}

                {/* Invisible wide touch target */}
                <rect
                  x={x - 14}
                  y={padT}
                  width={28}
                  height={plotH + padB}
                  fill="transparent"
                />
              </g>
            );
          })}
        </svg>
      </div>

      {/* Active Session Strip */}
      {activePoint && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-slate-100 pt-2 text-[11px] text-slate-600">
          <span className="font-semibold text-slate-800">
            Sesi {formatDateId(activePoint.date)} · Shift {activePoint.shift}
            {activePoint.hasComplication && (
              <span className="ml-2 font-semibold text-rose-600">· Ada Komplikasi</span>
            )}
          </span>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono tabular-nums">
            <span>
              BB:{' '}
              <strong className="text-slate-900">
                {activePoint.preWeight ?? '-'} → {activePoint.postWeight ?? '-'}
              </strong>{' '}
              kg
              {activePoint.idwgKg !== null &&
                ` (IDWG ${activePoint.idwgKg >= 0 ? '+' : ''}${activePoint.idwgKg.toFixed(1)} kg)`}
            </span>
            <span>
              TD:{' '}
              <strong className="text-slate-900">
                {activePoint.preSys ?? '-'}/{activePoint.preDia ?? '-'}
              </strong>
              {activePoint.intraMinSys !== null &&
                ` → Intra ${activePoint.intraMinSys}/${activePoint.intraMinDia ?? '-'}`}
              {` → ${activePoint.postSys ?? '-'}/${activePoint.postDia ?? '-'}`}
            </span>
            <span>
              UF:{' '}
              <strong className="text-slate-900">
                {activePoint.ufAchieved ?? '-'}/{activePoint.ufGoal ?? '-'}
              </strong>{' '}
              mL · Kt/V:{' '}
              <strong
                className={
                  activePoint.ktv !== null && activePoint.ktv < 1.2
                    ? 'text-amber-700'
                    : 'text-slate-900'
                }
              >
                {activePoint.ktv !== null ? activePoint.ktv.toFixed(2) : '-'}
              </strong>
            </span>
          </div>
        </div>
      )}

      {isSingleDayMode && visiblePoints.length <= 1 && onExpandToMonth && (
        <p className="text-[11px] text-slate-500">
          Saat ini hanya menampilkan 1 tanggal.{' '}
          <button
            type="button"
            onClick={onExpandToMonth}
            className="font-semibold text-[#0B5A8E] hover:underline"
          >
            Tampilkan seluruh sesi bulan ini
          </button>{' '}
          untuk melihat kurva tren lintas sesi.
        </p>
      )}
    </div>
  );
}
