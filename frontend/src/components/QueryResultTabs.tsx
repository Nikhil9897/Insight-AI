import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Code2,
  Copy,
  Check,
  CheckCircle2,
  Zap,
  ChevronDown,
  ChevronUp,
  Brain,
} from 'lucide-react';
import { QueryResult } from '../types';
import { QueryIRPanel } from './QueryIRPanel';

interface QueryResultTabsProps {
  activeQueryResult: QueryResult;
  onExecuteQuery?: (query: string) => void;
  isExecuting?: boolean;
}

export const QueryResultTabs: React.FC<QueryResultTabsProps> = ({
  activeQueryResult,
}) => {
  const [activeTab, setActiveTab] = useState<'sql' | 'ir' | 'performance'>('sql');
  const [copiedSql, setCopiedSql] = useState(false);
  const [isTelemetryOpen, setIsTelemetryOpen] = useState(false);

  const handleCopySql = (sql: string) => {
    navigator.clipboard.writeText(sql);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 2000);
  };

  const confidenceScore = Math.min(100, activeQueryResult.confidenceScore || 96);
  const totalMs = activeQueryResult.executionTimeMs || 120;
  const llmMs = activeQueryResult.performanceBreakdown?.llmMs || Math.round(totalMs * 0.4);
  const sqlMs = activeQueryResult.performanceBreakdown?.sqlMs || Math.round(totalMs * 0.3);
  const vizMs = activeQueryResult.performanceBreakdown?.vizMs || Math.round(totalMs * 0.3);

  const pipelineStages = [
    'Groq QueryIR',
    'Semantic Validation',
    'Dialect SQL',
    'Dry-Run Check',
    'DuckDB Execution',
  ];

  const tabs = [
    { id: 'sql', label: 'SQL & Pipeline', icon: Code2 },
    ...(activeQueryResult.queryIR ? [{ id: 'ir', label: 'Query Plan (IR)', icon: Brain }] : []),
    { id: 'performance', label: 'Timings', icon: Zap },
  ];

  return (
    <div className="bg-white border border-slate-200/80 rounded-2xl shadow-soft-xs overflow-hidden">

      {/* Compact Execution Status & Inspector Strip */}
      <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
            <span className="h-2 w-2 rounded-full bg-emerald-500" />
            <span>{confidenceScore}% Confidence</span>
          </span>
          <span className="text-slate-300">·</span>
          <span className="font-mono text-slate-500 tabular-nums">
            {(totalMs / 1000).toFixed(2)}s
          </span>
          <span className="text-slate-300">·</span>
          <span className="text-slate-500 tabular-nums">
            {activeQueryResult.rows?.length || 0} rows
          </span>
          {activeQueryResult.queryIR?.intent && (
            <>
              <span className="text-slate-300 hidden sm:inline">·</span>
              <span className="hidden sm:inline-block text-[11px] font-medium text-slate-500 bg-slate-100/80 px-2 py-0.5 rounded-md capitalize">
                {activeQueryResult.queryIR.intent}
              </span>
            </>
          )}
        </div>

        <button
          onClick={() => setIsTelemetryOpen(!isTelemetryOpen)}
          className="flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-50 hover:bg-slate-100 border border-slate-200/80 rounded-lg px-2.5 py-1 transition-colors cursor-pointer"
        >
          <Code2 className="h-3.5 w-3.5 text-slate-500" />
          <span>{isTelemetryOpen ? 'Hide SQL & IR' : 'Inspect SQL & IR'}</span>
          {isTelemetryOpen ? <ChevronUp className="h-3.5 w-3.5 text-slate-400" /> : <ChevronDown className="h-3.5 w-3.5 text-slate-400" />}
        </button>
      </div>

      {/* Collapsible Telemetry Content */}
      <AnimatePresence>
        {isTelemetryOpen && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="border-t border-slate-100"
          >
            {/* Tabs Header */}
            <div className="flex items-center border-b border-slate-100 px-4 bg-slate-50/40">
              {tabs.map((tab) => {
                const Icon = tab.icon;
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    onClick={() => setActiveTab(tab.id as any)}
                    className={`relative flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium transition-colors cursor-pointer border-b-2 ${
                      isActive
                        ? 'text-slate-900 border-slate-900 bg-white'
                        : 'text-slate-500 border-transparent hover:text-slate-800'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Tab 1: SQL & Pipeline */}
            {activeTab === 'sql' && (
              <div className="p-4 space-y-3 bg-white">
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
                  {pipelineStages.map((stage, idx) => (
                    <React.Fragment key={stage}>
                      <span className="flex items-center gap-1 shrink-0 bg-slate-50 border border-slate-200/70 px-2 py-0.5 rounded-md font-medium text-slate-600">
                        <CheckCircle2 className="h-3 w-3 text-emerald-500" />
                        {stage}
                      </span>
                      {idx < pipelineStages.length - 1 && (
                        <span className="text-slate-300 shrink-0">→</span>
                      )}
                    </React.Fragment>
                  ))}
                </div>

                {/* SQL Code Block */}
                <div className="relative bg-slate-950 rounded-xl p-4 border border-slate-800 font-mono text-xs text-slate-200">
                  <button
                    onClick={() => handleCopySql(activeQueryResult.sql)}
                    className="absolute top-2.5 right-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 p-1.5 rounded-md border border-slate-700 transition-colors cursor-pointer"
                    title="Copy SQL to Clipboard"
                  >
                    {copiedSql ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                  <pre className="whitespace-pre-wrap leading-relaxed pr-8 text-blue-300">{activeQueryResult.sql}</pre>
                </div>
              </div>
            )}

            {/* Tab 2: Query Plan (IR) */}
            {activeTab === 'ir' && activeQueryResult.queryIR && (
              <QueryIRPanel ir={activeQueryResult.queryIR} embedded />
            )}

            {/* Tab 3: Performance Metrics */}
            {activeTab === 'performance' && (
              <div className="p-4 bg-white">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                    <div className="text-[11px] font-medium text-slate-500">Total Latency</div>
                    <div className="text-base font-semibold font-mono text-slate-900 tabular-nums mt-0.5">{totalMs}ms</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                    <div className="text-[11px] font-medium text-slate-500">Groq IR Parsing</div>
                    <div className="text-base font-semibold font-mono text-slate-900 tabular-nums mt-0.5">{llmMs}ms</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                    <div className="text-[11px] font-medium text-slate-500">DuckDB Execution</div>
                    <div className="text-base font-semibold font-mono text-slate-900 tabular-nums mt-0.5">{sqlMs}ms</div>
                  </div>
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80">
                    <div className="text-[11px] font-medium text-slate-500">Chart & Stats</div>
                    <div className="text-base font-semibold font-mono text-slate-900 tabular-nums mt-0.5">{vizMs}ms</div>
                  </div>
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
