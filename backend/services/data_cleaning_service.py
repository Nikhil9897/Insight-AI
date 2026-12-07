"""
data_cleaning_service.py — Deterministic Pandas & DuckDB Data Cleaning Actions
===============================================================================
Provides 1-click deterministic data preparation actions without any LLM calls:
  - remove_duplicates
  - fill_nulls_mean
  - fill_nulls_median
  - drop_null_rows
  - trim_standardize_text
  - parse_currency_dates
"""

import re
import logging
from typing import Any, Dict, List, Optional, Tuple
import duckdb
import pandas as pd

logger = logging.getLogger("insightai.data_cleaning")

_MISSING_TEXT_TOKENS = {"", "null", "none", "na", "n/a", "nan", "nil", "-"}
_CURRENCY_RE = re.compile(r"^\s*[-+]?\s*[$€£¥₹]?\s*[-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?\s*%?\s*$")
_DATE_HINT_COLS = ("date", "time", "created", "updated", "ordered", "ship", "dob", "timestamp")


class DataCleaningService:
    """Executes deterministic data-cleaning transformations over dataset rows."""

    SUPPORTED_ACTIONS = {
        "remove_duplicates",
        "fill_nulls_mean",
        "fill_nulls_median",
        "drop_null_rows",
        "trim_standardize_text",
        "parse_currency_dates",
    }

    @classmethod
    def clean(cls, rows: List[Dict[str, Any]], action: str) -> Dict[str, Any]:
        if action not in cls.SUPPORTED_ACTIONS:
            raise ValueError(f"Unsupported cleaning action '{action}'. Supported: {sorted(cls.SUPPORTED_ACTIONS)}")

        if not rows:
            return {
                "action": action,
                "rows": [],
                "columns": [],
                "summary": "Dataset is empty — nothing to clean.",
                "changedCells": 0,
                "metricsBefore": {"rowCount": 0, "missingCells": 0, "duplicateRows": 0},
                "metricsAfter": {"rowCount": 0, "missingCells": 0, "duplicateRows": 0},
            }

        df_before = pd.DataFrame(rows)
        col_order = list(df_before.columns)
        metrics_before = cls._compute_metrics(df_before)

        if action == "remove_duplicates":
            df_after, summary, changed = cls._remove_duplicates(df_before, col_order)
        elif action == "fill_nulls_mean":
            df_after, summary, changed = cls._fill_nulls_numeric(df_before, strategy="mean")
        elif action == "fill_nulls_median":
            df_after, summary, changed = cls._fill_nulls_numeric(df_before, strategy="median")
        elif action == "drop_null_rows":
            df_after, summary, changed = cls._drop_null_rows(df_before)
        elif action == "trim_standardize_text":
            df_after, summary, changed = cls._trim_standardize_text(df_before)
        else:
            df_after, summary, changed = cls._parse_currency_dates(df_before)

        metrics_after = cls._compute_metrics(df_after)
        clean_rows = cls._to_json_records(df_after[col_order])

        logger.info(f"[DataCleaning] action={action} changed={changed} before={metrics_before} after={metrics_after}")
        return {
            "action": action,
            "rows": clean_rows,
            "columns": col_order,
            "summary": summary,
            "changedCells": changed,
            "metricsBefore": metrics_before,
            "metricsAfter": metrics_after,
        }

    @classmethod
    def _compute_metrics(cls, df: pd.DataFrame) -> Dict[str, int]:
        if df.empty:
            return {"rowCount": 0, "missingCells": 0, "duplicateRows": 0}
        missing_cells = int(df.isnull().sum().sum())
        for col in df.select_dtypes(include=["object", "string"]).columns:
            empty_str_count = int((df[col].dropna().astype(str).str.strip() == "").sum())
            missing_cells += empty_str_count
        dup_rows = int(df.duplicated().sum())
        return {
            "rowCount": int(len(df)),
            "missingCells": missing_cells,
            "duplicateRows": dup_rows,
        }

    @classmethod
    def _remove_duplicates(cls, df: pd.DataFrame, col_order: List[str]) -> Tuple[pd.DataFrame, str, int]:
        """Deduplicates exact rows deterministically using DuckDB QUALIFY ROW_NUMBER()."""
        before_count = len(df)
        con = duckdb.connect(database=":memory:")
        try:
            con.register("df_in", df)
            quoted_cols = ", ".join(f'"{c.replace(chr(34), chr(34)*2)}"' for c in col_order)
            sql = (
                f"SELECT {quoted_cols} FROM df_in "
                f"QUALIFY ROW_NUMBER() OVER (PARTITION BY {quoted_cols}) = 1"
            )
            deduped = con.execute(sql).fetchdf()
        finally:
            con.close()

        removed = max(0, before_count - len(deduped))
        if removed == 0:
            summary = "No duplicate rows found."
        else:
            summary = f"Removed {removed} duplicate row{'s' if removed != 1 else ''} ({before_count:,} -> {len(deduped):,} rows)."
        return deduped, summary, removed

    @classmethod
    def _normalize_missing_placeholders(cls, df: pd.DataFrame) -> pd.DataFrame:
        out = df.copy()
        for col in out.columns:
            if out[col].dtype == object or pd.api.types.is_string_dtype(out[col]):
                out[col] = out[col].apply(
                    lambda v: None if (v is None or (isinstance(v, str) and v.strip().lower() in _MISSING_TEXT_TOKENS)) else v
                )
        return out

    @classmethod
    def _fill_nulls_numeric(cls, df: pd.DataFrame, strategy: str) -> Tuple[pd.DataFrame, str, int]:
        out = cls._normalize_missing_placeholders(df)
        filled_total = 0
        touched_cols: List[str] = []

        for col in out.columns:
            col_series = out[col]
            is_num = pd.api.types.is_numeric_dtype(col_series) and not pd.api.types.is_bool_dtype(col_series)

            # Handle object columns holding numbers mixed with None (e.g. empty strings replaced with None)
            if not is_num and not pd.api.types.is_bool_dtype(col_series):
                non_null = col_series.dropna()
                if not non_null.empty and not any(isinstance(v, bool) for v in non_null):
                    coerced = pd.to_numeric(col_series, errors="coerce")
                    if int(coerced.notna().sum()) == len(non_null):
                        col_series = coerced
                        out[col] = coerced
                        is_num = True

            if is_num:
                null_mask = col_series.isnull()
                null_count = int(null_mask.sum())
                if null_count > 0:
                    series = col_series.dropna()
                    if series.empty:
                        continue
                    fill_val = float(series.mean()) if strategy == "mean" else float(series.median())
                    fill_val = round(fill_val, 2)
                    if pd.api.types.is_integer_dtype(col_series.dtype) and float(fill_val).is_integer():
                        out[col] = col_series.fillna(int(fill_val))
                    else:
                        out[col] = col_series.astype(float).fillna(fill_val)
                    filled_total += null_count
                    touched_cols.append(col)

        if filled_total == 0:
            return out, f"No missing numeric values found for {strategy} imputation.", 0
        return (
            out,
            f"Filled {filled_total} missing numeric cell{'s' if filled_total != 1 else ''} with column {strategy} across {', '.join(touched_cols)}.",
            filled_total,
        )

    @classmethod
    def _drop_null_rows(cls, df: pd.DataFrame) -> Tuple[pd.DataFrame, str, int]:
        out = cls._normalize_missing_placeholders(df)
        before_count = len(out)
        cleaned = out.dropna(how="any").reset_index(drop=True)
        dropped = max(0, before_count - len(cleaned))
        if dropped == 0:
            return cleaned, "No rows with missing values found.", 0
        return (
            cleaned,
            f"Dropped {dropped} incomplete row{'s' if dropped != 1 else ''} ({before_count:,} -> {len(cleaned):,} rows).",
            dropped,
        )

    @classmethod
    def _trim_standardize_text(cls, df: pd.DataFrame) -> Tuple[pd.DataFrame, str, int]:
        out = df.copy()
        changed_cells = 0

        for col in out.columns:
            if out[col].dtype != object and not pd.api.types.is_string_dtype(out[col]):
                continue

            col_lower = col.lower()
            is_id_or_code = (
                col_lower.endswith("id")
                or col_lower == "id"
                or any(tok in col_lower for tok in ("uuid", "code", "email", "url", "ticket"))
            )

            # Pass 1: Trim & collapse repeated whitespace; map blank tokens to None
            trimmed_vals: List[Any] = []
            for raw in out[col].tolist():
                if raw is None or (isinstance(raw, float) and pd.isna(raw)):
                    trimmed_vals.append(None)
                    continue
                if isinstance(raw, str):
                    collapsed = re.sub(r"\s+", " ", raw.strip())
                    new_val: Any = None if collapsed.lower() in _MISSING_TEXT_TOKENS else collapsed
                    if new_val != raw:
                        changed_cells += 1
                    trimmed_vals.append(new_val)
                else:
                    trimmed_vals.append(raw)

            # Pass 2: Standardize case variants differing only by capitalization (e.g. "east" vs "EAST" vs "East")
            if not is_id_or_code:
                str_vals = [v for v in trimmed_vals if isinstance(v, str)]
                by_lower: Dict[str, Dict[str, int]] = {}
                for sv in str_vals:
                    bucket = by_lower.setdefault(sv.lower(), {})
                    bucket[sv] = bucket.get(sv, 0) + 1

                # Choose canonical casing (prefer Title Case / existing mixed-case majority) per lower key
                canonical_map: Dict[str, str] = {}
                for low_k, variants in by_lower.items():
                    if len(variants) > 1:
                        best_variant = max(variants.items(), key=lambda kv: (not kv[0].isupper() and not kv[0].islower(), kv[1]))[0]
                        canonical_map[low_k] = best_variant.title() if (best_variant.isupper() or best_variant.islower()) else best_variant

                if canonical_map:
                    standardized: List[Any] = []
                    for v in trimmed_vals:
                        if isinstance(v, str) and v.lower() in canonical_map:
                            canon = canonical_map[v.lower()]
                            if canon != v:
                                changed_cells += 1
                            standardized.append(canon)
                        else:
                            standardized.append(v)
                    trimmed_vals = standardized

            out[col] = trimmed_vals

        if changed_cells == 0:
            return out, "Text columns are already trimmed and standardized.", 0
        return out, f"Trimmed and standardized {changed_cells} text value{'s' if changed_cells != 1 else ''}.", changed_cells

    @classmethod
    def _parse_currency_dates(cls, df: pd.DataFrame) -> Tuple[pd.DataFrame, str, int]:
        out = cls._normalize_missing_placeholders(df)
        changed_cells = 0
        parsed_cols: List[str] = []

        for col in out.columns:
            if out[col].dtype != object and not pd.api.types.is_string_dtype(out[col]):
                continue

            non_null = [v for v in out[col].tolist() if isinstance(v, str) and v.strip()]
            if not non_null:
                continue

            col_lower = col.lower()
            is_id_col = col_lower == "id" or col_lower.endswith("_id") or col_lower.endswith("id")

            # 1. Currency / comma-formatted numbers (or numeric strings left from dirty empty strings) -> float/int
            curr_matches = sum(1 for v in non_null if _CURRENCY_RE.match(v))
            has_formatted_currency_or_decimal = any(re.search(r"[$€£¥₹,%]", v) for v in non_null)
            if curr_matches / len(non_null) >= 0.75 and (has_formatted_currency_or_decimal or not is_id_col):
                converted_col: List[Any] = []
                col_changed = 0
                for raw in out[col].tolist():
                    if isinstance(raw, str) and _CURRENCY_RE.match(raw):
                        num_str = re.sub(r"[$€£¥₹,\s%]", "", raw)
                        try:
                            num_val = float(num_str)
                            parsed_num: Any = int(num_val) if num_val.is_integer() and "." not in raw else round(num_val, 4)
                            converted_col.append(parsed_num)
                            col_changed += 1
                            continue
                        except ValueError:
                            pass
                    converted_col.append(raw)
                if col_changed > 0:
                    out[col] = converted_col
                    changed_cells += col_changed
                    parsed_cols.append(f"{col} (numeric)")
                continue

            # 2. Date strings -> uniform ISO YYYY-MM-DD
            has_date_hint = any(tok in col.lower() for tok in _DATE_HINT_COLS)
            sample_looks_like_date = sum(1 for v in non_null if re.search(r"[-/]", v) or re.search(r"\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b", v, re.I))
            if has_date_hint or (sample_looks_like_date / len(non_null) >= 0.75):
                parsed_series = pd.to_datetime(out[col], errors="coerce", format="mixed")
                valid_rate = float(parsed_series.notna().sum()) / len(non_null)
                if valid_rate >= 0.75:
                    new_vals: List[Optional[str]] = []
                    col_changed = 0
                    for orig, ts in zip(out[col].tolist(), parsed_series.tolist()):
                        if pd.notna(ts):
                            iso = ts.strftime("%Y-%m-%d")
                            if iso != orig:
                                col_changed += 1
                            new_vals.append(iso)
                        else:
                            new_vals.append(None if orig is None else str(orig))
                    if col_changed > 0:
                        out[col] = new_vals
                        changed_cells += col_changed
                        parsed_cols.append(f"{col} (date)")

        if changed_cells == 0:
            return out, "No unparsed currency or date strings required conversion.", 0
        return (
            out,
            f"Normalized {changed_cells} value{'s' if changed_cells != 1 else ''} across {', '.join(parsed_cols)}.",
            changed_cells,
        )

    @classmethod
    def _to_json_records(cls, df: pd.DataFrame) -> List[Dict[str, Any]]:
        if df.empty:
            return []
        clean_df = df.where(pd.notnull(df), None)
        records: List[Dict[str, Any]] = []
        for row in clean_df.to_dict(orient="records"):
            norm_row: Dict[str, Any] = {}
            for k, v in row.items():
                if hasattr(v, "item"):
                    v = v.item()
                if isinstance(v, float) and pd.isna(v):
                    v = None
                norm_row[k] = v
            records.append(norm_row)
        return records
