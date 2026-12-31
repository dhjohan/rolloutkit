/**
 * Shared flag schema, snapshot wire contract, and evaluation types.
 *
 * Pure types and constants only — no I/O or platform-specific APIs.
 */

export const SNAPSHOT_VERSION = 1 as const;

/** Lowercase slug; forbids `:` so `bucketFor`'s delimiter cannot collide. */
export const FLAG_KEY_PATTERN = /^[a-z0-9][a-z0-9_-]{0,127}$/;

/** Non-empty salt without whitespace or `:`. */
export const SALT_PATTERN = /^[^:\s]{1,128}$/;

export type FlagType = "boolean" | "string" | "number";
export type FlagValue = boolean | string | number;

/**
 * Intentionally omits `regex` in v1 to avoid ReDoS on untrusted patterns.
 */
export type ConditionOperator =
  | "eq"
  | "neq"
  | "in"
  | "not_in"
  | "gt"
  | "gte"
  | "lt"
  | "lte"
  | "contains"
  | "starts_with"
  | "ends_with"
  | "exists";

export type Condition =
  | { attribute: string; op: "eq" | "neq"; value: FlagValue }
  | { attribute: string; op: "in" | "not_in"; value: FlagValue[] }
  | { attribute: string; op: "gt" | "gte" | "lt" | "lte"; value: number }
  | { attribute: string; op: "contains" | "starts_with" | "ends_with"; value: string }
  | { attribute: string; op: "exists"; value: boolean };

export interface TargetingRule<T extends FlagValue = FlagValue> {
  id: string;
  conditions: Condition[];
  value: T;
  /** Optional percentage in `[0, 100]` (0.01% granularity). */
  rolloutPercentage?: number;
}

interface FlagDefinitionBase<K extends FlagType, T extends FlagValue> {
  key: string;
  type: K;
  salt: string;
  /** Kill switch. When `false`, evaluation always returns `offValue`. */
  enabled: boolean;
  defaultValue: T;
  offValue: T;
  /**
   * Optional default rollout percentage in `[0, 100]`.
   * When omitted, unmatched evaluations return `defaultValue`.
   */
  rolloutPercentage?: number;
  rules: TargetingRule<T>[];
}

export type BooleanFlagDefinition = FlagDefinitionBase<"boolean", boolean>;
export type StringFlagDefinition = FlagDefinitionBase<"string", string>;
export type NumberFlagDefinition = FlagDefinitionBase<"number", number>;

export type FlagDefinition = BooleanFlagDefinition | StringFlagDefinition | NumberFlagDefinition;

export interface FlagSnapshot {
  version: typeof SNAPSHOT_VERSION;
  revision: string;
  generatedAt: string;
  flags: FlagDefinition[];
}

export interface EvaluationContext {
  targetingKey?: string;
  attributes?: Record<string, unknown>;
}

export type EvaluationReason =
  | "FLAG_NOT_FOUND"
  | "TYPE_MISMATCH"
  | "DISABLED"
  | "RULE_MATCH"
  | "RULE_ROLLOUT_MISS"
  | "ROLLOUT"
  | "ROLLOUT_MISS"
  | "TARGETING_KEY_MISSING"
  | "DEFAULT";

export interface EvaluationResult<T extends FlagValue = FlagValue> {
  flagKey: string;
  value: T;
  reason: EvaluationReason;
  ruleId?: string;
}

export type ValidationResult<T> = { ok: true; value: T } | { ok: false; error: string };
