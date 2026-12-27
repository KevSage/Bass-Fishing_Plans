// src/components/waypoints/ProfileChart.tsx
//
// Bottom depth along the cast (boat -> target) as an SVG: depth band shaded,
// your cast range marked, target dot at the end. Gaps = dry / off the chart.

import type { ProfilePoint } from "@/lib/depth-profile";

export default function ProfileChart({ pts, band, rangeYd }: { pts: ProfilePoint[]; band: { minFt: number; maxFt: number } | null; rangeYd: number }) {
  const W = 320, H = 170, L = 34, R = 10, T = 8, B = 22;
  const totalYd = Math.max(1, pts[pts.length - 1].yd);
  const depths = pts.map((q) => q.depthFt).filter((d): d is number => d != null);
  const maxD = Math.max(5, ...depths, band ? band.maxFt + 2 : 0);
  const top = 0, bottom = Math.ceil(maxD / 5) * 5;
  const x = (yd: number) => L + (yd / totalYd) * (W - L - R);
  const y = (ft: number) => T + ((ft - top) / (bottom - top)) * (H - T - B);

  // Bottom line, split at gaps (dry / off chart).
  const segs: string[] = [];
  let cur = "";
  for (const q of pts) {
    if (q.depthFt == null) {
      if (cur) segs.push(cur);
      cur = "";
      continue;
    }
    cur += `${cur ? "L" : "M"}${x(q.yd).toFixed(1)},${y(q.depthFt).toFixed(1)}`;
  }
  if (cur) segs.push(cur);
  const area = segs.map((d) => {
    const nums = d.match(/[\d.]+,[\d.]+/g) || [];
    const first = nums[0]?.split(",")[0], last = nums[nums.length - 1]?.split(",")[0];
    return `${d}L${last},${H - B}L${first},${H - B}Z`;
  });
  const last = pts[pts.length - 1];
  const ticks = [];
  for (let f = 0; f <= bottom; f += bottom > 20 ? 10 : 5) ticks.push(f);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: "100%", height: "auto", marginTop: 8 }} role="img" aria-label="Bottom depth from the boat to the target">
      {band && (
        <g>
          <rect x={L} y={y(band.minFt)} width={W - L - R} height={y(band.maxFt) - y(band.minFt)} fill="rgba(62,207,168,0.18)" />
          <text x={L + 6} y={y(band.minFt) + 12} fill="#3ecfa8" fontSize="10.5" fontWeight="700">{band.minFt}–{band.maxFt} ft</text>
        </g>
      )}
      {ticks.map((f) => (
        <g key={f}>
          <line x1={L} x2={W - R} y1={y(f)} y2={y(f)} stroke="rgba(255,255,255,0.07)" />
          <text x={L - 5} y={y(f) + 3.5} textAnchor="end" fill="rgba(255,255,255,0.55)" fontSize="10">{f} ft</text>
        </g>
      ))}
      {area.map((d, i) => <path key={`a${i}`} d={d} fill="rgba(79,179,255,0.16)" />)}
      {segs.map((d, i) => <path key={`l${i}`} d={d} fill="none" stroke="#7cc4ff" strokeWidth="2" strokeLinejoin="round" />)}
      {rangeYd < totalYd && (
        <g>
          <line x1={x(rangeYd)} x2={x(rangeYd)} y1={T} y2={H - B} stroke="rgba(255,255,255,0.5)" strokeDasharray="3 3" />
          <text x={x(rangeYd)} y={T + 9} textAnchor="middle" fill="rgba(255,255,255,0.7)" fontSize="9.5">your cast</text>
        </g>
      )}
      {last.depthFt != null && <circle cx={x(last.yd)} cy={y(last.depthFt)} r="5" fill="#3ecfa8" stroke="#0b0f16" strokeWidth="2" />}
      <text x={L} y={H - 6} fill="rgba(255,255,255,0.55)" fontSize="10">boat</text>
      <text x={W - R} y={H - 6} textAnchor="end" fill="rgba(255,255,255,0.55)" fontSize="10">{Math.round(totalYd)} yd</text>
    </svg>
  );
}
