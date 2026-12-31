"""Shared deterministic helpers for the proofzoom offline indexer and brief tools.

No network access, no LLM calls, and no timestamps or absolute paths are ever
written into canonical outputs. Canonical JSON uses sorted keys, two-space
indentation, UTF-8, and a trailing newline.
"""

from __future__ import annotations

import gzip
import hashlib
import json
import re
from pathlib import Path
from typing import Any, Iterable

INDEX_FORMAT_VERSION = "1.0.0"
PLAN_FORMAT_VERSION = "1.0.0"
CHECK_FORMAT_VERSION = "1.0.0"
DIFF_FORMAT_VERSION = "1.0.0"
STREAM_FORMAT_VERSION = "1.0.0"
BUNDLE_FORMAT_VERSION = "1.0.0"

TIER_FULL = "full"
TIER_DIGEST = "digest"
TIER_STUB = "stub"
TIER_OMITTED = "omitted"
TIER_ORDER = (TIER_FULL, TIER_DIGEST, TIER_STUB)

TRUST_KIND_ORDER = ("native_decide", "non_standard_axiom", "sorry")
FIXED_NATIVE_TRUST_AXIOMS = ("Lean.ofReduceBool", "Lean.trustCompiler")


class ProofZoomError(RuntimeError):
    """User-facing CLI error."""


class BudgetError(ProofZoomError):
    """Deterministic budget failure with the computed minimum required budget."""

    def __init__(self, minimum_tokens: int, requested_tokens: int, detail: str = "") -> None:
        self.minimum_tokens = minimum_tokens
        self.requested_tokens = requested_tokens
        suffix = f" ({detail})" if detail else ""
        super().__init__(
            f"minimum required token budget is {minimum_tokens} tokens; "
            f"requested {requested_tokens}{suffix}"
        )


def canonical_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, indent=2, ensure_ascii=False) + "\n"


def compact_json(obj: Any) -> str:
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def estimate_tokens(text: str) -> int:
    """Deterministic offline token estimate: ceil(UTF-8 byte length / 4).

    This is intentionally simple, dependency-free, and cross-language
    reproducible (TypeScript uses TextEncoder byte length). It is an
    approximation, not a model tokenizer; budget accounting is exact with
    respect to this documented estimator.
    """
    if not text:
        return 0
    return (len(text.encode("utf-8")) + 3) // 4


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def read_json_maybe_gzip(path: Path) -> Any:
    raw = path.read_bytes()
    if len(raw) >= 2 and raw[0] == 0x1F and raw[1] == 0x8B:
        raw = gzip.decompress(raw)
    return json.loads(raw.decode("utf-8"))


def read_gzip_json(path: Path) -> Any:
    with gzip.open(path, "rt", encoding="utf-8") as fh:
        return json.load(fh)


def is_native_decide_trust_name(name: str) -> bool:
    if name in FIXED_NATIVE_TRUST_AXIOMS:
        return True
    if "_native" in name.split("."):
        return True
    return "_native.native_decide" in name or "_native.nativeDecide" in name


def compute_trust_kinds_map(
    nodes: Iterable[dict[str, Any]],
) -> tuple[dict[str, list[str]], list[str], list[str]]:
    """Return (node_id -> sorted trust kinds, compilerTrustAxioms, nonStandardAxioms)."""
    node_list = list(nodes)
    nonstandard_names: set[str] = set()
    for n in node_list:
        for ax in n.get("nonStandardAxioms") or []:
            if isinstance(ax, str) and ax:
                nonstandard_names.add(ax)
    trust: dict[str, list[str]] = {}
    compiler_axioms: set[str] = set()
    for n in node_list:
        nid = str(n.get("id", ""))
        name = str(n.get("name", nid))
        role = str(n.get("role", ""))
        axioms = [str(a) for a in (n.get("axioms") or []) if isinstance(a, str)]
        nonstd = [str(a) for a in (n.get("nonStandardAxioms") or []) if isinstance(a, str)]
        kinds: set[str] = set()
        if (
            bool(n.get("hasSorry"))
            or role == "sorry"
            or name == "sorryAx"
            or nid == "sorryAx"
            or "sorryAx" in axioms
        ):
            kinds.add("sorry")
        native_names = [name] + axioms
        if bool(n.get("usesNativeDecide")) or any(
            is_native_decide_trust_name(a) for a in native_names
        ):
            kinds.add("native_decide")
        if nonstd or (role == "axiom" and name in nonstandard_names):
            kinds.add("non_standard_axiom")
        if names_native := [a for a in native_names if is_native_decide_trust_name(a)]:
            for a in names_native:
                compiler_axioms.add(a)
        if role == "axiom" and is_native_decide_trust_name(name):
            compiler_axioms.add(name)
        if kinds:
            trust[nid] = sorted(kinds)
    return trust, sorted(compiler_axioms), sorted(nonstandard_names)


def trust_boundary_summary(
    nodes: Iterable[dict[str, Any]],
    trust_kinds: dict[str, list[str]] | None = None,
    compiler_axioms: list[str] | None = None,
    nonstandard_axioms: list[str] | None = None,
) -> dict[str, Any]:
    node_list = list(nodes)
    if trust_kinds is None or compiler_axioms is None or nonstandard_axioms is None:
        trust_kinds, compiler_axioms, nonstandard_axioms = compute_trust_kinds_map(node_list)
    sorry_count = sum(
        1
        for n in node_list
        if "sorry" in trust_kinds.get(str(n.get("id", "")), [])
    )
    native_count = sum(
        1
        for n in node_list
        if "native_decide" in trust_kinds.get(str(n.get("id", "")), [])
    )
    nonstandard_count = sum(
        1
        for n in node_list
        if "non_standard_axiom" in trust_kinds.get(str(n.get("id", "")), [])
    )
    return {
        "hasSorry": sorry_count > 0,
        "containsNonStandardAxiom": nonstandard_count > 0,
        "usesNativeDecide": native_count > 0,
        "sorryNodeCount": sorry_count,
        "nativeDecideNodeCount": native_count,
        "nonStandardAxiomNodeCount": nonstandard_count,
        "compilerTrustAxioms": compiler_axioms,
        "nonStandardAxioms": nonstandard_axioms,
    }


def _default_boundary_counts() -> dict[str, int]:
    return {
        "incoming": 0,
        "outgoing": 0,
        "incomingProof": 0,
        "outgoingProof": 0,
        "incomingType": 0,
        "outgoingType": 0,
    }


def normalize_graph_obj(obj: dict[str, Any], *, legacy_defaults: bool = True) -> dict[str, Any]:
    """Normalize a v1.1-v3 graph (or reconstructed bundle graph) into canonical shape."""
    nodes: list[dict[str, Any]] = []
    for raw in obj.get("nodes", []):
        n = dict(raw)
        n.setdefault("id", n.get("name", ""))
        n.setdefault("name", n.get("id", ""))
        n.setdefault("role", "local")
        n.setdefault("declarationKind", "theorem")
        n.setdefault("module", "")
        n.setdefault("isProjectLocal", False)
        n.setdefault("source", None)
        n.setdefault("statement", "")
        n.setdefault("axioms", [])
        n.setdefault("nonStandardAxioms", [])
        n.setdefault("hasSorry", False)
        if legacy_defaults:
            n.setdefault("usesNativeDecide", False)
        n.setdefault("isPlumbing", False)
        n.setdefault("plumbingReason", None)
        n.setdefault("prominence", 0)
        n.setdefault(
            "prominenceBreakdown",
            {
                "dominatorSubtreeSize": 1,
                "subtreeScore": 0,
                "proofFanIn": 0,
                "fanInScore": 0,
                "localScore": 0,
                "hiddenProofSize": 0,
                "statementComplexity": 1,
                "compressionRatio": 0,
            },
        )
        n.setdefault("isLandmark", False)
        n["axioms"] = sorted(str(a) for a in (n.get("axioms") or []))
        n["nonStandardAxioms"] = sorted(
            str(a) for a in (n.get("nonStandardAxioms") or [])
        )
        nodes.append(n)
    nodes.sort(key=lambda n: str(n["id"]))

    edges: list[dict[str, Any]] = []
    for raw in obj.get("edges", []):
        e = dict(raw)
        e.setdefault("from", e.get("fromId", ""))
        e.setdefault("to", e.get("toId", ""))
        e.setdefault("kind", "proof")
        e.setdefault("isTransitive", False)
        e.setdefault("id", f"{e['from']}:{e['kind']}:{e['to']}")
        edges.append(
            {
                "id": str(e["id"]),
                "from": str(e["from"]),
                "to": str(e["to"]),
                "kind": str(e["kind"]),
                "isTransitive": bool(e["isTransitive"]),
            }
        )
    edges.sort(key=lambda e: (e["from"], e["to"], e["kind"]))

    clusters: list[dict[str, Any]] = []
    for raw in obj.get("clusters", []):
        c = dict(raw)
        c.setdefault("id", "")
        c.setdefault("label", c.get("rootId", ""))
        c.setdefault("rootId", c.get("rootIndex", ""))
        c.setdefault("parentClusterId", None)
        c.setdefault("depth", 0)
        c.setdefault("memberIds", [])
        c.setdefault("childClusterIds", [])
        c.setdefault("boundaryCounts", _default_boundary_counts())
        c.setdefault("containsSorry", False)
        c.setdefault("containsNonStandardAxiom", False)
        c.setdefault("containsNativeDecide", False)
        c["memberIds"] = sorted(str(x) for x in (c.get("memberIds") or []))
        c["childClusterIds"] = sorted(str(x) for x in (c.get("childClusterIds") or []))
        clusters.append(c)
    clusters.sort(key=lambda c: str(c["id"]))

    meta = dict(obj.get("meta") or obj.get("metaInfo") or {})
    meta.setdefault("nodeCount", len(nodes))
    meta.setdefault("edgeCount", len(edges))
    meta.setdefault("plumbingCount", sum(1 for n in nodes if n.get("isPlumbing")))
    meta.setdefault(
        "transitiveEdgeCount", sum(1 for e in edges if e.get("isTransitive"))
    )
    meta.setdefault("clusterCount", len(clusters))
    meta.setdefault("landmarkCount", len(obj.get("landmarks", [])))
    meta.setdefault("modules", [])
    meta.setdefault("toolchain", "")
    meta.setdefault("leanVersion", "")
    meta["modules"] = sorted(str(m) for m in (meta.get("modules") or []))

    return {
        "schemaVersion": str(obj.get("schemaVersion", "3.0.0")),
        "generator": str(obj.get("generator", "leanmaps-extractor")),
        "target": str(obj.get("target", "")),
        "nodes": nodes,
        "edges": edges,
        "landmarks": sorted(str(x) for x in (obj.get("landmarks") or [])),
        "clusters": clusters,
        "meta": meta,
    }


def _node_from_skeleton(
    node: dict[str, Any], node_ids: list[str]
) -> dict[str, Any]:
    out: dict[str, Any] = {
        "id": node["id"],
        "name": node.get("name", node["id"]),
        "role": node.get("role", "local"),
        "declarationKind": node.get("declarationKind", "theorem"),
        "module": node.get("module", ""),
        "isProjectLocal": bool(node.get("isProjectLocal", False)),
        "source": node.get("source"),
        "statement": node.get("statement", node.get("statementPreview", "")),
        "axioms": list(node.get("axioms") or []),
        "nonStandardAxioms": list(node.get("nonStandardAxioms") or []),
        "hasSorry": bool(node.get("hasSorry", False)),
        "usesNativeDecide": bool(node.get("usesNativeDecide", False)),
        "isPlumbing": bool(node.get("isPlumbing", False)),
        "plumbingReason": node.get("plumbingReason"),
        "prominence": int(node.get("prominence", 0)),
        "prominenceBreakdown": node.get("prominenceBreakdown", {}),
        "isLandmark": bool(node.get("isLandmark", False)),
    }
    if "parentIndex" in node and node["parentIndex"] is not None:
        idx = int(node["parentIndex"])
        if 0 <= idx < len(node_ids):
            out["parentDecl"] = node_ids[idx]
    for key in ("stepKind", "stepOrder", "label", "stepName"):
        if key in node:
            out[key] = node[key]
    return out


def load_bundle_graph(bundle_dir: Path) -> dict[str, Any]:
    manifest = read_json_maybe_gzip(bundle_dir / "manifest.json")
    skeleton_file = manifest.get("skeleton", {}).get("file", "skeleton.json.gz")
    skeleton = read_gzip_json(bundle_dir / skeleton_file)
    skeleton_nodes = sorted(skeleton["nodes"], key=lambda n: int(n["index"]))
    node_ids = [str(n["id"]) for n in skeleton_nodes]
    nodes: list[dict[str, Any]] = [
        _node_from_skeleton(n, node_ids) for n in skeleton_nodes
    ]

    # Merge every detail shard offline (the indexer needs complete statements).
    details_by_index: dict[int, dict[str, Any]] = {}
    for mod in manifest.get("modules", []):
        rel = mod.get("file")
        if not rel:
            continue
        shard = read_gzip_json(bundle_dir / rel)
        for detail in shard.get("nodes", []):
            details_by_index[int(detail["index"])] = detail
    for idx, detail in details_by_index.items():
        if idx < 0 or idx >= len(nodes):
            continue
        node = nodes[idx]
        if detail.get("id") != node["id"]:
            continue
        node["statement"] = detail.get("statement", node.get("statement", ""))
        for key in (
            "sourceSnippet",
            "signatureParts",
            "stateBefore",
            "stateAfter",
            "stateDiff",
        ):
            if key in detail:
                node[key] = detail[key]

    edges: list[dict[str, Any]] = []
    for edge in skeleton.get("edges", []):
        from_idx, to_idx, flags = int(edge[0]), int(edge[1]), int(edge[2])
        if not (0 <= from_idx < len(node_ids) and 0 <= to_idx < len(node_ids)):
            continue
        kind = "proof" if (flags & 1) == 1 else "type"
        is_transitive = (flags & 2) == 2
        frm, to = node_ids[from_idx], node_ids[to_idx]
        edges.append(
            {
                "id": f"{frm}:{kind}:{to}",
                "from": frm,
                "to": to,
                "kind": kind,
                "isTransitive": is_transitive,
            }
        )

    skeleton_clusters = skeleton.get("clusters", [])
    cluster_ids = [str(c["id"]) for c in skeleton_clusters]
    clusters: list[dict[str, Any]] = []
    for c in skeleton_clusters:
        root_idx = int(c["rootIndex"])
        parent_idx = c.get("parentClusterIndex")
        parent_id = (
            cluster_ids[int(parent_idx)]
            if parent_idx is not None
            and 0 <= int(parent_idx) < len(cluster_ids)
            else None
        )
        member_ids = [
            node_ids[int(i)]
            for i in c.get("memberIndices", [])
            if 0 <= int(i) < len(node_ids)
        ]
        child_ids = [
            cluster_ids[int(i)]
            for i in c.get("childClusterIndices", [])
            if 0 <= int(i) < len(cluster_ids)
        ]
        clusters.append(
            {
                "id": c["id"],
                "label": c.get("label", c["id"]),
                "rootId": node_ids[root_idx] if 0 <= root_idx < len(node_ids) else "",
                "parentClusterId": parent_id,
                "depth": int(c.get("depth", 0)),
                "memberIds": member_ids,
                "childClusterIds": child_ids,
                "boundaryCounts": c.get(
                    "boundaryCounts", _default_boundary_counts()
                ),
                "containsSorry": bool(c.get("containsSorry", False)),
                "containsNonStandardAxiom": bool(
                    c.get("containsNonStandardAxiom", False)
                ),
                "containsNativeDecide": bool(c.get("containsNativeDecide", False)),
            }
        )

    meta = dict(skeleton.get("meta") or {})
    meta["modules"] = sorted(
        m["module"]
        for m in manifest.get("modules", [])
        if m.get("isProjectModule")
    )
    graph = {
        "schemaVersion": str(skeleton.get("schemaVersion", "3.0.0")),
        "generator": str(skeleton.get("generator", "leanmaps-extractor")),
        "target": str(skeleton.get("target", manifest.get("target", ""))),
        "nodes": nodes,
        "edges": edges,
        "landmarks": [
            node_ids[int(i)]
            for i in skeleton.get("landmarks", [])
            if 0 <= int(i) < len(node_ids)
        ],
        "clusters": clusters,
        "meta": meta,
    }
    return normalize_graph_obj(graph)


def load_ndjson_stream_graph(stream_dir: Path) -> dict[str, Any]:
    nodes_by_index: dict[int, dict[str, Any]] = {}
    with (stream_dir / "nodes.ndjson").open("r", encoding="utf-8") as fh:
        for line in fh:
            line = line.strip()
            if not line:
                continue
            rec = json.loads(line)
            idx = int(rec.pop("index", len(nodes_by_index)))
            nodes_by_index[idx] = rec
    node_ids = [str(nodes_by_index[i]["id"]) for i in sorted(nodes_by_index)]
    ordered = [nodes_by_index[i] for i in sorted(nodes_by_index)]

    edges: list[dict[str, Any]] = []
    edges_path = stream_dir / "edges.ndjson"
    if edges_path.exists():
        with edges_path.open("r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                e = json.loads(line)
                fi, ti = int(e["fromIndex"]), int(e["toIndex"])
                if not (0 <= fi < len(node_ids) and 0 <= ti < len(node_ids)):
                    continue
                frm, to = node_ids[fi], node_ids[ti]
                kind = str(e.get("kind", "proof"))
                edges.append(
                    {
                        "id": f"{frm}:{kind}:{to}",
                        "from": frm,
                        "to": to,
                        "kind": kind,
                        "isTransitive": bool(e.get("isTransitive", False)),
                    }
                )

    clusters: list[dict[str, Any]] = []
    clusters_path = stream_dir / "clusters.ndjson"
    cluster_rows: list[dict[str, Any]] = []
    if clusters_path.exists():
        with clusters_path.open("r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if line:
                    cluster_rows.append(json.loads(line))
    cluster_ids = [str(c["id"]) for c in cluster_rows]
    for c in cluster_rows:
        root_idx = int(c.get("rootIndex", 0))
        parent_idx = c.get("parentClusterIndex")
        parent_id = (
            cluster_ids[int(parent_idx)]
            if parent_idx is not None
            and 0 <= int(parent_idx) < len(cluster_ids)
            else None
        )
        member_ids = [
            node_ids[int(i)]
            for i in c.get("memberIndices", [])
            if 0 <= int(i) < len(node_ids)
        ]
        child_ids = [
            cluster_ids[int(i)]
            for i in c.get("childClusterIndices", [])
            if 0 <= int(i) < len(cluster_ids)
        ]
        clusters.append(
            {
                "id": c["id"],
                "label": c.get("label", c["id"]),
                "rootId": node_ids[root_idx] if 0 <= root_idx < len(node_ids) else "",
                "parentClusterId": parent_id,
                "depth": int(c.get("depth", 0)),
                "memberIds": member_ids,
                "childClusterIds": child_ids,
                "boundaryCounts": c.get("boundaryCounts", _default_boundary_counts()),
                "containsSorry": bool(c.get("containsSorry", False)),
                "containsNonStandardAxiom": bool(
                    c.get("containsNonStandardAxiom", False)
                ),
                "containsNativeDecide": bool(c.get("containsNativeDecide", False)),
            }
        )

    meta_doc = read_json_maybe_gzip(stream_dir / "meta.json")
    graph = {
        "schemaVersion": str(meta_doc.get("schemaVersion", "3.0.0")),
        "generator": str(meta_doc.get("generator", "leanmaps-extractor")),
        "target": str(meta_doc.get("target", "")),
        "nodes": ordered,
        "edges": edges,
        "landmarks": sorted(
            str(n["id"]) for n in ordered if bool(n.get("isLandmark", False))
        ),
        "clusters": clusters,
        "meta": meta_doc.get("meta") or {},
    }
    return normalize_graph_obj(graph)


def load_graph_json_file(path: Path) -> dict[str, Any]:
    obj = read_json_maybe_gzip(path)
    if not isinstance(obj, dict):
        raise ProofZoomError(f"expected a graph JSON object in {path}")
    return normalize_graph_obj(obj)


def write_graph_streams(graph: dict[str, Any], out_dir: Path) -> None:
    """Write normalized graph as canonical streaming NDJSON files."""
    out_dir.mkdir(parents=True, exist_ok=True)
    nodes = sorted(graph["nodes"], key=lambda n: str(n["id"]))
    node_index = {str(n["id"]): i for i, n in enumerate(nodes)}
    edges = sorted(graph["edges"], key=lambda e: (e["from"], e["to"], e["kind"]))
    clusters = sorted(graph["clusters"], key=lambda c: str(c["id"]))
    cluster_index = {str(c["id"]): i for i, c in enumerate(clusters)}

    with (out_dir / "nodes.ndjson").open("w", encoding="utf-8") as fh:
        for i, n in enumerate(nodes):
            rec = dict(n)
            rec["index"] = i
            fh.write(compact_json(rec) + "\n")
    with (out_dir / "edges.ndjson").open("w", encoding="utf-8") as fh:
        for e in edges:
            rec = {
                "fromIndex": node_index.get(str(e["from"]), 0),
                "toIndex": node_index.get(str(e["to"]), 0),
                "kind": str(e.get("kind", "proof")),
                "isTransitive": bool(e.get("isTransitive", False)),
            }
            fh.write(compact_json(rec) + "\n")
    with (out_dir / "clusters.ndjson").open("w", encoding="utf-8") as fh:
        for i, c in enumerate(clusters):
            parent = c.get("parentClusterId")
            rec = {
                "index": i,
                "id": str(c["id"]),
                "label": str(c.get("label", c["id"])),
                "rootIndex": node_index.get(str(c.get("rootId", "")), 0),
                "parentClusterIndex": (
                    cluster_index.get(str(parent)) if parent is not None else None
                ),
                "depth": int(c.get("depth", 0)),
                "memberIndices": [
                    node_index[str(m)]
                    for m in c.get("memberIds", [])
                    if str(m) in node_index
                ],
                "childClusterIndices": [
                    cluster_index[str(ch)]
                    for ch in c.get("childClusterIds", [])
                    if str(ch) in cluster_index
                ],
                "boundaryCounts": c.get(
                    "boundaryCounts", _default_boundary_counts()
                ),
                "containsSorry": bool(c.get("containsSorry", False)),
                "containsNonStandardAxiom": bool(
                    c.get("containsNonStandardAxiom", False)
                ),
                "containsNativeDecide": bool(c.get("containsNativeDecide", False)),
            }
            fh.write(compact_json(rec) + "\n")

    module_stats: dict[str, dict[str, Any]] = {}
    for n in nodes:
        mod = str(n.get("module", ""))
        entry = module_stats.setdefault(
            mod,
            {
                "module": mod,
                "file": "",
                "nodeCount": 0,
                "declarationCount": 0,
                "stepCount": 0,
                "isProjectModule": False,
            },
        )
        entry["nodeCount"] += 1
        if n.get("role") == "step":
            entry["stepCount"] += 1
        else:
            entry["declarationCount"] += 1
        if n.get("isProjectLocal"):
            entry["isProjectModule"] = True
        if not entry["file"]:
            src = n.get("source")
            if isinstance(src, dict) and src.get("file"):
                entry["file"] = str(src["file"])
    with (out_dir / "modules.ndjson").open("w", encoding="utf-8") as fh:
        for mod in sorted(module_stats):
            fh.write(compact_json(module_stats[mod]) + "\n")

    trust_kinds, compiler_axioms, nonstandard_axioms = compute_trust_kinds_map(nodes)
    meta_doc = {
        "streamFormatVersion": STREAM_FORMAT_VERSION,
        "schemaVersion": graph.get("schemaVersion", "3.0.0"),
        "generator": graph.get("generator", "leanmaps-extractor"),
        "target": graph.get("target", ""),
        "meta": graph.get("meta", {}),
        "trustBoundary": trust_boundary_summary(
            nodes, trust_kinds, compiler_axioms, nonstandard_axioms
        ),
        "nodeCount": len(nodes),
        "edgeCount": len(edges),
        "clusterCount": len(clusters),
    }
    (out_dir / "meta.json").write_text(canonical_json(meta_doc), encoding="utf-8")


def load_graph_source(path: str | Path) -> dict[str, Any]:
    """Load a v0.4.0 bundle, single graph JSON/.gz, NDJSON stream, or index dir."""
    p = Path(path)
    if p.is_dir():
        if (p / "manifest.json").exists() and (p / "skeleton.json.gz").exists():
            return load_bundle_graph(p)
        if (p / "nodes.ndjson").exists():
            return load_ndjson_stream_graph(p)
        if (p / "nodes.parquet").exists() or (p / "index.duckdb").exists():
            from lm_index import load_index_graph

            return load_index_graph(p)
        raise ProofZoomError(
            f"directory {p} is not a proofzoom bundle, NDJSON stream, or index"
        )
    if not p.exists():
        raise ProofZoomError(f"input not found: {p}")
    return load_graph_json_file(p)


def chapter_maps(
    graph: dict[str, Any],
) -> tuple[dict[str, str], dict[str, str]]:
    """Return (node -> deepest cluster id, node -> top-level chapter cluster id)."""
    clusters = graph.get("clusters", [])
    by_id = {str(c["id"]): c for c in clusters}
    parent_of = {str(c["id"]): c.get("parentClusterId") for c in clusters}

    def top_chapter(cid: str) -> str:
        cur = cid
        seen: set[str] = set()
        while True:
            if cur in seen:
                break
            seen.add(cur)
            parent = parent_of.get(cur)
            if parent is None or parent not in by_id:
                return cur
            parent_c = by_id[parent]
            # Root cluster (depth 0) is the whole proof; depth-1 children are chapters.
            if parent_of.get(parent) is None and int(parent_c.get("depth", 0)) == 0:
                return cur
            cur = str(parent)
        return cur

    deepest: dict[str, str] = {}
    chapter: dict[str, str] = {}
    for c in clusters:
        cid = str(c["id"])
        depth = int(c.get("depth", 0))
        chap = top_chapter(cid)
        for mid in c.get("memberIds", []):
            nid = str(mid)
            prev = deepest.get(nid)
            if prev is None:
                deepest[nid] = cid
            else:
                pc = by_id[prev]
                if depth > int(pc.get("depth", 0)) or (
                    depth == int(pc.get("depth", 0)) and cid < prev
                ):
                    deepest[nid] = cid
            prev_ch = chapter.get(nid)
            if prev_ch is None:
                chapter[nid] = chap
            else:
                # Prefer a non-root chapter (deeper top-level chapter) if available.
                cur_depth = int(by_id.get(chap, {}).get("depth", 0))
                prev_depth = int(by_id.get(prev_ch, {}).get("depth", 0))
                if cur_depth > prev_depth or (cur_depth == prev_depth and chap < prev_ch):
                    chapter[nid] = chap
    return deepest, chapter
