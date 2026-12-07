import React from 'react';
import { Badge } from './Badge';

export interface InsightCardProps {
  title: string;
  subtitle?: string;
  badgeText?: string;
  accent?: string;
  category?: string;
  metricValue?: string | number;
  contributionPct?: string | number;
  runnerUpDiff?: string | number;
  icon?: React.ReactNode;
  duckdbVerified?: boolean;
  className?: string;
  children?: React.ReactNode;
}

export const InsightCard: React.FC<InsightCardProps> = ({
  title,
  subtitle,
  badgeText,
  category,
  metricValue,
  contributionPct,
  runnerUpDiff,
  icon,
  duckdbVerified = false,
  className = '',
  children,
}) => {
  return (
    <div
      className={`rounded-xl border border-slate-200/80 bg-slate-50/50 hover:bg-white hover:border-slate-300/80 transition-colors p-4 flex flex-col justify-between ${className}`}
    >
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          {icon && <div className="shrink-0 opacity-80">{icon}</div>}
          <span className="text-xs font-medium text-slate-500 truncate">{title}</span>
        </div>

        {badgeText ? (
          <Badge variant="slate" size="sm">
            {badgeText}
          </Badge>
        ) : duckdbVerified ? (
          <Badge variant="emerald" size="sm">
            Verified
          </Badge>
        ) : null}
      </div>

      {children ? (
        <div className="space-y-1">
          {children}
          {subtitle && (
            <span className="text-[11px] text-slate-400 block truncate">{subtitle}</span>
          )}
        </div>
      ) : (
        <div className="space-y-1">
          {category && (
            <div className="text-sm font-semibold text-slate-800 truncate">{category}</div>
          )}

          {metricValue !== undefined && (
            <div className="text-xl font-semibold text-slate-950 tabular-nums">{metricValue}</div>
          )}

          {subtitle && (
            <span className="text-[11px] text-slate-400 block truncate">{subtitle}</span>
          )}

          {(contributionPct !== undefined || runnerUpDiff !== undefined) && (
            <div className="flex items-center gap-3 text-xs pt-1">
              {contributionPct !== undefined && (
                <span className="text-slate-500">
                  <strong className="text-slate-800 font-semibold">{contributionPct}%</strong> share
                </span>
              )}

              {runnerUpDiff !== undefined && (
                <span className="font-medium text-emerald-600">
                  +{typeof runnerUpDiff === 'number' ? `${runnerUpDiff}%` : runnerUpDiff} lead
                </span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
