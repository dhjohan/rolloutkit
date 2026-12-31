import { describe, expect, it } from "vitest";
import {
  type Condition,
  type EvaluationContext,
  evaluateAllFlags,
  evaluateFlag,
  parseSnapshot,
  rolloutThreshold,
  type TargetingRule,
} from "../src/index.js";

function makeFlag(overrides: Record<string, unknown> = {}) {
  const snapshot = parseSnapshot({
    version: 1,
    revision: "r",
    generatedAt: "g",
    flags: [
      {
        key: "my-flag",
        type: "boolean",
        salt: "salt",
        enabled: true,
        defaultValue: false,
        offValue: false,
        rules: [],
        ...overrides,
      },
    ],
  });
  const flag = snapshot.flags[0];
  if (!flag) throw new Error("Expected a flag");
  return flag;
}

function rule(
  conditions: Condition[],
  value: boolean,
  rolloutPercentage?: number,
  id = "r1",
): TargetingRule {
  return {
    id,
    conditions,
    value,
    ...(rolloutPercentage !== undefined ? { rolloutPercentage } : {}),
  };
}

describe("rolloutThreshold", () => {
  it("maps percentages to the 10_000-bucket scale without float drift", () => {
    expect(rolloutThreshold(0)).toBe(0);
    expect(rolloutThreshold(12.5)).toBe(1250);
    expect(rolloutThreshold(19.99)).toBe(1999);
    expect(rolloutThreshold(100)).toBe(10_000);
    expect(rolloutThreshold(-5)).toBe(0);
    expect(rolloutThreshold(150)).toBe(10_000);
  });
});

describe("matchesCondition", () => {
  const cases: Array<{
    name: string;
    condition: Condition;
    context: EvaluationContext;
    match: boolean;
  }> = [
    {
      name: "eq",
      condition: { attribute: "plan", op: "eq", value: "pro" },
      context: { attributes: { plan: "pro" } },
      match: true,
    },
    {
      name: "eq misses missing attribute",
      condition: { attribute: "plan", op: "eq", value: "pro" },
      context: {},
      match: false,
    },
    {
      name: "neq misses missing attribute",
      condition: { attribute: "plan", op: "neq", value: "pro" },
      context: {},
      match: false,
    },
    {
      name: "neq",
      condition: { attribute: "plan", op: "neq", value: "pro" },
      context: { attributes: { plan: "free" } },
      match: true,
    },
    {
      name: "in",
      condition: { attribute: "plan", op: "in", value: ["pro", "team"] },
      context: { attributes: { plan: "team" } },
      match: true,
    },
    {
      name: "not_in",
      condition: { attribute: "plan", op: "not_in", value: ["pro", "team"] },
      context: { attributes: { plan: "free" } },
      match: true,
    },
    {
      name: "gt",
      condition: { attribute: "age", op: "gt", value: 18 },
      context: { attributes: { age: 19 } },
      match: true,
    },
    {
      name: "gte",
      condition: { attribute: "age", op: "gte", value: 18 },
      context: { attributes: { age: 18 } },
      match: true,
    },
    {
      name: "lt",
      condition: { attribute: "age", op: "lt", value: 18 },
      context: { attributes: { age: 17 } },
      match: true,
    },
    {
      name: "lte",
      condition: { attribute: "age", op: "lte", value: 18 },
      context: { attributes: { age: 18 } },
      match: true,
    },
    {
      name: "contains",
      condition: { attribute: "email", op: "contains", value: "@example.com" },
      context: { attributes: { email: "a@example.com" } },
      match: true,
    },
    {
      name: "starts_with",
      condition: { attribute: "email", op: "starts_with", value: "admin" },
      context: { attributes: { email: "admin@example.com" } },
      match: true,
    },
    {
      name: "ends_with",
      condition: { attribute: "email", op: "ends_with", value: ".dev" },
      context: { attributes: { email: "user.dev" } },
      match: true,
    },
    {
      name: "exists true",
      condition: { attribute: "plan", op: "exists", value: true },
      context: { attributes: { plan: "free" } },
      match: true,
    },
    {
      name: "exists false",
      condition: { attribute: "plan", op: "exists", value: false },
      context: {},
      match: true,
    },
  ];

  for (const testCase of cases) {
    it(`evaluates ${testCase.name}`, () => {
      const flag = makeFlag({ rules: [rule([testCase.condition], true)] });
      expect(evaluateFlag(flag, testCase.context).value).toBe(testCase.match);
    });
  }
});

describe("evaluateFlag", () => {
  it("kill switch overrides matching rules and returns offValue", () => {
    const flag = makeFlag({
      enabled: false,
      defaultValue: true,
      offValue: false,
      rules: [rule([], true)],
    });
    expect(evaluateFlag(flag, { targetingKey: "u1" })).toEqual({
      flagKey: "my-flag",
      value: false,
      reason: "DISABLED",
    });
  });

  it("does not allow context.attributes to spoof targetingKey", () => {
    const flag = makeFlag({
      rules: [rule([{ attribute: "targetingKey", op: "eq", value: "admin" }], true)],
    });
    expect(
      evaluateFlag(flag, { targetingKey: "user", attributes: { targetingKey: "admin" } }).value,
    ).toBe(false);
    expect(evaluateFlag(flag, { targetingKey: "admin" }).reason).toBe("RULE_MATCH");
  });

  it("does not match prototype keys from untrusted attributes", () => {
    for (const key of ["toString", "constructor", "__proto__"]) {
      const flag = makeFlag({
        rules: [rule([{ attribute: key, op: "exists", value: true }], true)],
      });
      expect(evaluateFlag(flag, { attributes: {} }).value).toBe(false);
      expect(evaluateFlag(flag, {}).value).toBe(false);
    }
  });

  it("empty conditions match everyone", () => {
    const flag = makeFlag({ rules: [rule([], true)] });
    expect(evaluateFlag(flag).reason).toBe("RULE_MATCH");
  });

  it("first matching rule wins and does not fall through on rollout miss", () => {
    const flag = makeFlag({
      rules: [rule([], true, 0, "r-first"), rule([], true, undefined, "r-second")],
    });
    const result = evaluateFlag(flag, { targetingKey: "u1" });
    expect(result).toEqual({
      flagKey: "my-flag",
      value: false,
      reason: "RULE_ROLLOUT_MISS",
      ruleId: "r-first",
    });
  });

  it("handles 0%, 100%, and missing targetingKey", () => {
    const zero = makeFlag({ rules: [rule([], true, 0)] });
    expect(evaluateFlag(zero, { targetingKey: "u1" }).reason).toBe("RULE_ROLLOUT_MISS");

    const full = makeFlag({ rules: [rule([], true, 100)] });
    expect(evaluateFlag(full).value).toBe(true);
    expect(evaluateFlag(full).reason).toBe("RULE_MATCH");

    const partial = makeFlag({ rules: [rule([], true, 50)] });
    expect(evaluateFlag(partial)).toEqual({
      flagKey: "my-flag",
      value: false,
      reason: "TARGETING_KEY_MISSING",
      ruleId: "r1",
    });
  });

  it("applies default rollout and returns DEFAULT when none is set", () => {
    expect(evaluateFlag(makeFlag()).reason).toBe("DEFAULT");
    const partial = makeFlag({ rolloutPercentage: 50 });
    expect(evaluateFlag(partial).reason).toBe("TARGETING_KEY_MISSING");
    expect(evaluateFlag(partial, { targetingKey: "u1" }).reason).toMatch(/^ROLLOUT/);
    expect(evaluateFlag(makeFlag({ rolloutPercentage: 0 }), { targetingKey: "u1" }).reason).toBe(
      "ROLLOUT_MISS",
    );
    expect(evaluateFlag(makeFlag({ rolloutPercentage: 100 })).reason).toBe("ROLLOUT");
  });

  it("is monotonic across increasing rollout percentages", () => {
    const users = Array.from({ length: 1_000 }, (_, i) => `user-${i}`);
    const enabledAt = (percentage: number) =>
      new Set(
        users.filter(
          (targetingKey) =>
            evaluateFlag(makeFlag({ rolloutPercentage: percentage }), { targetingKey }).value,
        ),
      );
    const at10 = enabledAt(10);
    for (const percentage of [25, 50, 100]) {
      for (const user of at10) {
        expect(enabledAt(percentage).has(user)).toBe(true);
      }
    }
  });
});

describe("evaluateAllFlags", () => {
  it("returns a Map with every flag evaluated", () => {
    const snapshot = parseSnapshot({
      version: 1,
      revision: "r",
      generatedAt: "g",
      flags: [
        {
          key: "a",
          type: "boolean",
          salt: "s",
          enabled: true,
          defaultValue: true,
          offValue: false,
          rules: [],
        },
        {
          key: "b",
          type: "string",
          salt: "s",
          enabled: false,
          defaultValue: "on",
          offValue: "off",
          rules: [],
        },
      ],
    });
    const result = evaluateAllFlags(snapshot);
    expect(result).toBeInstanceOf(Map);
    expect(result.size).toBe(2);
    expect(result.get("a")?.value).toBe(true);
    expect(result.get("b")?.value).toBe("off");
  });
});
