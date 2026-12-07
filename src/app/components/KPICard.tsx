import { TrendingUp, TrendingDown, type LucideIcon } from "lucide-react";
import { useSession } from "../store/session";

interface Props {
  label: string;
  value: string;
  delta?: string;
  trend?: "up" | "down";
  showTrend?: boolean;
  icon: LucideIcon | "₱";
  accent?: string;
  liveValue?: string;
  exactValue?: boolean;
}

export function KPICard({ label, value, delta, trend = "up", showTrend = true, icon: Icon, accent = "#C8102E", liveValue, exactValue = false }: Props) {
  const { mode } = useSession();
  const TrendIcon = trend === "up" ? TrendingUp : TrendingDown;
  const trendColor = trend === "up" ? "#16A34A" : "#C8102E";
  return (
    <div
      className="bg-white rounded-xl p-5 flex flex-col gap-3 border border-slate-200/60"
      style={{ boxShadow: "0 1px 2px rgba(15,23,42,0.04)" }}
    >
      <div className="flex items-start justify-between">
        <span className="font-dm" style={{ fontSize: 12, fontWeight: 600, color: "#64748B", letterSpacing: 0.4, textTransform: "uppercase" }}>
          {label}
        </span>
        <div
          className="w-9 h-9 rounded-lg flex items-center justify-center"
          style={{ backgroundColor: `${accent}15`, color: accent }}
        >
          {Icon === "₱" ? <span aria-label="Philippine peso" className="font-syne" style={{ fontSize: 22, fontWeight: 800, lineHeight: 1 }}>₱</span> : <Icon size={18} />}
        </div>
      </div>
      <div className="font-syne" title={exactValue ? liveValue : undefined} tabIndex={exactValue && liveValue != null ? 0 : undefined} aria-label={exactValue && liveValue != null ? `${label}: ${liveValue}` : undefined} style={{ fontSize: exactValue ? 'clamp(18px, 2vw, 28px)' : 28, fontWeight: 800, color: "#0F172A", lineHeight: exactValue ? 1.2 : 1, ...(exactValue ? { overflowWrap: 'anywhere', minWidth: 0 } : {}) }}>
        {liveValue ?? (mode === "real" ? "—" : value)}
      </div>
      {delta && (
        <div className="flex items-center gap-1.5 font-dm" style={{ fontSize: 12 }}>
          {mode === "real" ? <span style={{ color: "#64748B", fontWeight: 500 }}>{liveValue == null ? 'Live metric unavailable' : delta}</span> : <>
            {showTrend && <TrendIcon size={14} style={{ color: trendColor }} />}
            <span style={{ color: showTrend ? trendColor : "#64748B", fontWeight: 500 }}>{delta}</span>
            {showTrend && <span style={{ color: "#64748B" }}>vs last week</span>}
          </>}
        </div>
      )}
    </div>
  );
}
