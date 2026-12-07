import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Sparkles, AlertTriangle, ArrowRight,
  BookOpen, Search, MessageSquare, Clock, Lightbulb, X,
} from 'lucide-react';
import { Dataset, QueryResult, ChatResult } from '../types';
import { Button } from './ui/Button';

interface NLQueryConsoleProps {
  dataset: Dataset;
  onExecuteQuery: (query: string) => void;
  isExecuting: boolean;
  activeQueryResult: QueryResult | null;
  activeChatResult?: ChatResult | null;
  error: string | null;
}

const QUERY_TYPE_META: Record<string, { label: string; icon: React.ReactNode }> = {
  schema: { label: 'Schema', icon: <BookOpen className="h-3 w-3" /> },
  exploratory: { label: 'Exploratory', icon: <Search className="h-3 w-3" /> },
  conversational: { label: 'Q&A', icon: <MessageSquare className="h-3 w-3" /> },
};

export const NLQueryConsole: React.FC<NLQueryConsoleProps> = ({
  dataset,
  onExecuteQuery,
  isExecuting,
  activeChatResult,
  error,
}) => {
  const [promptInput, setPromptInput] = useState('');

  const colNames = dataset.summary?.columns?.map((c) => c.name) || [];
  const numCols = dataset.summary?.columns?.filter((c) => c.type === 'number').map((c) => c.name) || [];
  const strCols = dataset.summary?.columns?.filter((c) => c.type === 'string' || c.distinctCount <= 10).map((c) => c.name) || [];
  const mainNum = numCols[0] || colNames[0] || 'metric';
  const mainCat = strCols[0] || colNames[0] || 'group';

  const getSmarterSuggestions = (): string[] => {
    // Extract actual columns present in active dataset
    const availableCols = dataset.summary?.columns?.map((c) => c.name) ||
      (dataset.data && dataset.data[0] ? Object.keys(dataset.data[0]) : []);

    if (!availableCols || availableCols.length === 0) {
      return ['Summarize this dataset', 'What columns are available?', 'Are there any missing values?'];
    }

    const isIdCol = (name: string) => {
      const n = name.toLowerCase();
      return (n.endsWith('id') && n !== 'customerid') || n === 'id' || n.includes('uuid') || n.includes('code');
    };

    const numCols = dataset.summary?.columns
      ?.filter((c) => c.type === 'number' && !isIdCol(c.name))
      .map((c) => c.name) ||
      availableCols.filter((c) => typeof dataset.data?.[0]?.[c] === 'number' && !isIdCol(c));

    const catCols = dataset.summary?.columns
      ?.filter((c) => (c.type === 'string' || c.distinctCount <= 15) && !isIdCol(c.name))
      .map((c) => c.name) ||
      availableCols.filter((c) => typeof dataset.data?.[0]?.[c] === 'string' && !isIdCol(c));

    const dateCols = dataset.summary?.columns
      ?.filter((c) => c.type === 'datetime' || ['date', 'time', 'year', 'month', 'created', 'dt'].some((dk) => c.name.toLowerCase().includes(dk)))
      .map((c) => c.name) ||
      availableCols.filter((c) => ['date', 'time', 'year', 'month', 'created', 'dt'].some((dk) => c.toLowerCase().includes(dk)));

    const findCol = (terms: string[]) => availableCols.find((c) => terms.some((t) => c.toLowerCase().includes(t)));

    const suggestions: string[] = [];

    // 1. Time-Series Trend (ONLY IF a Date column and Numeric column exist in dataset)
    if (dateCols.length > 0 && numCols.length > 0) {
      const primaryMetric = numCols[0].replace(/_/g, ' ');
      suggestions.push(`Monthly ${primaryMetric} trend`);
    }

    // 2. Metric by Categorical Dimension Breakdown
    const mainCat = catCols.find((c) => !c.toLowerCase().includes('name')) || catCols[0];
    const mainNum = numCols[0];

    if (mainCat && mainNum) {
      suggestions.push(`${mainNum.replace(/_/g, ' ')} by ${mainCat.replace(/_/g, ' ')}`);
    }

    // 3. Region / Geography (ONLY IF Region/State/City column exists in dataset)
    const regionCol = findCol(['region', 'state', 'territory', 'zone', 'country', 'city']);
    if (regionCol && mainNum && regionCol !== mainCat) {
      suggestions.push(`${mainNum.replace(/_/g, ' ')} by ${regionCol.replace(/_/g, ' ')}`);
    }

    // 4. Customer / Entity Ranking (ONLY IF Customer/Client column exists in dataset)
    const customerCol = findCol(['customer', 'client', 'buyer']);
    if (customerCol && mainNum) {
      suggestions.push(`Top ${customerCol.replace(/_/g, ' ')}s by ${mainNum.replace(/_/g, ' ')}`);
    } else if (catCols[1] && mainNum) {
      suggestions.push(`Top 10 ${catCols[1].replace(/_/g, ' ')} by ${mainNum.replace(/_/g, ' ')}`);
    }

    // 5. Average Secondary Metric (ONLY IF a secondary numeric column and category column exist)
    const secNum = numCols.find((c) => c !== mainNum);
    const segmentCol = findCol(['segment', 'category', 'department', 'type', 'group']);
    if (secNum && segmentCol) {
      suggestions.push(`Average ${secNum.replace(/_/g, ' ')} by ${segmentCol.replace(/_/g, ' ')}`);
    } else if (secNum && mainCat) {
      suggestions.push(`Average ${secNum.replace(/_/g, ' ')} by ${mainCat.replace(/_/g, ' ')}`);
    }

    // Fallback if dataset has minimal columns
    if (suggestions.length === 0 && mainCat) {
      suggestions.push(`Record count by ${mainCat.replace(/_/g, ' ')}`);
    }

    // Deduplicate & return strictly grounded suggestions
    return Array.from(new Set(suggestions));
  };

  // Combined suggestions — balanced mix of dataset-grounded SQL prompts and quick Q&A
  const allSuggestions = [
    ...getSmarterSuggestions().slice(0, 3),
    'Summarize this dataset',
    'What columns are available?',
  ].slice(0, 5);


  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptInput.trim() || isExecuting) return;
    onExecuteQuery(promptInput.trim());
  };

  const typeMeta = activeChatResult
    ? QUERY_TYPE_META[activeChatResult.queryType] ?? QUERY_TYPE_META.conversational
    : null;

  return (
    <div className="space-y-4">

      {/* ── Query Input ─────────────────────────────────── */}
      <div className="bg-white border border-slate-200/80 rounded-2xl p-5 sm:p-6 shadow-soft-xs">
        {/* Heading */}
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Sparkles className="h-3.5 w-3.5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 leading-tight">Query Console</h2>
              <p className="text-xs text-slate-400">
                Ask about <span className="text-slate-600 font-medium">{dataset.name}</span> in plain English
              </p>
            </div>
          </div>

          <span className="text-[11px] font-medium text-slate-400 bg-slate-50 border border-slate-200/70 px-2.5 py-1 rounded-full">
            Groq QueryIR · DuckDB
          </span>
        </div>

        {/* Input bar */}
        <form onSubmit={handleSubmit} className="relative mb-3.5">
          <Search className="h-4 w-4 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={promptInput}
            onChange={(e) => setPromptInput(e.target.value)}
            placeholder={`Ask a question or request a chart for ${dataset.name}...`}
            className="w-full bg-slate-50/70 focus:bg-white text-slate-900 text-sm pl-10 pr-36 py-3.5 rounded-xl border border-slate-200 focus:outline-none focus:border-slate-400 focus:ring-4 focus:ring-slate-900/5 placeholder:text-slate-400 transition-all"
          />
          <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1.5">
            {promptInput && !isExecuting && (
              <button
                type="button"
                onClick={() => setPromptInput('')}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-md transition-colors cursor-pointer"
                title="Clear query"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={isExecuting || !promptInput.trim()}
              isLoading={isExecuting}
              rightIcon={!isExecuting ? <ArrowRight className="h-3.5 w-3.5" /> : undefined}
            >
              {isExecuting ? 'Running' : 'Run'}
            </Button>
          </div>

          {/* Progress bar */}
          {isExecuting && (
            <motion.div
              initial={{ scaleX: 0 }}
              animate={{ scaleX: 1 }}
              transition={{ duration: 1.6, repeat: Infinity, ease: 'linear' }}
              className="absolute bottom-0 left-3 right-3 h-0.5 bg-gradient-to-r from-blue-500 via-indigo-400 to-blue-500 rounded-full origin-left"
            />
          )}
        </form>

        {/* Suggestion chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-slate-400 mr-1">Try:</span>
          {allSuggestions.map((q, idx) => (
            <motion.button
              key={idx}
              whileTap={{ scale: 0.98 }}
              onClick={() => { setPromptInput(q); onExecuteQuery(q); }}
              disabled={isExecuting}
              className="text-xs bg-white hover:bg-slate-50 text-slate-600 hover:text-slate-900 px-2.5 py-1 rounded-lg border border-slate-200/80 hover:border-slate-300 transition-colors disabled:opacity-50 cursor-pointer"
            >
              {q}
            </motion.button>
          ))}
        </div>
      </div>

      {/* ── AI Chat Answer Bubble ────────────────────────── */}
      <AnimatePresence>
        {activeChatResult && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
            className="bg-white border border-slate-200/80 rounded-2xl overflow-hidden shadow-soft-xs"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-6 h-6 rounded-md bg-blue-50 flex items-center justify-center shrink-0">
                  <Lightbulb className="h-3.5 w-3.5 text-blue-600" />
                </div>
                <p className="text-xs font-medium text-slate-500 truncate">{activeChatResult.query}</p>
              </div>
              <div className="flex items-center gap-2.5 shrink-0">
                {typeMeta && (
                  <span className="text-[11px] text-slate-500 bg-slate-50 border border-slate-200/70 px-2 py-0.5 rounded-md flex items-center gap-1">
                    {typeMeta.icon}
                    {typeMeta.label}
                  </span>
                )}
                <span className="flex items-center gap-1 text-[11px] text-slate-400 font-mono tabular-nums">
                  <Clock className="h-3 w-3" />
                  {activeChatResult.executionTimeMs}ms
                </span>
              </div>
            </div>

            {/* Answer */}
            <div className="px-5 py-4">
              <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">
                {activeChatResult.answer}
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* ── Error ───────────────────────────────────────── */}
      {error && (
        <div className="px-4 py-3.5 rounded-xl bg-rose-50/70 border border-rose-200/80 text-xs flex items-start gap-3">
          <AlertTriangle className="h-4 w-4 text-rose-500 shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-rose-800 mb-0.5">Unable to complete query</p>
            <p className="text-rose-600 leading-relaxed">{error}</p>
          </div>
        </div>
      )}
    </div>
  );
};
