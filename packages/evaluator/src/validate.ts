import {
  type Condition,
  FLAG_KEY_PATTERN,
  type FlagDefinition,
  type FlagSnapshot,
  type FlagType,
  type FlagValue,
  SALT_PATTERN,
  SNAPSHOT_VERSION,
  type TargetingRule,
  type ValidationResult,
} from "./types.js";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isFlagValue(value: unknown): value is FlagValue {
  return typeof value === "boolean" || typeof value === "string" || isFiniteNumber(value);
}

function isFlagType(value: unknown): value is FlagType {
  return value === "boolean" || value === "string" || value === "number";
}

function matchesFlagType(type: FlagType, value: unknown): value is FlagValue {
  if (type === "boolean") return typeof value === "boolean";
  if (type === "string") return typeof value === "string";
  return isFiniteNumber(value);
}

function isValidPercentage(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0 && value <= 100;
}

function validateCondition(raw: unknown, path: string): ValidationResult<Condition> {
  if (!isRecord(raw)) {
    return { ok: false, error: `${path} must be an object` };
  }
  const { attribute, op, value } = raw;
  if (!isNonEmptyString(attribute)) {
    return { ok: false, error: `${path}.attribute must be a non-empty string` };
  }

  switch (op) {
    case "eq":
    case "neq":
      if (!isFlagValue(value)) {
        return { ok: false, error: `${path}.value must be boolean, string, or finite number` };
      }
      return { ok: true, value: { attribute, op, value } };

    case "in":
    case "not_in":
      if (!Array.isArray(value) || !value.every(isFlagValue)) {
        return { ok: false, error: `${path}.value must be an array of primitive values` };
      }
      return { ok: true, value: { attribute, op, value } };

    case "gt":
    case "gte":
    case "lt":
    case "lte":
      if (!isFiniteNumber(value)) {
        return { ok: false, error: `${path}.value must be a finite number` };
      }
      return { ok: true, value: { attribute, op, value } };

    case "contains":
    case "starts_with":
    case "ends_with":
      if (typeof value !== "string") {
        return { ok: false, error: `${path}.value must be a string` };
      }
      return { ok: true, value: { attribute, op, value } };

    case "exists":
      if (typeof value !== "boolean") {
        return { ok: false, error: `${path}.value must be a boolean` };
      }
      return { ok: true, value: { attribute, op, value } };

    default:
      return { ok: false, error: `${path}.op is unsupported` };
  }
}

function validateRule(
  raw: unknown,
  flagType: FlagType,
  path: string,
): ValidationResult<TargetingRule> {
  if (!isRecord(raw)) {
    return { ok: false, error: `${path} must be an object` };
  }
  const { id, conditions, value, rolloutPercentage } = raw;
  if (!isNonEmptyString(id)) {
    return { ok: false, error: `${path}.id must be a non-empty string` };
  }
  if (!Array.isArray(conditions)) {
    return { ok: false, error: `${path}.conditions must be an array` };
  }
  const parsedConditions: Condition[] = [];
  for (let i = 0; i < conditions.length; i++) {
    const res = validateCondition(conditions[i], `${path}.conditions[${i}]`);
    if (!res.ok) return res;
    parsedConditions.push(res.value);
  }
  if (!matchesFlagType(flagType, value)) {
    return { ok: false, error: `${path}.value must match flag type "${flagType}"` };
  }
  if (rolloutPercentage !== undefined && !isValidPercentage(rolloutPercentage)) {
    return { ok: false, error: `${path}.rolloutPercentage must be a finite number in [0, 100]` };
  }

  const rule: TargetingRule = { id, conditions: parsedConditions, value };
  if (rolloutPercentage !== undefined) {
    rule.rolloutPercentage = rolloutPercentage;
  }
  return { ok: true, value: rule };
}

function validateFlag(raw: unknown, path: string): ValidationResult<FlagDefinition> {
  if (!isRecord(raw)) {
    return { ok: false, error: `${path} must be an object` };
  }
  const { key, type, salt, enabled, defaultValue, offValue, rolloutPercentage, rules } = raw;
  if (typeof key !== "string" || !FLAG_KEY_PATTERN.test(key)) {
    return { ok: false, error: `${path}.key must match ${FLAG_KEY_PATTERN}` };
  }
  if (!isFlagType(type)) {
    return { ok: false, error: `${path}.type must be "boolean", "string", or "number"` };
  }
  if (typeof salt !== "string" || !SALT_PATTERN.test(salt)) {
    return { ok: false, error: `${path}.salt must match ${SALT_PATTERN}` };
  }
  if (typeof enabled !== "boolean") {
    return { ok: false, error: `${path}.enabled must be a boolean` };
  }
  if (!matchesFlagType(type, defaultValue)) {
    return { ok: false, error: `${path}.defaultValue must match flag type "${type}"` };
  }
  if (!matchesFlagType(type, offValue)) {
    return { ok: false, error: `${path}.offValue must match flag type "${type}"` };
  }
  if (rolloutPercentage !== undefined && !isValidPercentage(rolloutPercentage)) {
    return { ok: false, error: `${path}.rolloutPercentage must be a finite number in [0, 100]` };
  }
  if (!Array.isArray(rules)) {
    return { ok: false, error: `${path}.rules must be an array` };
  }

  const ruleIds = new Set<string>();
  const parsedRules: TargetingRule[] = [];
  for (let i = 0; i < rules.length; i++) {
    const res = validateRule(rules[i], type, `${path}.rules[${i}]`);
    if (!res.ok) return res;
    if (ruleIds.has(res.value.id)) {
      return { ok: false, error: `${path}.rules[${i}].id duplicates "${res.value.id}"` };
    }
    ruleIds.add(res.value.id);
    parsedRules.push(res.value);
  }

  const base = {
    key,
    salt,
    enabled,
    ...(rolloutPercentage !== undefined ? { rolloutPercentage } : {}),
  };

  if (type === "boolean") {
    return {
      ok: true,
      value: {
        ...base,
        type,
        defaultValue: defaultValue as boolean,
        offValue: offValue as boolean,
        rules: parsedRules as TargetingRule<boolean>[],
      },
    };
  }
  if (type === "string") {
    return {
      ok: true,
      value: {
        ...base,
        type,
        defaultValue: defaultValue as string,
        offValue: offValue as string,
        rules: parsedRules as TargetingRule<string>[],
      },
    };
  }
  return {
    ok: true,
    value: {
      ...base,
      type,
      defaultValue: defaultValue as number,
      offValue: offValue as number,
      rules: parsedRules as TargetingRule<number>[],
    },
  };
}

/** Validate an untrusted payload as a `FlagSnapshot` without throwing. */
export function validateSnapshot(raw: unknown): ValidationResult<FlagSnapshot> {
  if (!isRecord(raw)) {
    return { ok: false, error: "snapshot must be an object" };
  }
  const { version, revision, generatedAt, flags } = raw;
  if (version !== SNAPSHOT_VERSION) {
    return { ok: false, error: `snapshot.version must be ${SNAPSHOT_VERSION}` };
  }
  if (!isNonEmptyString(revision) || revision.length > 128) {
    return { ok: false, error: "snapshot.revision must be a string of 1..128 chars" };
  }
  if (!isNonEmptyString(generatedAt)) {
    return { ok: false, error: "snapshot.generatedAt must be a non-empty string" };
  }
  if (!Array.isArray(flags)) {
    return { ok: false, error: "snapshot.flags must be an array" };
  }

  const seenKeys = new Set<string>();
  const parsedFlags: FlagDefinition[] = [];
  for (let i = 0; i < flags.length; i++) {
    const res = validateFlag(flags[i], `snapshot.flags[${i}]`);
    if (!res.ok) return res;
    if (seenKeys.has(res.value.key)) {
      return { ok: false, error: `snapshot.flags[${i}].key duplicates "${res.value.key}"` };
    }
    seenKeys.add(res.value.key);
    parsedFlags.push(res.value);
  }

  return {
    ok: true,
    value: { version: SNAPSHOT_VERSION, revision, generatedAt, flags: parsedFlags },
  };
}

/** Validate an untrusted payload as a `FlagSnapshot`, throwing on invalid input. */
export function parseSnapshot(raw: unknown): FlagSnapshot {
  const result = validateSnapshot(raw);
  if (!result.ok) {
    throw new Error(`Invalid flag snapshot: ${result.error}`);
  }
  return result.value;
}
