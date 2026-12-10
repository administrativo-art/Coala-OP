#!/usr/bin/env python3
"""Read-only cost baseline. Uses gcloud's managed session; never exports tokens."""
import argparse
import importlib
import json
import os
from pathlib import Path
import subprocess
import sys
from datetime import date, datetime, time, timedelta
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

PROJECT = "smart-converter-752gf"
TZ = ZoneInfo("America/Belem")
METRICS = (
    "firestore.googleapis.com/document/read_count",
    "firestore.googleapis.com/document/write_count",
    "run.googleapis.com/request_count",
)


def command(args):
    result = subprocess.run(args, capture_output=True, text=True, timeout=180)
    if result.returncode:
        raise RuntimeError(f"{args[0]} failed (exit {result.returncode}); no raw output emitted")
    return result.stdout


def window(start, end):
    start, end = date.fromisoformat(start), date.fromisoformat(end)
    if not 1 <= (end - start).days <= 31 or end > datetime.now(TZ).date():
        raise ValueError("Use 1-31 complete days; --to is exclusive and cannot exceed today")
    return tuple(datetime.combine(day, time.min, TZ).isoformat() for day in (start, end))


def transport():
    sdk = Path(command(["gcloud", "info", "--format=value(installation.sdk_root)"]).strip())
    for path in (sdk / "lib", sdk / "lib/third_party"):
        sys.path.insert(0, str(path))
    # The official CLI owns credential loading and renewal. No credential files,
    # token strings, environment values or request headers are inspected here.
    return importlib.import_module("googlecloudsdk.core.credentials.http").Http(timeout=45)


def metrics(client, start, end):
    output = []
    for metric in METRICS:
        query = {
            "filter": f'metric.type="{metric}"',
            "interval.startTime": start, "interval.endTime": end,
            "aggregation.alignmentPeriod": "86400s",
            "aggregation.perSeriesAligner": "ALIGN_SUM",
            "aggregation.crossSeriesReducer": "REDUCE_SUM",
            "view": "FULL", "pageSize": 1000,
        }
        if metric.startswith("run."):
            query["filter"] += ' AND resource.labels.service_name="studio"'
        series = []
        for _ in range(20):
            response, body = client.request(
                f"https://monitoring.googleapis.com/v3/projects/{PROJECT}/timeSeries?" + urlencode(query),
                method="GET",
            )
            if response.status != 200:
                raise RuntimeError(f"Monitoring failed HTTP {response.status}; no raw body emitted")
            data = json.loads(body)
            series.extend(data.get("timeSeries", []))
            if not data.get("nextPageToken"):
                break
            query["pageToken"] = data["nextPageToken"]
        else:
            raise RuntimeError("Monitoring pagination incomplete")
        points = [point for item in series for point in item.get("points", [])]
        output.append({
            "metric": metric, "status": "available" if points else "no_data",
            "total": sum(int(p["value"]["int64Value"]) for p in points) if points else None,
            "points": points,
        })
    return output


def billing(start, end):
    # Date inputs above are parsed before interpolation. Bound both partitions
    # and usage, preserve currency/credits, cap billed bytes and returned rows.
    first = date.fromisoformat(start[:10]).replace(day=1)
    last_month = date.fromisoformat(end[:10]).replace(day=1)
    last = (last_month + timedelta(days=32)).replace(day=1)
    sql = f"""SELECT DATE(usage_start_time, 'America/Belem') AS usage_date,
      service.description AS service, sku.description AS sku, currency,
      SUM(cost) + SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) c), 0)) AS net_cost,
      MAX(usage_end_time) AS latest_usage_end, MAX(export_time) AS latest_export_time
      FROM `{PROJECT}.cloud_billing_export.gcp_billing_export_v1_01DBDB_1F4326_F48D3C`
      WHERE _PARTITIONTIME >= TIMESTAMP('{first}') AND _PARTITIONTIME < TIMESTAMP('{last}')
      AND project.id = '{PROJECT}'
      AND usage_start_time >= TIMESTAMP('{start}') AND usage_start_time < TIMESTAMP('{end}')
      GROUP BY usage_date, service, sku, currency ORDER BY usage_date, service, sku"""
    base = ["bq", f"--project_id={PROJECT}", "query", "--nouse_legacy_sql", "--maximum_bytes_billed=20971520"]
    command(base + ["--dry_run", sql])
    rows = json.loads(command(base + ["--format=json", "--max_rows=10000", sql]))
    if len(rows) >= 10000:
        raise RuntimeError("Billing row limit reached; report is incomplete")
    return {"status": "exported_usage_only" if rows else "no_data", "rows": rows,
            "maximum_bytes_billed": 20971520,
            "warning": "Export has latency and can be adjusted later; no missing usage is assumed to be zero."}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    today = datetime.now(TZ).date()
    parser.add_argument("--from", dest="start", default=str(today - timedelta(days=7)))
    parser.add_argument("--to", dest="end", default=str(today), help="Exclusive local date")
    parser.add_argument("--include-billing", action="store_true", help="Dry-run and capped BigQuery read")
    parser.add_argument("--output", required=True, type=Path, help="New private JSON file (never overwritten)")
    args = parser.parse_args()
    start, end = window(args.start, args.end)
    if args.output.exists():
        raise ValueError("Output already exists; choose a new report path")
    report = {"project": PROJECT, "timezone": str(TZ), "from": start, "to_exclusive": end,
              "collected_at": datetime.now(TZ).isoformat(), "metrics": metrics(transport(), start, end),
              "limits": ["Project-wide Firestore counters; no per-user or collection attribution.",
                         "Studio request count includes probes; it is not an active-user count.",
                         "Compare equivalent complete windows and workload; totals do not prove causality."]}
    if args.include_billing:
        report["billing"] = billing(start, end)
    descriptor = os.open(args.output, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w") as target:
        json.dump(report, target, indent=2)
        target.write("\n")
    print(json.dumps({"output": str(args.output), "from": start, "to_exclusive": end,
                      "metrics": [{k: item[k] for k in ("metric", "status", "total")} for item in report["metrics"]],
                      "billing_rows": len(report.get("billing", {}).get("rows", []))}))


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, ValueError, OSError, subprocess.TimeoutExpired) as error:
        print(str(error), file=sys.stderr)
        sys.exit(1)
