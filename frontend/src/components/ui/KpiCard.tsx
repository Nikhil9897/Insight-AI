import React from 'react';
import { TrendingUp, TrendingDown, Minus } from 'lucide-react';

export interface KpiCardProps {
  title: string;
  value: string | number;
  subtitle?: string;
  icon?: React.ReactNode;
  trend?: {
    value: string;
    isPositive?: boolean;
    isNeutral?: boolean;
  };
  accentColor?: 'blue' | 'emerald' | 'amber' | 'slate';
  badge?: string;
  className?: string;
}

/**
 * Clean, minimal KPI card — Stripe / Linear inspired density.
 */

const ACCENT = {
  blue: {
    iconBg: 'bg-blue-50/80',
    iconColor: 'text-blue-600',
  },
  emerald: {
    iconBg: 'bg-emerald-50/80',
    iconColor: 'text-emerald-600',
  },
  amber: {
    iconBg: 'bg-amber-50/80',
    iconColor: 'text-amber-600',
  },
  slate: {
    iconBg: 'bg-slate-100/80',
    iconColor: 'text-slate-600',
  },
};

export const KpiCard: React.FC<KpiCardProps> = ({
  title,
  value,
  subtitle,
  icon,
  trend,
  accentColor = 'blue',
  badge,
  className = '',
}) => {
  const a = ACCENT[accentColor] ?? ACCENT.blue;

  const TrendIcon =
    trend?.isNeutral ? Minus : trend?.isPositive !== false ? TrendingUp : TrendingDown;
  const trendColor =
    trend?.isNeutral ? 'text-slate-500' :
    trend?.isPositive !== false ? 'text-emerald-600' : 'text-rose-600';

  return (
    <div
      className={`group relative bg-white rounded-2xl border border-slate-200/80 shadow-soft-xs p-5 transition-all duration-200 hover:border-slate-300/90 hover:shadow-soft-sm flex flex-col justify-between ${className}`}
    >
      {/* Header row */}
      <div className="flex items-center justify-between gap-2 mb-3">
        <div className="flex items-center gap-2 min-w-0">
          <p className="text-xs font-medium text-slate-500 truncate">
            {title}
          </p>
          {badge && (
            <span className="shrink-0 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-slate-100 text-slate-600">
              {badge}
            </span>
          )}
        </div>

        {icon && (
          <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${a.iconBg} ${a.iconColor}`}>
            {icon}
          </div>
        )}
      </div>

      {/* Primary Value */}
      <div className="animate-number-pop">
        <span className="text-2xl sm:text-[28px] font-semibold tracking-tight text-slate-950 tabular-nums leading-none">
          {value}
        </span>
      </div>

      {/* Concise Single-Line Footer */}
      {(subtitle || trend) && (
        <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
          {subtitle ? (
            <p className="text-slate-400 truncate">{subtitle}</p>
          ) : <span />}

          {trend && (
            <span className={`inline-flex items-center gap-1 font-medium shrink-0 ${trendColor}`}>
              <TrendIcon className="h-3 w-3 shrink-0" />
              <span>{trend.value}</span>
            </span>
          )}
        </div>
      )}
    </div>
  );
};
