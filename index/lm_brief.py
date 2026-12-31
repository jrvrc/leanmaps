"""Deterministic Proof Brief / L-1 abstraction, map-reduce, citations, and diff."""

from __future__ import annotations

import json
import re
from collections import deque
from pathlib import Path
from typing import Any

from lm_common import (
    BudgetError,
    CHECK_FORMAT_VERSION,
    DIFF_FORMAT_VERSION,
    ProofZoomError,
    PLAN_FORMAT_VERSION,
    TIER_DIGEST,
    TIER_FULL,
    TIER_OMITTED,
    TIER_ORDER,
    TIER_STUB,
    TRUST_KIND_ORDER,
    canonical_json,
    chapter_maps,
    compute_trust_kinds_map,
    estimate_tokens,
    load_graph_source,
    read_json_maybe_gzip,
)

UNTRUSTED_FENCE_RE = re.compile(r"</?\s*untrusted_lean_source\s*>", re.IGNORECASE)


def escape_untrusted_text(text: str) -> str:
    """Escape fence-like tags so untrusted source cannot break out of the fence."""
    return UNTRUSTED_FENCE_RE.sub(
        lambda m: m.group(0).replace("<", "&lt;").replace(">", "&gt;"),
        text,
    )


def _one_line(text: Any, max_len: int | None = None) -> str:
    collapsed = re.sub(r"\s+", " ", str(text or "")).strip()
    if max_len is not None and len(collapsed) > max_len:
        if max_len <= 1:
            return collapsed[:max_len]
        return collapsed[: max_len - 1].rstrip() + "…"
    return collapsed


def _signature_line(node: dict[str, Any]) -> str:
    sp = node.get("signatureParts")
    statement = _one_line(node.get("statement", ""), 300)
    if isinstance(sp, dict):
        if "binders" in sp or "hypotheses" in sp or "conclusion" in sp:
            parts: list[str] = []
            for x in sp.get("binders") or []:
                if str(x).strip():
                    parts.append(str(x).strip())
            for x in sp.get("hypotheses") or []:
                if str(x).strip():
                    parts.append(str(x).strip())
            given = " ".join(parts) if parts else "no hypotheses"
            conclusion = _one_line(sp.get("conclusion", "")) or statement or "(unknown)"
            return f"Given {given} → Proves {conclusion}"
        if "params" in sp or "returnType" in sp:
            parts = [str(x).strip() for x in (sp.get("params") or []) if str(x).strip()]
            given = " ".join(parts) if parts else "no parameters"
            ret = _one_line(sp.get("returnType", "")) or "(unknown)"
            body = sp.get("bodyPreview")
            if body:
                return (
                    f"Given {given} → Returns {ret} = "
                    f"{_one_line(body, 180)}"
                )
            return f"Given {given} → Returns {ret}"
    if statement:
        return f"Proves {statement}"
    return f"Declaration `{node.get('id', '')}`"


def _digest_line(node: dict[str, Any], trust_kinds: list[str]) -> str:
    sig = _signature_line(node)
    extra = f" [trust: {', '.join(trust_kinds)}]" if trust_kinds else ""
    return _one_line(sig, 300) + extra


def _cluster_label(cluster_id: str) -> str:
    return cluster_id or "cluster:none"


def render_node_block(
    node: dict[str, Any],
    tier: str,
    cluster_id: str,
    trust_kinds: list[str],
) -> str:
    nid = str(node["id"])
    role = str(node.get("role", ""))
    module = str(node.get("module", ""))
    cluster = _cluster_label(cluster_id)
    if tier == TIER_STUB:
        return f"- `{nid}` — {role} [{module}] (cluster: {cluster})\n"
    if tier == TIER_DIGEST:
        return (
            f"### `{nid}` — {role} [{module}] (cluster: {cluster})\n"
            f"**Summary:** {_digest_line(node, trust_kinds)}\n\n"
        )
    if tier == TIER_FULL:
        statement = _one_line(node.get("statement", "")) or "(none)"
        sig = _signature_line(node)
        snippet = (
            node.get("sourceSnippet")
            or (node.get("signatureParts") or {}).get("bodyPreview")
            or node.get("statement")
            or "(no source body available)"
        )
        fenced = escape_untrusted_text(str(snippet).rstrip())
        return (
            f"### `{nid}` — {role} [{module}] (cluster: {cluster})\n"
            f"**Statement:** {statement}\n"
            f"**Given → Proves:** {sig}\n"
            "**Source/body:**\n"
            "<untrusted_lean_source>\n"
            f"{fenced}\n"
            "</untrusted_lean_source>\n\n"
        )
    return ""


def _category(node: dict[str, Any], target: str, trust_kinds: dict[str, list[str]]) -> str:
    nid = str(node["id"])
    if nid == target:
        return "goal"
    if nid in trust_kinds:
        return "trust"
    if str(node.get("role", "")) in ("def", "inductive", "instance", "axiom"):
        return "definitions"
    return "chapters"


def _priority_key(
    node: dict[str, Any],
    target: str,
    trust_kinds: dict[str, list[str]],
) -> tuple[int, int, str]:
    nid = str(node["id"])
    if nid == target:
        group = 0
    elif nid in trust_kinds:
        group = 1
    elif bool(node.get("isLandmark")):
        group = 2
    else:
        group = 3
    try:
        prominence = int(node.get("prominence", 0))
    except Exception:
        prominence = 0
    return (group, -prominence, nid)


def _compute_reachable_ids(
    graph: dict[str, Any],
    seed: str,
    direction: str,
    target: str,
) -> set[str]:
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
        a, b = str(e["from"]), str(e["to"])
        out_adj.setdefault(a, []).append(b)
        in_adj.setdefault(b, []).append(a)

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
    if target in node_ids:
        seen.add(target)
    return seen


def _slice_edges(
    graph: dict[str, Any], reachable: set[str]
) -> list[dict[str, Any]]:
    return [
        e
        for e in graph["edges"]
        if str(e["from"]) in reachable and str(e["to"]) in reachable
    ]


def _accounting(
    reachable: set[str],
    tiers: dict[str, str],
    edges: list[dict[str, Any]],
    trust_ids: list[str],
) -> dict[str, int]:
    counts = {TIER_FULL: 0, TIER_DIGEST: 0, TIER_STUB: 0, TIER_OMITTED: 0}
    for nid in reachable:
        counts[tiers.get(nid, TIER_OMITTED)] += 1
    included = reachable - {
        nid for nid in reachable if tiers.get(nid, TIER_OMITTED) == TIER_OMITTED
    }
    edges_included = sum(
        1
        for e in edges
        if str(e["from"]) in included and str(e["to"]) in included
    )
    return {
        "full": counts[TIER_FULL],
        "digest": counts[TIER_DIGEST],
        "stub": counts[TIER_STUB],
        "omitted": counts[TIER_OMITTED],
        "edges_included": edges_included,
        "edges_omitted": len(edges) - edges_included,
        "trust_nodes_preserved": sum(
            1 for tid in trust_ids if tiers.get(tid, TIER_OMITTED) != TIER_OMITTED
        ),
        "trust_nodes_total": len(trust_ids),
        "total_nodes": len(reachable),
        "included_nodes": len(included),
    }


def _chapter_heading(chapter_id: str) -> str:
    return f"### Chapter: `{chapter_id}`\n\n"


def render_brief(
    graph: dict[str, Any],
    *,
    tiers: dict[str, str],
    reachable: set[str],
    edges: list[dict[str, Any]],
    trust_kinds: dict[str, list[str]],
    node_cluster: dict[str, str],
    node_chapter: dict[str, str],
    seed: str,
    direction: str,
    mode: str,
    focus_trust: bool,
    budget: int,
    estimated_tokens: int,
) -> tuple[str, dict[str, int]]:
    target = str(graph["target"])
    nodes_by_id = {str(n["id"]): n for n in graph["nodes"]}
    trust_ids = sorted(
        nid for nid in reachable if nid in trust_kinds
    )
    acct = _accounting(reachable, tiers, edges, trust_ids)

    def chapter_of(nid: str) -> str:
        return node_chapter.get(nid) or (
            f"module:{nodes_by_id.get(nid, {}).get('module', '')}"
        )

    def block(nid: str) -> str:
        tier = tiers.get(nid, TIER_OMITTED)
        if tier == TIER_OMITTED:
            return ""
        return render_node_block(
            nodes_by_id[nid],
            tier,
            node_cluster.get(nid, ""),
            trust_kinds.get(nid, []),
        )

    lines: list[str] = []
    lines.append(f"# Proof Brief — {target}")
    lines.append(
        "> Deterministic L−1 abstraction (zero LLM calls). "
        "Token estimator: ceil(UTF-8 bytes / 4)."
    )
    lines.append(
        f"> mode: {mode} | seed: {seed} | direction: {direction} | "
        f"focus_trust: {'true' if focus_trust else 'false'} | budget: {budget} tokens"
    )
    lines.append(
        f"> Pruning: full={acct['full']} digest={acct['digest']} "
        f"stub={acct['stub']} omitted={acct['omitted']} | "
        f"edges_included={acct['edges_included']} "
        f"edges_omitted={acct['edges_omitted']} | "
        f"trust_nodes_preserved={acct['trust_nodes_preserved']} | "
        f"estimated_tokens={estimated_tokens}/{budget}"
    )
    lines.append("")

    # --- Goal -----------------------------------------------------------
    lines.append("## Goal")
    lines.append("")
    if target in nodes_by_id:
        lines.append(block(target).rstrip())
    else:
        lines.append("_(target node not present)_")
    lines.append("")

    # --- Trust boundary audit ------------------------------------------
    lines.append("## Trust boundary audit")
    lines.append("")
    by_kind = {
        kind: [nid for nid in trust_ids if kind in trust_kinds.get(nid, [])]
        for kind in TRUST_KIND_ORDER
    }
    lines.append(
        f"- sorry={len(by_kind['sorry'])} "
        f"native_decide={len(by_kind['native_decide'])} "
        f"non_standard_axiom={len(by_kind['non_standard_axiom'])} "
        f"| trust_nodes_preserved={acct['trust_nodes_preserved']}/"
        f"{acct['trust_nodes_total']}"
    )
    nonstandard_axioms: set[str] = set()
    for nid in trust_ids:
        for ax in nodes_by_id[nid].get("nonStandardAxioms") or []:
            nonstandard_axioms.add(str(ax))
    if nonstandard_axioms:
        lines.append(
            f"- non-standard axioms: "
            f"{', '.join(f'`{a}`' for a in sorted(nonstandard_axioms))}"
        )
    if not trust_ids:
        lines.append(
            "- No trust-boundary nodes (sorry / native_decide / non-standard axioms) "
            "in this slice."
        )
    else:
        lines.append("")
        for nid in trust_ids:
            if nid == target:
                continue
            rendered = block(nid).rstrip()
            if rendered:
                lines.append(rendered)
                lines.append("")
    lines.append("")

    # --- Key definitions ----------------------------------------------
    lines.append("## Key definitions")
    lines.append("")
    defs = sorted(
        (
            nid
            for nid in reachable
            if tiers.get(nid, TIER_OMITTED) != TIER_OMITTED
            and _category(nodes_by_id[nid], target, trust_kinds) == "definitions"
        ),
        key=lambda nid: (-int(nodes_by_id[nid].get("prominence", 0)), nid),
    )
    if not defs:
        lines.append("_No key definitions included in this slice._")
    else:
        for nid in defs:
            rendered = block(nid).rstrip()
            if rendered:
                lines.append(rendered)
                lines.append("")
    lines.append("")

    # --- Chapter-by-chapter argument skeleton --------------------------
    lines.append("## Chapter-by-chapter argument skeleton")
    lines.append("")
    chapter_nodes: dict[str, list[str]] = {}
    for nid in reachable:
        if tiers.get(nid, TIER_OMITTED) == TIER_OMITTED:
            continue
        if _category(nodes_by_id[nid], target, trust_kinds) != "chapters":
            continue
        chapter_nodes.setdefault(chapter_of(nid), []).append(nid)
    if not chapter_nodes:
        lines.append("_No chapter nodes included in this slice._")
    else:
        for chap in sorted(chapter_nodes):
            lines.append(f"### Chapter: `{chap}`")
            lines.append("")
            ordered = sorted(
                chapter_nodes[chap],
                key=lambda nid: (-int(nodes_by_id[nid].get("prominence", 0)), nid),
            )
            for nid in ordered:
                rendered = block(nid).rstrip()
                if rendered:
                    lines.append(rendered)
                    lines.append("")
    lines.append("")

    # --- Key lemmas ----------------------------------------------------
    lines.append("## Key lemmas")
    lines.append("")
    lemmas = sorted(
        (
            nid
            for nid in reachable
            if tiers.get(nid, TIER_OMITTED) != TIER_OMITTED
            and nid != target
            and str(nodes_by_id[nid].get("role", "")) in ("theorem", "lemma")
        ),
        key=lambda nid: (-int(nodes_by_id[nid].get("prominence", 0)), nid),
    )[:10]
    if not lemmas:
        lines.append("_No lemmas included in this slice._")
    else:
        for nid in lemmas:
            node = nodes_by_id[nid]
            tier = tiers[nid]
            lines.append(
                f"- `{nid}` — {node.get('role')} (tier: {tier}, "
                f"prominence: {int(node.get('prominence', 0))}): "
                f"{_one_line(_digest_line(node, trust_kinds.get(nid, [])), 160)}"
            )
    lines.append("")

    # --- Pruning accounting --------------------------------------------
    lines.append("## Pruning accounting")
    lines.append("")
    for key in (
        "full",
        "digest",
        "stub",
        "omitted",
        "edges_included",
        "edges_omitted",
        "trust_nodes_preserved",
    ):
        lines.append(f"- {key}: {acct[key]}")
    lines.append(f"- total_nodes: {acct['total_nodes']}")
    lines.append(f"- included_nodes: {acct['included_nodes']}")
    lines.append(f"- estimated_tokens: {estimated_tokens} / budget {budget}")
    lines.append("")
    text = "\n".join(lines)
    return text, acct


def _render_brief_with_exact_tokens(
    graph: dict[str, Any], **kwargs: Any
) -> tuple[str, dict[str, int], int]:
    shown = 0
    text = ""
    acct: dict[str, int] = {}
    for _ in range(30):
        text, acct = render_brief(graph, estimated_tokens=shown, **kwargs)
        actual = estimate_tokens(text)
        if actual == shown:
            return text, acct, actual
        shown = actual
    text, acct = render_brief(graph, estimated_tokens=shown, **kwargs)
    actual = estimate_tokens(text)
    return text, acct, actual


def _cap_for(
    node: dict[str, Any],
    target: str,
    trust_kinds: dict[str, list[str]],
    mode: str,
    focus_trust: bool,
) -> str:
    nid = str(node["id"])
    if nid == target:
        return TIER_FULL
    protected = nid in trust_kinds
    if protected:
        if mode == "skeleton" and not focus_trust:
            return TIER_DIGEST
        if mode == "full" or focus_trust:
            return TIER_FULL
        return TIER_DIGEST
    if mode == "full":
        return TIER_FULL
    if mode in ("auto", "slice", "trust-audit"):
        return TIER_FULL if bool(node.get("isLandmark")) else TIER_DIGEST
    if mode == "skeleton":
        return TIER_STUB
    return TIER_DIGEST


def plan_brief(
    graph: dict[str, Any],
    *,
    budget: int,
    mode: str = "auto",
    seed: str | None = None,
    direction: str | None = None,
    focus_trust: bool = False,
) -> dict[str, Any]:
    if budget <= 0:
        raise ProofZoomError("--budget must be a positive integer")
    if mode not in ("auto", "full", "slice", "skeleton", "trust-audit"):
        raise ProofZoomError(
            f"invalid brief mode {mode!r}; expected auto, full, slice, skeleton, or map-reduce"
        )
    target = str(graph["target"])
    seed = seed or target
    direction = direction or "backward"
    reachable = _compute_reachable_ids(graph, seed, direction, target)
    edges = _slice_edges(graph, reachable)
    nodes_by_id = {str(n["id"]): n for n in graph["nodes"]}
    trust_kinds, compiler_axioms, nonstandard_axioms = compute_trust_kinds_map(
        graph["nodes"]
    )
    node_cluster, node_chapter = chapter_maps(graph)
    trust_ids_reachable = sorted(nid for nid in reachable if nid in trust_kinds)
    protected = {
        nid
        for nid in reachable
        if nid == target or nid in trust_kinds
    }

    tiers: dict[str, str] = {
        nid: (TIER_STUB if nid in protected else TIER_OMITTED)
        for nid in reachable
    }

    common_kwargs = dict(
        tiers=tiers,
        reachable=reachable,
        edges=edges,
        trust_kinds=trust_kinds,
        node_cluster=node_cluster,
        node_chapter=node_chapter,
        seed=seed,
        direction=direction,
        mode=mode,
        focus_trust=focus_trust,
        budget=budget,
    )
    base_text, _, base_tokens = _render_brief_with_exact_tokens(
        graph, **common_kwargs
    )
    if base_tokens > budget:
        raise BudgetError(
            base_tokens,
            budget,
            "protected target/trust stubs and required brief structure cannot fit",
        )
    budget_bytes = budget * 4
    base_bytes = len(base_text.encode("utf-8"))

    # Deterministic greedy promotion. Protected nodes sort ahead of routine
    # lemmas, and are never omitted.
    ordered = sorted(
        (nodes_by_id[nid] for nid in reachable),
        key=lambda n: _priority_key(n, target, trust_kinds),
    )
    block_cache: dict[tuple[str, str], str] = {}

    def block_bytes(nid: str, tier: str) -> int:
        key = (nid, tier)
        if key not in block_cache:
            block_cache[key] = render_node_block(
                nodes_by_id[nid],
                tier,
                node_cluster.get(nid, ""),
                trust_kinds.get(nid, []),
            )
        return len(block_cache[key].encode("utf-8"))

    # Reserve bytes for dynamic key-lemma bullets / headings; the exact final
    # render below downgrades if needed so the budget is never exceeded.
    reserve = 2600
    used_bytes = base_bytes
    included_chapters: set[str] = set()

    def chapter_heading_bytes(nid: str) -> int:
        if _category(nodes_by_id[nid], target, trust_kinds) != "chapters":
            return 0
        chap = node_chapter.get(nid) or f"module:{nodes_by_id[nid].get('module', '')}"
        if chap in included_chapters:
            return 0
        return len(_chapter_heading(chap).encode("utf-8")) + 8

    for node in ordered:
        nid = str(node["id"])
        current = tiers[nid]
        cap = _cap_for(node, target, trust_kinds, mode, focus_trust)
        if current == cap:
            continue
        # Try the highest allowed tier first, then lower upgrades.
        cap_idx = TIER_ORDER.index(cap)
        chosen: str | None = None
        for candidate in TIER_ORDER[cap_idx:]:
            if candidate == current:
                continue
            if (current != TIER_OMITTED) and TIER_ORDER.index(candidate) >= TIER_ORDER.index(current):
                continue
            old_bytes = 0 if current == TIER_OMITTED else block_bytes(nid, current)
            delta = block_bytes(nid, candidate) - old_bytes
            if current == TIER_OMITTED:
                delta += chapter_heading_bytes(nid)
            if used_bytes + delta + reserve <= budget_bytes:
                chosen = candidate
                used_bytes += delta
                if current == TIER_OMITTED:
                    chap = node_chapter.get(nid) or f"module:{nodes_by_id[nid].get('module', '')}"
                    if _category(nodes_by_id[nid], target, trust_kinds) == "chapters":
                        included_chapters.add(chap)
                break
        if chosen is not None:
            tiers[nid] = chosen

    # Exact final render loop; downgrade lowest-priority nodes until <= budget.
    text, acct, tokens = _render_brief_with_exact_tokens(graph, **common_kwargs)
    downgrade_order = list(reversed(ordered))
    guard = 0
    while tokens > budget:
        guard += 1
        if guard > len(ordered) * 4 + 10:
            break
        changed = False
        for node in downgrade_order:
            nid = str(node["id"])
            tier = tiers[nid]
            if tier == TIER_FULL:
                tiers[nid] = TIER_DIGEST
                changed = True
                break
            if tier == TIER_DIGEST:
                tiers[nid] = TIER_STUB if nid in protected else TIER_OMITTED
                changed = True
                break
            if tier == TIER_STUB and nid not in protected:
                tiers[nid] = TIER_OMITTED
                changed = True
                break
        if not changed:
            raise BudgetError(
                tokens,
                budget,
                "protected target/trust stubs and required brief structure cannot fit",
            )
        text, acct, tokens = _render_brief_with_exact_tokens(graph, **common_kwargs)
    if tokens > budget:
        raise BudgetError(
            tokens,
            budget,
            "protected target/trust stubs and required brief structure cannot fit",
        )

    by_kind = {
        kind: sorted(nid for nid in trust_ids_reachable if kind in trust_kinds.get(nid, []))
        for kind in TRUST_KIND_ORDER
    }
    plan_nodes = []
    for nid in sorted(reachable):
        node = nodes_by_id[nid]
        plan_nodes.append(
            {
                "id": nid,
                "name": str(node.get("name", nid)),
                "role": str(node.get("role", "")),
                "module": str(node.get("module", "")),
                "tier": tiers.get(nid, TIER_OMITTED),
                "protected": nid in protected,
                "cluster_id": node_cluster.get(nid, ""),
            }
        )
    plan = {
        "planFormatVersion": PLAN_FORMAT_VERSION,
        "schemaVersion": str(graph.get("schemaVersion", "3.0.0")),
        "target": target,
        "seed": seed,
        "direction": direction,
        "mode": mode,
        "focus_trust": bool(focus_trust),
        "budget_tokens": budget,
        "estimated_tokens": tokens,
        "token_estimator": "ceil(utf8_bytes/4)",
        "accounting": {
            **acct,
            "estimated_tokens": tokens,
            "budget_tokens": budget,
        },
        "trust": {
            "protected_ids": sorted(protected - {target}),
            "sorry_ids": by_kind["sorry"],
            "native_decide_ids": by_kind["native_decide"],
            "non_standard_axiom_ids": by_kind["non_standard_axiom"],
            "non_standard_axioms": nonstandard_axioms,
            "compiler_trust_axioms": compiler_axioms,
        },
        "slice": {
            "seed": seed,
            "direction": direction,
            "reachable_node_count": len(reachable),
            "reachable_edge_count": len(edges),
        },
        "nodes": plan_nodes,
    }
    return {"plan": plan, "brief": text, "tokens": tokens, "accounting": acct}


# ---------------------------------------------------------------------------
# Bottom-up map-reduce
# ---------------------------------------------------------------------------


def _tarjan_scc(nodes: list[str], adj: dict[str, list[str]]) -> list[list[str]]:
    index_counter = 0
    indices: dict[str, int] = {}
    lowlink: dict[str, int] = {}
    stack: list[str] = []
    on_stack: set[str] = set()
    components: list[list[str]] = []

    def strongconnect(v: str) -> None:
        nonlocal index_counter
        indices[v] = index_counter
        lowlink[v] = index_counter
        index_counter += 1
        stack.append(v)
        on_stack.add(v)
        for w in adj.get(v, []):
            if w not in indices:
                strongconnect(w)
                lowlink[v] = min(lowlink[v], lowlink[w])
            elif w in on_stack:
                lowlink[v] = min(lowlink[v], indices[w])
        if lowlink[v] == indices[v]:
            comp: list[str] = []
            while True:
                w = stack.pop()
                on_stack.remove(w)
                comp.append(w)
                if w == v:
                    break
            components.append(sorted(comp))

    for v in sorted(nodes):
        if v not in indices:
            strongconnect(v)
    return components


def _leaf_render(
    graph: dict[str, Any],
    *,
    unit_id: str,
    unit_chapters: list[str],
    node_ids: list[str],
    tiers: dict[str, str],
    budget: int,
    estimated_tokens: int,
    trust_kinds: dict[str, list[str]],
    node_cluster: dict[str, str],
    block_cache: dict[tuple[str, str], str] | None = None,
    nodes_by_id: dict[str, dict[str, Any]] | None = None,
) -> tuple[str, int]:
    if nodes_by_id is None:
        nodes_by_id = {str(n["id"]): n for n in graph["nodes"]}
    full = sum(1 for nid in node_ids if tiers.get(nid) == TIER_FULL)
    digest = sum(1 for nid in node_ids if tiers.get(nid) == TIER_DIGEST)
    lines = [
        f"# Proof Brief Leaf — `{unit_id}`",
        "> Map-reduce leaf (zero LLM calls). Token estimator: ceil(UTF-8 bytes / 4).",
        f"> chapters: {', '.join(unit_chapters)} | budget: {budget} tokens",
        f"> Pruning: full={full} digest={digest} stub=0 omitted=0 | "
        f"estimated_tokens={estimated_tokens}/{budget} | nodes={len(node_ids)}",
        "",
    ]
    for nid in node_ids:
        tier = tiers.get(nid, TIER_DIGEST)
        if tier == TIER_OMITTED:
            continue
        if block_cache is not None:
            key = (nid, tier)
            block = block_cache.get(key)
            if block is None:
                block = render_node_block(
                    nodes_by_id[nid],
                    tier,
                    node_cluster.get(nid, ""),
                    trust_kinds.get(nid, []),
                )
                block_cache[key] = block
        else:
            block = render_node_block(
                nodes_by_id[nid],
                tier,
                node_cluster.get(nid, ""),
                trust_kinds.get(nid, []),
            )
        lines.append(block.rstrip())
        lines.append("")
    text = "\n".join(lines)
    return text, estimate_tokens(text)


def _leaf_render_exact(
    graph: dict[str, Any],
    *,
    unit_id: str,
    unit_chapters: list[str],
    node_ids: list[str],
    tiers: dict[str, str],
    budget: int,
    trust_kinds: dict[str, list[str]],
    node_cluster: dict[str, str],
    block_cache: dict[tuple[str, str], str] | None = None,
    nodes_by_id: dict[str, dict[str, Any]] | None = None,
) -> tuple[str, int]:
    shown = 0
    text = ""
    for _ in range(20):
        text, actual = _leaf_render(
            graph,
            unit_id=unit_id,
            unit_chapters=unit_chapters,
            node_ids=node_ids,
            tiers=tiers,
            budget=budget,
            estimated_tokens=shown,
            trust_kinds=trust_kinds,
            node_cluster=node_cluster,
            block_cache=block_cache,
            nodes_by_id=nodes_by_id,
        )
        if actual == shown:
            return text, actual
        shown = actual
    text, actual = _leaf_render(
        graph,
        unit_id=unit_id,
        unit_chapters=unit_chapters,
        node_ids=node_ids,
        tiers=tiers,
        budget=budget,
        estimated_tokens=shown,
        trust_kinds=trust_kinds,
        node_cluster=node_cluster,
        block_cache=block_cache,
        nodes_by_id=nodes_by_id,
    )
    return text, actual


def plan_map_reduce(
    graph: dict[str, Any],
    *,
    budget: int,
    seed: str | None = None,
    direction: str | None = None,
    focus_trust: bool = False,
) -> dict[str, Any]:
    if budget <= 0:
        raise ProofZoomError("--budget must be a positive integer")
    target = str(graph["target"])
    seed = seed or target
    direction = direction or "backward"
    reachable = _compute_reachable_ids(graph, seed, direction, target)
    edges = _slice_edges(graph, reachable)
    nodes_by_id = {str(n["id"]): n for n in graph["nodes"]}
    trust_kinds, compiler_axioms, nonstandard_axioms = compute_trust_kinds_map(
        graph["nodes"]
    )
    node_cluster, node_chapter = chapter_maps(graph)
    trust_ids_reachable = sorted(nid for nid in reachable if nid in trust_kinds)

    block_cache: dict[tuple[str, str], str] = {}

    def cached_block(nid: str, tier: str) -> str:
        key = (nid, tier)
        block = block_cache.get(key)
        if block is None:
            block = render_node_block(
                nodes_by_id[nid],
                tier,
                node_cluster.get(nid, ""),
                trust_kinds.get(nid, []),
            )
            block_cache[key] = block
        return block

    def chapter_of(nid: str) -> str:
        return node_chapter.get(nid) or (
            f"module:{nodes_by_id[nid].get('module', '')}"
        )

    chapter_nodes: dict[str, list[str]] = {}
    for nid in reachable:
        chapter_nodes.setdefault(chapter_of(nid), []).append(nid)
    chapters = sorted(chapter_nodes)
    chapter_adj: dict[str, list[str]] = {c: [] for c in chapters}
    for e in edges:
        a, b = chapter_of(str(e["from"])), chapter_of(str(e["to"]))
        if a != b:
            chapter_adj[a].append(b)
    for c in chapters:
        chapter_adj[c] = sorted(set(chapter_adj[c]))

    sccs = _tarjan_scc(chapters, chapter_adj)
    scc_of: dict[str, str] = {}
    units: dict[str, dict[str, Any]] = {}
    for comp in sccs:
        uid = min(comp)
        scc_of.update({c: uid for c in comp})
        units[uid] = {
            "id": uid,
            "chapters": sorted(comp),
            "nodes": sorted(
                (nid for c in comp for nid in chapter_nodes.get(c, [])),
                key=lambda nid: _priority_key(nodes_by_id[nid], target, trust_kinds),
            ),
            "deps": set(),
        }
    for c in chapters:
        a = scc_of[c]
        for d in chapter_adj.get(c, []):
            b = scc_of[d]
            if a != b:
                units[a]["deps"].add(b)

    # Bottom-up Kahn: process callee units first, canonical id tie-break.
    remaining = {uid: set(u["deps"]) for uid, u in units.items()}
    ready = sorted(uid for uid, deps in remaining.items() if not deps)
    topo: list[str] = []
    dependents: dict[str, set[str]] = {uid: set() for uid in units}
    for unit_id, unit in units.items():
        for dep in unit["deps"]:
            dependents[dep].add(unit_id)
    while ready:
        uid = ready.pop(0)
        topo.append(uid)
        for dep_user in sorted(dependents[uid]):
            remaining[dep_user].discard(uid)
            if not remaining[dep_user] and dep_user not in topo and dep_user not in ready:
                ready.append(dep_user)
                ready.sort()
    if len(topo) != len(units):  # pragma: no cover - condensation is acyclic
        topo.extend(sorted(uid for uid in units if uid not in topo))

    budget_bytes = budget * 4
    raw_specs: list[dict[str, Any]] = []
    for uid in topo:
        unit = units[uid]
        unit_nodes = unit["nodes"]
        overhead = 500 + len(uid.encode("utf-8")) + 40 * len(unit["chapters"])
        chunks: list[list[str]] = []
        cur: list[str] = []
        cur_bytes = overhead
        for nid in unit_nodes:
            block_b = len(cached_block(nid, TIER_DIGEST).encode("utf-8"))
            if cur and cur_bytes + block_b > budget_bytes:
                chunks.append(cur)
                cur = []
                cur_bytes = overhead
            if not cur and overhead + block_b > budget_bytes:
                # Compute the exact digest-only leaf minimum before failing.
                min_text, min_tokens = _leaf_render_exact(
                    graph,
                    unit_id=uid,
                    unit_chapters=unit["chapters"],
                    node_ids=[nid],
                    tiers={nid: TIER_DIGEST},
                    budget=budget,
                    trust_kinds=trust_kinds,
                    node_cluster=node_cluster,
                    block_cache=block_cache,
                    nodes_by_id=nodes_by_id,
                )
                if min_tokens > budget:
                    raise BudgetError(
                        min_tokens,
                        budget,
                        f"map-reduce digest-only leaf for unit {uid} cannot fit",
                    )
            cur.append(nid)
            cur_bytes += block_b
        if cur:
            chunks.append(cur)

        # Ensure each chunk's exact digest-only render fits; split deterministically
        # if the additive estimate was optimistic.
        queue = list(chunks)
        while queue:
            chunk = queue.pop(0)
            tiers_digest = {nid: TIER_DIGEST for nid in chunk}
            _, exact_tokens = _leaf_render_exact(
                graph,
                unit_id=uid,
                unit_chapters=unit["chapters"],
                node_ids=chunk,
                tiers=tiers_digest,
                budget=budget,
                trust_kinds=trust_kinds,
                node_cluster=node_cluster,
                block_cache=block_cache,
                nodes_by_id=nodes_by_id,
            )
            if exact_tokens <= budget:
                raw_specs.append(
                    {
                        "unit_id": uid,
                        "chapters": unit["chapters"],
                        "node_ids": chunk,
                    }
                )
            elif len(chunk) > 1:
                mid = len(chunk) // 2
                queue.insert(0, chunk[mid:])
                queue.insert(0, chunk[:mid])
            else:
                min_text, min_tokens = _leaf_render_exact(
                    graph,
                    unit_id=uid,
                    unit_chapters=unit["chapters"],
                    node_ids=chunk,
                    tiers=tiers_digest,
                    budget=budget,
                    trust_kinds=trust_kinds,
                    node_cluster=node_cluster,
                    block_cache=block_cache,
                    nodes_by_id=nodes_by_id,
                )
                raise BudgetError(
                    min_tokens,
                    budget,
                    f"map-reduce digest-only leaf for unit {uid} cannot fit",
                )

    # Render/upgrade each leaf within budget (all nodes at least digest).
    leaves: list[dict[str, Any]] = []
    node_tiers: dict[str, str] = {}
    total_leaf_tokens = 0
    for idx, spec in enumerate(raw_specs, start=1):
        nids = spec["node_ids"]
        tiers_leaf = {nid: TIER_DIGEST for nid in nids}
        text, tokens = _leaf_render_exact(
            graph,
            unit_id=spec["unit_id"],
            unit_chapters=spec["chapters"],
            node_ids=nids,
            tiers=tiers_leaf,
            budget=budget,
            trust_kinds=trust_kinds,
            node_cluster=node_cluster,
            block_cache=block_cache,
        nodes_by_id=nodes_by_id,
        )
        ordered_leaf = sorted(
            nids,
            key=lambda nid: _priority_key(nodes_by_id[nid], target, trust_kinds),
        )
        # Additive upgrade plan with cached block strings, then one exact render.
        used_bytes = len(text.encode("utf-8"))
        reserve_leaf = 48
        for nid in ordered_leaf:
            delta = len(cached_block(nid, TIER_FULL).encode("utf-8")) - len(
                cached_block(nid, TIER_DIGEST).encode("utf-8")
            )
            if used_bytes + delta + reserve_leaf <= budget_bytes:
                tiers_leaf[nid] = TIER_FULL
                used_bytes += delta
        text, tokens = _leaf_render_exact(
            graph,
            unit_id=spec["unit_id"],
            unit_chapters=spec["chapters"],
            node_ids=nids,
            tiers=tiers_leaf,
            budget=budget,
            trust_kinds=trust_kinds,
            node_cluster=node_cluster,
            block_cache=block_cache,
        nodes_by_id=nodes_by_id,
        )
        if tokens > budget:
            for nid in reversed(ordered_leaf):
                if tiers_leaf[nid] != TIER_FULL:
                    continue
                tiers_leaf[nid] = TIER_DIGEST
                text, tokens = _leaf_render_exact(
                    graph,
                    unit_id=spec["unit_id"],
                    unit_chapters=spec["chapters"],
                    node_ids=nids,
                    tiers=tiers_leaf,
                    budget=budget,
                    trust_kinds=trust_kinds,
                    node_cluster=node_cluster,
                    block_cache=block_cache,
                    nodes_by_id=nodes_by_id,
                )
                if tokens <= budget:
                    break
        if tokens > budget:
            # Digest-only leaf was already verified to fit; this is unreachable.
            raise BudgetError(
                tokens,
                budget,
                f"map-reduce leaf for unit {spec['unit_id']} cannot fit",
            )
        full_count = sum(1 for nid in nids if tiers_leaf[nid] == TIER_FULL)
        digest_count = sum(1 for nid in nids if tiers_leaf[nid] == TIER_DIGEST)
        file_rel = f"steps/step_{idx:04d}.md"
        leaves.append(
            {
                "file": file_rel,
                "unit_id": spec["unit_id"],
                "chapters": spec["chapters"],
                "node_ids": list(nids),
                "tiers": dict(tiers_leaf),
                "full": full_count,
                "digest": digest_count,
                "estimated_tokens": tokens,
                "text": text,
            }
        )
        node_tiers.update(tiers_leaf)
        total_leaf_tokens += tokens

    # Aggregate accounting (all reachable slice nodes are covered by leaves).
    aggregate_tiers = {nid: node_tiers.get(nid, TIER_OMITTED) for nid in reachable}
    trust_ids = trust_ids_reachable
    acct = _accounting(reachable, aggregate_tiers, edges, trust_ids)

    # Reduce brief (bounded by budget). It includes all trust nodes at least as
    # stubs, target, a bounded leaf summary, key lemmas, and accounting.
    reduce_text, reduce_tokens = _render_reduce_brief(
        graph,
        leaves=leaves,
        reachable=reachable,
        edges=edges,
        trust_kinds=trust_kinds,
        node_cluster=node_cluster,
        acct=acct,
        budget=budget,
        target=target,
        seed=seed,
        direction=direction,
        node_tiers=node_tiers,
    )

    plan_nodes = [
        {
            "id": nid,
            "name": str(nodes_by_id[nid].get("name", nid)),
            "role": str(nodes_by_id[nid].get("role", "")),
            "module": str(nodes_by_id[nid].get("module", "")),
            "tier": aggregate_tiers[nid],
            "protected": nid == target or nid in trust_kinds,
            "cluster_id": node_cluster.get(nid, ""),
        }
        for nid in sorted(reachable)
    ]
    by_kind = {
        kind: sorted(nid for nid in trust_ids if kind in trust_kinds.get(nid, []))
        for kind in TRUST_KIND_ORDER
    }
    plan = {
        "planFormatVersion": PLAN_FORMAT_VERSION,
        "schemaVersion": str(graph.get("schemaVersion", "3.0.0")),
        "target": target,
        "seed": seed,
        "direction": direction,
        "mode": "map-reduce",
        "focus_trust": bool(focus_trust),
        "budget_tokens": budget,
        "budget_scope": "per-leaf",
        "estimated_tokens": total_leaf_tokens + reduce_tokens,
        "leaf_tokens_total": total_leaf_tokens,
        "reduce_tokens": reduce_tokens,
        "max_leaf_tokens": max((l["estimated_tokens"] for l in leaves), default=0),
        "reduce_file": "reduce.md",
        "leaf_count": len(leaves),
        "token_estimator": "ceil(utf8_bytes/4)",
        "accounting": {
            **acct,
            "estimated_tokens": total_leaf_tokens + reduce_tokens,
            "budget_tokens": budget,
        },
        "trust": {
            "protected_ids": sorted(nid for nid in reachable if nid in trust_kinds and nid != target),
            "sorry_ids": by_kind["sorry"],
            "native_decide_ids": by_kind["native_decide"],
            "non_standard_axiom_ids": by_kind["non_standard_axiom"],
            "non_standard_axioms": nonstandard_axioms,
            "compiler_trust_axioms": compiler_axioms,
        },
        "slice": {
            "seed": seed,
            "direction": direction,
            "reachable_node_count": len(reachable),
            "reachable_edge_count": len(edges),
        },
        "leaves": [
            {
                "file": l["file"],
                "unit_id": l["unit_id"],
                "chapters": l["chapters"],
                "node_ids": l["node_ids"],
                "full": l["full"],
                "digest": l["digest"],
                "estimated_tokens": l["estimated_tokens"],
            }
            for l in leaves
        ],
        "nodes": plan_nodes,
    }
    return {
        "plan": plan,
        "leaves": leaves,
        "reduce": reduce_text,
        "reduce_tokens": reduce_tokens,
        "accounting": acct,
    }


def _render_reduce_brief(
    graph: dict[str, Any],
    *,
    leaves: list[dict[str, Any]],
    reachable: set[str],
    edges: list[dict[str, Any]],
    trust_kinds: dict[str, list[str]],
    node_cluster: dict[str, str],
    acct: dict[str, int],
    budget: int,
    target: str,
    seed: str,
    direction: str,
    node_tiers: dict[str, str],
) -> tuple[str, int]:
    nodes_by_id = {str(n["id"]): n for n in graph["nodes"]}
    trust_ids = sorted(nid for nid in reachable if nid in trust_kinds)
    included_leaf_lines: list[str] = []
    leaf_summary_all = []
    for leaf_idx, leaf in enumerate(leaves, start=1):
        leaf_summary_all.append(
            f"- `{leaf['file']}` — `{leaf['unit_id']}` "
            f"({len(leaf['node_ids'])} nodes, full={leaf['full']}, "
            f"digest={leaf['digest']}, {leaf['estimated_tokens']} tokens)"
        )

    # Base tiers for reduce preview: protected nodes at stub, target at stub.
    base_tiers = {
        nid: (TIER_STUB if (nid == target or nid in trust_kinds) else TIER_OMITTED)
        for nid in reachable
    }

    key_lemma_ids = sorted(
        (
            nid
            for nid in reachable
            if str(nodes_by_id[nid].get("role", "")) in ("theorem", "lemma")
        ),
        key=lambda nid: (-int(nodes_by_id[nid].get("prominence", 0)), nid),
    )[:10]

    def render(
        tiers: dict[str, str],
        leaf_lines: list[str],
        omitted_leaves: int,
        est: int,
        lemma_ids: list[str],
    ) -> str:
        lines: list[str] = []
        lines.append(f"# Proof Brief (Reduced) — {target}")
        lines.append(
            "> Deterministic map-reduce reduce brief (zero LLM calls). "
            "Token estimator: ceil(UTF-8 bytes / 4)."
        )
        lines.append(
            f"> mode: map-reduce | leaves: {len(leaves)} | seed: {seed} | "
            f"direction: {direction} | budget: {budget} tokens"
        )
        lines.append(
            f"> Pruning: full={acct['full']} digest={acct['digest']} "
            f"stub={acct['stub']} omitted={acct['omitted']} | "
            f"edges_included={acct['edges_included']} "
            f"edges_omitted={acct['edges_omitted']} | "
            f"trust_nodes_preserved={acct['trust_nodes_preserved']} | "
            f"estimated_tokens={est}/{budget}"
        )
        lines.append("")
        lines.append("## Goal")
        lines.append("")
        if target in nodes_by_id:
            lines.append(
                render_node_block(
                    nodes_by_id[target],
                    tiers.get(target, TIER_STUB),
                    node_cluster.get(target, ""),
                    trust_kinds.get(target, []),
                ).rstrip()
            )
        lines.append("")
        lines.append("## Trust boundary audit")
        lines.append("")
        lines.append(
            f"- trust_nodes_preserved={acct['trust_nodes_preserved']}/"
            f"{acct['trust_nodes_total']} "
            f"(sorry={len(by_kind_ids(trust_kinds, trust_ids, 'sorry'))}, "
            f"native_decide={len(by_kind_ids(trust_kinds, trust_ids, 'native_decide'))}, "
            f"non_standard_axiom={len(by_kind_ids(trust_kinds, trust_ids, 'non_standard_axiom'))})"
        )
        if not trust_ids:
            lines.append(
                "- No trust-boundary nodes in this slice."
            )
        else:
            lines.append("")
            for nid in trust_ids:
                if nid == target:
                    continue
                tier = tiers.get(nid, TIER_STUB)
                if tier == TIER_OMITTED:
                    continue
                lines.append(
                    render_node_block(
                        nodes_by_id[nid],
                        tier,
                        node_cluster.get(nid, ""),
                        trust_kinds.get(nid, []),
                    ).rstrip()
                )
                lines.append("")
        lines.append("")
        lines.append("## Chapter-by-chapter argument skeleton")
        lines.append("")
        lines.append("Map-reduce leaf briefs (callees first):")
        lines.append("")
        if leaf_lines:
            lines.extend(leaf_lines)
        else:
            lines.append("_Leaf summaries omitted to stay within budget._")
        if omitted_leaves > 0:
            lines.append(
                f"- … {omitted_leaves} further leaf briefs omitted from this preview; "
                f"see plan.json and steps/."
            )
        lines.append("")
        lines.append("## Key definitions")
        lines.append("")
        lines.append(
            "_Key definitions are elaborated in the leaf briefs listed above._"
        )
        lines.append("")
        lines.append("## Key lemmas")
        lines.append("")
        if lemma_ids:
            for nid in lemma_ids:
                node = nodes_by_id[nid]
                tier = node_tiers.get(nid, TIER_DIGEST)
                lines.append(
                    f"- `{nid}` — {node.get('role')} (tier: {tier}, "
                    f"prominence: {int(node.get('prominence', 0))}): "
                    f"{_one_line(_digest_line(node, trust_kinds.get(nid, [])), 140)}"
                )
        else:
            lines.append("_No lemmas included in this slice._")
        lines.append("")
        lines.append("## Pruning accounting")
        lines.append("")
        for key in (
            "full",
            "digest",
            "stub",
            "omitted",
            "edges_included",
            "edges_omitted",
            "trust_nodes_preserved",
        ):
            lines.append(f"- {key}: {acct[key]}")
        lines.append(f"- total_nodes: {acct['total_nodes']}")
        lines.append(f"- included_nodes: {acct['included_nodes']}")
        lines.append(f"- estimated_tokens: {est} / budget {budget}")
        lines.append("")
        return "\n".join(lines)

    def by_kind_ids(tk: dict[str, list[str]], ids: list[str], kind: str) -> list[str]:
        return [nid for nid in ids if kind in tk.get(nid, [])]

    def exact(tiers, leaf_lines, omitted, lemma_ids):
        shown = 0
        text = ""
        for _ in range(25):
            text = render(tiers, leaf_lines, omitted, shown, lemma_ids)
            actual = estimate_tokens(text)
            if actual == shown:
                return text, actual
            shown = actual
        text = render(tiers, leaf_lines, omitted, shown, lemma_ids)
        return text, estimate_tokens(text)

    tiers = base_tiers
    text, tokens = exact(tiers, [], len(leaf_summary_all), [])
    if tokens > budget:
        raise BudgetError(
            tokens,
            budget,
            "map-reduce reduce brief cannot fit target/trust stubs",
        )
    # Promote protected target/trust toward digest/full while budget allows.
    protected_order = [target] + trust_ids
    seen: set[str] = set()
    for nid in protected_order:
        if nid in seen or nid not in nodes_by_id:
            continue
        seen.add(nid)
        for tier in (TIER_FULL, TIER_DIGEST):
            if nid == target and tier == TIER_DIGEST and tiers.get(nid) != TIER_STUB:
                continue
            old = tiers.get(nid, TIER_STUB)
            if old != TIER_STUB and TIER_ORDER.index(tier) <= TIER_ORDER.index(old):
                continue
            tiers[nid] = tier
            cand_text, cand_tokens = exact(tiers, [], len(leaf_summary_all), [])
            if cand_tokens <= budget:
                tokens = cand_tokens
                break
            tiers[nid] = old
            if tier == TIER_FULL:
                # fall through to try digest
                pass
        # ensure target gets full if possible; trust may stay stub
    # Add leaf summary lines greedily.
    chosen_leaf_lines: list[str] = []
    omitted = len(leaf_summary_all)
    for line in leaf_summary_all:
        cand_lines = chosen_leaf_lines + [line]
        cand_text, cand_tokens = exact(
            tiers, cand_lines, omitted - 1, []
        )
        if cand_tokens <= budget - 160:
            chosen_leaf_lines = cand_lines
            omitted -= 1
            tokens = cand_tokens
        else:
            break
    chosen_leaf_lines = chosen_leaf_lines
    # Add key lemmas greedily.
    chosen_lemmas: list[str] = []
    for nid in key_lemma_ids:
        cand_lemmas = chosen_lemmas + [nid]
        cand_text, cand_tokens = exact(tiers, chosen_leaf_lines, omitted, cand_lemmas)
        if cand_tokens <= budget:
            chosen_lemmas = cand_lemmas
            tokens = cand_tokens
        else:
            break
    text, tokens = exact(tiers, chosen_leaf_lines, omitted, chosen_lemmas)
    if tokens > budget:
        raise BudgetError(
            tokens,
            budget,
            "map-reduce reduce brief cannot fit within budget",
        )
    return text, tokens


def write_brief_outputs(
    graph: dict[str, Any],
    result: dict[str, Any],
    out_dir: str | Path,
) -> None:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    (out / "plan.json").write_text(canonical_json(result["plan"]), encoding="utf-8")
    (out / "brief.md").write_text(result["brief"], encoding="utf-8")


def write_map_reduce_outputs(
    result: dict[str, Any], out_dir: str | Path
) -> None:
    out = Path(out_dir)
    steps_dir = out / "steps"
    if steps_dir.exists():
        for old in steps_dir.glob("step_*.md"):
            old.unlink()
    steps_dir.mkdir(parents=True, exist_ok=True)
    for leaf in result["leaves"]:
        rel = Path(leaf["file"]).name
        (steps_dir / rel).write_text(leaf["text"], encoding="utf-8")
    (out / "reduce.md").write_text(result["reduce"], encoding="utf-8")
    (out / "plan.json").write_text(canonical_json(result["plan"]), encoding="utf-8")


# ---------------------------------------------------------------------------
# Citation verification firewall
# ---------------------------------------------------------------------------

TOKEN_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_']*(?:\.[A-Za-z_][A-Za-z0-9_']*)*")
DOTTED_RE = re.compile(r"[A-Za-z_][A-Za-z0-9_']*(?:\.[A-Za-z_][A-Za-z0-9_']*)+")
SINGLE_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_']*$")
FENCED_RE = re.compile(r"```.*?```", re.S)
INLINE_CODE_RE = re.compile(r"`([^`\n]+)`")
FILE_EXTENSIONS = {
    "md", "json", "gz", "lean", "py", "ts", "tsx", "js", "mjs", "txt", "html",
    "css", "yml", "yaml", "toml", "parquet", "duckdb", "sh", "lock",
}
IGNORED_DOTTED = {"e.g", "i.e", "etc", "vs", "cf"}


def _extract_candidates(text: str) -> tuple[set[str], set[str]]:
    """Return (all word tokens, code-span candidate tokens)."""
    word_tokens = set(TOKEN_RE.findall(text))
    code_parts: list[str] = []
    for m in FENCED_RE.finditer(text):
        body = m.group(0).strip("`\n")
        code_parts.append(body)
    stripped = FENCED_RE.sub(" ", text)
    for m in INLINE_CODE_RE.finditer(stripped):
        code_parts.append(m.group(1))
    code_tokens: set[str] = set()
    for part in code_parts:
        part = part.strip()
        if not part or part.startswith("http://") or part.startswith("https://"):
            continue
        for tok in DOTTED_RE.findall(part):
            if tok.lower() in IGNORED_DOTTED:
                continue
            if tok.rsplit(".", 1)[-1].lower() in FILE_EXTENSIONS:
                continue
            code_tokens.add(tok)
        if SINGLE_RE.match(part):
            code_tokens.add(part)
    return word_tokens, code_tokens


def verify_citations(
    nodes: list[dict[str, Any]],
    *,
    target: str,
    slice_ids: set[str],
    answer_text: str,
    strict_trust: bool = False,
) -> dict[str, Any]:
    trust_kinds, compiler_axioms, nonstandard_axioms = compute_trust_kinds_map(nodes)
    id_set = {str(n["id"]) for n in nodes}
    alias_map: dict[str, str] = {nid: nid for nid in id_set}
    name_candidates: dict[str, list[str]] = {}
    for n in nodes:
        name = str(n.get("name", n["id"]))
        name_candidates.setdefault(name, []).append(str(n["id"]))
    for name, ids in name_candidates.items():
        if name in alias_map:
            continue
        if len(ids) == 1:
            alias_map[name] = ids[0]
    namespace_roots = {
        nid.split(".", 1)[0] for nid in id_set if "." in nid
    }
    word_tokens, code_tokens = _extract_candidates(answer_text)

    known_mentions: set[str] = set()
    for tok in word_tokens:
        canon = alias_map.get(tok)
        if canon is not None:
            known_mentions.add(canon)
    for tok in code_tokens:
        canon = alias_map.get(tok)
        if canon is not None:
            known_mentions.add(canon)

    unknown: set[str] = set()
    for tok in code_tokens:
        if tok in alias_map or tok in id_set:
            continue
        # Ignore cluster/file-style ids and prose words; keep dotted Lean-like ids.
        if ":" in tok or "\\" in tok or "/" in tok:
            continue
        if "." in tok:
            unknown.add(tok)
        elif SINGLE_RE.match(tok) and tok[:1].isupper() and len(tok) > 2:
            # Unknown backticked upper-camel single-segment name; still avoid
            # flagging common tactic keywords/prose by requiring an uppercase.
            if tok not in id_set:
                unknown.add(tok)
    for tok in word_tokens:
        if tok in alias_map or tok in id_set:
            continue
        if "." not in tok:
            continue
        if tok.lower() in IGNORED_DOTTED:
            continue
        if tok.rsplit(".", 1)[-1].lower() in FILE_EXTENSIONS:
            continue
        if tok.split(".", 1)[0] in namespace_roots:
            unknown.add(tok)

    verified_ids = sorted(known_mentions)
    outside_slice_ids = sorted(nid for nid in known_mentions if nid not in slice_ids)
    trust_in_slice = sorted(
        nid for nid in slice_ids if nid in trust_kinds
    )
    mentioned_trust = sorted(nid for nid in trust_in_slice if nid in known_mentions)
    unmentioned_trust = sorted(
        nid for nid in trust_in_slice if nid not in known_mentions
    )
    ok = len(unknown) == 0 and (not strict_trust or len(unmentioned_trust) == 0)
    return {
        "checkFormatVersion": CHECK_FORMAT_VERSION,
        "target": target,
        "strict_trust": bool(strict_trust),
        "slice": {
            "node_count": len(slice_ids),
            "trust_nodes_in_proof": trust_in_slice,
        },
        "verified_ids": verified_ids,
        "unknown_ids": sorted(unknown),
        "outside_slice_ids": outside_slice_ids,
        "mentioned_trust_ids": mentioned_trust,
        "unmentioned_trust_ids": unmentioned_trust,
        "ok": ok,
        "counts": {
            "verified": len(verified_ids),
            "unknown": len(unknown),
            "outside_slice": len(outside_slice_ids),
            "mentioned_trust": len(mentioned_trust),
            "unmentioned_trust": len(unmentioned_trust),
            "trust_nodes_in_proof": len(trust_in_slice),
        },
        "non_standard_axioms": nonstandard_axioms,
        "compiler_trust_axioms": compiler_axioms,
    }


def _load_compact_nodes_edges(source: str | Path) -> tuple[dict[str, Any], list[dict[str, Any]], dict[str, Any] | None]:
    src = Path(source)
    if src.is_dir() and (
        (src / "index.duckdb").exists() or (src / "nodes.parquet").exists()
    ):
        from lm_index import _load_index_meta, open_index

        meta = _load_index_meta(src)
        con = open_index(src)
        try:
            rows = con.execute(
                "SELECT id, name, role, module, is_project_local, axioms, "
                "non_standard_axioms, has_sorry, uses_native_decide, is_landmark, prominence "
                "FROM nodes ORDER BY id"
            ).fetchall()
        finally:
            con.close()
        nodes = [
            {
                "id": str(r[0]),
                "name": str(r[1]),
                "role": str(r[2]),
                "module": str(r[3]),
                "isProjectLocal": bool(r[4]),
                "axioms": list(r[5] or []),
                "nonStandardAxioms": list(r[6] or []),
                "hasSorry": bool(r[7]),
                "usesNativeDecide": bool(r[8]),
                "isLandmark": bool(r[9]),
                "prominence": int(r[10] or 0),
            }
            for r in rows
        ]
        return (
            {
                "target": str(meta.get("target", "")),
                "schemaVersion": str(meta.get("schemaVersion", "3.0.0")),
            },
            nodes,
            meta,
        )
    graph = load_graph_source(src)
    nodes = [
        {
            "id": str(n["id"]),
            "name": str(n.get("name", n["id"])),
            "role": str(n.get("role", "")),
            "module": str(n.get("module", "")),
            "isProjectLocal": bool(n.get("isProjectLocal", False)),
            "axioms": list(n.get("axioms") or []),
            "nonStandardAxioms": list(n.get("nonStandardAxioms") or []),
            "hasSorry": bool(n.get("hasSorry", False)),
            "usesNativeDecide": bool(n.get("usesNativeDecide", False)),
            "isLandmark": bool(n.get("isLandmark", False)),
            "prominence": int(n.get("prominence", 0)),
        }
        for n in graph["nodes"]
    ]
    return (
        {
            "target": str(graph["target"]),
            "schemaVersion": str(graph.get("schemaVersion", "3.0.0")),
        },
        nodes,
        graph,
    )


def check_citations_source(
    source: str | Path,
    answer_text: str,
    *,
    plan: dict[str, Any] | None = None,
    strict_trust: bool = False,
) -> dict[str, Any]:
    info, nodes, graph_or_none = _load_compact_nodes_edges(source)
    target = str(plan.get("target")) if plan is not None else info["target"]
    if plan is not None:
        slice_ids = {str(n["id"]) for n in plan.get("nodes", [])}
        slice_source = "plan"
    else:
        src = Path(source)
        if src.is_dir() and (
            (src / "index.duckdb").exists() or (src / "nodes.parquet").exists()
        ):
            from lm_index import _reachable_ids_sql, open_index

            con = open_index(src)
            try:
                slice_ids = set(_reachable_ids_sql(con, target, "backward"))
            finally:
                con.close()
        else:
            if graph_or_none is None:
                graph_or_none = load_graph_source(src)
            slice_ids = _compute_reachable_ids(
                graph_or_none, target, "backward", target
            )
        slice_source = "target-dependency-cone"
    result = verify_citations(
        nodes,
        target=target,
        slice_ids=slice_ids,
        answer_text=answer_text,
        strict_trust=strict_trust,
    )
    result["slice"]["source"] = slice_source
    return result


# ---------------------------------------------------------------------------
# Deterministic diff
# ---------------------------------------------------------------------------


def _load_diff_artifact(path: str | Path) -> dict[str, Any]:
    p = Path(path)
    if p.is_file():
        obj = read_json_maybe_gzip(p)
        if isinstance(obj, dict) and "planFormatVersion" in obj:
            trust_lists = obj.get("trust") or {}
            kinds: dict[str, set[str]] = {}
            mapping = (
                ("sorry_ids", "sorry"),
                ("native_decide_ids", "native_decide"),
                ("non_standard_axiom_ids", "non_standard_axiom"),
            )
            for key, kind in mapping:
                for nid in trust_lists.get(key, []) or []:
                    kinds.setdefault(str(nid), set()).add(kind)
            nodes = {}
            for n in obj.get("nodes", []):
                nid = str(n["id"])
                nodes[nid] = {
                    "id": nid,
                    "name": str(n.get("name", nid)),
                    "tier": n.get("tier"),
                    "trust": sorted(kinds.get(nid, set())),
                }
            return {
                "kind": "plan",
                "target": str(obj.get("target", "")),
                "nodes": nodes,
                "has_tiers": True,
            }
        # single graph file
        src_payload = load_graph_source(p)
    elif p.is_dir():
        if (p / "manifest.json").exists() and (p / "skeleton.json.gz").exists():
            src_payload = load_graph_source(p)
        elif (p / "nodes.ndjson").exists():
            src_payload = load_graph_source(p)
        elif (p / "meta.json").exists() and (
            (p / "nodes.parquet").exists() or (p / "index.duckdb").exists()
        ):
            info, compact_nodes, _ = _load_compact_nodes_edges(p)
            kinds_map, _, _ = compute_trust_kinds_map(compact_nodes)
            nodes = {
                n["id"]: {
                    "id": n["id"],
                    "name": n["name"],
                    "tier": None,
                    "trust": kinds_map.get(n["id"], []),
                    "hasSorry": n["hasSorry"],
                    "usesNativeDecide": n["usesNativeDecide"],
                    "nonStandardAxioms": n["nonStandardAxioms"],
                }
                for n in compact_nodes
            }
            return {
                "kind": "index",
                "target": info["target"],
                "nodes": nodes,
                "has_tiers": False,
            }
        else:
            raise ProofZoomError(f"cannot diff input: {p}")
    else:
        raise ProofZoomError(f"input not found: {p}")

    graph = src_payload
    kinds_map, _, _ = compute_trust_kinds_map(graph["nodes"])
    nodes = {
        str(n["id"]): {
            "id": str(n["id"]),
            "name": str(n.get("name", n["id"])),
            "tier": None,
            "trust": kinds_map.get(str(n["id"]), []),
            "hasSorry": bool(n.get("hasSorry", False)),
            "usesNativeDecide": bool(n.get("usesNativeDecide", False)),
            "nonStandardAxioms": list(n.get("nonStandardAxioms") or []),
        }
        for n in graph["nodes"]
    }
    return {
        "kind": "graph",
        "target": str(graph["target"]),
        "nodes": nodes,
        "has_tiers": False,
    }


def diff_artifacts(a_path: str | Path, b_path: str | Path) -> dict[str, Any]:
    a = _load_diff_artifact(a_path)
    b = _load_diff_artifact(b_path)
    ids_a = set(a["nodes"])
    ids_b = set(b["nodes"])
    common = sorted(ids_a & ids_b)
    changed_trust = []
    changed_tiers = []
    for nid in common:
        na, nb = a["nodes"][nid], b["nodes"][nid]
        if na["trust"] != nb["trust"]:
            changed_trust.append(
                {"id": nid, "from": na["trust"], "to": nb["trust"]}
            )
        ta, tb = na.get("tier"), nb.get("tier")
        if ta != tb and (ta is not None or tb is not None):
            changed_tiers.append({"id": nid, "from": ta, "to": tb})

    def trust_summary(artifact: dict[str, Any]) -> dict[str, int]:
        counts = {"sorry": 0, "native_decide": 0, "non_standard_axiom": 0}
        for node in artifact["nodes"].values():
            for kind in node["trust"]:
                if kind in counts:
                    counts[kind] += 1
        return counts

    ta = trust_summary(a)
    tb = trust_summary(b)
    added = sorted(ids_b - ids_a)
    removed = sorted(ids_a - ids_b)
    has_diff = bool(
        added
        or removed
        or changed_trust
        or changed_tiers
        or ta != tb
        or a.get("target") != b.get("target")
    )
    return {
        "diffFormatVersion": DIFF_FORMAT_VERSION,
        "hasDifferences": has_diff,
        "fromTarget": a.get("target", ""),
        "toTarget": b.get("target", ""),
        "addedDeclarations": added,
        "removedDeclarations": removed,
        "changedTrustBoundaries": changed_trust,
        "changedPruningTiers": changed_tiers,
        "trustSummary": {
            "from": ta,
            "to": tb,
            "changed": ta != tb,
        },
        "counts": {
            "added": len(added),
            "removed": len(removed),
            "changedTrustBoundaries": len(changed_trust),
            "changedPruningTiers": len(changed_tiers),
        },
    }


def render_diff_text(diff: dict[str, Any]) -> str:
    lines = [
        f"proofzoom diff ({diff['fromTarget']} -> {diff['toTarget']})",
        f"hasDifferences: {'true' if diff['hasDifferences'] else 'false'}",
    ]
    for key, label in (
        ("addedDeclarations", "+ addedDeclarations"),
        ("removedDeclarations", "- removedDeclarations"),
        ("changedTrustBoundaries", "~ changedTrustBoundaries"),
        ("changedPruningTiers", "~ changedPruningTiers"),
    ):
        lines.append(f"{label}: {len(diff[key])}")
        for item in diff[key]:
            if isinstance(item, dict):
                lines.append(f"  {json.dumps(item, sort_keys=True, ensure_ascii=False)}")
            else:
                lines.append(f"  {item}")
    lines.append(
        "trustSummary: "
        + json.dumps(diff["trustSummary"], sort_keys=True, ensure_ascii=False)
    )
    return "\n".join(lines) + "\n"
