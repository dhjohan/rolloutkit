export { evaluateAllFlags, evaluateFlag, rolloutThreshold } from "./evaluate.js";
export { BUCKET_COUNT, bucketFor, murmur3_32 } from "./hash.js";
export type {
  BooleanFlagDefinition,
  Condition,
  ConditionOperator,
  EvaluationContext,
  EvaluationReason,
  EvaluationResult,
  FlagDefinition,
  FlagSnapshot,
  FlagType,
  FlagValue,
  NumberFlagDefinition,
  StringFlagDefinition,
  TargetingRule,
  ValidationResult,
} from "./types.js";
export { FLAG_KEY_PATTERN, SALT_PATTERN, SNAPSHOT_VERSION } from "./types.js";
export { parseSnapshot, validateSnapshot } from "./validate.js";
