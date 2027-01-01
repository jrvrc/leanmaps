#!/usr/bin/env python3
"""proofzoom-index: deterministic DuckDB/Parquet offline index + Proof Brief CLI.

Offline-only: no network calls and no LLM API calls. Optional dependency:
    python3 -m pip install duckdb==2.0.1
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from lm_brief import (
    check_citations_source,
    diff_artifacts,
    plan_brief,
    plan_map_reduce,
    render_diff_text,
    write_brief_outputs,
    write_map_reduce_outputs,
)
from lm_common import BudgetError, ProofZoomError, canonical_json, compact_json, load_graph_source
from lm_index import (
    index_stats,
    ingest,
    shortest_path,
    slice_graph,
    trust_report,
)

VERSION = "0.6.0"


def _write_output(text: str, out_path: str | None) -> None:
    if out_path:
        p = Path(out_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text, encoding="utf-8")
    else:
        sys.stdout.write(text)


def _summary_plan(plan: dict[str, Any], extra: dict[str, Any] | None = None) -> dict[str, Any]:
    out = {
        "target": plan.get("target"),
        "mode": plan.get("mode"),
        "budget_tokens": plan.get("budget_tokens"),
        "estimated_tokens": plan.get("estimated_tokens"),
        "accounting": plan.get("accounting"),
    }
    if extra:
        out.update(extra)
    return out


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="proofzoom-index",
        description=(
            "Deterministic offline DuckDB/Parquet index and Proof Brief CLI for "
            "proofzoom (zero network, zero LLM calls)."
        ),
    )
    parser.add_argument("--version", action="version", version=f"proofzoom-index {VERSION}")
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("ingest", help="ingest NDJSON / bundle / graph into DuckDB + Parquet")
    p.add_argument("input")
    p.add_argument("--out", required=True)
    p.add_argument("--memory-limit", default=None)
    p.add_argument("--temp-dir", default=None)
    p.add_argument("--threads", type=int, default=1)

    p = sub.add_parser("stats", help="print deterministic index/graph statistics")
    p.add_argument("input")
    p.add_argument("--out", default=None)

    p = sub.add_parser("slice", help="dependency slice from a seed node")
    p.add_argument("input")
    p.add_argument("--seed", required=True)
    p.add_argument("--direction", choices=("backward", "forward", "both"), default="backward")
    p.add_argument("--out", default=None)

    p = sub.add_parser("path", help="shortest dependency path between two node IDs")
    p.add_argument("input")
    p.add_argument("--from", dest="from_id", required=True)
    p.add_argument("--to", dest="to_id", required=True)
    p.add_argument("--direction", choices=("backward", "forward"), default="backward")
    p.add_argument("--out", default=None)

    p = sub.add_parser("trust-report", help="trust-boundary audit with paths to target")
    p.add_argument("input")
    p.add_argument("--out", default=None)

    p = sub.add_parser("brief", help="emit budgeted Proof Brief plan.json + brief.md")
    p.add_argument("input")
    p.add_argument("--budget", type=int, default=4000)
    p.add_argument(
        "--mode",
        choices=("auto", "full", "slice", "skeleton", "map-reduce", "trust-audit"),
        default="auto",
    )
    p.add_argument("--seed", default=None)
    p.add_argument("--direction", choices=("backward", "forward", "both"), default=None)
    p.add_argument("--focus-trust", action="store_true")
    p.add_argument("--out-dir", default=".")

    p = sub.add_parser("map-reduce", help="emit bounded bottom-up leaf briefs + reduce.md + plan.json")
    p.add_argument("input")
    p.add_argument("--budget", type=int, default=4000)
    p.add_argument("--seed", default=None)
    p.add_argument("--direction", choices=("backward", "forward", "both"), default=None)
    p.add_argument("--focus-trust", action="store_true")
    p.add_argument("--out-dir", default=".")

    p = sub.add_parser(
        "check-citations",
        help="verify Lean node IDs and trust-boundary mentions in a Markdown answer",
    )
    p.add_argument("input")
    p.add_argument("answer", nargs="?", default=None)
    p.add_argument("--answer", dest="answer_opt", default=None)
    p.add_argument("--plan", default=None)
    p.add_argument("--strict-trust", action="store_true")
    p.add_argument("--out", default=None)

    p = sub.add_parser("diff", help="deterministically diff two plans or index/graph exports")
    p.add_argument("a")
    p.add_argument("b")
    p.add_argument("--format", choices=("json", "text"), default="json")
    p.add_argument("--exit-code", action="store_true")
    p.add_argument("--out", default=None)

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        if args.command == "ingest":
            meta = ingest(
                args.input,
                args.out,
                memory_limit=args.memory_limit,
                temp_dir=args.temp_dir,
                threads=args.threads,
            )
            sys.stdout.write(canonical_json(meta))
            return 0

        if args.command == "stats":
            _write_output(canonical_json(index_stats(args.input)), args.out)
            return 0

        if args.command == "slice":
            result = slice_graph(args.input, args.seed, args.direction)
            _write_output(compact_json(result) + "\n", args.out)
            return 0

        if args.command == "path":
            result = shortest_path(
                args.input, args.from_id, args.to_id, args.direction
            )
            _write_output(canonical_json(result), args.out)
            return 0

        if args.command == "trust-report":
            _write_output(canonical_json(trust_report(args.input)), args.out)
            return 0

        if args.command == "brief":
            if args.mode == "map-reduce":
                graph = load_graph_source(args.input)
                result = plan_map_reduce(
                    graph,
                    budget=args.budget,
                    seed=args.seed,
                    direction=args.direction,
                    focus_trust=args.focus_trust,
                )
                write_map_reduce_outputs(result, args.out_dir)
                sys.stdout.write(
                    canonical_json(
                        _summary_plan(
                            result["plan"],
                            {
                                "leaf_count": result["plan"]["leaf_count"],
                                "reduce_tokens": result["reduce_tokens"],
                            },
                        )
                    )
                )
                return 0
            graph = load_graph_source(args.input)
            result = plan_brief(
                graph,
                budget=args.budget,
                mode=args.mode,
                seed=args.seed,
                direction=args.direction,
                focus_trust=args.focus_trust,
            )
            write_brief_outputs(graph, result, args.out_dir)
            sys.stdout.write(canonical_json(_summary_plan(result["plan"])))
            return 0

        if args.command == "map-reduce":
            graph = load_graph_source(args.input)
            result = plan_map_reduce(
                graph,
                budget=args.budget,
                seed=args.seed,
                direction=args.direction,
                focus_trust=args.focus_trust,
            )
            write_map_reduce_outputs(result, args.out_dir)
            sys.stdout.write(
                canonical_json(
                    _summary_plan(
                        result["plan"],
                        {
                            "leaf_count": result["plan"]["leaf_count"],
                            "reduce_tokens": result["reduce_tokens"],
                        },
                    )
                )
            )
            return 0

        if args.command == "check-citations":
            answer_path = args.answer_opt or args.answer
            if not answer_path:
                raise ProofZoomError(
                    "check-citations requires an answer Markdown file "
                    "(positional <answer.md> or --answer <answer.md>)"
                )
            answer_text = Path(answer_path).read_text(encoding="utf-8")
            plan = None
            if args.plan:
                raw_plan = json.loads(Path(args.plan).read_text(encoding="utf-8"))
                if not isinstance(raw_plan, dict) or "nodes" not in raw_plan:
                    raise ProofZoomError(
                        f"{args.plan} is not a proofzoom plan.json"
                    )
                plan = raw_plan
            result = check_citations_source(
                args.input,
                answer_text,
                plan=plan,
                strict_trust=args.strict_trust,
            )
            _write_output(canonical_json(result), args.out)
            return 0 if result["ok"] else 1

        if args.command == "diff":
            result = diff_artifacts(args.a, args.b)
            text = (
                canonical_json(result)
                if args.format == "json"
                else render_diff_text(result)
            )
            _write_output(text, args.out)
            if args.exit_code and result["hasDifferences"]:
                return 1
            return 0
    except BudgetError as exc:
        sys.stderr.write(f"proofzoom-index: budget error: {exc}\n")
        return 2
    except ProofZoomError as exc:
        sys.stderr.write(f"proofzoom-index: {exc}\n")
        return 2
    except FileNotFoundError as exc:
        sys.stderr.write(f"proofzoom-index: file not found: {exc.filename}\n")
        return 2
    except json.JSONDecodeError as exc:
        sys.stderr.write(f"proofzoom-index: invalid JSON: {exc}\n")
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
