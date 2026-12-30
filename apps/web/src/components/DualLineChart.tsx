"use client";

export interface ChartDatum {
  date: string;
  primary: number;
  secondary?: number;
}

export function DualLineChart({
  data,
  primaryLabel = "Strategy",
  secondaryLabel = "Benchmark",
  height = 220,
}: {
  data: ChartDatum[];
  primaryLabel?: string;
  secondaryLabel?: string;
  height?: number;
}) {
  if (data.length < 2) {
    return (
      <div className="flex h-48 items-center justify-center rounded-lg border border-border bg-surfaceAlt text-sm text-gray-400">
        Not enough data points to render chart.
      </div>
    );
  }

  const width = 760;
  const padX = 48;
  const padY = 20;

  const allVals = data.flatMap((d) =>
    d.secondary !== undefined ? [d.primary, d.secondary] : [d.primary]
  );
  const minVal = Math.min(...allVals);
  const maxVal = Math.max(...allVals);
  const range = Math.max(1e-6, maxVal - minVal);

  const toX = (i: number) => padX + (i / (data.length - 1)) * (width - padX * 1.5);
  const toY = (v: number) => height - padY - ((v - minVal) / range) * (height - padY * 2);

  const primaryPath = data
    .map((d, i) => `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(d.primary).toFixed(1)}`)
    .join(" ");

  const hasSecondary = data.some((d) => d.secondary !== undefined);
  const secondaryPath = hasSecondary
    ? data
        .map(
          (d, i) =>
            `${i === 0 ? "M" : "L"} ${toX(i).toFixed(1)} ${toY(d.secondary ?? d.primary).toFixed(1)}`
        )
        .join(" ")
    : "";

  return (
    <div className="w-full">
      <div className="mb-2 flex items-center gap-4 text-xs text-gray-400">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-4 rounded bg-emerald-400" />
          {primaryLabel}
        </span>
        {hasSecondary && (
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-4 rounded bg-slate-400" />
            {secondaryLabel}
          </span>
        )}
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full overflow-visible">
        <line x1={padX} y1={padY} x2={width - padX * 0.5} y2={padY} stroke="#232a3a" strokeDasharray="3 3" />
        <line x1={padX} y1={height / 2} x2={width - padX * 0.5} y2={height / 2} stroke="#232a3a" strokeDasharray="3 3" />
        <line x1={padX} y1={height - padY} x2={width - padX * 0.5} y2={height - padY} stroke="#232a3a" />

        <text x={4} y={padY + 4} fill="#9ca3af" fontSize="10">${maxVal.toFixed(0)}</text>
        <text x={4} y={height / 2 + 4} fill="#9ca3af" fontSize="10">${((maxVal + minVal) / 2).toFixed(0)}</text>
        <text x={4} y={height - padY + 4} fill="#9ca3af" fontSize="10">${minVal.toFixed(0)}</text>

        {hasSecondary && (
          <path d={secondaryPath} fill="none" stroke="#64748b" strokeWidth="1.75" strokeDasharray="4 4" />
        )}
        <path d={primaryPath} fill="none" stroke="#10b981" strokeWidth="2.25" />

        <text x={padX} y={height - 2} fill="#6b7280" fontSize="10">{data[0]?.date}</text>
        <text x={width - padX * 1.9} y={height - 2} fill="#6b7280" fontSize="10">{data[data.length - 1]?.date}</text>
      </svg>
    </div>
  );
}
