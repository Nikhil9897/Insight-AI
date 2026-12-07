<div align="center">

# InsightAI — AI Data Analytics Platform

**Talk to your data in plain English. Powered by Groq Cloud QueryIR synthesis, Semantic Validation, and deterministic DuckDB execution.**

[![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-6.2-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vitejs.dev/)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.110+-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Python](https://img.shields.io/badge/Python-3.10+-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![DuckDB](https://img.shields.io/badge/DuckDB-1.0+-FFF000?style=for-the-badge&logo=duckdb&logoColor=black)](https://duckdb.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind-4.1-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)

</div>

---

## Overview

**InsightAI** is an AI-native data analytics workspace that converts natural-language prompts into validated SQL, interactive charts, KPI summaries, and grounded dataset Q&A.

Rather than letting an LLM write arbitrary raw SQL directly against user data, InsightAI compiles user questions into a typed **Query Intermediate Representation (`QueryIR`)**, validates every metric, dimension, filter, and time column against **`DatasetBrain`**, and generates deterministic **DuckDB** SQL cleanly.

### Architecture & Routing Pipeline

```text
[ User Prompt ]
      │
      ▼
┌────────────────────────────────────┐
│  ResponseRouter &                  │   Ambiguous?    ┌────────────────────────────┐
│  QueryUnderstandingEngine          │ ──────────────► │ Groq Disambiguation Gate   │
└────────────────────────────────────┘                 └────────────────────────────┘
      │
      ├──► Dataset Q&A (Schema / Quality / Overview / Conceptual)
      │         └─► Groq LLM grounded in DatasetBrain facts
      │
      └──► Analytical SQL & Charts (Trends, Rankings, Aggregations, Filters)
                └─► Groq QueryIR (qwen/qwen3.8-27b → openai/gpt-oss-20b)
                      └─► SemanticValidator (Auto-correction & grounding)
                            └─► IRSQLGenerator ──► DuckDB Execution ──► SmartChart & Insights
```

- **Groq Cloud Primary + Deterministic Local Fallback:** Analytical IR compilation and basic dataset Q&A use Groq (`qwen/qwen3.8-27b` primary, `openai/gpt-oss-20b` fallback). If Groq is unconfigured or unavailable, requests fall back cleanly to the built-in deterministic NL2SQL rule engine.
- **Dataset-Understood & DuckDB-Verified `Try:` Recommendations:** On dataset load, `/api/intelligence/suggestions` profiles rows, columns, null rates, cardinalities, and time spans via `DatasetBrain` + Groq, proposes dataset-specific questions (avoiding raw high-cardinality ID groupings), and dry-runs candidates on DuckDB before displaying them.

---

## Screenshots

<div align="center">

### Landing Page & Interactive Sandbox
![Landing Page](screenshots/landing_page.png)

### Interactive Dashboards & Smart Visualizations
![Dashboard](screenshots/dashboard.png)

### Authentication & Workspace Management
![Sign In Page](screenshots/sign_in_page.png)

</div>

---

## Repository Structure

```text
insightai-–-ai-data-analytics/
├── frontend/                     # React 19 + TypeScript + Vite Application
│   ├── src/
│   │   ├── components/           # LandingPage, Query Console, KPI/Insight Cards, SmartChart, Auth UI
│   │   ├── context/              # AuthContext (Firebase Auth + isolated Guest Demo Mode)
│   │   ├── hooks/                # Workspace persistence hooks
│   │   ├── lib/                  # Firebase config & client-side dataset profiler
│   │   └── data/                 # Built-in sample datasets
│   ├── index.html
│   ├── vite.config.ts            # Root .env loading + /api dev proxy
│   └── package.json
│
├── backend/                      # FastAPI + DuckDB Analytical Engine
│   ├── main.py                   # FastAPI entrypoint & static SPA server
│   ├── config.py                 # Pydantic settings (.env)
│   ├── database.py               # SQLAlchemy engine (Supabase PostgreSQL / SQLite) + auto-migrations
│   ├── models/                   # DB & Pydantic API schemas
│   ├── routes/                   # analytics, auth, chat, connectors, dataset_intelligence, workspace_persistence
│   ├── services/                 # DatasetBrain, DataCleaningService, QueryUnderstandingEngine, ResponseRouter, SemanticValidator, IRSQLGenerator, SuggestionEngine, LLM Manager
│   ├── nl2sql_engine/            # Deterministic NL2SQL resolver & SQL builder fallback
│   ├── tests/                    # Comprehensive Pytest test suite
│   └── requirements.txt
│
├── api/                          # Serverless entrypoint helpers
├── .env.example                  # Root environment configuration template
├── .python-version               # Pinned Python 3.12.8 runtime for Render deployments
├── package.json                  # Root build/dev scripts
├── render.yaml / vercel.json     # Deployment manifests (Render backend + Vercel frontend)
├── supabase_rls_enable.sql       # Row-Level Security SQL for Supabase PostgreSQL
└── README.md
```

---

## Core Features

| Feature | Description |
| :--- | :--- |
| **Groq QueryIR + Semantic Validation** | Translates plain English into structured `QueryIR`, validates columns/values against `DatasetBrain`, and compiles safe DuckDB SQL. |
| **Unified SQL vs. Dataset Q&A Routing** | Distinguishes analytical queries (including broad prompts like `"monthly trend analysis"`) from schema, data-quality, and overview questions. |
| **Verified `Try:` Recommendations** | Uses Groq dataset understanding + DuckDB dry-run checks so every suggested analytical chip returns valid, non-empty chartable results. |
| **Smart Auto-Visualizations & Clean UI** | Auto-selects Bar, Line, Area, Pie/Donut, Scatter, Box Plot, Heatmap, or minimal KPI cards, with a collapsible SQL & Query Plan inspector drawer. |
| **Dataset Profiling & 1-Click Data Cleaning** | Computes null rates, duplicates, distinct counts, and health scores, with deterministic Pandas/DuckDB 1-click actions (**Remove Duplicates**, **Fill Nulls via Mean/Median or Drop Rows**, **Trim & Standardize Text**, **Parse Currency & Dates**, **Undo**, and **Download Cleaned CSV**). |
| **Multi-Source Connectors** | Supports CSV, Excel (`.xlsx`, `.xls`), PostgreSQL / Supabase, MySQL, and SQLite. |
| **Firebase Auth & Isolated Guest Demo** | Supports Google Sign-In & email/password via Firebase with Supabase workspace persistence, plus an isolated Guest Demo mode without upload or save clutter. |

---

## Tech Stack

### Frontend
- **Core:** React 19, TypeScript ~5.8, Vite 6.2
- **Styling & Motion:** Tailwind CSS 4, Lucide React, Motion
- **Charts & Parsing:** Recharts 3.10, PapaParse
- **Authentication:** Firebase Authentication (`firebase` v12)

### Backend
- **API Server:** Python 3.10+, FastAPI, Uvicorn, Pydantic v2
- **Analytics Engine:** DuckDB 1.0+, Pandas
- **AI / LLM:** Groq Python SDK (`qwen/qwen3.8-27b` and `openai/gpt-oss-20b`)
- **Database & Connectors:** SQLAlchemy 2 (`psycopg2-binary` & `psycopg[binary]` with runtime driver normalization), MySQL (`pymysql`), SQLite, OpenPyXL

---

## Quick Start Guide

### Prerequisites
- [Node.js](https://nodejs.org/) (v18+)
- [Python](https://www.python.org/) (v3.10+)

### 1. Environment Configuration

Copy `.env.example` to `.env` in the repository root and fill in your credentials:

```bash
cp .env.example .env
```

```env
LLM_PROVIDER=groq
GROQ_API_KEY="your_groq_api_key"

# Optional Supabase PostgreSQL persistence (falls back cleanly to local SQLite if unset)
SUPABASE_DATABASE_URL="postgresql://postgres.[project-id]:YOUR_PASSWORD@aws-0-[region].pooler.supabase.com:6543/postgres"

# Optional Firebase client config (Vite reads these from root .env automatically)
VITE_FIREBASE_API_KEY="..."
VITE_FIREBASE_AUTH_DOMAIN="..."
VITE_FIREBASE_PROJECT_ID="..."
VITE_FIREBASE_STORAGE_BUCKET="..."
VITE_FIREBASE_MESSAGING_SENDER_ID="..."
VITE_FIREBASE_APP_ID="..."
```

### 2. Install Dependencies

```bash
# Install frontend packages
npm --prefix frontend install

# Install backend packages
python -m pip install -r backend/requirements.txt
```

### 3. Run the Application (Production Build + API on Port 3000)

Build the React bundle and start the FastAPI server from the **repository root** (`backend.main:app` serves both the built SPA in `frontend/dist` and `/api/*`):

```bash
npm --prefix frontend run build
python -m uvicorn backend.main:app --host 0.0.0.0 --port 3000
```

- Web App: **`http://localhost:3000`**
- Interactive API Docs: **`http://localhost:3000/docs`**

*(Optional Dev Mode)*: Run `python -m uvicorn backend.main:app --reload --port 8000` from the repository root and `npm --prefix frontend exec vite` (`http://localhost:5173`, proxying `/api` to port `8000`).

### 4. Deployment (Render + Vercel)

- **Backend on Render:** Uses `render.yaml` (`PYTHON_VERSION: 3.12.8`) and `.python-version`, installing `backend/requirements.txt` (including both `psycopg2-binary` and `psycopg[binary]`) and starting `uvicorn backend.main:app --host 0.0.0.0 --port $PORT`. Configure `GROQ_API_KEY` and `SUPABASE_DATABASE_URL` in Render Environment settings.
- **Frontend on Vercel:** Uses `vercel.json` to build `frontend/dist` and rewrite `/api/*` requests to your Render backend URL. Configure `VITE_FIREBASE_*` keys in Vercel Environment Variables.

---

## Verification & Tests

Run the backend Pytest suite from the **repository root**:

```bash
python -m pytest backend/tests/ -q
```

Run the frontend TypeScript check and build check:

```bash
npm --prefix frontend run lint
npm --prefix frontend run build
```

---

<div align="center">

### Contributing & License

Contributions are welcome. Open an issue or pull request to suggest improvements or fixes.

Distributed under the MIT License.

</div>
