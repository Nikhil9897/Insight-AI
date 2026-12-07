import pytest
from fastapi import HTTPException

from backend.routes.dataset_intelligence import DatasetCleanRequest, clean_dataset_rows
from backend.services.data_cleaning_service import DataCleaningService


def test_remove_duplicates():
    rows = [
        {"Order_ID": "1", "Region": "East", "Sales": 100},
        {"Order_ID": "1", "Region": "East", "Sales": 100},
        {"Order_ID": "2", "Region": "West", "Sales": 200},
    ]
    res = DataCleaningService.clean(rows, "remove_duplicates")
    assert res["metricsAfter"]["rowCount"] == 2
    assert res["metricsAfter"]["duplicateRows"] == 0
    assert res["changedCells"] == 1


def test_fill_nulls_mean_and_median():
    rows = [
        {"Item": "A", "Revenue": 100.0},
        {"Item": "B", "Revenue": None},
        {"Item": "C", "Revenue": 200.0},
        {"Item": "D", "Revenue": 900.0},
    ]
    mean_res = DataCleaningService.clean(rows, "fill_nulls_mean")
    assert mean_res["rows"][1]["Revenue"] == 400.0
    assert mean_res["metricsAfter"]["missingCells"] == 0

    med_res = DataCleaningService.clean(rows, "fill_nulls_median")
    assert med_res["rows"][1]["Revenue"] == 200.0
    assert med_res["metricsAfter"]["missingCells"] == 0


def test_drop_null_rows():
    rows = [
        {"Item": "A", "Revenue": 100.0},
        {"Item": "B", "Revenue": ""},
        {"Item": "C", "Revenue": None},
    ]
    res = DataCleaningService.clean(rows, "drop_null_rows")
    assert len(res["rows"]) == 1
    assert res["rows"][0]["Item"] == "A"


def test_trim_and_standardize_text():
    rows = [
        {"Region": "  east  ", "Category": "Tech"},
        {"Region": "EAST", "Category": "Tech   "},
        {"Region": "East", "Category": "N/A"},
    ]
    res = DataCleaningService.clean(rows, "trim_standardize_text")
    assert res["rows"][0]["Region"] == "East"
    assert res["rows"][1]["Region"] == "East"
    assert res["rows"][1]["Category"] == "Tech"
    assert res["rows"][2]["Category"] is None


def test_parse_currency_dates():
    rows = [
        {"Order_Date": "01/05/2026", "Revenue": "$1,250.50", "Order_ID": "ORD-1"},
        {"Order_Date": "2026/02/14", "Revenue": "€ 900", "Order_ID": "ORD-2"},
    ]
    res = DataCleaningService.clean(rows, "parse_currency_dates")
    assert res["rows"][0]["Order_Date"] == "2026-01-05"
    assert res["rows"][1]["Order_Date"] == "2026-02-14"
    assert res["rows"][0]["Revenue"] == 1250.5
    assert res["rows"][1]["Revenue"] == 900
    assert res["rows"][0]["Order_ID"] == "ORD-1"


def test_clean_endpoint_route():
    req = DatasetCleanRequest(
        action="remove_duplicates",
        datasetRows=[
            {"a": 1, "b": "x"},
            {"a": 1, "b": "x"},
        ],
    )
    body = clean_dataset_rows(req)
    assert len(body["rows"]) == 1
    assert body["metricsAfter"]["duplicateRows"] == 0

    with pytest.raises(HTTPException) as exc_info:
        clean_dataset_rows(DatasetCleanRequest(action="invalid_action", datasetRows=[{"a": 1}]))
    assert exc_info.value.status_code == 400
