#!/usr/bin/env node
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, "..");
const repoRoot = path.resolve(webDir, "..");
const extractorDir = path.join(repoRoot, "extractor");

const tmpDir = mkdtempSync(path.join(os.tmpdir(), "proofzoom-m2-"));

function childEnv() {
  const env = { ...process.env };
  const prefix = process.env.HOME ? path.join(process.env.HOME, ".elan", "bin") : null;
  if (prefix) {
    env.PATH = [prefix, env.PATH ?? ""].filter(Boolean).join(path.delimiter);
  }
  return env;
}

function run(cmd, args, { cwd = repoRoot, capture = true } = {}) {
  const result = spawnSync(cmd, args, {
    cwd,
    env: childEnv(),
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `command failed (${result.status}): ${cmd} ${args.join(" ")}\n${result.stdout ?? ""}\n${result.stderr ?? ""}`,
    );
  }
  return capture ? result.stdout + result.stderr : undefined;
}

function isSortedUnique(xs) {
  for (let i = 1; i < xs.length; i += 1) {
    if (!(xs[i - 1] < xs[i])) return false;
  }
  return true;
}

function compareEdges(a, b) {
  if (a.from !== b.from) return a.from < b.from ? -1 : 1;
  if (a.to !== b.to) return a.to < b.to ? -1 : 1;
  if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
  return 0;
}

function buildAdj(nodes, edges, predicate) {
  const adj = new Map(nodes.map((n) => [n.id, []]));
  for (const edge of edges) {
    if (!predicate(edge)) continue;
    if (adj.has(edge.from) && adj.has(edge.to)) {
      adj.get(edge.from).push(edge.to);
    }
  }
  return adj;
}

function reachableLocal(adj, start, localSet) {
  const seen = new Set([start]);
  const stack = [start];
  while (stack.length > 0) {
    const u = stack.pop();
    for (const v of adj.get(u) ?? []) {
      if (!seen.has(v)) {
        seen.add(v);
        stack.push(v);
      }
    }
  }
  return [...seen].filter((id) => localSet.has(id)).sort();
}

function validateCanonicalStructure(graph, target) {
  const nodeIds = graph.nodes.map((n) => n.id);
  assert.ok(isSortedUnique(nodeIds), `${target}: nodes must be sorted and unique by id`);
  const nodeMap = new Map(graph.nodes.map((n) => [n.id, n]));

  const edgeIds = graph.edges.map((e) => e.id);
  assert.equal(new Set(edgeIds).size, edgeIds.length, `${target}: edge ids must be unique`);
  for (let i = 1; i < graph.edges.length; i += 1) {
    assert.ok(
      compareEdges(graph.edges[i - 1], graph.edges[i]) <= 0,
      `${target}: edges must be sorted by (from, to, kind)`,
    );
  }
  for (const edge of graph.edges) {
    assert.ok(nodeMap.has(edge.from), `${target}: dangling edge from ${edge.from}`);
    assert.ok(nodeMap.has(edge.to), `${target}: dangling edge to ${edge.to}`);
    assert.ok(["type", "proof"].includes(edge.kind), `${target}: bad edge kind ${edge.kind}`);
    assert.ok(edge.id === `${edge.from}:${edge.kind}:${edge.to}`, `${target}: non-canonical edge id ${edge.id}`);
  }

  assert.ok(isSortedUnique(graph.landmarks), `${target}: landmarks sorted unique`);
  for (const id of graph.landmarks) {
    const node = nodeMap.get(id);
    assert.ok(node, `${target}: landmark ${id} missing from nodes`);
    assert.equal(node.isLandmark, true, `${target}: landmark ${id} not flagged`);
  }

  const clusterIds = graph.clusters.map((c) => c.id);
  assert.ok(isSortedUnique(clusterIds), `${target}: clusters sorted unique by id`);
  const clusterMap = new Map(graph.clusters.map((c) => [c.id, c]));
  for (const cluster of graph.clusters) {
    assert.ok(isSortedUnique(cluster.memberIds), `${target}: ${cluster.id} memberIds sorted unique`);
    assert.ok(isSortedUnique(cluster.childClusterIds), `${target}: ${cluster.id} childClusterIds sorted unique`);
    for (const childId of cluster.childClusterIds) {
      const child = clusterMap.get(childId);
      assert.ok(child, `${target}: ${cluster.id} child ${childId} missing`);
      assert.equal(child.parentClusterId, cluster.id, `${target}: ${cluster.id} child parent mismatch`);
    }
    if (cluster.parentClusterId !== null) {
      const parent = clusterMap.get(cluster.parentClusterId);
      assert.ok(parent, `${target}: ${cluster.id} parent missing`);
      assert.equal(cluster.depth, parent.depth + 1, `${target}: ${cluster.id} depth mismatch`);
    } else {
      assert.equal(cluster.depth, 0, `${target}: root cluster ${cluster.id} depth must be 0`);
    }
  }

  assert.equal(graph.meta.nodeCount, graph.nodes.length, `${target}: meta.nodeCount`);
  assert.equal(graph.meta.edgeCount, graph.edges.length, `${target}: meta.edgeCount`);
  assert.equal(
    graph.meta.plumbingCount,
    graph.nodes.filter((n) => n.isPlumbing).length,
    `${target}: meta.plumbingCount`,
  );
  assert.equal(
    graph.meta.transitiveEdgeCount,
    graph.edges.filter((e) => e.isTransitive).length,
    `${target}: meta.transitiveEdgeCount`,
  );
  assert.equal(graph.meta.clusterCount, graph.clusters.length, `${target}: meta.clusterCount`);
  assert.equal(graph.meta.landmarkCount, graph.landmarks.length, `${target}: meta.landmarkCount`);
  assert.ok(isSortedUnique(graph.meta.modules), `${target}: meta.modules sorted unique`);

  return nodeMap;
}

function checkPlumbingSafety(graph, target, nodeMap) {
  for (const node of graph.nodes) {
    if (node.isPlumbing) {
      assert.equal(node.role, "plumbing", `${target}: plumbing node ${node.id} must have role plumbing`);
      assert.ok(
        typeof node.plumbingReason === "string" && node.plumbingReason.length > 0,
        `${target}: plumbing node ${node.id} needs plumbingReason`,
      );
    } else {
      assert.equal(node.plumbingReason, null, `${target}: non-plumbing ${node.id} must have null reason`);
    }
    const protectedNode =
      node.id === graph.target ||
      node.name === "sorryAx" ||
      node.role === "sorry" ||
      node.usesNativeDecide ||
      node.role === "axiom" ||
      node.declarationKind === "axiom";
    if (protectedNode) {
      assert.equal(node.isPlumbing, false, `${target}: protected node ${node.id} marked plumbing`);
      assert.equal(node.role === "plumbing", false, `${target}: protected node ${node.id} has plumbing role`);
    }
  }
  assert.equal(nodeMap.get(graph.target)?.isPlumbing, false, `${target}: target must not be plumbing`);
}

const BOOKKEEPING_EXACT = new Set([
  "Eq.rec",
  "Eq.mp",
  "Eq.mpr",
  "Eq.ndrec",
  "Eq.trans",
  "Eq.symm",
  "Eq.refl",
  "congrArg",
  "congrFun",
  "congr",
  "id",
  "rfl",
]);

function isBookkeepingName(name) {
  if (BOOKKEEPING_EXACT.has(name)) return true;
  if (name === "Lean.Name" || name.startsWith("Lean.Name.")) return true;
  if (
    name.startsWith("Lean.Elab.Tactic.") ||
    name.startsWith("Lean.Meta.Tactic.") ||
    name.startsWith("Lean.Tactic.")
  ) {
    return true;
  }
  return false;
}

function checkBookkeepingPlumbing(graph, target, nodeMap) {
  for (const node of graph.nodes) {
    if (!isBookkeepingName(node.name)) continue;
    const protectedNode =
      node.id === graph.target ||
      node.name === "sorryAx" ||
      node.role === "sorry" ||
      node.role === "axiom" ||
      node.declarationKind === "axiom";
    if (protectedNode) continue;
    assert.equal(
      node.isPlumbing,
      true,
      `${target}: elaboration/bookkeeping node ${node.id} must be classified as plumbing`,
    );
    assert.equal(
      node.role,
      "plumbing",
      `${target}: elaboration/bookkeeping node ${node.id} must have role plumbing`,
    );
    assert.ok(
      typeof node.plumbingReason === "string" && node.plumbingReason.length > 0,
      `${target}: elaboration/bookkeeping node ${node.id} needs plumbingReason`,
    );
  }
  if (target === "Fixture.sorry_theorem") {
    for (const name of ["Eq.mpr", "congrArg", "Lean.Name", "Lean.Name.num", "Lean.Name.str"]) {
      const node = nodeMap.get(name);
      assert.ok(node, `${target}: expected bookkeeping node ${name} in graph`);
      assert.equal(node.isPlumbing, true, `${target}: ${name} must be plumbing`);
    }
  }
}

function checkNodeComprehension(graph, target, nodeMap) {
  assert.equal(graph.schemaVersion, "3.0.0", `${target}: schemaVersion must be 3.0.0`);
  let snippets = 0;
  let signatures = 0;
  for (const node of graph.nodes) {
    const hasSnippet = Object.prototype.hasOwnProperty.call(node, "sourceSnippet");
    const hasSignature = Object.prototype.hasOwnProperty.call(node, "signatureParts");
    if (node.isProjectLocal && node.source) {
      assert.ok(hasSnippet, `${target}: project-local node ${node.id} needs sourceSnippet`);
      assert.equal(typeof node.sourceSnippet, "string", `${target}: ${node.id} sourceSnippet type`);
      assert.ok(
        node.sourceSnippet.trim().length > 0,
        `${target}: ${node.id} sourceSnippet must not be empty`,
      );
      assert.ok(
        node.sourceSnippet.split("\n").length <= 20,
        `${target}: ${node.id} sourceSnippet must be capped at 20 lines`,
      );
      snippets += 1;
    } else if (!node.isProjectLocal) {
      assert.equal(
        hasSnippet,
        false,
        `${target}: external/library node ${node.id} must omit sourceSnippet`,
      );
    }

    const theoremLike = ["theorem", "lemma", "axiom"].includes(node.role);
    const definitionLike = ["def", "inductive", "instance"].includes(node.role);
    if (theoremLike) {
      assert.ok(hasSignature, `${target}: ${node.id} needs theorem signatureParts`);
      const parts = node.signatureParts;
      assert.ok(Array.isArray(parts.binders), `${target}: ${node.id} signatureParts.binders`);
      assert.ok(Array.isArray(parts.hypotheses), `${target}: ${node.id} signatureParts.hypotheses`);
      assert.equal(typeof parts.conclusion, "string", `${target}: ${node.id} conclusion`);
      assert.ok(parts.conclusion.length > 0, `${target}: ${node.id} conclusion non-empty`);
      assert.ok(!("params" in parts), `${target}: ${node.id} theorem parts must not have params`);
      signatures += 1;
    } else if (definitionLike) {
      assert.ok(hasSignature, `${target}: ${node.id} needs definition signatureParts`);
      const parts = node.signatureParts;
      assert.ok(Array.isArray(parts.params), `${target}: ${node.id} signatureParts.params`);
      assert.equal(typeof parts.returnType, "string", `${target}: ${node.id} returnType`);
      assert.ok(parts.returnType.length > 0, `${target}: ${node.id} returnType non-empty`);
      assert.ok(!("binders" in parts), `${target}: ${node.id} definition parts must not have binders`);
      if ("bodyPreview" in parts) {
        assert.ok(
          typeof parts.bodyPreview === "string" && parts.bodyPreview.length > 0,
          `${target}: ${node.id} bodyPreview must be a non-empty string`,
        );
      }
      signatures += 1;
    } else {
      assert.equal(
        hasSignature,
        false,
        `${target}: ${node.id} role ${node.role} must omit signatureParts`,
      );
    }
  }

  if (target === "Fixture.main_theorem") {
    const twice = nodeMap.get("Fixture.twice");
    assert.ok(twice, `${target}: expected Fixture.twice in graph`);
    assert.match(twice.sourceSnippet, /n \+ n/, `${target}: Fixture.twice snippet should show body`);
    assert.deepEqual(twice.signatureParts.params, ["(n : Nat)"]);
    assert.equal(twice.signatureParts.returnType, "Nat");
    assert.equal(twice.signatureParts.bodyPreview, "n + n");
  }

  const main = nodeMap.get(target);
  assert.ok(main, `${target}: target node missing`);
  assert.ok(
    main.sourceSnippet.includes(main.name.split(".").pop()),
    `${target}: target snippet must include its declaration name`,
  );
  if (target === "Fixture.main_theorem") {
    assert.deepEqual(main.signatureParts.binders, ["(n : Nat)"]);
  }
  assert.ok(
    main.signatureParts.conclusion.includes("=") || main.signatureParts.conclusion.includes("∃"),
    `${target}: target conclusion should contain the proposition`,
  );
  console.log(
    `  e. node comprehension metadata: ${snippets} source snippets / ${signatures} signature parts: yes`,
  );
}

const STEP_KINDS = new Set([
  "have",
  "let",
  "induction",
  "cases",
  "match",
  "calc",
  "branch",
  "tactic",
]);

function assertNoEphemeralNames(graph, target) {
  for (const node of graph.nodes.filter((n) => n.role === "step")) {
    const text = JSON.stringify({
      label: node.label,
      stateBefore: node.stateBefore,
      stateAfter: node.stateAfter,
      stateDiff: node.stateDiff,
    });
    assert.ok(
      !/_uniq\.\d+/.test(text) && !/\?m\.\d+/.test(text),
      `${target}: step ${node.id} leaked ephemeral Lean names`,
    );
  }
}

function checkProofSteps(graph, target, nodeMap) {
  assert.equal(graph.schemaVersion, "3.0.0", `${target}: schemaVersion must be 3.0.0`);
  const steps = graph.nodes.filter((node) => node.role === "step");
  assert.ok(steps.length > 0, `${target}: expected extracted L3 proof steps`);

  const clusterByMember = new Map();
  for (const cluster of graph.clusters) {
    for (const memberId of cluster.memberIds) {
      if (!clusterByMember.has(memberId)) clusterByMember.set(memberId, []);
      clusterByMember.get(memberId).push(cluster);
    }
  }

  const byParent = new Map();
  for (const step of steps) {
    assert.equal(step.declarationKind, "step", `${target}: ${step.id} declarationKind`);
    assert.equal(step.isProjectLocal, true, `${target}: ${step.id} isProjectLocal`);
    assert.equal(step.isPlumbing, false, `${target}: ${step.id} must not be plumbing`);
    assert.equal(step.isLandmark, false, `${target}: ${step.id} must not be landmark`);
    assert.equal(step.plumbingReason, null, `${target}: ${step.id} plumbingReason`);
    assert.ok(STEP_KINDS.has(step.stepKind), `${target}: ${step.id} bad stepKind ${step.stepKind}`);
    assert.ok(Number.isInteger(step.stepOrder) && step.stepOrder >= 0, `${target}: ${step.id} stepOrder`);
    assert.ok(typeof step.label === "string" && step.label.length > 0, `${target}: ${step.id} label`);
    assert.ok(typeof step.parentDecl === "string", `${target}: ${step.id} parentDecl`);
    const parent = nodeMap.get(step.parentDecl);
    assert.ok(parent, `${target}: ${step.id} parent ${step.parentDecl} missing`);
    assert.equal(parent.declarationKind, "theorem", `${target}: ${step.id} parent must be theorem`);
    assert.ok(step.source, `${target}: ${step.id} needs source span`);
    assert.ok(step.sourceSnippet && step.sourceSnippet.split("\n").length <= 20, `${target}: ${step.id} snippet`);

    for (const field of ["stateBefore", "stateAfter"]) {
      const state = step[field];
      assert.ok(state && Array.isArray(state.goals), `${target}: ${step.id} ${field}`);
      for (const goal of state.goals) {
        assert.ok(Array.isArray(goal.hypotheses), `${target}: ${step.id} ${field} hypotheses`);
        assert.ok(isSortedUnique(goal.hypotheses), `${target}: ${step.id} ${field} hypotheses must be sorted`);
        assert.ok(typeof goal.target === "string" && goal.target.length > 0, `${target}: ${step.id} ${field} target`);
      }
    }
    const diff = step.stateDiff;
    assert.ok(diff, `${target}: ${step.id} stateDiff`);
    assert.ok(isSortedUnique(diff.addedHypotheses), `${target}: ${step.id} addedHypotheses sorted`);
    assert.ok(isSortedUnique(diff.removedHypotheses), `${target}: ${step.id} removedHypotheses sorted`);
    const changedNames = diff.changedHypotheses.map((change) => change.name);
    assert.ok(isSortedUnique(changedNames), `${target}: ${step.id} changedHypotheses sorted`);
    assert.ok(typeof diff.goalBefore === "string" && diff.goalBefore.length > 0, `${target}: ${step.id} goalBefore`);
    assert.ok(typeof diff.goalAfter === "string" && diff.goalAfter.length > 0, `${target}: ${step.id} goalAfter`);

    // Attached inside its owning declaration's cluster.
    const parentClusters = clusterByMember.get(parent.id) ?? [];
    assert.ok(
      parentClusters.some((cluster) => cluster.memberIds.includes(step.id)),
      `${target}: ${step.id} must be included in a cluster containing its owning declaration`,
    );

    if (!byParent.has(step.parentDecl)) byParent.set(step.parentDecl, []);
    byParent.get(step.parentDecl).push(step);
  }

  for (const [parentId, parentSteps] of byParent) {
    const orders = parentSteps.map((step) => step.stepOrder).sort((a, b) => a - b);
    assert.deepEqual(
      orders,
      orders.map((_, index) => index),
      `${target}: ${parentId} stepOrder must be contiguous from 0`,
    );
  }

  assertNoEphemeralNames(graph, target);

  const mainSteps = byParent.get(target) ?? [];
  const haveSteps = mainSteps.filter((step) => step.stepKind === "have");
  if (target !== "Fixture.native_wrapper") {
    assert.ok(haveSteps.length >= 1, `${target}: expected have steps on target`);
  }
  if (target === "Fixture.main_theorem") {
    const hshift = haveSteps.find((step) => step.stepName === "hshift");
    assert.ok(hshift, `${target}: expected have hshift step`);
    assert.ok(
      hshift.stateDiff.addedHypotheses.some((h) => h.startsWith("hshift :") && h.includes("shift n = n + 1")),
      `${target}: hshift step should add hshift hypothesis`,
    );
    assert.ok(
      hshift.stateDiff.goalBefore.includes("quad (shift n)"),
      `${target}: hshift goalBefore should preserve target context`,
    );
  }

  if (target === "Fixture.main_theorem") {
    const indSteps = byParent.get("Fixture.add_zero_left_ind") ?? [];
    assert.ok(
      indSteps.some((step) => step.stepKind === "induction"),
      "main: add_zero_left_ind needs induction step",
    );
    const branches = indSteps.filter((step) => step.stepKind === "branch");
    assert.ok(branches.length >= 2, "main: induction theorem needs branch sub-steps");
    assert.ok(
      branches.some((step) => step.label.includes("zero")),
      "main: induction branch zero missing",
    );
    assert.ok(
      branches.some((step) => step.label.includes("succ")),
      "main: induction branch succ missing",
    );
    const calcSteps = steps.filter((step) => step.parentDecl === "Fixture.twice_add" && step.stepKind === "calc");
    assert.ok(calcSteps.length >= 1, "main: twice_add calc step missing");
    assert.match(calcSteps[0].label, /calc/, "main: calc label should mention calc");
  }
  if (target === "Fixture.sorry_theorem") {
    assert.ok(
      steps.some((step) => step.stepKind === "tactic" && step.label.trim() === "sorry"),
      "sorry target: final sorry tactic step missing",
    );
  }
  if (target === "Sqrt2.irrational_sqrt_two") {
    assert.ok(
      haveSteps.some((step) => step.stepName === "haSqEven"),
      "example target: expected have haSqEven step",
    );
    assert.ok(
      mainSteps.some((step) => step.stepKind === "cases"),
      "example target: expected case split step",
    );
    const auxSteps = byParent.get("Sqrt2.no_sqrt_two_aux") ?? [];
    assert.ok(
      auxSteps.some((step) => step.stepKind === "induction"),
      "example: no_sqrt_two_aux needs induction step",
    );
    assert.ok(
      auxSteps.some((step) => step.stepKind === "branch"),
      "example: no_sqrt_two_aux needs induction branch step",
    );
  }

  console.log(
    `  g. L3 proof steps: ${steps.length} step nodes across ${byParent.size} declarations (normalized, attached to clusters): yes`,
  );
}

function checkTransitiveReachability(graph, target) {
  const localIds = graph.nodes.filter((n) => n.isProjectLocal).map((n) => n.id);
  const localSet = new Set(localIds);
  for (const edge of graph.edges) {
    if (edge.isTransitive) {
      assert.equal(edge.kind, "proof", `${target}: only proof edges may be transitive`);
      assert.ok(
        localSet.has(edge.from) && localSet.has(edge.to),
        `${target}: transitive reduction must stay in project-local proof graph`,
      );
    }
  }
  for (const mode of ["proofOnly", "allEdges"]) {
    const fullAdj = buildAdj(
      graph.nodes,
      graph.edges,
      (e) => mode === "allEdges" || e.kind === "proof",
    );
    const reducedAdj = buildAdj(
      graph.nodes,
      graph.edges,
      (e) =>
        (mode === "allEdges" || e.kind === "proof") &&
        !(e.kind === "proof" && e.isTransitive),
    );
    for (const u of localIds) {
      assert.deepEqual(
        reachableLocal(reducedAdj, u, localSet),
        reachableLocal(fullAdj, u, localSet),
        `${target}: reachability changed for ${u} in ${mode} graph after removing transitive proof edges`,
      );
    }
  }
}

function checkClusters(graph, target, nodeMap) {
  for (const cluster of graph.clusters) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(cluster, "boundaryEdges"),
      false,
      `${target}: ${cluster.id} must not duplicate full boundaryEdges`,
    );
    const memberSet = new Set(cluster.memberIds);
    const expected = graph.edges
      .filter((e) => memberSet.has(e.from) !== memberSet.has(e.to))
      .map((e) => ({
        id: e.id,
        from: e.from,
        to: e.to,
        kind: e.kind,
        direction: memberSet.has(e.from) ? "outgoing" : "incoming",
      }))
      .sort((a, b) => {
        if (a.from !== b.from) return a.from < b.from ? -1 : 1;
        if (a.to !== b.to) return a.to < b.to ? -1 : 1;
        if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
        return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      });
    const expectedCounts = {
      incoming: 0,
      outgoing: 0,
      incomingProof: 0,
      outgoingProof: 0,
      incomingType: 0,
      outgoingType: 0,
    };
    for (const edge of expected) {
      if (edge.direction === "outgoing") {
        expectedCounts.outgoing += 1;
        if (edge.kind === "proof") expectedCounts.outgoingProof += 1;
        else expectedCounts.outgoingType += 1;
      } else {
        expectedCounts.incoming += 1;
        if (edge.kind === "proof") expectedCounts.incomingProof += 1;
        else expectedCounts.incomingType += 1;
      }
    }
    assert.deepEqual(
      cluster.boundaryCounts,
      expectedCounts,
      `${target}: ${cluster.id} boundaryCounts must equal counts of exact on-demand crossing-edge union`,
    );

    const memberNodes = cluster.memberIds.map((id) => {
      const node = nodeMap.get(id);
      assert.ok(node, `${target}: ${cluster.id} references missing member ${id}`);
      return node;
    });
    const containsSorry = memberNodes.some(
      (n) => n.hasSorry || n.role === "sorry" || n.name === "sorryAx",
    );
    const containsNonStandardAxiom = memberNodes.some((n) => n.nonStandardAxioms.length > 0);
    assert.equal(
      cluster.containsSorry,
      containsSorry,
      `${target}: ${cluster.id} containsSorry flag mismatch`,
    );
    assert.equal(
      cluster.containsNonStandardAxiom,
      containsNonStandardAxiom,
      `${target}: ${cluster.id} containsNonStandardAxiom flag mismatch`,
    );
  }

  const clusterMap = new Map(graph.clusters.map((c) => [c.id, c]));
  for (const cluster of graph.clusters) {
    if (cluster.parentClusterId === null) continue;
    const parent = clusterMap.get(cluster.parentClusterId);
    assert.ok(parent, `${target}: ${cluster.id} parent missing during propagation check`);
    if (cluster.containsSorry) {
      assert.equal(parent.containsSorry, true, `${target}: containsSorry failed to propagate to ${parent.id}`);
    }
    if (cluster.containsNonStandardAxiom) {
      assert.equal(
        parent.containsNonStandardAxiom,
        true,
        `${target}: containsNonStandardAxiom failed to propagate to ${parent.id}`,
      );
    }
  }
}

function checkSorryPropagation(graph, nodeMap) {
  for (const id of ["sorryAx", "Fixture.shift_eq_axiom"]) {
    assert.ok(graph.landmarks.includes(id), `sorry target: ${id} must remain an L0 landmark`);
    const node = nodeMap.get(id);
    assert.ok(node, `sorry target: ${id} missing from graph`);
    assert.equal(node.isLandmark, true, `sorry target: ${id} isLandmark must be true`);
    assert.equal(node.isPlumbing, false, `sorry target: ${id} must not be hidden as plumbing`);
    assert.equal(node.role, id === "sorryAx" ? "sorry" : "axiom", `sorry target: ${id} role mismatch`);

    const containing = graph.clusters.filter((c) => c.memberIds.includes(id));
    assert.ok(containing.length > 0, `sorry target: ${id} must be contained in at least one cluster`);
    const clusterMap = new Map(graph.clusters.map((c) => [c.id, c]));
    for (const cluster of containing) {
      const flag = id === "sorryAx" ? "containsSorry" : "containsNonStandardAxiom";
      let cursor = cluster;
      while (cursor) {
        assert.equal(cursor[flag], true, `sorry target: ${flag} missing on ${cursor.id} for ${id}`);
        cursor = cursor.parentClusterId === null ? null : clusterMap.get(cursor.parentClusterId);
      }
    }
  }

  const root = graph.clusters.find((c) => c.rootId === graph.target);
  assert.ok(root, "sorry target: root cluster missing");
  assert.equal(root.containsSorry, true, "sorry target: root cluster must contain sorry");
  assert.equal(
    root.containsNonStandardAxiom,
    true,
    "sorry target: root cluster must contain non-standard axiom",
  );
}

function isNativeDecideTrustName(name) {
  return (
    name === "Lean.ofReduceBool" ||
    name === "Lean.trustCompiler" ||
    name.split(".").includes("_native") ||
    name.includes("_native.native_decide") ||
    name.includes("_native.nativeDecide")
  );
}

function checkTrustBoundaryFlags(graph, target, nodeMap) {
  const clusterMap = new Map(graph.clusters.map((c) => [c.id, c]));
  for (const node of graph.nodes) {
    const trust = node.usesNativeDecide === true;
    if (trust) {
      assert.equal(node.isPlumbing, false, `${target}: native_decide node ${node.id} must not be plumbing`);
      assert.notEqual(node.role, "plumbing", `${target}: native_decide node ${node.id} must not have plumbing role`);
    }
    if (isNativeDecideTrustName(node.name)) {
      assert.equal(node.usesNativeDecide, true, `${target}: compiler-trust axiom ${node.id} must be flagged`);
      assert.equal(node.isPlumbing, false, `${target}: compiler-trust axiom ${node.id} must not be plumbing`);
    }
  }
  for (const cluster of graph.clusters) {
    const memberNodes = cluster.memberIds.map((id) => nodeMap.get(id));
    const expected = memberNodes.some(
      (n) =>
        n &&
        (n.usesNativeDecide === true ||
          isNativeDecideTrustName(n.name) ||
          n.axioms.some((a) => isNativeDecideTrustName(a))),
    );
    assert.equal(
      cluster.containsNativeDecide,
      expected,
      `${target}: ${cluster.id} containsNativeDecide must equal member trust-flag union`,
    );
    if (cluster.containsNativeDecide) {
      let cursor = cluster;
      while (cursor) {
        assert.equal(
          cursor.containsNativeDecide,
          true,
          `${target}: containsNativeDecide failed to propagate to ${cursor.id}`,
        );
        cursor = cursor.parentClusterId === null ? null : clusterMap.get(cursor.parentClusterId);
      }
    }
  }
  if (target === "Fixture.native_wrapper") {
    const targetNode = nodeMap.get(target);
    assert.ok(targetNode, `${target}: target node missing`);
    assert.equal(targetNode.usesNativeDecide, true, `${target}: target must be flagged usesNativeDecide`);
    assert.equal(targetNode.isPlumbing, false, `${target}: target must not be plumbing`);
    assert.equal(targetNode.isLandmark, true, `${target}: target must be an L0 landmark`);
    const trustAxioms = graph.nodes.filter((n) => isNativeDecideTrustName(n.name));
    assert.ok(trustAxioms.length >= 1, `${target}: expected a compiler-trust native_decide axiom node`);
    for (const axiomNode of trustAxioms) {
      assert.equal(axiomNode.role, "axiom", `${target}: trust axiom ${axiomNode.id} role`);
      assert.equal(axiomNode.isPlumbing, false, `${target}: trust axiom ${axiomNode.id} not plumbing`);
      assert.ok(graph.landmarks.includes(axiomNode.id), `${target}: trust axiom ${axiomNode.id} must be landmark`);
    }
    const root = graph.clusters.find((c) => c.rootId === graph.target);
    assert.ok(root, `${target}: root cluster missing`);
    assert.equal(root.containsNativeDecide, true, `${target}: root cluster must contain native_decide trust flag`);
    console.log(
      `  i. native_decide trust-boundary flags propagated (${trustAxioms.length} compiler-trust axiom node(s), ${graph.nodes.filter((n) => n.usesNativeDecide).length} flagged node(s)): yes`,
    );
  }
}

function walkFiles(dir, prefix = "") {
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = `${dir}/${entry}`;
    const rel = prefix ? `${prefix}/${entry}` : entry;
    if (statSync(full).isDirectory()) {
      out.push(...walkFiles(full, rel));
    } else {
      out.push(rel);
    }
  }
  return out;
}

function checkBundlePair(dir1, dir2, graph, target) {
  const files1 = walkFiles(dir1);
  const files2 = walkFiles(dir2);
  assert.deepEqual(files2, files1, `${target}: bundle file lists must match across consecutive runs`);
  assert.ok(files1.includes("manifest.json"), `${target}: bundle missing manifest.json`);
  assert.ok(files1.includes("skeleton.json.gz"), `${target}: bundle missing skeleton.json.gz`);
  const detailFiles = files1.filter((f) => f.startsWith("details/"));
  assert.ok(detailFiles.length >= 1, `${target}: bundle missing detail shards`);
  for (const rel of files1) {
    const b1 = readFileSync(`${dir1}/${rel}`);
    const b2 = readFileSync(`${dir2}/${rel}`);
    assert.ok(b1.equals(b2), `${target}: bundle shard ${rel} is not byte-identical across runs`);
  }
  const manifest = JSON.parse(readFileSync(`${dir1}/manifest.json`, "utf8"));
  assert.equal(manifest.bundleFormatVersion, "1.0.0", `${target}: bundle format version`);
  assert.equal(manifest.schemaVersion, "3.0.0", `${target}: bundle schema version`);
  assert.equal(manifest.target, target, `${target}: bundle target`);
  assert.equal(manifest.skeleton.file, "skeleton.json.gz", `${target}: manifest skeleton file`);
  assert.equal(
    manifest.skeleton.bytes,
    statSync(`${dir1}/skeleton.json.gz`).size,
    `${target}: manifest skeleton bytes`,
  );
  assert.equal(manifest.stats.nodeCount, graph.nodes.length, `${target}: manifest stats.nodeCount`);
  assert.equal(manifest.stats.edgeCount, graph.edges.length, `${target}: manifest stats.edgeCount`);
  assert.equal(manifest.stats.clusterCount, graph.clusters.length, `${target}: manifest stats.clusterCount`);
  assert.equal(manifest.modules.length, manifest.stats.moduleCount, `${target}: manifest module count`);
  for (const mod of manifest.modules) {
    assert.ok(files1.includes(mod.file), `${target}: manifest module shard ${mod.file} missing`);
    assert.equal(statSync(`${dir1}/${mod.file}`).size, mod.bytes, `${target}: manifest byte size for ${mod.file}`);
  }
  assert.equal(
    manifest.trustBoundary.usesNativeDecide,
    graph.nodes.some((n) => n.usesNativeDecide),
    `${target}: manifest trustBoundary.usesNativeDecide`,
  );
  const skeleton = JSON.parse(gunzipSync(readFileSync(`${dir1}/skeleton.json.gz`)).toString("utf8"));
  assert.equal(skeleton.bundleFormatVersion, "1.0.0", `${target}: skeleton format version`);
  assert.equal(skeleton.nodes.length, graph.nodes.length, `${target}: skeleton node count`);
  assert.equal(skeleton.edges.length, graph.edges.length, `${target}: skeleton edge count`);
  for (const node of skeleton.nodes) {
    for (const omitted of ["statement", "sourceSnippet", "signatureParts", "stateBefore", "stateAfter", "stateDiff"]) {
      assert.equal(omitted in node, false, `${target}: skeleton node ${node.id} must omit ${omitted}`);
    }
    assert.equal(typeof node.statementPreview, "string", `${target}: skeleton node ${node.id} preview`);
  }
  for (const edge of skeleton.edges) {
    assert.ok(
      Array.isArray(edge) && edge.length === 3 && edge.every((v) => Number.isInteger(v)),
      `${target}: skeleton edge must be compact integer tuple`,
    );
  }
  for (const cluster of skeleton.clusters) {
    assert.equal("memberIds" in cluster, false, `${target}: skeleton cluster must use memberIndices only`);
    assert.ok(Array.isArray(cluster.memberIndices), `${target}: skeleton cluster memberIndices`);
    assert.ok(
      cluster.memberIndices.every((v) => Number.isInteger(v)),
      `${target}: skeleton cluster memberIndices must be integers`,
    );
  }
  const detailCoverage = new Map();
  for (const mod of manifest.modules) {
    const shard = JSON.parse(gunzipSync(readFileSync(`${dir1}/${mod.file}`)).toString("utf8"));
    assert.equal(shard.bundleFormatVersion, "1.0.0", `${target}: detail shard format version`);
    assert.equal(shard.module, mod.module, `${target}: detail shard module mismatch`);
    assert.equal(shard.nodes.length, mod.nodeCount, `${target}: detail shard node count mismatch`);
    for (const detailNode of shard.nodes) {
      assert.equal(typeof detailNode.statement, "string", `${target}: detail ${detailNode.id} statement`);
      const skeletonNode = skeleton.nodes[detailNode.index];
      assert.ok(skeletonNode, `${target}: detail ${detailNode.id} index out of range`);
      assert.equal(skeletonNode.id, detailNode.id, `${target}: detail/skeleton id mismatch`);
      assert.equal(detailCoverage.has(detailNode.index), false, `${target}: duplicate detail index ${detailNode.index}`);
      detailCoverage.set(detailNode.index, detailNode.id);
    }
  }
  assert.equal(detailCoverage.size, skeleton.nodes.length, `${target}: detail shards must cover every skeleton node`);
  if (target === "Fixture.native_wrapper") {
    assert.equal(manifest.trustBoundary.usesNativeDecide, true, `${target}: manifest trust flag`);
    assert.ok(
      manifest.l0.landmarks.some((lm) => lm.usesNativeDecide === true),
      `${target}: L0 summary should include a native_decide landmark`,
    );
  }
  console.log(
    `  j. bundle --bundle-dir: ${files1.length} shards byte-identical across two runs (manifest ${statSync(`${dir1}/manifest.json`).size} B, skeleton ${statSync(`${dir1}/skeleton.json.gz`).size} B, ${detailFiles.length} detail shards): yes`,
  );
}


function checkStreamPair(dir1, dir2, graph, target) {
  const expectedFiles = [
    "clusters.ndjson",
    "edges.ndjson",
    "meta.json",
    "modules.ndjson",
    "nodes.ndjson",
  ];
  const files1 = walkFiles(dir1).sort();
  const files2 = walkFiles(dir2).sort();
  assert.deepEqual(files1, expectedFiles, `${target}: stream file set`);
  assert.deepEqual(files2, expectedFiles, `${target}: stream file set across runs`);
  for (const rel of expectedFiles) {
    const b1 = readFileSync(`${dir1}/${rel}`);
    const b2 = readFileSync(`${dir2}/${rel}`);
    assert.ok(b1.equals(b2), `${target}: stream ${rel} not byte-identical across runs`);
  }
  const nodeLines = readFileSync(`${dir1}/nodes.ndjson`, "utf8")
    .trimEnd()
    .split("\n")
    .filter((line) => line.length > 0);
  assert.equal(nodeLines.length, graph.nodes.length, `${target}: stream node count`);
  const ids = [];
  let projectLocalNodes = 0;
  nodeLines.forEach((line, index) => {
    const node = JSON.parse(line);
    assert.equal(node.index, index, `${target}: stream node index ${index}`);
    ids.push(node.id);
    if (node.isProjectLocal) projectLocalNodes += 1;
    assert.ok("usesNativeDecide" in node, `${target}: stream node trust flag`);
  });
  assert.ok(isSortedUnique(ids), `${target}: stream nodes must be sorted unique by id`);
  const edgeLines = readFileSync(`${dir1}/edges.ndjson`, "utf8")
    .trimEnd()
    .split("\n")
    .filter((line) => line.length > 0);
  assert.equal(edgeLines.length, graph.edges.length, `${target}: stream edge count`);
  const firstEdge = JSON.parse(edgeLines[0]);
  assert.equal(Number.isInteger(firstEdge.fromIndex), true, `${target}: stream edge fromIndex`);
  assert.equal(Number.isInteger(firstEdge.toIndex), true, `${target}: stream edge toIndex`);
  const clusterLines = readFileSync(`${dir1}/clusters.ndjson`, "utf8")
    .trimEnd()
    .split("\n")
    .filter((line) => line.length > 0);
  assert.equal(clusterLines.length, graph.clusters.length, `${target}: stream cluster count`);
  const meta = JSON.parse(readFileSync(`${dir1}/meta.json`, "utf8"));
  assert.equal(meta.streamFormatVersion, "1.0.0", `${target}: stream format version`);
  assert.equal(meta.target, target, `${target}: stream target`);
  assert.equal(meta.nodeCount, graph.nodes.length, `${target}: stream meta nodeCount`);
  assert.equal(meta.edgeCount, graph.edges.length, `${target}: stream meta edgeCount`);
  assert.equal(meta.trustBoundary.usesNativeDecide, graph.nodes.some((n) => n.usesNativeDecide), `${target}: stream trust flag`);
  assert.equal(meta.trustBoundary.hasSorry, graph.nodes.some((n) => n.hasSorry || n.role === "sorry" || n.name === "sorryAx"), `${target}: stream sorry flag`);
  console.log(`  i. --stream-ndjson Phase-1 streams byte-identical across two runs (${nodeLines.length} nodes, ${edgeLines.length} edges, ${clusterLines.length} clusters): yes`);
}

function printMainSummary(graph) {
  const plumbing = graph.nodes.filter((n) => n.isPlumbing);
  const transitive = graph.edges.filter((e) => e.isTransitive);
  const top = [...graph.nodes]
    .sort((a, b) => b.prominence - a.prominence || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .slice(0, 5);

  console.log("\n=== Fixture.main_theorem summary ===");
  console.log(
    `nodes=${graph.nodes.length} edges=${graph.edges.length} clusters=${graph.clusters.length} landmarks=${graph.landmarks.length} plumbing=${plumbing.length} transitiveEdges=${transitive.length}`,
  );
  console.log("Clusters:");
  for (const c of graph.clusters) {
    console.log(
      `  - ${c.id} label="${c.label}" parent=${c.parentClusterId ?? "null"} depth=${c.depth} members=${c.memberIds.length} boundary in/out=${c.boundaryCounts.incoming}/${c.boundaryCounts.outgoing} containsSorry=${c.containsSorry} containsNonStandardAxiom=${c.containsNonStandardAxiom}`,
    );
  }
  console.log("Top 5 nodes by prominence (scale 0..1000):");
  top.forEach((n, i) => {
    const b = n.prominenceBreakdown;
    console.log(
      `  ${i + 1}. ${n.id} score=${n.prominence} [subtree=${b.dominatorSubtreeSize}->${b.subtreeScore}, fanIn=${b.proofFanIn}->${b.fanInScore}, local=${b.localScore}, hidden=${b.hiddenProofSize}/stmt=${b.statementComplexity}->compression=${b.compressionRatio}]`,
    );
  });
  const reasons = new Map();
  for (const node of plumbing) {
    reasons.set(node.plumbingReason, (reasons.get(node.plumbingReason) ?? 0) + 1);
  }
  console.log(
    `Plumbing (${plumbing.length}): ${[...reasons.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map(([reason, count]) => `${reason}: ${count}`)
      .join("; ")}`,
  );
  console.log(`Transitive proof edges (${transitive.length}):`);
  for (const edge of transitive) {
    console.log(`  - ${edge.from} --proof--> ${edge.to}`);
  }
}

function main() {
  console.log("Building extractor...");
  run("lake", ["build"], { cwd: extractorDir });

  const targets = [
    {
      name: "Sqrt2.irrational_sqrt_two",
      slug: "sqrt2_irrational",
      projectDir: "../examples",
    },
    {
      name: "Fixture.main_theorem",
      slug: "main_theorem",
      projectDir: "../fixtures",
    },
    {
      name: "Fixture.sorry_theorem",
      slug: "sorry_theorem",
      projectDir: "../fixtures",
    },
    {
      name: "Fixture.native_wrapper",
      slug: "native_decide",
      projectDir: "../fixtures",
    },
  ];
  const graphs = new Map();

  for (const target of targets) {
    const out1 = path.join(tmpDir, `${target.slug}-1.json`);
    const out2 = path.join(tmpDir, `${target.slug}-2.json`);
    const gz1 = path.join(tmpDir, `${target.slug}-1.json.gz`);
    const gz2 = path.join(tmpDir, `${target.slug}-2.json.gz`);
    const bundle1 = path.join(tmpDir, `${target.slug}-bundle-1`);
    const bundle2 = path.join(tmpDir, `${target.slug}-bundle-2`);
    console.log(`\n[${target.name}] running extractor twice (raw + gzip + sharded bundle)...`);
    for (const [out, bundle] of [
      [out1, bundle1],
      [out2, bundle2],
    ]) {
      run(
        "lake",
        [
          "exe",
          "proofzoom",
          target.projectDir,
          target.name,
          "--with-steps",
          "--out",
          out,
          "--bundle-dir",
          bundle,
        ],
        { cwd: extractorDir },
      );
    }
    for (const out of [gz1, gz2]) {
      run(
        "lake",
        ["exe", "proofzoom", target.projectDir, target.name, "--with-steps", "--out", out],
        { cwd: extractorDir },
      );
    }

    const bytes1 = readFileSync(out1);
    const bytes2 = readFileSync(out2);
    assert.ok(bytes1.equals(bytes2), `${target.name}: two raw runs are not byte-identical`);
    const digest = crypto.createHash("sha256").update(bytes1).digest("hex");
    const gzBytes1 = readFileSync(gz1);
    const gzBytes2 = readFileSync(gz2);
    assert.ok(gzBytes1.equals(gzBytes2), `${target.name}: two gzip runs are not byte-identical`);
    assert.equal(gzBytes1[0], 0x1f, `${target.name}: gzip magic byte 0`);
    assert.equal(gzBytes1[1], 0x8b, `${target.name}: gzip magic byte 1`);
    for (let i = 4; i <= 7; i += 1) {
      assert.equal(gzBytes1[i], 0, `${target.name}: gzip header mtime must be 0`);
    }
    assert.ok(
      gunzipSync(gzBytes1).equals(bytes1),
      `${target.name}: gunzipped bytes must equal raw JSON output`,
    );
    const gzDigest = crypto.createHash("sha256").update(gzBytes1).digest("hex");
    console.log(
      `  a. deterministic raw + gzip: yes (raw ${bytes1.length} B sha256 ${digest}; gz ${gzBytes1.length} B sha256 ${gzDigest})`,
    );

    const validation = run(
      "pnpm",
      ["--dir", "web", "run", "validate-schema", out1],
      { cwd: repoRoot },
    );
    assert.match(validation, /valid:/, `${target.name}: schema validator did not report valid`);
    const gzValidation = run(
      "pnpm",
      ["--dir", "web", "run", "validate-schema", gz1],
      { cwd: repoRoot },
    );
    assert.match(gzValidation, /valid:/, `${target.name}: gzip schema validator did not report valid`);
    console.log(`  b. schema: valid for raw + .json.gz (pnpm --dir web run validate-schema)`);

    const graph = JSON.parse(bytes1.toString("utf8"));
    graphs.set(target.name, graph);
    const nodeMap = validateCanonicalStructure(graph, target.name);
    checkPlumbingSafety(graph, target.name, nodeMap);
    checkBookkeepingPlumbing(graph, target.name, nodeMap);
    checkNodeComprehension(graph, target.name, nodeMap);
    checkProofSteps(graph, target.name, nodeMap);
    checkTransitiveReachability(graph, target.name);
    console.log("  c. transitive reduction preserves project-local reachability: yes");
    checkClusters(graph, target.name, nodeMap);
    console.log(`  d. all ${graph.clusters.length} cluster boundaries exact (compact counts verified against on-demand crossing-edge unions): yes`);
    checkTrustBoundaryFlags(graph, target.name, nodeMap);
    const bundleValidation = run(
      "pnpm",
      ["--dir", "web", "run", "validate-schema", bundle1],
      { cwd: repoRoot },
    );
    assert.match(bundleValidation, /valid bundle:/, `${target.name}: bundle schema validator did not report valid`);
    checkBundlePair(bundle1, bundle2, graph, target.name);

    const noStepsOut = path.join(tmpDir, `${target.slug}-no-steps.json`);
    run(
      "lake",
      ["exe", "proofzoom", target.projectDir, target.name, "--no-steps", "--out", noStepsOut],
      { cwd: extractorDir },
    );
    const noStepsGraph = JSON.parse(readFileSync(noStepsOut, "utf8"));
    assert.equal(
      noStepsGraph.nodes.some((node) => node.role === "step"),
      false,
      `${target.name}: --no-steps must emit declaration-only graph`,
    );
    assert.equal(noStepsGraph.schemaVersion, "3.0.0", `${target.name}: --no-steps schemaVersion`);
    const noStepsValidation = run(
      "pnpm",
      ["--dir", "web", "run", "validate-schema", noStepsOut],
      { cwd: repoRoot },
    );
    assert.match(noStepsValidation, /valid:/, `${target.name}: --no-steps schema invalid`);
    console.log("  h. --no-steps fallback: clean declaration-only graph (schema valid): yes");
    const stream1 = path.join(tmpDir, `${target.slug}-stream-1`);
    const stream2 = path.join(tmpDir, `${target.slug}-stream-2`);
    for (const streamDir of [stream1, stream2]) {
      run(
        "lake",
        ["exe", "proofzoom", target.projectDir, target.name, "--stream-ndjson", streamDir],
        { cwd: extractorDir },
      );
    }
    checkStreamPair(stream1, stream2, noStepsGraph, target.name);
    if (target.name === "Fixture.sorry_theorem") {
      checkSorryPropagation(graph, nodeMap);
      console.log("  f. sorryAx / custom axiom landmarks and cluster flags propagate: yes");
    }
  }

  printMainSummary(graphs.get("Fixture.main_theorem"));
  console.log("\nAll Milestone 2-5 verification checks passed.");
}

try {
  main();
  rmSync(tmpDir, { recursive: true, force: true });
} catch (error) {
  console.error(`\nVerification failed: ${error.stack ?? error}`);
  console.error(`Temporary artifacts kept at: ${tmpDir}`);
  process.exitCode = 1;
}
