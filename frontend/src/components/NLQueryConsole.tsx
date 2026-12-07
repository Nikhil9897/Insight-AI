import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  Sparkles, AlertTriangle, ArrowRight,
  BookOpen, Search, MessageSquare, Clock, Lightbulb, X, Loader2,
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

const SUGGESTIONS_CACHE = new Map<
  string,
  { understanding: string; suggestions: string[] }
>();

export const NLQueryConsole: React.FC<NLQueryConsoleProps> = ({
  dataset,
  onExecuteQuery,
  isExecuting,
  activeChatResult,
  error,
}) => {
  const [promptInput, setPromptInput] = useState('');
  const [verifiedSuggestions, setVerifiedSuggestions] = useState<string[] | null>(null);
  const [datasetUnderstanding, setDatasetUnderstanding] = useState<string>('');
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);

  const colSig = dataset.summary?.columns?.map((c) => `${c.name}:${c.type}`).join('|') || '';
  const cacheKey = `${dataset.id}_${dataset.summary?.rowCount || 0}_${dataset.summary?.columnCount || 0}_${dataset.summary?.missingCellsCount || 0}_${colSig}`;

  useEffect(() => {
    let cancelled = false;
    const cached = SUGGESTIONS_CACHE.get(cacheKey);
    if (cached) {
      setVerifiedSuggestions(cached.suggestions);
      setDatasetUnderstanding(cached.understanding);
      setIsLoadingSuggestions(false);
      return;
    }

    if (!dataset?.data || dataset.data.length === 0) {
      setVerifiedSuggestions(null);
      setDatasetUnderstanding('');
      return;
    }

    setVerifiedSuggestions(null);
    setDatasetUnderstanding('');
    setIsLoadingSuggestions(true);

    fetch('/api/intelligence/suggestions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userQuery: '__suggestions__',
        datasetRows: dataset.data.slice(0, 1500),
        columnsProfile: dataset.summary?.columns || [],
        datasetName: dataset.name,
        datasetSummary: dataset.summary,
      }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const prompts: string[] = Array.isArray(data.suggestions)
          ? data.suggestions
              .map((s: any) => (typeof s === 'string' ? s : s?.prompt))
              .filter(Boolean)
              .slice(0, 5)
          : [];
        const understanding = typeof data.datasetUnderstanding === 'string' ? data.datasetUnderstanding : '';
        if (prompts.length > 0) {
          SUGGESTIONS_CACHE.set(cacheKey, { understanding, suggestions: prompts });
          setVerifiedSuggestions(prompts);
          setDatasetUnderstanding(understanding);
        }
      })
      .catch(() => {
        // Fallback silently to clean local heuristic
      })
      .finally(() => {
        if (!cancelled) setIsLoadingSuggestions(false);
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, dataset]);

  const getFallbackSuggestions = (): string[] => {
    const rowCount = dataset.summary?.rowCount || dataset.data?.length || 0;
    const colsProfile = dataset.summary?.columns || [];
    const availableCols = colsProfile.map((c) => c.name);

    if (availableCols.length === 0) {
      return ['Summarize this dataset', 'What columns are available?', 'Are there any missing values?'];
    }

    const isIdCol = (name: string) => {
      const n = name.toLowerCase().replace(/[^a-z0-9]/g, '');
      const prof = colsProfile.find((c) => c.name === name);
      const isUniqueId = rowCount > 15 && prof && prof.distinctCount >= rowCount * 0.75;
      return n.endsWith('id') || n === 'id' || n.includes('uuid') || n.includes('code') || Boolean(isUniqueId);
    };

    const rawNumCols = colsProfile
      .filter((c) => c.type === 'number' && !isIdCol(c.name))
      .map((c) => c.name);
    const priorityMetricRe = /(sales|revenue|amount|profit|income|fare|price|turnover|total)/i;
    const numCols = [
      ...rawNumCols.filter((c) => priorityMetricRe.test(c)),
      ...rawNumCols.filter((c) => !priorityMetricRe.test(c)),
    ];

    const catCols = colsProfile
      .filter((c) => (c.type === 'string' || c.distinctCount <= 15) && !isIdCol(c.name) && c.distinctCount >= 2)
      .map((c) => c.name);

    const dateCols = colsProfile
      .filter((c) => c.type === 'datetime' || ['date', 'time', 'year', 'month', 'created'].some((dk) => c.name.toLowerCase().includes(dk)))
      .map((c) => c.name);

    const findCol = (terms: string[]) =>
      catCols.find((c) => terms.some((t) => c.toLowerCase().includes(t)));

    const suggestions: string[] = [];
    const mainNum = numCols[0];
    const mainCat = catCols.find((c) => !c.toLowerCase().includes('name')) || catCols[0];

    if (dateCols.length > 0 && mainNum) {
      suggestions.push(`Monthly ${mainNum.replace(/_/g, ' ')} trend`);
    }
    if (mainCat && mainNum) {
      suggestions.push(`${mainNum.replace(/_/g, ' ')} by ${mainCat.replace(/_/g, ' ')}`);
    }
    const regionCol = findCol(['region', 'state', 'country', 'city', 'category']);
    if (regionCol && mainNum && regionCol !== mainCat) {
      suggestions.push(`${mainNum.replace(/_/g, ' ')} by ${regionCol.replace(/_/g, ' ')}`);
    } else if (catCols[1] && mainNum) {
      suggestions.push(`Top 5 ${catCols[1].replace(/_/g, ' ')} by ${mainNum.replace(/_/g, ' ')}`);
    }

    return [
      ...Array.from(new Set(suggestions)).slice(0, 3),
      'Summarize this dataset',
      'What columns are available?',
    ].slice(0, 5);
  };

  const allSuggestions = verifiedSuggestions ?? getFallbackSuggestions();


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
        <div className="mb-4">
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <Sparkles className="h-3.5 w-3.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 leading-tight">Query Console</h2>
              <p className="text-xs text-slate-400 truncate">
                {datasetUnderstanding || (
                  <>Ask about <span className="text-slate-600 font-medium">{dataset.name}</span> in plain English</>
                )}
              </p>
            </div>
          </div>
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
          <span className="text-[11px] font-medium text-slate-400 mr-1 inline-flex items-center gap-1">
            <span>Try:</span>
            {isLoadingSuggestions && <Loader2 className="h-3 w-3 animate-spin text-slate-400" />}
          </span>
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
