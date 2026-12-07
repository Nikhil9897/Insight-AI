import pytest
import pandas as pd
from backend.services.query_understanding_engine import QueryUnderstandingEngine, Capability
from backend.services.response_router import ResponseRouter
from backend.services.dataset_brain import DatasetBrain

@pytest.fixture
def sample_sales_df():
    data = {
        'Product': ['Widget A', 'Widget B', 'Widget C', 'Widget D'],
        'Sales': [1000.0, 1500.0, 1200.0, 1800.0],
        'Region': ['North', 'South', 'East', 'West'],
        'Order_Date': ['2023-01-01', '2023-02-01', '2023-03-01', '2023-04-01']
    }
    return pd.DataFrame(data)


def test_classify_schema_queries(sample_sales_df):
    profile = DatasetBrain.build_brain_profile(sample_sales_df)

    res1 = QueryUnderstandingEngine.understand("What columns are available?", profile)
    assert res1.capability == Capability.SCHEMA
    assert not res1.requires_sql

    res2 = QueryUnderstandingEngine.understand("Show dataset schema fields", profile)
    assert res2.capability == Capability.SCHEMA
    assert not res2.requires_sql


def test_classify_data_quality_queries(sample_sales_df):
    profile = DatasetBrain.build_brain_profile(sample_sales_df)

    res1 = QueryUnderstandingEngine.understand("Are there any missing values?", profile)
    assert res1.capability == Capability.QUALITY
    assert not res1.requires_sql

    res2 = QueryUnderstandingEngine.understand("Check duplicates and null count", profile)
    assert res2.capability == Capability.QUALITY
    assert not res2.requires_sql


def test_classify_explanation_and_greeting_queries(sample_sales_df):
    profile = DatasetBrain.build_brain_profile(sample_sales_df)

    res1 = QueryUnderstandingEngine.understand("Explain this dataset", profile)
    assert res1.capability == Capability.SUMMARY
    assert not res1.requires_sql

    res2 = QueryUnderstandingEngine.understand("Hello", profile)
    assert res2.capability == Capability.HELP
    assert not res2.requires_sql


def test_classify_analytics_queries(sample_sales_df):
    profile = DatasetBrain.build_brain_profile(sample_sales_df)

    res1 = QueryUnderstandingEngine.understand("Monthly sales trend", profile)
    assert res1.capability == Capability.QUERY
    assert res1.requires_sql

    res2 = QueryUnderstandingEngine.understand("Top products by sales in South region", profile)
    assert res2.capability == Capability.QUERY
    assert res2.requires_sql


def test_response_router_direct_non_sql_resolution(sample_sales_df):
    # Schema Query Router
    schema_res = ResponseRouter.route_query("What columns are available?", sample_sales_df, "Sales_Data")
    assert not schema_res["requires_sql"]
    assert schema_res["capability"] == Capability.SCHEMA.value
    assert len(schema_res["rows"]) == 4  # Product, Sales, Region, Order_Date

    # Data Quality Router
    dq_res = ResponseRouter.route_query("Are there any missing values?", sample_sales_df, "Sales_Data")
    assert not dq_res["requires_sql"]
    assert dq_res["capability"] == Capability.QUALITY.value
    assert "Missing Value Distribution" in dq_res["chartConfig"]["title"]

    # Explanation Router
    exp_res = ResponseRouter.route_query("Explain this dataset", sample_sales_df, "Sales_Data")
    assert not exp_res["requires_sql"]
    assert exp_res["capability"] == Capability.SUMMARY.value

    # Analytics Query Router
    ana_res = ResponseRouter.route_query("What specific products were driving sales in South region?", sample_sales_df, "Sales_Data")
    assert ana_res["requires_sql"]
    assert ana_res["capability"] == Capability.QUERY.value


def test_monthly_trend_analysis_routes_to_sql(sample_sales_df):
    profile = DatasetBrain.build_brain_profile(sample_sales_df)

    for q in [
        "monthly trend analysis",
        "Monthly Sales trend",
        "What is total sales by region?",
        "explain the monthly trend",
    ]:
        res = QueryUnderstandingEngine.understand(q, profile)
        assert res.capability == Capability.QUERY, f"Expected QUERY for '{q}', got {res.capability}"
        assert res.requires_sql is True


def test_ir_sql_generator_trend_uses_time_dimension_and_parses_dates():
    from backend.services.intent_parser import QueryIR
    from backend.services.ir_sql_generator import ir_sql_generator
    from backend.services.duckdb_service import execute_sql_on_data

    ir = QueryIR(
        intent="trend",
        aggregation="SUM",
        metric="Revenue",
        metrics=["Revenue"],
        dimensions=[],
        time_dimension="Order_Date",
        time_granularity="month",
    )
    sql, _ = ir_sql_generator.generate(ir, ["Order_Date", "Revenue"])
    assert "Order_Date" in sql

    rows, _ = execute_sql_on_data(sql, [
        {"Order_Date": "01/05/2026", "Revenue": 100},
        {"Order_Date": "01/19/2026", "Revenue": 150},
        {"Order_Date": "02/04/2026", "Revenue": 300},
    ])
    assert len(rows) == 2
    assert rows[0]["Month"] == "2026-01"
    assert rows[0]["SUM_Revenue"] == 250


def test_suggestion_engine_skips_customer_id_and_verifies_sql():
    from backend.services.suggestion_engine import SuggestionEngine

    df = pd.DataFrame([
        {"CustomerID": "C1001", "OrderDate": "2026-01-05", "Quantity": 4, "Sales": 400.0, "Region": "East"},
        {"CustomerID": "C1002", "OrderDate": "2026-02-10", "Quantity": 7, "Sales": 900.0, "Region": "West"},
        {"CustomerID": "C1003", "OrderDate": "2026-03-14", "Quantity": 2, "Sales": 250.0, "Region": "East"},
    ])
    brain = DatasetBrain.build_brain_profile(df, "Retail Orders")
    assert "CustomerID" in brain["identifiers"]
    assert brain["metrics"][0] == "Sales"

    ranked = SuggestionEngine.generate_ranked_suggestions(brain)
    prompts = [s["prompt"] for s in ranked]
    assert not any("CustomerID" in p for p in prompts)
    assert any("Sales" in p for p in prompts)
