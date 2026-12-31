import { BUCKET_COUNT, bucketFor } from "./hash.js";
import type {
  Condition,
  EvaluationContext,
  EvaluationResult,
  FlagDefinition,
  FlagSnapshot,
  FlagValue,
} from "./types.js";

function isFlagValue(value: unknown): value is FlagValue {
  return (
    typeof value === "boolean" ||
    typeof value === "string" ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

/**
 * Convert a percentage in `[0, 100]` to an integer threshold in
 * `[0, BUCKET_COUNT]`. `Math.round` prevents floating-point drift such as
 * `19.99 * 100 === 1998.9999999999998`.
 */
export function rolloutThreshold(percentage: number): number {
  const clamped = Math.min(100, Math.max(0, percentage));
  return Math.round(clamped * (BUCKET_COUNT / 100));
}

function getAttribute(context: EvaluationContext, attribute: string): unknown {
  // Always bind "targetingKey" to the top-level field so allowlists cannot be
  // spoofed via arbitrary entries inside `context.attributes`.
  if (attribute === "targetingKey") {
    return context.targetingKey;
  }
  if (!context.attributes || !Object.hasOwn(context.attributes, attribute)) {
    return undefined;
  }
  return context.attributes[attribute];
}

function matchesCondition(condition: Condition, context: EvaluationContext): boolean {
  const actual = getAttribute(context, condition.attribute);

  switch (condition.op) {
    case "exists":
      return (actual !== undefined) === condition.value;
    case "eq":
      return actual !== undefined && actual === condition.value;
    case "neq":
      return actual !== undefined && actual !== condition.value;
    case "in":
      return isFlagValue(actual) && condition.value.includes(actual);
    case "not_in":
      return isFlagValue(actual) && !condition.value.includes(actual);
    case "gt":
      return typeof actual === "number" && Number.isFinite(actual) && actual > condition.value;
    case "gte":
      return typeof actual === "number" && Number.isFinite(actual) && actual >= condition.value;
    case "lt":
      return typeof actual === "number" && Number.isFinite(actual) && actual < condition.value;
    case "lte":
      return typeof actual === "number" && Number.isFinite(actual) && actual <= condition.value;
    case "contains":
      return typeof actual === "string" && actual.includes(condition.value);
    case "starts_with":
      return typeof actual === "string" && actual.startsWith(condition.value);
    case "ends_with":
      return typeof actual === "string" && actual.endsWith(condition.value);
  }
}

type RolloutOutcome = "IN" | "OUT" | "MISSING_KEY";

function checkRollout(
  flagKey: string,
  salt: string,
  percentage: number,
  targetingKey: string | undefined,
): RolloutOutcome {
  const threshold = rolloutThreshold(percentage);
  if (threshold <= 0) return "OUT";
  if (threshold >= BUCKET_COUNT) return "IN";
  if (!targetingKey) return "MISSING_KEY";
  return bucketFor(flagKey, salt, targetingKey) < threshold ? "IN" : "OUT";
}

/**
 * Pure, deterministic evaluation of a single flag definition.
 *
 * Evaluation order:
 * 1. Kill switch (`!flag.enabled`) -> `offValue` (`DISABLED`).
 * 2. First targeting rule whose conditions all match decides the outcome:
 *    - No `rolloutPercentage` -> `rule.value` (`RULE_MATCH`).
 *    - With `rolloutPercentage` -> `IN`: `rule.value` (`RULE_MATCH`),
 *      `OUT`: `offValue` (`RULE_ROLLOUT_MISS`),
 *      `MISSING_KEY`: `offValue` (`TARGETING_KEY_MISSING`).
 *    (Rules do NOT fall through after matching, preventing double-bucketing.)
 * 3. Default rollout (`flag.rolloutPercentage`), if set.
 * 4. Otherwise `defaultValue` (`DEFAULT`).
 */
export function evaluateFlag(
  flag: FlagDefinition,
  context: EvaluationContext = {},
): EvaluationResult {
  if (!flag.enabled) {
    return { flagKey: flag.key, value: flag.offValue, reason: "DISABLED" };
  }

  for (const rule of flag.rules) {
    const allMatch = rule.conditions.every((cond) => matchesCondition(cond, context));
    if (!allMatch) continue;

    if (rule.rolloutPercentage === undefined) {
      return { flagKey: flag.key, value: rule.value, reason: "RULE_MATCH", ruleId: rule.id };
    }

    const outcome = checkRollout(flag.key, flag.salt, rule.rolloutPercentage, context.targetingKey);
    if (outcome === "IN") {
      return { flagKey: flag.key, value: rule.value, reason: "RULE_MATCH", ruleId: rule.id };
    }
    if (outcome === "MISSING_KEY") {
      return {
        flagKey: flag.key,
        value: flag.offValue,
        reason: "TARGETING_KEY_MISSING",
        ruleId: rule.id,
      };
    }
    return {
      flagKey: flag.key,
      value: flag.offValue,
      reason: "RULE_ROLLOUT_MISS",
      ruleId: rule.id,
    };
  }

  if (flag.rolloutPercentage !== undefined) {
    const outcome = checkRollout(flag.key, flag.salt, flag.rolloutPercentage, context.targetingKey);
    if (outcome === "IN") {
      return { flagKey: flag.key, value: flag.defaultValue, reason: "ROLLOUT" };
    }
    if (outcome === "MISSING_KEY") {
      return { flagKey: flag.key, value: flag.offValue, reason: "TARGETING_KEY_MISSING" };
    }
    return { flagKey: flag.key, value: flag.offValue, reason: "ROLLOUT_MISS" };
  }

  return { flagKey: flag.key, value: flag.defaultValue, reason: "DEFAULT" };
}

/** Evaluate every flag in a snapshot and return a `Map` keyed by `flag.key`. */
export function evaluateAllFlags(
  snapshot: FlagSnapshot,
  context: EvaluationContext = {},
): Map<string, EvaluationResult> {
  const results = new Map<string, EvaluationResult>();
  for (const flag of snapshot.flags) {
    results.set(flag.key, evaluateFlag(flag, context));
  }
  return results;
}
