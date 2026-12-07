import hashlib
import json
import logging
from typing import List, Dict, Any, Optional, Tuple
import pandas as pd

from backend.services.capability_discovery import CapabilityDiscovery

logger = logging.getLogger("insightai.suggestion_engine")


class SuggestionEngine:
    """
    Layer 3.2: Capability-Driven, Verified Suggestion Generator.
    Supports both fast algorithmic ranked suggestions and Groq-understood,
    DuckDB-verified recommendations tailored to actual dataset rows & columns.
    """

    _VERIFIED_CACHE: Dict[str, Dict[str, Any]] = {}

    @classmethod
    def generate_ranked_suggestions(cls, brain_profile: Dict[str, Any]) -> List[Dict[str, Any]]:
        metrics = brain_profile.get('metrics', [])
        dimensions = brain_profile.get('dimensions', [])
        time_cols = brain_profile.get('time_columns', [])
        semantic_roles = brain_profile.get('semantic_roles', {})
        col_meta = brain_profile.get('column_metadata', {})
        row_count = int(brain_profile.get('row_count', 0) or 0)
        time_periods_count = int(brain_profile.get('time_periods_count', 2) or 0)

        # Discover supported capabilities
        capabilities = CapabilityDiscovery.discover_capabilities(brain_profile)
        supported_ids = {c['id'] for c in capabilities}

        suggestions: List[Dict[str, Any]] = []

        # Skip dimensions that behave like unique row identifiers (e.g. high-cardinality IDs/names)
        def _is_good_groupby_dim(dim: str) -> bool:
            if semantic_roles.get(dim) == 'Identifier':
                return False
            d_lower = dim.lower()
            if d_lower.endswith('id') or d_lower == 'id' or 'uuid' in d_lower:
                return False
            card = int(col_meta.get(dim, {}).get('cardinality', 0) or 0)
            if row_count > 15 and card > max(25, int(row_count * 0.6)):
                return False
            return True

        usable_dims = [d for d in dimensions if _is_good_groupby_dim(d)] or dimensions[:2]

        for m in metrics:
            m_clean = m.replace('_', ' ')
            m_role = semantic_roles.get(m, 'Metric')

            # Time Series Trend ONLY IF time_series is supported AND dataset has >= 2 time periods
            if 'time_series' in supported_ids and time_cols and (time_periods_count == 0 or time_periods_count >= 2):
                for t_col in time_cols:
                    t_clean = t_col.replace('_', ' ')
                    suggestions.append({
                        'prompt': f"Monthly {m_clean} trend",
                        'metric': m,
                        'dimension': t_col,
                        'category': 'Time-Series',
                        'stars': 5 if m_role in ('Revenue Metric', 'Profit Metric') else 4,
                        'rating_label': '★★★★★' if m_role in ('Revenue Metric', 'Profit Metric') else '★★★★☆'
                    })

            # Metric by Dimension Breakdown
            for d in usable_dims:
                d_role = semantic_roles.get(d, 'Dimension')
                d_clean = d.replace('_', ' ')

                if (d_role == 'Geography' and 'geography' not in supported_ids) or \
                   (d_role == 'Customer Dimension' and 'customer' not in supported_ids) or \
                   (d_role == 'Product Hierarchy' and 'product' not in supported_ids):
                    continue

                is_high_impact = m_role in ('Revenue Metric', 'Profit Metric') and d_role in ('Geography', 'Customer Dimension', 'Product Hierarchy')
                stars = 5 if is_high_impact else 4
                star_label = '★★★★★' if stars == 5 else '★★★★☆'

                suggestions.append({
                    'prompt': f"{m_clean} by {d_clean}",
                    'metric': m,
                    'dimension': d,
                    'category': d_role,
                    'stars': stars,
                    'rating_label': star_label
                })

                if stars == 5:
                    suggestions.append({
                        'prompt': f"Top 10 {d_clean} by {m_clean}",
                        'metric': m,
                        'dimension': d,
                        'category': d_role,
                        'stars': 5,
                        'rating_label': '★★★★★'
                    })

            # Summary Suggestions (Always supported)
            suggestions.append({
                'prompt': f"Total {m_clean}",
                'metric': m,
                'dimension': None,
                'category': 'Summary',
                'stars': 4 if m_role not in ('Revenue Metric', 'Profit Metric') else 5,
                'rating_label': '★★★★☆' if m_role not in ('Revenue Metric', 'Profit Metric') else '★★★★★'
            })

        # Sort by Stars Descending & Deduplicate
        seen_prompts = set()
        deduped: List[Dict[str, Any]] = []

        for s in sorted(suggestions, key=lambda x: x['stars'], reverse=True):
            if s['prompt'] not in seen_prompts:
                seen_prompts.add(s['prompt'])
                deduped.append(s)

        return deduped[:20]

    @classmethod
    def _build_dataset_snapshot(cls, df: pd.DataFrame, brain_profile: Dict[str, Any]) -> Dict[str, Any]:
        """Builds a compact statistical & sample snapshot for Groq dataset understanding."""
        col_stats: List[Dict[str, Any]] = []
        col_meta = brain_profile.get('column_metadata', {})

        for col in df.columns:
            series = df[col].dropna()
            meta = col_meta.get(col, {})
            entry: Dict[str, Any] = {
                'name': col,
                'role': meta.get('business_role', 'Dimension'),
                'type': meta.get('type', 'categorical'),
                'distinct_count': int(series.nunique()),
                'null_count': int(df[col].isnull().sum()),
            }
            if pd.api.types.is_numeric_dtype(df[col]) and not series.empty:
                entry['min'] = round(float(series.min()), 2)
                entry['max'] = round(float(series.max()), 2)
                entry['mean'] = round(float(series.mean()), 2)
            elif not series.empty:
                entry['sample_values'] = [str(v) for v in series.unique()[:4]]
            col_stats.append(entry)

        sample_rows = df.head(5).where(pd.notnull(df.head(5)), None).to_dict(orient='records')
        return {
            'dataset_name': brain_profile.get('dataset_name', 'Dataset'),
            'domain': brain_profile.get('domain', 'General Business Analytics'),
            'row_count': int(len(df)),
            'col_count': int(len(df.columns)),
            'time_columns': brain_profile.get('time_columns', []),
            'time_periods_count': brain_profile.get('time_periods_count', 0),
            'metrics': brain_profile.get('metrics', []),
            'dimensions': brain_profile.get('dimensions', []),
            'columns': col_stats,
            'sample_rows': sample_rows,
        }

    @classmethod
    def _generate_groq_candidates(cls, snapshot: Dict[str, Any]) -> Tuple[str, List[str], List[str]]:
        """
        Uses Groq to deeply understand what the dataset is about from its rows & columns
        and propose answerable analytical + Q&A prompts.
        """
        try:
            from backend.services.llm_service import generate_llm_content_with_fallback, has_configured_llm
            if not has_configured_llm():
                return "", [], []

            prompt = f"""You are a Senior Data Analyst onboarding a newly loaded dataset.
First, carefully examine EVERY column profile and the sample rows below to understand what this dataset is about and which metrics/dimensions produce meaningful charts.
Then propose 4 concise natural-language analytical questions and 2 dataset Q&A questions that can be answered accurately with SQL/profiling.

DATASET SNAPSHOT:
{json.dumps(snapshot, default=str)}

RULES FOR SUGGESTIONS:
1. Use the EXACT column names from `metrics` and `dimensions` (do NOT rename `Revenue` to `Sales` or `Fare` to `Price`).
2. Cover 4 DISTINCT analytical angles: one time-series trend, one categorical breakdown, one top-N ranking, and one average/summary KPI — avoid near-duplicate phrasing.
3. NEVER suggest grouping by high-cardinality ID columns (like CustomerID, OrderID, PassengerId, Ticket).
4. Suggest a monthly/time trend ONLY IF time_columns is non-empty AND time_periods_count >= 2.
5. Keep each suggestion concise (3-8 words, e.g. "Monthly Revenue trend", "Revenue by Region", "Top 5 Sub_Category by Profit").

Return ONLY valid JSON:
{{
  "dataset_understanding": "1-2 clear sentences summarizing what this dataset tracks, what each row represents, and its key metrics.",
  "analytical_questions": ["Question 1", "Question 2", "Question 3", "Question 4"],
  "qa_questions": ["Summarize this dataset", "Are there any missing values?"]
}}"""
            raw = generate_llm_content_with_fallback(prompt)
            parsed = json.loads(raw)
            understanding = (parsed.get("dataset_understanding") or "").strip()
            analytical = [str(q).strip() for q in (parsed.get("analytical_questions") or []) if str(q).strip()]
            qa = [str(q).strip() for q in (parsed.get("qa_questions") or []) if str(q).strip()]
            return understanding, analytical, qa
        except Exception as err:
            logger.warning(f"[SuggestionEngine] Groq onboarding suggestion failed: {err}")
            return "", [], []

    @classmethod
    def _verify_candidate_sql(
        cls,
        prompt: str,
        df: pd.DataFrame,
        dataset_rows: List[Dict[str, Any]],
        brain_profile: Dict[str, Any],
    ) -> Optional[Tuple[Any, ...]]:
        """
        Dry-run verification gate: verifies that a candidate prompt compiles cleanly
        to QueryIR, passes SemanticValidator, and executes on DuckDB returning non-empty rows.
        Returns a canonical IR signature tuple for deduplication, or None if invalid.
        """
        try:
            from backend.services.query_understanding_engine import QueryUnderstandingEngine
            from backend.services.query_planner_service import query_planner_service
            from backend.services.intent_parser import QueryIR
            from backend.services.semantic_validator import SemanticValidator
            from backend.services.ir_sql_generator import ir_sql_generator
            from backend.services.duckdb_service import execute_sql_on_data

            understanding = QueryUnderstandingEngine.understand(prompt, brain_profile)
            if not understanding.requires_sql:
                return None

            all_cols = list(df.columns)
            col_profiles = [
                {'name': c, 'type': brain_profile.get('column_metadata', {}).get(c, {}).get('type', 'string')}
                for c in all_cols
            ]
            plan = query_planner_service.plan_query(prompt, all_cols, col_profiles)
            if not plan.query_ir:
                return None

            ir = QueryIR(**plan.query_ir)
            val = SemanticValidator.validate(ir, brain_profile)
            if not val.is_valid:
                return None
            verified_ir = val.corrected_ir or ir

            sql, _ = ir_sql_generator.generate(verified_ir, all_cols)
            rows, _ = execute_sql_on_data(sql, dataset_rows)
            if not rows:
                return None

            if verified_ir.intent in ("trend", "ranking", "comparison") and len(rows) < 2 and len(dataset_rows) >= 2:
                return None

            return (
                verified_ir.intent,
                verified_ir.aggregation,
                verified_ir.metric,
                tuple(sorted(verified_ir.dimensions)),
                verified_ir.time_granularity,
            )
        except Exception:
            return None

    @classmethod
    def generate_verified_suggestions(
        cls,
        df: pd.DataFrame,
        dataset_name: str,
        brain_profile: Dict[str, Any],
    ) -> Dict[str, Any]:
        """
        Understands the dataset (via DatasetBrain + Groq), proposes suggestions,
        verifies analytical prompts via dry-run DuckDB execution, and caches results.
        """
        sample_sig = json.dumps(df.head(3).to_dict(orient='records'), default=str)[:200]
        cache_key = hashlib.sha256(
            f"{dataset_name}|{len(df)}|{','.join(df.columns)}|{sample_sig}".encode("utf-8")
        ).hexdigest()[:20]

        if cache_key in cls._VERIFIED_CACHE:
            return cls._VERIFIED_CACHE[cache_key]

        snapshot = cls._build_dataset_snapshot(df, brain_profile)
        understanding_text, groq_analytical, groq_qa = cls._generate_groq_candidates(snapshot)

        if not understanding_text:
            metrics = brain_profile.get('metrics', [])
            dims = brain_profile.get('dimensions', [])
            understanding_text = (
                f"{dataset_name} contains {len(df):,} rows across {len(df.columns)} attributes"
                + (f", tracking {', '.join(metrics[:3])}" if metrics else "")
                + (f" across {', '.join(dims[:3])}." if dims else ".")
            )

        ranked_fallback = [s['prompt'] for s in cls.generate_ranked_suggestions(brain_profile)]
        candidate_analytical: List[str] = []
        seen_lower = set()
        for p in groq_analytical + ranked_fallback:
            p_clean = p.strip()
            if p_clean and p_clean.lower() not in seen_lower:
                seen_lower.add(p_clean.lower())
                candidate_analytical.append(p_clean)

        dataset_rows = df.where(pd.notnull(df), None).to_dict(orient='records')
        verified_analytical: List[Dict[str, Any]] = []
        seen_signatures = set()
        for prompt in candidate_analytical[:12]:
            sig = cls._verify_candidate_sql(prompt, df, dataset_rows, brain_profile)
            if sig and sig not in seen_signatures:
                seen_signatures.add(sig)
                verified_analytical.append({
                    'prompt': prompt,
                    'category': 'Verified Analytics',
                    'stars': 5,
                    'rating_label': '★★★★★',
                    'verified': True,
                })
                if len(verified_analytical) >= 3:
                    break

        # Safe fallback if dry-run filters were overly strict on a small dataset
        if not verified_analytical:
            verified_analytical = [
                {**s, 'verified': False}
                for s in cls.generate_ranked_suggestions(brain_profile)[:3]
            ]

        qa_prompts = [q for q in (groq_qa or ["Summarize this dataset", "What columns are available?"])][:2]
        qa_entries = [
            {
                'prompt': q,
                'category': 'Dataset Q&A',
                'stars': 5,
                'rating_label': '★★★★★',
                'verified': True,
            }
            for q in qa_prompts
        ]

        result = {
            'datasetUnderstanding': understanding_text,
            'suggestions': verified_analytical + qa_entries,
            'analyticalSuggestions': [s['prompt'] for s in verified_analytical],
            'qaSuggestions': qa_prompts,
            'verifiedCount': len(verified_analytical) + len(qa_entries),
        }

        if len(cls._VERIFIED_CACHE) >= 64:
            cls._VERIFIED_CACHE.clear()
        cls._VERIFIED_CACHE[cache_key] = result
        return result
