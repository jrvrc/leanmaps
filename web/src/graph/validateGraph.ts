import type { BoundaryCounts, BoundaryEdge, Graph } from "../types";
import { countsFromBoundaryEdges } from "./boundary";

export interface GraphValidationSuccess {
  ok: true;
  graph: Graph;
}

export interface GraphValidationFailure {
  ok: false;
  errors: string[];
}

export type GraphValidationResult = GraphValidationSuccess | GraphValidationFailure;

type JsonObject = Record<string, unknown>;

const ROLES = new Set([
  "theorem",
  "lemma",
  "def",
  "inductive",
  "axiom",
  "sorry",
  "instance",
  "plumbing",
  "external",
  "local",
  "step",
]);

const DECLARATION_KINDS = new Set([
  "theorem",
  "definition",
  "axiom",
  "inductive",
  "constructor",
  "recursor",
  "opaque",
  "quotient",
  "step",
]);

const EDGE_KINDS = new Set(["type", "proof"]);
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
const SUPPORTED_SCHEMA_VERSIONS = new Set(["1.1.0", "1.2.0", "1.3.0", "2.0.0", "3.0.0"]);
const LEGACY_BOUNDARY_EDGE_VERSIONS = new Set(["1.1.0", "1.2.0", "1.3.0"]);
const BOUNDARY_DIRECTIONS = new Set(["outgoing", "incoming"]);

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function addError(errors: string[], path: string, message: string): void {
  if (errors.length < 50) errors.push(`${path}: ${message}`);
}

function checkKeys(
  value: JsonObject,
  allowed: readonly string[],
  required: readonly string[],
  path: string,
  errors: string[],
): void {
  for (const key of required) {
    if (!(key in value)) addError(errors, path, `missing required property "${key}"`);
  }
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(value)) {
    if (!allowedSet.has(key)) addError(errors, path, `unexpected property "${key}"`);
  }
}

function checkString(
  value: unknown,
  path: string,
  errors: string[],
  { minLength = 0 }: { minLength?: number } = {},
): value is string {
  if (typeof value !== "string") {
    addError(errors, path, "must be a string");
    return false;
  }
  if (value.length < minLength) {
    addError(errors, path, `must have length >= ${minLength}`);
    return false;
  }
  return true;
}

function checkBoolean(value: unknown, path: string, errors: string[]): value is boolean {
  if (typeof value !== "boolean") {
    addError(errors, path, "must be a boolean");
    return false;
  }
  return true;
}

function checkInteger(
  value: unknown,
  path: string,
  errors: string[],
  { min, max }: { min?: number; max?: number } = {},
): value is number {
  if (typeof value !== "number" || !Number.isInteger(value)) {
    addError(errors, path, "must be an integer");
    return false;
  }
  if (min !== undefined && value < min) {
    addError(errors, path, `must be >= ${min}`);
    return false;
  }
  if (max !== undefined && value > max) {
    addError(errors, path, `must be <= ${max}`);
    return false;
  }
  return true;
}

function checkStringArray(
  value: unknown,
  path: string,
  errors: string[],
  { minLength = 0, unique = false }: { minLength?: number; unique?: boolean } = {},
): value is string[] {
  if (!Array.isArray(value)) {
    addError(errors, path, "must be an array");
    return false;
  }
  let ok = true;
  const seen = new Set<string>();
  value.forEach((item, index) => {
    if (!checkString(item, `${path}/${index}`, errors, { minLength })) {
      ok = false;
      return;
    }
    if (unique) {
      if (seen.has(item)) {
        addError(errors, `${path}/${index}`, "duplicate item");
        ok = false;
      }
      seen.add(item);
    }
  });
  return ok;
}

function validateSource(value: unknown, path: string, errors: string[]): void {
  if (value === null) return;
  if (!isObject(value)) {
    addError(errors, path, "must be an object or null");
    return;
  }
  checkKeys(
    value,
    ["file", "startLine", "startColumn", "endLine", "endColumn"],
    ["file", "startLine", "startColumn", "endLine", "endColumn"],
    path,
    errors,
  );
  checkString(value.file, `${path}/file`, errors, { minLength: 1 });
  checkInteger(value.startLine, `${path}/startLine`, errors, { min: 1 });
  checkInteger(value.startColumn, `${path}/startColumn`, errors, { min: 0 });
  checkInteger(value.endLine, `${path}/endLine`, errors, { min: 1 });
  checkInteger(value.endColumn, `${path}/endColumn`, errors, { min: 0 });
}

function validateProminenceBreakdown(value: unknown, path: string, errors: string[]): void {
  if (!isObject(value)) {
    addError(errors, path, "must be an object");
    return;
  }
  const keys = [
    "dominatorSubtreeSize",
    "subtreeScore",
    "proofFanIn",
    "fanInScore",
    "localScore",
    "hiddenProofSize",
    "statementComplexity",
    "compressionRatio",
  ] as const;
  checkKeys(value, keys, keys, path, errors);
  checkInteger(value.dominatorSubtreeSize, `${path}/dominatorSubtreeSize`, errors, { min: 1 });
  checkInteger(value.subtreeScore, `${path}/subtreeScore`, errors, { min: 0, max: 1000 });
  checkInteger(value.proofFanIn, `${path}/proofFanIn`, errors, { min: 0 });
  checkInteger(value.fanInScore, `${path}/fanInScore`, errors, { min: 0, max: 1000 });
  if (value.localScore !== 0 && value.localScore !== 1000) {
    addError(errors, `${path}/localScore`, "must be 0 or 1000");
  }
  checkInteger(value.hiddenProofSize, `${path}/hiddenProofSize`, errors, { min: 0 });
  checkInteger(value.statementComplexity, `${path}/statementComplexity`, errors, { min: 1 });
  checkInteger(value.compressionRatio, `${path}/compressionRatio`, errors, { min: 0, max: 1000 });
}

function validateSignatureParts(value: unknown, path: string, errors: string[]): void {
  if (!isObject(value)) {
    addError(errors, path, "must be an object");
    return;
  }
  const theoremKeys = ["binders", "hypotheses", "conclusion"];
  const definitionKeys = ["params", "returnType", "bodyPreview"];
  const hasTheoremShape = "binders" in value || "hypotheses" in value || "conclusion" in value;
  const hasDefinitionShape = "params" in value || "returnType" in value || "bodyPreview" in value;
  if (hasTheoremShape && hasDefinitionShape) {
    addError(
      errors,
      path,
      "must match either theorem signature parts or definition signature parts, not both",
    );
    return;
  }
  if (hasTheoremShape) {
    checkKeys(
      value,
      theoremKeys,
      ["binders", "hypotheses", "conclusion"],
      path,
      errors,
    );
    checkStringArray(value.binders, `${path}/binders`, errors, { minLength: 1 });
    checkStringArray(value.hypotheses, `${path}/hypotheses`, errors, { minLength: 1 });
    checkString(value.conclusion, `${path}/conclusion`, errors, { minLength: 1 });
    return;
  }
  if (hasDefinitionShape) {
    checkKeys(value, definitionKeys, ["params", "returnType"], path, errors);
    checkStringArray(value.params, `${path}/params`, errors, { minLength: 1 });
    checkString(value.returnType, `${path}/returnType`, errors, { minLength: 1 });
    if ("bodyPreview" in value) {
      checkString(value.bodyPreview, `${path}/bodyPreview`, errors, { minLength: 1 });
    }
    return;
  }
  addError(
    errors,
    path,
    "must include theorem (binders/hypotheses/conclusion) or definition (params/returnType) fields",
  );
}

function validateGoalState(value: unknown, path: string, errors: string[]): void {
  if (!isObject(value)) {
    addError(errors, path, "must be an object");
    return;
  }
  const required = ["hypotheses", "target"] as const;
  const keys = ["caseName", ...required] as const;
  checkKeys(value, keys, required, path, errors);
  if ("caseName" in value) {
    checkString(value.caseName, `${path}/caseName`, errors, { minLength: 1 });
  }
  checkStringArray(value.hypotheses, `${path}/hypotheses`, errors, {
    minLength: 1,
    unique: true,
  });
  checkString(value.target, `${path}/target`, errors, { minLength: 1 });
}

function validateProofState(value: unknown, path: string, errors: string[]): void {
  if (!isObject(value)) {
    addError(errors, path, "must be an object");
    return;
  }
  checkKeys(value, ["goals"], ["goals"], path, errors);
  if (!Array.isArray(value.goals)) {
    addError(errors, `${path}/goals`, "must be an array");
    return;
  }
  value.goals.forEach((goal, index) =>
    validateGoalState(goal, `${path}/goals/${index}`, errors),
  );
}

function validateProofStateDiff(value: unknown, path: string, errors: string[]): void {
  if (!isObject(value)) {
    addError(errors, path, "must be an object");
    return;
  }
  const keys = [
    "addedHypotheses",
    "removedHypotheses",
    "changedHypotheses",
    "goalBefore",
    "goalAfter",
  ] as const;
  checkKeys(value, keys, keys, path, errors);
  checkStringArray(value.addedHypotheses, `${path}/addedHypotheses`, errors, {
    minLength: 1,
    unique: true,
  });
  checkStringArray(value.removedHypotheses, `${path}/removedHypotheses`, errors, {
    minLength: 1,
    unique: true,
  });
  if (!Array.isArray(value.changedHypotheses)) {
    addError(errors, `${path}/changedHypotheses`, "must be an array");
  } else {
    value.changedHypotheses.forEach((change, index) => {
      const changePath = `${path}/changedHypotheses/${index}`;
      if (!isObject(change)) {
        addError(errors, changePath, "must be an object");
        return;
      }
      checkKeys(change, ["name", "before", "after"], ["name", "before", "after"], changePath, errors);
      checkString(change.name, `${changePath}/name`, errors, { minLength: 1 });
      checkString(change.before, `${changePath}/before`, errors, { minLength: 1 });
      checkString(change.after, `${changePath}/after`, errors, { minLength: 1 });
    });
  }
  checkString(value.goalBefore, `${path}/goalBefore`, errors, { minLength: 1 });
  checkString(value.goalAfter, `${path}/goalAfter`, errors, { minLength: 1 });
}

function validateNode(
  value: unknown,
  path: string,
  errors: string[],
  schemaVersion: string,
): void {
  if (!isObject(value)) {
    addError(errors, path, "must be an object");
    return;
  }
  const requiredKeys = [
    "id",
    "name",
    "role",
    "declarationKind",
    "module",
    "isProjectLocal",
    "source",
    "statement",
    "axioms",
    "nonStandardAxioms",
    "hasSorry",
    "isPlumbing",
    "plumbingReason",
    "prominence",
    "prominenceBreakdown",
    "isLandmark",
  ] as const;
  const stepKeys = [
    "parentDecl",
    "stepKind",
    "stepOrder",
    "label",
    "stepName",
    "stateBefore",
    "stateAfter",
    "stateDiff",
  ] as const;
  const keys = [
    ...requiredKeys,
    "sourceSnippet",
    "signatureParts",
    "usesNativeDecide",
    ...stepKeys,
  ] as const;
  const requiredForVersion =
    schemaVersion === "3.0.0" ? [...requiredKeys, "usesNativeDecide"] : requiredKeys;
  checkKeys(value, keys, requiredForVersion, path, errors);
  checkString(value.id, `${path}/id`, errors, { minLength: 1 });
  checkString(value.name, `${path}/name`, errors, { minLength: 1 });
  if (typeof value.role !== "string" || !ROLES.has(value.role)) {
    addError(errors, `${path}/role`, "is not a valid node role");
  }
  if (
    typeof value.declarationKind !== "string" ||
    !DECLARATION_KINDS.has(value.declarationKind)
  ) {
    addError(errors, `${path}/declarationKind`, "is not a valid declaration kind");
  }
  checkString(value.module, `${path}/module`, errors);
  checkBoolean(value.isProjectLocal, `${path}/isProjectLocal`, errors);
  validateSource(value.source, `${path}/source`, errors);
  if ("sourceSnippet" in value) {
    checkString(value.sourceSnippet, `${path}/sourceSnippet`, errors, { minLength: 1 });
  }
  if ("signatureParts" in value) {
    validateSignatureParts(value.signatureParts, `${path}/signatureParts`, errors);
  }
  checkString(value.statement, `${path}/statement`, errors);
  checkStringArray(value.axioms, `${path}/axioms`, errors, { unique: true });
  checkStringArray(value.nonStandardAxioms, `${path}/nonStandardAxioms`, errors, { unique: true });
  checkBoolean(value.hasSorry, `${path}/hasSorry`, errors);
  if ("usesNativeDecide" in value) {
    checkBoolean(value.usesNativeDecide, `${path}/usesNativeDecide`, errors);
  }
  checkBoolean(value.isPlumbing, `${path}/isPlumbing`, errors);
  if (value.plumbingReason !== null) {
    checkString(value.plumbingReason, `${path}/plumbingReason`, errors, { minLength: 1 });
  }
  checkInteger(value.prominence, `${path}/prominence`, errors, { min: 0, max: 1000 });
  validateProminenceBreakdown(value.prominenceBreakdown, `${path}/prominenceBreakdown`, errors);
  checkBoolean(value.isLandmark, `${path}/isLandmark`, errors);

  if (value.role === "step") {
    const stepRequired = [
      "parentDecl",
      "stepKind",
      "stepOrder",
      "label",
      "stateBefore",
      "stateAfter",
      "stateDiff",
    ] as const;
    for (const key of stepRequired) {
      if (!(key in value)) addError(errors, path, `step node missing required property "${key}"`);
    }
  } else {
    for (const key of stepKeys) {
      if (key in value) addError(errors, path, `unexpected step property "${key}"`);
    }
  }
  if ("parentDecl" in value) {
    checkString(value.parentDecl, `${path}/parentDecl`, errors, { minLength: 1 });
  }
  if ("stepKind" in value) {
    if (typeof value.stepKind !== "string" || !STEP_KINDS.has(value.stepKind)) {
      addError(errors, `${path}/stepKind`, "is not a valid step kind");
    }
  }
  if ("stepOrder" in value) {
    checkInteger(value.stepOrder, `${path}/stepOrder`, errors, { min: 0 });
  }
  if ("label" in value) {
    checkString(value.label, `${path}/label`, errors, { minLength: 1 });
  }
  if ("stepName" in value) {
    checkString(value.stepName, `${path}/stepName`, errors, { minLength: 1 });
  }
  if ("stateBefore" in value) {
    validateProofState(value.stateBefore, `${path}/stateBefore`, errors);
  }
  if ("stateAfter" in value) {
    validateProofState(value.stateAfter, `${path}/stateAfter`, errors);
  }
  if ("stateDiff" in value) {
    validateProofStateDiff(value.stateDiff, `${path}/stateDiff`, errors);
  }
}

function validateEdge(value: unknown, path: string, errors: string[]): void {
  if (!isObject(value)) {
    addError(errors, path, "must be an object");
    return;
  }
  checkKeys(value, ["id", "from", "to", "kind", "isTransitive"], ["id", "from", "to", "kind", "isTransitive"], path, errors);
  checkString(value.id, `${path}/id`, errors, { minLength: 1 });
  checkString(value.from, `${path}/from`, errors, { minLength: 1 });
  checkString(value.to, `${path}/to`, errors, { minLength: 1 });
  if (typeof value.kind !== "string" || !EDGE_KINDS.has(value.kind)) {
    addError(errors, `${path}/kind`, "must be \"type\" or \"proof\"");
  }
  checkBoolean(value.isTransitive, `${path}/isTransitive`, errors);
}

function validateBoundaryEdge(value: unknown, path: string, errors: string[]): void {
  if (!isObject(value)) {
    addError(errors, path, "must be an object");
    return;
  }
  checkKeys(
    value,
    ["id", "from", "to", "kind", "direction"],
    ["id", "from", "to", "kind", "direction"],
    path,
    errors,
  );
  checkString(value.id, `${path}/id`, errors, { minLength: 1 });
  checkString(value.from, `${path}/from`, errors, { minLength: 1 });
  checkString(value.to, `${path}/to`, errors, { minLength: 1 });
  if (typeof value.kind !== "string" || !EDGE_KINDS.has(value.kind)) {
    addError(errors, `${path}/kind`, "must be \"type\" or \"proof\"");
  }
  if (
    typeof value.direction !== "string" ||
    !BOUNDARY_DIRECTIONS.has(value.direction)
  ) {
    addError(errors, `${path}/direction`, "must be \"outgoing\" or \"incoming\"");
  }
}

function validateBoundaryCounts(value: unknown, path: string, errors: string[]): void {
  if (!isObject(value)) {
    addError(errors, path, "must be an object");
    return;
  }
  const keys = [
    "incoming",
    "outgoing",
    "incomingProof",
    "outgoingProof",
    "incomingType",
    "outgoingType",
  ] as const;
  checkKeys(value, keys, keys, path, errors);
  for (const key of keys) {
    checkInteger(value[key], `${path}/${key}`, errors, { min: 0 });
  }
}

function validateCluster(
  value: unknown,
  path: string,
  errors: string[],
  schemaVersion: string,
): void {
  if (!isObject(value)) {
    addError(errors, path, "must be an object");
    return;
  }
  const legacyBoundaryEdges = LEGACY_BOUNDARY_EDGE_VERSIONS.has(schemaVersion);
  const baseKeys = [
    "id",
    "label",
    "rootId",
    "parentClusterId",
    "depth",
    "memberIds",
    "childClusterIds",
  ] as const;
  const tailKeys = [
    "containsSorry",
    "containsNonStandardAxiom",
    "containsNativeDecide",
  ] as const;
  const boundaryKey = legacyBoundaryEdges ? "boundaryEdges" : "boundaryCounts";
  const keys = [...baseKeys, boundaryKey, ...tailKeys] as const;
  const required = [
    ...baseKeys,
    boundaryKey,
    "containsSorry",
    "containsNonStandardAxiom",
    ...(schemaVersion === "3.0.0" ? ["containsNativeDecide"] : []),
  ] as const;
  checkKeys(value, keys, required, path, errors);
  checkString(value.id, `${path}/id`, errors, { minLength: 1 });
  checkString(value.label, `${path}/label`, errors, { minLength: 1 });
  checkString(value.rootId, `${path}/rootId`, errors, { minLength: 1 });
  if (value.parentClusterId !== null) {
    checkString(value.parentClusterId, `${path}/parentClusterId`, errors, { minLength: 1 });
  }
  checkInteger(value.depth, `${path}/depth`, errors, { min: 0 });
  checkStringArray(value.memberIds, `${path}/memberIds`, errors, { minLength: 1, unique: true });
  checkStringArray(value.childClusterIds, `${path}/childClusterIds`, errors, {
    minLength: 1,
    unique: true,
  });
  if (legacyBoundaryEdges) {
    if (!Array.isArray(value.boundaryEdges)) {
      addError(errors, `${path}/boundaryEdges`, "must be an array");
    } else {
      value.boundaryEdges.forEach((edge, index) =>
        validateBoundaryEdge(edge, `${path}/boundaryEdges/${index}`, errors),
      );
    }
  } else {
    validateBoundaryCounts(value.boundaryCounts, `${path}/boundaryCounts`, errors);
  }
  checkBoolean(value.containsSorry, `${path}/containsSorry`, errors);
  checkBoolean(value.containsNonStandardAxiom, `${path}/containsNonStandardAxiom`, errors);
  if ("containsNativeDecide" in value) {
    checkBoolean(value.containsNativeDecide, `${path}/containsNativeDecide`, errors);
  }
}

function validateMeta(value: unknown, path: string, errors: string[]): void {
  if (!isObject(value)) {
    addError(errors, path, "must be an object");
    return;
  }
  const keys = [
    "nodeCount",
    "edgeCount",
    "plumbingCount",
    "transitiveEdgeCount",
    "clusterCount",
    "landmarkCount",
    "modules",
    "toolchain",
    "leanVersion",
  ] as const;
  checkKeys(value, keys, keys, path, errors);
  for (const key of [
    "nodeCount",
    "edgeCount",
    "plumbingCount",
    "transitiveEdgeCount",
    "clusterCount",
    "landmarkCount",
  ] as const) {
    checkInteger(value[key], `${path}/${key}`, errors, { min: 0 });
  }
  checkStringArray(value.modules, `${path}/modules`, errors, { minLength: 1, unique: true });
  checkString(value.toolchain, `${path}/toolchain`, errors, { minLength: 1 });
  checkString(value.leanVersion, `${path}/leanVersion`, errors, { minLength: 1 });
}

/** Validate a parsed JSON value against the shape expected by the viewer. */
export function validateGraphJson(input: unknown): GraphValidationResult {
  const errors: string[] = [];
  if (!isObject(input)) {
    return { ok: false, errors: ["/: must be a JSON object"] };
  }
  const keys = [
    "schemaVersion",
    "generator",
    "target",
    "nodes",
    "edges",
    "landmarks",
    "clusters",
    "meta",
  ] as const;
  checkKeys(input, keys, keys, "/", errors);
  if (
    typeof input.schemaVersion !== "string" ||
    !SUPPORTED_SCHEMA_VERSIONS.has(input.schemaVersion)
  ) {
    addError(
      errors,
      "/schemaVersion",
      'must equal "1.1.0", "1.2.0", "1.3.0", "2.0.0", or "3.0.0"',
    );
  }
  const schemaVersion = typeof input.schemaVersion === "string" ? input.schemaVersion : "";
  if (input.generator !== "leanmaps-extractor") {
    addError(errors, "/generator", "must equal \"leanmaps-extractor\"");
  }
  checkString(input.target, "/target", errors, { minLength: 1 });

  const nodeIds = new Set<string>();
  if (!Array.isArray(input.nodes)) {
    addError(errors, "/nodes", "must be an array");
  } else {
    input.nodes.forEach((node, index) => {
      const path = `/nodes/${index}`;
      validateNode(node, path, errors, schemaVersion);
      if (isObject(node) && typeof node.id === "string") {
        if (nodeIds.has(node.id)) addError(errors, `${path}/id`, "duplicate node id");
        nodeIds.add(node.id);
      }
    });
  }

  const edgeIds = new Set<string>();
  if (!Array.isArray(input.edges)) {
    addError(errors, "/edges", "must be an array");
  } else {
    input.edges.forEach((edge, index) => {
      const path = `/edges/${index}`;
      validateEdge(edge, path, errors);
      if (isObject(edge)) {
        if (typeof edge.id === "string") {
          if (edgeIds.has(edge.id)) addError(errors, `${path}/id`, "duplicate edge id");
          edgeIds.add(edge.id);
        }
        if (typeof edge.from === "string" && !nodeIds.has(edge.from)) {
          addError(errors, `${path}/from`, `references unknown node "${edge.from}"`);
        }
        if (typeof edge.to === "string" && !nodeIds.has(edge.to)) {
          addError(errors, `${path}/to`, `references unknown node "${edge.to}"`);
        }
      }
    });
  }

  checkStringArray(input.landmarks, "/landmarks", errors, { minLength: 1, unique: true });

  const clusterIds = new Set<string>();
  if (!Array.isArray(input.clusters)) {
    addError(errors, "/clusters", "must be an array");
  } else {
    input.clusters.forEach((cluster, index) => {
      const path = `/clusters/${index}`;
      validateCluster(cluster, path, errors, schemaVersion);
      if (isObject(cluster) && typeof cluster.id === "string") {
        if (clusterIds.has(cluster.id)) addError(errors, `${path}/id`, "duplicate cluster id");
        clusterIds.add(cluster.id);
      }
    });
    input.clusters.forEach((cluster, index) => {
      if (!isObject(cluster)) return;
      const path = `/clusters/${index}`;
      if (typeof cluster.rootId === "string" && !nodeIds.has(cluster.rootId)) {
        addError(errors, `${path}/rootId`, `references unknown node "${cluster.rootId}"`);
      }
      if (Array.isArray(cluster.memberIds)) {
        cluster.memberIds.forEach((memberId, memberIndex) => {
          if (typeof memberId === "string" && !nodeIds.has(memberId)) {
            addError(
              errors,
              `${path}/memberIds/${memberIndex}`,
              `references unknown node "${memberId}"`,
            );
          }
        });
      }
      if (
        typeof cluster.parentClusterId === "string" &&
        !clusterIds.has(cluster.parentClusterId)
      ) {
        addError(
          errors,
          `${path}/parentClusterId`,
          `references unknown cluster "${cluster.parentClusterId}"`,
        );
      }
      if (Array.isArray(cluster.childClusterIds)) {
        cluster.childClusterIds.forEach((childId, childIndex) => {
          if (typeof childId === "string" && !clusterIds.has(childId)) {
            addError(
              errors,
              `${path}/childClusterIds/${childIndex}`,
              `references unknown cluster "${childId}"`,
            );
          }
        });
      }
    });
  }

  if (typeof input.target === "string" && input.target.length > 0) {
    const hasTargetNode = Array.isArray(input.nodes)
      ? input.nodes.some(
          (node) =>
            isObject(node) &&
            (node.id === input.target || node.name === input.target),
        )
      : false;
    if (!hasTargetNode) {
      addError(errors, "/target", `declaration "${input.target}" not found in nodes`);
    }
  }

  validateMeta(input.meta, "/meta", errors);

  if (errors.length > 0) return { ok: false, errors };
  const graph = input as unknown as Graph;
  if (schemaVersion === "3.0.0") {
    return { ok: true, graph };
  }
  // Backward compatibility:
  // - v1.x clusters carry full boundaryEdges lists: normalize them to compact
  //   boundaryCounts and drop the duplicated edge copies.
  // - pre-3.0.0 graphs lack trust-boundary flags: default them to false.
  const normalizedClusters = graph.clusters.map((cluster) => {
    if (!LEGACY_BOUNDARY_EDGE_VERSIONS.has(schemaVersion)) {
      return {
        ...cluster,
        boundaryEdges: undefined,
        containsNativeDecide: Boolean(cluster.containsNativeDecide),
      };
    }
    const legacyEdges = Array.isArray(cluster.boundaryEdges)
      ? (cluster.boundaryEdges as BoundaryEdge[])
      : [];
    const boundaryCounts: BoundaryCounts = countsFromBoundaryEdges(legacyEdges);
    const { boundaryEdges: _legacyBoundaryEdges, ...rest } = cluster;
    void _legacyBoundaryEdges;
    return {
      ...rest,
      boundaryCounts,
      containsNativeDecide: Boolean(cluster.containsNativeDecide),
    };
  });
  const normalizedNodes = graph.nodes.map((node) => ({
    ...node,
    usesNativeDecide: Boolean(node.usesNativeDecide),
  }));
  return {
    ok: true,
    graph: { ...graph, nodes: normalizedNodes, clusters: normalizedClusters },
  };
}

/** Parse JSON text and validate it against the graph shape. */
export function parseGraphJson(text: string): GraphValidationResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    return { ok: false, errors: [`invalid JSON: ${detail}`] };
  }
  return validateGraphJson(parsed);
}
