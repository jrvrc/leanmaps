"""DuckDB + Parquet offline index: ingest, canonical queries, and reconstruction."""

from __future__ import annotations

import json
import os
import shutil
import tempfile
from pathlib import Path
from typing import Any

from lm_common import (
    INDEX_FORMAT_VERSION,
    ProofZoomError,
    canonical_json,
    compact_json,
    compute_trust_kinds_map,
    load_graph_json_file,
    load_graph_source,
    normalize_graph_obj,
    read_json_maybe_gzip,
    sha256_file,
    trust_boundary_summary,
    write_graph_streams,
)


def _require_duckdb():
    try:
        import duckdb  # type: ignore

        return duckdb
    except Exception as exc:  # pragma: no cover - depends on user environment
        raise ProofZoomError(
            "the offline indexer requires the DuckDB Python package. "
            "Install the minimal dependency with: python3 -m pip install duckdb==2.0.1"
        ) from exc


def _sql_str(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


_SQL_NULL = "NULL"
_SQL_EMPTY = "''"
_SQL_LOCAL = "'local'"
_SQL_THEOREM = "'theorem'"
_SQL_DEFAULT_JSON = "'{}'"


def _describe_json(con: Any, path: Path) -> dict[str, str]:
    rows = con.execute(
        f"DESCRIBE SELECT * FROM read_json_auto({_sql_str(str(path))})"
    ).fetchall()
    return {str(row[0]): str(row[1]) for row in rows}


def _json_expr(col: str, types: dict[str, str], default: str = "'null'") -> str:
    if col not in types:
        return default
    t = types[col].upper()
    if t == "VARCHAR":
        return f"COALESCE(CAST({col} AS VARCHAR), {default})"
    return f"COALESCE(to_json({col}), {default})"


def _str_expr(col: str, types: dict[str, str], default: str = "NULL") -> str:
    if col not in types:
        return f"CAST({default} AS VARCHAR)"
    return f"CAST({col} AS VARCHAR)"


def _bool_expr(col: str, types: dict[str, str], default: bool = False) -> str:
    if col not in types:
        return "TRUE" if default else "FALSE"
    return f"COALESCE(CAST({col} AS BOOLEAN), {'TRUE' if default else 'FALSE'})"


def _int_expr(col: str, types: dict[str, str], default: int = 0) -> str:
    if col not in types:
        return f"CAST({default} AS BIGINT)"
    return f"COALESCE(TRY_CAST({col} AS BIGINT), {default})"


def _smart_int_array_expr(col: str, types: dict[str, str]) -> str:
    if col not in types:
        return "CAST([] AS BIGINT[])"
    t = types[col].upper()
    if t == "BIGINT[]" or t == "INTEGER[]" or t == "BIGINT[]":
        return f"COALESCE(CAST({col} AS BIGINT[]), CAST([] AS BIGINT[]))"
    return (
        f"COALESCE(list_transform({col}, lambda x: TRY_CAST(CAST(x AS VARCHAR) AS BIGINT)), "
        "CAST([] AS BIGINT[]))"
    )


def _smart_string_array_expr(col: str, types: dict[str, str]) -> str:
    if col not in types:
        return "CAST([] AS VARCHAR[])"
    t = types[col].upper()
    if t == "VARCHAR[]":
        return f"COALESCE(CAST({col} AS VARCHAR[]), CAST([] AS VARCHAR[]))"
    return (
        f"COALESCE(list_transform({col}, lambda x: CAST(x AS VARCHAR)), "
        "CAST([] AS VARCHAR[]))"
    )


def _build_nodes_select(con: Any, nodes_path: Path) -> str:
    types = _describe_json(con, nodes_path)
    exprs = [
        f"{_int_expr('index', types)} AS node_index",
        f"{_str_expr('id', types, _SQL_EMPTY)} AS id",
        f"{_str_expr('name', types, _SQL_EMPTY)} AS name",
        f"{_str_expr('role', types, _SQL_LOCAL)} AS role",
        f"{_str_expr('declarationKind', types, _SQL_THEOREM)} AS declaration_kind",
        f"{_str_expr('module', types, _SQL_EMPTY)} AS module",
        f"{_bool_expr('isProjectLocal', types)} AS is_project_local",
        f"{_json_expr('source', types)} AS source_json",
        f"{_str_expr('sourceSnippet', types)} AS source_snippet",
        f"{_json_expr('signatureParts', types)} AS signature_parts_json",
        f"{_str_expr('statement', types, _SQL_EMPTY)} AS statement",
        f"{_smart_string_array_expr('axioms', types)} AS axioms",
        f"{_smart_string_array_expr('nonStandardAxioms', types)} AS non_standard_axioms",
        f"{_bool_expr('hasSorry', types)} AS has_sorry",
        f"{_bool_expr('usesNativeDecide', types)} AS uses_native_decide",
        f"{_bool_expr('isPlumbing', types)} AS is_plumbing",
        f"{_str_expr('plumbingReason', types)} AS plumbing_reason",
        f"{_int_expr('prominence', types)} AS prominence",
        f"{_json_expr('prominenceBreakdown', types, _SQL_DEFAULT_JSON)} AS prominence_breakdown_json",
        f"{_bool_expr('isLandmark', types)} AS is_landmark",
        f"{_str_expr('parentDecl', types)} AS parent_decl",
        f"{_str_expr('stepKind', types)} AS step_kind",
        f"{'TRY_CAST(stepOrder AS BIGINT)' if 'stepOrder' in types else 'CAST(NULL AS BIGINT)'} AS step_order",
        f"{_str_expr('label', types)} AS label",
        f"{_str_expr('stepName', types)} AS step_name",
        f"{_json_expr('stateBefore', types)} AS state_before_json",
        f"{_json_expr('stateAfter', types)} AS state_after_json",
        f"{_json_expr('stateDiff', types)} AS state_diff_json",
    ]
    return ",\n  ".join(exprs)


def _build_clusters_select(con: Any, clusters_path: Path) -> str:
    types = _describe_json(con, clusters_path)
    parent_expr = (
        "TRY_CAST(parentClusterIndex AS BIGINT)"
        if "parentClusterIndex" in types
        else "CAST(NULL AS BIGINT)"
    )
    exprs = [
        f"{_int_expr('index', types)} AS cluster_index",
        f"{_str_expr('id', types, _SQL_EMPTY)} AS id",
        f"{_str_expr('label', types, _SQL_EMPTY)} AS label",
        f"{_int_expr('rootIndex', types)} AS root_index",
        f"{parent_expr} AS parent_cluster_index",
        f"{_int_expr('depth', types)} AS depth",
        f"{_smart_int_array_expr('memberIndices', types)} AS member_indices",
        f"{_smart_int_array_expr('childClusterIndices', types)} AS child_cluster_indices",
        f"{_json_expr('boundaryCounts', types, _SQL_DEFAULT_JSON)} AS boundary_counts_json",
        f"{_bool_expr('containsSorry', types)} AS contains_sorry",
        f"{_bool_expr('containsNonStandardAxiom', types)} AS contains_non_standard_axiom",
        f"{_bool_expr('containsNativeDecide', types)} AS contains_native_decide",
    ]
    return ",\n  ".join(exprs)


def _build_modules_select(con: Any, modules_path: Path) -> str:
    types = _describe_json(con, modules_path)
    exprs = [
        f"{_str_expr('module', types, _SQL_EMPTY)} AS module",
        f"{_str_expr('file', types, _SQL_EMPTY)} AS file",
        f"{_int_expr('nodeCount', types)} AS node_count",
        f"{_int_expr('declarationCount', types)} AS declaration_count",
        f"{_int_expr('stepCount', types)} AS step_count",
        f"{_bool_expr('isProjectModule', types)} AS is_project_module",
    ]
    return ",\n  ".join(exprs)


def _copy_parquet(con: Any, table: str, order_by: str, out_path: Path) -> None:
    con.execute(
        f"COPY (SELECT * FROM {table} ORDER BY {order_by}) TO {_sql_str(str(out_path))} "
        "(FORMAT PARQUET, COMPRESSION ZSTD, ROW_GROUP_SIZE 100000)"
    )


def _compute_index_trust(con: Any) -> dict[str, Any]:
    rows = con.execute(
        """
        SELECT id, name, role, axioms, non_standard_axioms, has_sorry, uses_native_decide
        FROM nodes
        WHERE has_sorry
           OR uses_native_decide
           OR len(non_standard_axioms) > 0
           OR role IN ('axiom', 'sorry')
           OR name IN ('sorryAx', 'Lean.ofReduceBool', 'Lean.trustCompiler')
           OR id = 'sorryAx'
           OR list_contains(axioms, 'sorryAx')
           OR list_contains(axioms, 'Lean.ofReduceBool')
           OR list_contains(axioms, 'Lean.trustCompiler')
        """
    ).fetchall()
    nodes = [
        {
            "id": r[0],
            "name": r[1],
            "role": r[2],
            "axioms": list(r[3] or []),
            "nonStandardAxioms": list(r[4] or []),
            "hasSorry": bool(r[5]),
            "usesNativeDecide": bool(r[6]),
        }
        for r in rows
    ]
    kinds, compiler_axioms, nonstd = compute_trust_kinds_map(nodes)
    summary = trust_boundary_summary(nodes, kinds, compiler_axioms, nonstd)
    return summary


def ingest(
    source: str | Path,
    out_dir: str | Path,
    *,
    memory_limit: str | None = None,
    temp_dir: str | Path | None = None,
    threads: int = 1,
) -> dict[str, Any]:
    duckdb = _require_duckdb()
    src = Path(source)
    out = Path(out_dir)
    if not src.exists():
        raise ProofZoomError(f"input not found: {src}")
    out.mkdir(parents=True, exist_ok=True)

    temp_root_parent = Path(temp_dir) if temp_dir else None
    if temp_root_parent is not None:
        temp_root_parent.mkdir(parents=True, exist_ok=True)

    with tempfile.TemporaryDirectory(
        prefix="proofzoom-ingest-", dir=str(temp_root_parent) if temp_root_parent else None
    ) as tmp_name:
        tmp = Path(tmp_name)
        if src.is_dir() and (src / "nodes.ndjson").exists():
            stream_dir = src
        elif src.is_dir() and (src / "manifest.json").exists():
            graph = load_graph_source(src)
            stream_dir = tmp / "stream"
            write_graph_streams(graph, stream_dir)
        elif src.is_file():
            graph = load_graph_json_file(src)
            stream_dir = tmp / "stream"
            write_graph_streams(graph, stream_dir)
        elif src.is_dir() and (src / "meta.json").exists() and (
            (src / "nodes.parquet").exists() or (src / "index.duckdb").exists()
        ):
            graph = load_graph_source(src)
            stream_dir = tmp / "stream"
            write_graph_streams(graph, stream_dir)
        else:
            raise ProofZoomError(
                f"cannot ingest {src}: expected a streaming NDJSON directory "
                "(nodes.ndjson/edges.ndjson/...), a v0.4.0 bundle, or a graph .json/.json.gz"
            )

        meta_doc = read_json_maybe_gzip(stream_dir / "meta.json")
        nodes_path = stream_dir / "nodes.ndjson"
        edges_path = stream_dir / "edges.ndjson"
        clusters_path = stream_dir / "clusters.ndjson"
        modules_path = stream_dir / "modules.ndjson"
        if not nodes_path.exists():
            raise ProofZoomError(f"missing nodes.ndjson in {stream_dir}")

        db_path = out / "index.duckdb"
        for stale in (
            db_path,
            Path(str(db_path) + ".wal"),
            out / "nodes.parquet",
            out / "edges.parquet",
            out / "clusters.parquet",
            out / "modules.parquet",
            out / "meta.json",
        ):
            if stale.exists():
                stale.unlink()

        duck_temp = tmp / "duckdb-spill"
        duck_temp.mkdir(parents=True, exist_ok=True)
        con = duckdb.connect(str(db_path))
        try:
            con.execute("SET threads = " + str(max(1, int(threads))))
            con.execute("SET preserve_insertion_order = true")
            con.execute("SET timezone = 'UTC'")
            con.execute(f"SET temp_directory = {_sql_str(str(duck_temp))}")
            if memory_limit:
                con.execute(f"SET memory_limit = {_sql_str(memory_limit)}")

            # --- nodes -------------------------------------------------------
            nodes_select = _build_nodes_select(con, nodes_path)
            con.execute(
                f"""
                CREATE TABLE nodes AS
                SELECT
                  {nodes_select}
                FROM read_json_auto({_sql_str(str(nodes_path))})
                ORDER BY id
                """
            )

            # --- edges (integer indices -> canonical ids) --------------------
            if edges_path.exists() and edges_path.stat().st_size > 0:
                con.execute(
                    "CREATE TEMP TABLE node_index AS "
                    "SELECT node_index AS idx, id FROM nodes"
                )
                con.execute(
                    f"""
                    CREATE TABLE edges AS
                    SELECT
                      nf.id || ':' || CAST(e.kind AS VARCHAR) || ':' || nt.id AS id,
                      nf.id AS from_id,
                      nt.id AS to_id,
                      CAST(e.kind AS VARCHAR) AS kind,
                      COALESCE(CAST(e.isTransitive AS BOOLEAN), FALSE) AS is_transitive,
                      TRY_CAST(e.fromIndex AS BIGINT) AS from_index,
                      TRY_CAST(e.toIndex AS BIGINT) AS to_index
                    FROM read_json_auto({_sql_str(str(edges_path))}) e
                    JOIN node_index nf ON TRY_CAST(e.fromIndex AS BIGINT) = nf.idx
                    JOIN node_index nt ON TRY_CAST(e.toIndex AS BIGINT) = nt.idx
                    ORDER BY nf.id, nt.id, CAST(e.kind AS VARCHAR)
                    """
                )
            else:
                con.execute(
                    "CREATE TABLE edges ("
                    "id VARCHAR, from_id VARCHAR, to_id VARCHAR, kind VARCHAR, "
                    "is_transitive BOOLEAN, from_index BIGINT, to_index BIGINT)"
                )

            # --- clusters ----------------------------------------------------
            if clusters_path.exists() and clusters_path.stat().st_size > 0:
                clusters_select = _build_clusters_select(con, clusters_path)
                con.execute(
                    f"""
                    CREATE TABLE clusters AS
                    SELECT
                      {clusters_select}
                    FROM read_json_auto({_sql_str(str(clusters_path))})
                    ORDER BY id
                    """
                )
            else:
                con.execute(
                    "CREATE TABLE clusters ("
                    "cluster_index BIGINT, id VARCHAR, label VARCHAR, root_index BIGINT, "
                    "parent_cluster_index BIGINT, depth BIGINT, member_indices BIGINT[], "
                    "child_cluster_indices BIGINT[], boundary_counts_json VARCHAR, "
                    "contains_sorry BOOLEAN, contains_non_standard_axiom BOOLEAN, "
                    "contains_native_decide BOOLEAN)"
                )

            # --- modules -----------------------------------------------------
            if modules_path.exists() and modules_path.stat().st_size > 0:
                modules_select = _build_modules_select(con, modules_path)
                con.execute(
                    f"""
                    CREATE TABLE modules AS
                    SELECT
                      {modules_select}
                    FROM read_json_auto({_sql_str(str(modules_path))})
                    ORDER BY module
                    """
                )
            else:
                con.execute(
                    "CREATE TABLE modules ("
                    "module VARCHAR, file VARCHAR, node_count BIGINT, "
                    "declaration_count BIGINT, step_count BIGINT, is_project_module BOOLEAN)"
                )

            # --- deterministic Parquet exports -------------------------------
            _copy_parquet(con, "nodes", "id", out / "nodes.parquet")
            _copy_parquet(con, "edges", "from_id, to_id, kind", out / "edges.parquet")
            _copy_parquet(con, "clusters", "id", out / "clusters.parquet")
            _copy_parquet(con, "modules", "module", out / "modules.parquet")

            # --- indexes for fast local queries; canonical SQL tables ---------
            con.execute("CREATE UNIQUE INDEX idx_nodes_id ON nodes(id)")
            con.execute("CREATE INDEX idx_edges_from ON edges(from_id)")
            con.execute("CREATE INDEX idx_edges_to ON edges(to_id)")

            stats_row = con.execute(
                """
                SELECT
                  (SELECT count(*) FROM nodes),
                  (SELECT count(*) FROM edges),
                  (SELECT count(*) FROM edges WHERE kind = 'proof'),
                  (SELECT count(*) FROM edges WHERE kind = 'type'),
                  (SELECT count(*) FROM edges WHERE is_transitive),
                  (SELECT count(*) FROM clusters),
                  (SELECT count(*) FROM modules),
                  (SELECT count(*) FROM nodes WHERE is_landmark),
                  (SELECT count(*) FROM nodes WHERE is_plumbing),
                  (SELECT count(*) FROM nodes WHERE role <> 'step'),
                  (SELECT count(*) FROM nodes WHERE role = 'step')
                """
            ).fetchone()
            trust = _compute_index_trust(con)
            con.execute("CHECKPOINT")
        finally:
            con.close()

        stats = {
            "nodeCount": int(stats_row[0]),
            "edgeCount": int(stats_row[1]),
            "proofEdgeCount": int(stats_row[2]),
            "typeEdgeCount": int(stats_row[3]),
            "transitiveEdgeCount": int(stats_row[4]),
            "clusterCount": int(stats_row[5]),
            "moduleCount": int(stats_row[6]),
            "landmarkCount": int(stats_row[7]),
            "plumbingCount": int(stats_row[8]),
            "declarationCount": int(stats_row[9]),
            "stepCount": int(stats_row[10]),
        }
        tables = {}
        for name in ("nodes", "edges", "clusters", "modules"):
            p = out / f"{name}.parquet"
            tables[name] = {
                "file": p.name,
                "bytes": p.stat().st_size,
                "sha256": sha256_file(p),
            }
        meta_out = {
            "indexFormatVersion": INDEX_FORMAT_VERSION,
            "schemaVersion": str(meta_doc.get("schemaVersion", "3.0.0")),
            "generator": str(meta_doc.get("generator", "leanmaps-extractor")),
            "target": str(meta_doc.get("target", "")),
            "graphMeta": meta_doc.get("meta") or {},
            "stats": stats,
            "trustBoundary": trust,
            "tables": tables,
        }
        (out / "meta.json").write_text(canonical_json(meta_out), encoding="utf-8")
        return meta_out


def open_index(index_dir: str | Path) -> Any:
    duckdb = _require_duckdb()
    idx = Path(index_dir)
    if not idx.exists():
        raise ProofZoomError(f"index directory not found: {idx}")
    db_path = idx / "index.duckdb"
    if db_path.exists():
        con = duckdb.connect(str(db_path), read_only=True)
    else:
        con = duckdb.connect()
        for table in ("nodes", "edges", "clusters", "modules"):
            p = idx / f"{table}.parquet"
            if not p.exists():
                raise ProofZoomError(f"index is missing {p.name} in {idx}")
            con.execute(
                f"CREATE VIEW {table} AS SELECT * FROM read_parquet({_sql_str(str(p))})"
            )
    try:
        con.execute("SET threads = 1")
        con.execute("SET preserve_insertion_order = true")
    except Exception:
        pass
    return con


def _clean_signature_parts(sp: Any) -> dict[str, Any] | None:
    if not isinstance(sp, dict):
        return None
    if sp.get("binders") is not None or sp.get("conclusion") is not None:
        return {
            "binders": [str(x) for x in (sp.get("binders") or [])],
            "hypotheses": [str(x) for x in (sp.get("hypotheses") or [])],
            "conclusion": str(sp.get("conclusion") or ""),
        }
    if sp.get("params") is not None or sp.get("returnType") is not None:
        out = {
            "params": [str(x) for x in (sp.get("params") or [])],
            "returnType": str(sp.get("returnType") or ""),
        }
        if sp.get("bodyPreview") is not None:
            out["bodyPreview"] = str(sp["bodyPreview"])
        return out
    return None


def _parse_json_field(text: Any, default: Any = None) -> Any:
    if text is None:
        return default
    if isinstance(text, (dict, list, int, float, bool)):
        return text
    s = str(text)
    if s == "" or s == "null":
        return default
    try:
        return json.loads(s)
    except Exception:
        return default


def _node_from_index_row(cols: list[str], row: tuple[Any, ...]) -> tuple[int, dict[str, Any]]:
    r = dict(zip(cols, row))
    node: dict[str, Any] = {
        "id": str(r["id"]),
        "name": str(r["name"]),
        "role": str(r["role"]),
        "declarationKind": str(r["declaration_kind"]),
        "module": str(r["module"]),
        "isProjectLocal": bool(r["is_project_local"]),
        "source": _parse_json_field(r["source_json"], None),
        "statement": str(r["statement"] or ""),
        "axioms": sorted(str(x) for x in (r["axioms"] or [])),
        "nonStandardAxioms": sorted(str(x) for x in (r["non_standard_axioms"] or [])),
        "hasSorry": bool(r["has_sorry"]),
        "usesNativeDecide": bool(r["uses_native_decide"]),
        "isPlumbing": bool(r["is_plumbing"]),
        "plumbingReason": r["plumbing_reason"],
        "prominence": int(r["prominence"] or 0),
        "prominenceBreakdown": _parse_json_field(r["prominence_breakdown_json"], {}),
        "isLandmark": bool(r["is_landmark"]),
    }
    if r.get("source_snippet") is not None:
        node["sourceSnippet"] = str(r["source_snippet"])
    sig = _clean_signature_parts(_parse_json_field(r.get("signature_parts_json"), None))
    if sig is not None:
        node["signatureParts"] = sig
    if r.get("parent_decl") is not None:
        node["parentDecl"] = str(r["parent_decl"])
    if r.get("step_kind") is not None:
        node["stepKind"] = str(r["step_kind"])
    if r.get("step_order") is not None:
        node["stepOrder"] = int(r["step_order"])
    if r.get("label") is not None:
        node["label"] = str(r["label"])
    if r.get("step_name") is not None:
        node["stepName"] = str(r["step_name"])
    for src_key, dst_key in (
        ("state_before_json", "stateBefore"),
        ("state_after_json", "stateAfter"),
        ("state_diff_json", "stateDiff"),
    ):
        val = _parse_json_field(r.get(src_key), None)
        if val is not None:
            node[dst_key] = val
    return int(r["node_index"]), node


def load_index_graph(index_dir: str | Path) -> dict[str, Any]:
    idx = Path(index_dir)
    con = open_index(idx)
    try:
        cur = con.execute("SELECT * FROM nodes ORDER BY id")
        cols = [d[0] for d in cur.description]
        nodes: list[dict[str, Any]] = []
        idx_to_id: dict[int, str] = {}
        for row in cur.fetchall():
            node_index, node = _node_from_index_row(cols, row)
            nodes.append(node)
            idx_to_id[node_index] = node["id"]

        edges = [
            {
                "id": str(r[0]),
                "from": str(r[1]),
                "to": str(r[2]),
                "kind": str(r[3]),
                "isTransitive": bool(r[4]),
            }
            for r in con.execute(
                "SELECT id, from_id, to_id, kind, is_transitive "
                "FROM edges ORDER BY from_id, to_id, kind"
            ).fetchall()
        ]

        cluster_rows = con.execute("SELECT * FROM clusters ORDER BY id").fetchall()
        cluster_cols = [
            d[0] for d in con.execute("SELECT * FROM clusters LIMIT 0").description
        ]
        row_dicts = [dict(zip(cluster_cols, r)) for r in cluster_rows]
        cluster_idx_to_id = {int(r["cluster_index"]): str(r["id"]) for r in row_dicts}
        cluster_id_to_idx = {v: k for k, v in cluster_idx_to_id.items()}
        clusters: list[dict[str, Any]] = []
        for r in row_dicts:
            parent_idx = r.get("parent_cluster_index")
            parent_id = (
                cluster_idx_to_id.get(int(parent_idx))
                if parent_idx is not None
                else None
            )
            member_ids = [
                idx_to_id.get(int(i), "")
                for i in (r.get("member_indices") or [])
                if int(i) in idx_to_id
            ]
            child_ids = [
                cluster_idx_to_id.get(int(i), "")
                for i in (r.get("child_cluster_indices") or [])
                if int(i) in cluster_idx_to_id
            ]
            bc = _parse_json_field(r.get("boundary_counts_json"), None)
            if not isinstance(bc, dict):
                bc = {
                    "incoming": 0,
                    "outgoing": 0,
                    "incomingProof": 0,
                    "outgoingProof": 0,
                    "incomingType": 0,
                    "outgoingType": 0,
                }
            clusters.append(
                {
                    "id": str(r["id"]),
                    "label": str(r["label"]),
                    "rootId": idx_to_id.get(int(r["root_index"]), ""),
                    "parentClusterId": parent_id,
                    "depth": int(r["depth"]),
                    "memberIds": member_ids,
                    "childClusterIds": child_ids,
                    "boundaryCounts": bc,
                    "containsSorry": bool(r["contains_sorry"]),
                    "containsNonStandardAxiom": bool(
                        r["contains_non_standard_axiom"]
                    ),
                    "containsNativeDecide": bool(r["contains_native_decide"]),
                }
            )
        meta_doc = read_json_maybe_gzip(idx / "meta.json")
        meta = dict(meta_doc.get("graphMeta") or {})
        graph = {
            "schemaVersion": str(meta_doc.get("schemaVersion", "3.0.0")),
            "generator": str(meta_doc.get("generator", "leanmaps-extractor")),
            "target": str(meta_doc.get("target", "")),
            "nodes": nodes,
            "edges": edges,
            "landmarks": sorted(
                str(n["id"]) for n in nodes if bool(n.get("isLandmark"))
            ),
            "clusters": clusters,
            "meta": meta,
        }
        return normalize_graph_obj(graph)
    finally:
        con.close()


def _load_index_meta(index_dir: Path) -> dict[str, Any]:
    meta_path = index_dir / "meta.json"
    if not meta_path.exists():
        raise ProofZoomError(f"not a proofzoom index (missing meta.json): {index_dir}")
    return read_json_maybe_gzip(meta_path)


def index_stats(source: str | Path) -> dict[str, Any]:
    src = Path(source)
    if src.is_dir() and (
        (src / "index.duckdb").exists() or (src / "nodes.parquet").exists()
    ):
        meta = _load_index_meta(src)
        con = open_index(src)
        try:
            role_rows = con.execute(
                "SELECT role, count(*) FROM nodes GROUP BY role ORDER BY role"
            ).fetchall()
            module_count = int(
                con.execute("SELECT count(*) FROM modules").fetchone()[0]
            )
            trust = _compute_index_trust(con)
            stats_row = con.execute(
                """
                SELECT
                  (SELECT count(*) FROM nodes),
                  (SELECT count(*) FROM edges),
                  (SELECT count(*) FROM edges WHERE kind = 'proof'),
                  (SELECT count(*) FROM edges WHERE kind = 'type'),
                  (SELECT count(*) FROM edges WHERE is_transitive),
                  (SELECT count(*) FROM clusters),
                  (SELECT count(*) FROM modules),
                  (SELECT count(*) FROM nodes WHERE is_landmark),
                  (SELECT count(*) FROM nodes WHERE is_plumbing),
                  (SELECT count(*) FROM nodes WHERE role <> 'step'),
                  (SELECT count(*) FROM nodes WHERE role = 'step')
                """
            ).fetchone()
        finally:
            con.close()
        return {
            "sourceKind": "index",
            "schemaVersion": meta.get("schemaVersion", "3.0.0"),
            "target": meta.get("target", ""),
            "stats": {
                "nodeCount": int(stats_row[0]),
                "edgeCount": int(stats_row[1]),
                "proofEdgeCount": int(stats_row[2]),
                "typeEdgeCount": int(stats_row[3]),
                "transitiveEdgeCount": int(stats_row[4]),
                "clusterCount": int(stats_row[5]),
                "moduleCount": module_count,
                "landmarkCount": int(stats_row[7]),
                "plumbingCount": int(stats_row[8]),
                "declarationCount": int(stats_row[9]),
                "stepCount": int(stats_row[10]),
            },
            "roleCounts": {str(r): int(c) for r, c in role_rows},
            "trustBoundary": trust,
        }

    graph = load_graph_source(src)
    nodes = graph["nodes"]
    edges = graph["edges"]
    role_counts: dict[str, int] = {}
    for n in nodes:
        role = str(n.get("role", ""))
        role_counts[role] = role_counts.get(role, 0) + 1
    trust_kinds, compiler_axioms, nonstd = compute_trust_kinds_map(nodes)
    trust = trust_boundary_summary(nodes, trust_kinds, compiler_axioms, nonstd)
    return {
        "sourceKind": "graph",
        "schemaVersion": graph["schemaVersion"],
        "target": graph["target"],
        "stats": {
            "nodeCount": len(nodes),
            "edgeCount": len(edges),
            "proofEdgeCount": sum(1 for e in edges if e["kind"] == "proof"),
            "typeEdgeCount": sum(1 for e in edges if e["kind"] == "type"),
            "transitiveEdgeCount": sum(1 for e in edges if e["isTransitive"]),
            "clusterCount": len(graph["clusters"]),
            "moduleCount": len({str(n.get("module", "")) for n in nodes}),
            "landmarkCount": len(graph["landmarks"]),
            "plumbingCount": sum(1 for n in nodes if n.get("isPlumbing")),
            "declarationCount": sum(1 for n in nodes if n.get("role") != "step"),
            "stepCount": sum(1 for n in nodes if n.get("role") == "step"),
        },
        "roleCounts": {k: role_counts[k] for k in sorted(role_counts)},
        "trustBoundary": trust,
    }


def _create_reach_table(con: Any, table: str, seed: str, direction: str) -> None:
    exists = con.execute(
        "SELECT count(*) FROM nodes WHERE id = ?", [seed]
    ).fetchone()[0]
    if not exists:
        raise ProofZoomError(f"unknown seed node id: {seed}")
    if direction not in ("backward", "forward", "both"):
        raise ProofZoomError(
            f"invalid direction {direction!r}; expected backward, forward, or both"
        )
    branch_sql = {
        "backward": """
            WITH RECURSIVE reach(id) AS (
              SELECT CAST(? AS VARCHAR)
              UNION
              SELECT e.to_id FROM edges e JOIN reach r ON e.from_id = r.id
            )
            SELECT id FROM reach
        """,
        "forward": """
            WITH RECURSIVE reach(id) AS (
              SELECT CAST(? AS VARCHAR)
              UNION
              SELECT e.from_id FROM edges e JOIN reach r ON e.to_id = r.id
            )
            SELECT id FROM reach
        """,
    }
    if direction in branch_sql:
        con.execute(
            f"CREATE TEMP TABLE {table} AS " + branch_sql[direction], [seed]
        )
    else:
        con.execute(f"CREATE TEMP TABLE {table} (id VARCHAR)")
        for d in ("backward", "forward"):
            con.execute(
                f"INSERT INTO {table} " + branch_sql[d], [seed]
            )


def _reachable_ids_sql(con: Any, seed: str, direction: str) -> list[str]:
    exists = con.execute(
        "SELECT count(*) FROM nodes WHERE id = ?", [seed]
    ).fetchone()[0]
    if not exists:
        raise ProofZoomError(f"unknown seed node id: {seed}")
    if direction not in ("backward", "forward", "both"):
        raise ProofZoomError(
            f"invalid direction {direction!r}; expected backward, forward, or both"
        )

    def one(d: str) -> set[str]:
        if d == "backward":
            sql = """
                WITH RECURSIVE reach(id) AS (
                  SELECT CAST(? AS VARCHAR)
                  UNION
                  SELECT e.to_id FROM edges e JOIN reach r ON e.from_id = r.id
                )
                SELECT id FROM reach
            """
        else:
            sql = """
                WITH RECURSIVE reach(id) AS (
                  SELECT CAST(? AS VARCHAR)
                  UNION
                  SELECT e.from_id FROM edges e JOIN reach r ON e.to_id = r.id
                )
                SELECT id FROM reach
            """
        return {str(r[0]) for r in con.execute(sql, [seed]).fetchall()}

    if direction == "both":
        out = one("backward") | one("forward")
    else:
        out = one(direction)
    return sorted(out)


def _reachable_ids_graph(graph: dict[str, Any], seed: str, direction: str) -> list[str]:
    node_ids = {str(n["id"]) for n in graph["nodes"]}
    if seed not in node_ids:
        raise ProofZoomError(f"unknown seed node id: {seed}")
    if direction not in ("backward", "forward", "both"):
        raise ProofZoomError(
            f"invalid direction {direction!r}; expected backward, forward, or both"
        )
    out_adj: dict[str, list[str]] = {}
    in_adj: dict[str, list[str]] = {}
    for e in graph["edges"]:
        out_adj.setdefault(str(e["from"]), []).append(str(e["to"]))
        in_adj.setdefault(str(e["to"]), []).append(str(e["from"]))

    def walk(adj: dict[str, list[str]]) -> set[str]:
        seen = {seed}
        stack = [seed]
        while stack:
            u = stack.pop()
            for v in adj.get(u, []):
                if v not in seen:
                    seen.add(v)
                    stack.append(v)
        return seen

    if direction == "backward":
        seen = walk(out_adj)
    elif direction == "forward":
        seen = walk(in_adj)
    else:
        seen = walk(out_adj) | walk(in_adj)
    return sorted(seen)


def reachable_ids(source: str | Path, seed: str, direction: str) -> list[str]:
    src = Path(source)
    if src.is_dir() and (
        (src / "index.duckdb").exists() or (src / "nodes.parquet").exists()
    ):
        con = open_index(src)
        try:
            return _reachable_ids_sql(con, seed, direction)
        finally:
            con.close()
    graph = load_graph_source(src)
    return _reachable_ids_graph(graph, seed, direction)


def slice_graph(
    source: str | Path, seed: str, direction: str
) -> dict[str, Any]:
    src = Path(source)
    if src.is_dir() and (
        (src / "index.duckdb").exists() or (src / "nodes.parquet").exists()
    ):
        con = open_index(src)
        try:
            _create_reach_table(con, "reach_ids", seed, direction)
            cur = con.execute(
                """
                SELECT n.* FROM nodes n JOIN reach_ids r ON n.id = r.id
                ORDER BY n.id
                """
            )
            cols = [d[0] for d in cur.description]
            nodes = [
                _node_from_index_row(cols, row)[1] for row in cur.fetchall()
            ]
            edges = [
                {
                    "id": str(r[0]),
                    "from": str(r[1]),
                    "to": str(r[2]),
                    "kind": str(r[3]),
                    "isTransitive": bool(r[4]),
                }
                for r in con.execute(
                    """
                    SELECT e.id, e.from_id, e.to_id, e.kind, e.is_transitive
                    FROM edges e
                    JOIN reach_ids fr ON e.from_id = fr.id
                    JOIN reach_ids tr ON e.to_id = tr.id
                    ORDER BY e.from_id, e.to_id, e.kind
                    """
                ).fetchall()
            ]
            meta_doc = _load_index_meta(src)
        finally:
            con.close()
        nodes.sort(key=lambda n: n["id"])
        return {
            "seed": seed,
            "direction": direction,
            "target": str(meta_doc.get("target", "")),
            "schemaVersion": str(meta_doc.get("schemaVersion", "3.0.0")),
            "nodeCount": len(nodes),
            "edgeCount": len(edges),
            "nodes": nodes,
            "edges": edges,
        }

    graph = load_graph_source(src)
    ids = set(_reachable_ids_graph(graph, seed, direction))
    nodes = sorted(
        [n for n in graph["nodes"] if str(n["id"]) in ids],
        key=lambda n: str(n["id"]),
    )
    edges = [
        e
        for e in graph["edges"]
        if str(e["from"]) in ids and str(e["to"]) in ids
    ]
    return {
        "seed": seed,
        "direction": direction,
        "target": graph["target"],
        "schemaVersion": graph["schemaVersion"],
        "nodeCount": len(nodes),
        "edgeCount": len(edges),
        "nodes": nodes,
        "edges": edges,
    }


def _bfs_path(
    adjacency: dict[str, list[str]], start: str, goal: str
) -> list[str] | None:
    if start == goal:
        return [start]
    from collections import deque

    parent: dict[str, str] = {}
    seen = {start}
    q = deque([start])
    while q:
        u = q.popleft()
        for v in adjacency.get(u, []):
            if v in seen:
                continue
            parent[v] = u
            if v == goal:
                path = [goal]
                cur = goal
                while cur in parent:
                    cur = parent[cur]
                    path.append(cur)
                path.reverse()
                return path
            seen.add(v)
            q.append(v)
    return None


def shortest_path(
    source: str | Path, from_id: str, to_id: str, direction: str = "backward"
) -> dict[str, Any]:
    if direction not in ("backward", "forward"):
        raise ProofZoomError("path direction must be backward or forward")
    src = Path(source)
    if src.is_dir() and (
        (src / "index.duckdb").exists() or (src / "nodes.parquet").exists()
    ):
        con = open_index(src)
        try:
            known = {
                str(r[0])
                for r in con.execute(
                    "SELECT id FROM nodes WHERE id IN (?, ?)", [from_id, to_id]
                ).fetchall()
            }
            if from_id not in known or to_id not in known:
                missing = sorted({from_id, to_id} - known)
                raise ProofZoomError(f"unknown node id: {', '.join(missing)}")
            if direction == "backward":
                rows = con.execute(
                    "SELECT from_id, to_id FROM edges ORDER BY from_id, to_id"
                ).fetchall()
                adj: dict[str, list[str]] = {}
                for a, b in rows:
                    adj.setdefault(str(a), []).append(str(b))
            else:
                rows = con.execute(
                    "SELECT to_id, from_id FROM edges ORDER BY to_id, from_id"
                ).fetchall()
                adj = {}
                for a, b in rows:
                    adj.setdefault(str(a), []).append(str(b))
        finally:
            con.close()
    else:
        graph = load_graph_source(src)
        ids = {str(n["id"]) for n in graph["nodes"]}
        missing = sorted({from_id, to_id} - ids)
        if missing:
            raise ProofZoomError(f"unknown node id: {', '.join(missing)}")
        adj = {}
        for e in graph["edges"]:
            a, b = (
                (str(e["from"]), str(e["to"]))
                if direction == "backward"
                else (str(e["to"]), str(e["from"]))
            )
            adj.setdefault(a, []).append(b)
        for k in adj:
            adj[k].sort()
    path = _bfs_path(adj, from_id, to_id)
    return {
        "from": from_id,
        "to": to_id,
        "direction": direction,
        "found": path is not None,
        "length": (len(path) - 1) if path is not None else 0,
        "path": path or [],
    }


def trust_report(source: str | Path) -> dict[str, Any]:
    src = Path(source)
    if src.is_dir() and (
        (src / "index.duckdb").exists() or (src / "nodes.parquet").exists()
    ):
        meta = _load_index_meta(src)
        target = str(meta.get("target", ""))
        con = open_index(src)
        try:
            rows = con.execute(
                "SELECT id, name, role, module, axioms, non_standard_axioms, "
                "has_sorry, uses_native_decide FROM nodes ORDER BY id"
            ).fetchall()
            nodes = [
                {
                    "id": str(r[0]),
                    "name": str(r[1]),
                    "role": str(r[2]),
                    "module": str(r[3]),
                    "axioms": sorted(str(x) for x in (r[4] or [])),
                    "nonStandardAxioms": sorted(str(x) for x in (r[5] or [])),
                    "hasSorry": bool(r[6]),
                    "usesNativeDecide": bool(r[7]),
                }
                for r in rows
            ]
            edges = [
                (str(a), str(b))
                for a, b in con.execute(
                    "SELECT from_id, to_id FROM edges ORDER BY from_id, to_id"
                ).fetchall()
            ]
        finally:
            con.close()
    else:
        graph = load_graph_source(src)
        target = str(graph["target"])
        nodes = [
            {
                "id": str(n["id"]),
                "name": str(n.get("name", n["id"])),
                "role": str(n.get("role", "")),
                "module": str(n.get("module", "")),
                "axioms": sorted(str(x) for x in (n.get("axioms") or [])),
                "nonStandardAxioms": sorted(
                    str(x) for x in (n.get("nonStandardAxioms") or [])
                ),
                "hasSorry": bool(n.get("hasSorry", False)),
                "usesNativeDecide": bool(n.get("usesNativeDecide", False)),
            }
            for n in sorted(graph["nodes"], key=lambda x: str(x["id"]))
        ]
        edges = [
            (str(e["from"]), str(e["to"]))
            for e in sorted(
                graph["edges"], key=lambda e: (e["from"], e["to"], e["kind"])
            )
        ]
    if not any(n["id"] == target for n in nodes):
        raise ProofZoomError(f"target node {target} is not present in the index")

    trust_kinds, compiler_axioms, nonstd = compute_trust_kinds_map(nodes)
    by_id = {n["id"]: n for n in nodes}
    adj: dict[str, list[str]] = {}
    for a, b in edges:
        adj.setdefault(a, []).append(b)
    for k in adj:
        adj[k] = sorted(set(adj[k]))

    from collections import deque

    dist: dict[str, int] = {target: 0}
    parent: dict[str, str] = {}
    q = deque([target])
    while q:
        u = q.popleft()
        for v in adj.get(u, []):
            if v in dist:
                continue
            dist[v] = dist[u] + 1
            parent[v] = u
            q.append(v)

    def path_to_target(nid: str) -> tuple[list[str] | None, int | None]:
        if nid not in dist:
            return None, None
        path = [target]
        # rebuild target -> ... -> nid
        chain = [nid]
        cur = nid
        while cur in parent:
            cur = parent[cur]
            chain.append(cur)
        chain.reverse()
        return list(reversed(chain)), dist[nid]

    trust_nodes = []
    for nid in sorted(trust_kinds):
        n = by_id.get(nid)
        if n is None:
            continue
        path_to, distance = path_to_target(nid)
        trust_nodes.append(
            {
                "id": nid,
                "name": n["name"],
                "role": n["role"],
                "module": n["module"],
                "kinds": trust_kinds[nid],
                "axioms": n["axioms"],
                "nonStandardAxioms": n["nonStandardAxioms"],
                "hasSorry": n["hasSorry"],
                "usesNativeDecide": n["usesNativeDecide"],
                "reachableFromTarget": path_to is not None,
                "distanceToTarget": distance,
                "pathToTarget": path_to,
            }
        )
    by_kind = {
        kind: sorted(
            tid for tid, kinds in trust_kinds.items() if kind in kinds
        )
        for kind in ("native_decide", "non_standard_axiom", "sorry")
    }
    return {
        "reportFormatVersion": "1.0.0",
        "target": target,
        "counts": {
            "totalTrustNodes": len(trust_kinds),
            "reachableTrustNodes": sum(
                1 for n in trust_nodes if n["reachableFromTarget"]
            ),
            "sorryNodes": len(by_kind["sorry"]),
            "nativeDecideNodes": len(by_kind["native_decide"]),
            "nonStandardAxiomNodes": len(by_kind["non_standard_axiom"]),
            "compilerTrustAxioms": compiler_axioms,
            "nonStandardAxioms": nonstd,
        },
        "nodes": trust_nodes,
        "byKind": by_kind,
    }
