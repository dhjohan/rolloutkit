import { describe, expect, it } from "vitest";
import { FLAG_KEY_PATTERN, parseSnapshot, SALT_PATTERN, validateSnapshot } from "../src/index.js";

function validSnapshot(): Record<string, unknown> {
  return {
    version: 1,
    revision: "rev-1",
    generatedAt: "2026-12-31T00:00:00.000Z",
    flags: [
      {
        key: "bool-flag",
        type: "boolean",
        salt: "s1",
        enabled: true,
        defaultValue: false,
        offValue: false,
        rules: [
          {
            id: "beta",
            conditions: [{ attribute: "targetingKey", op: "eq", value: "user-1" }],
            value: true,
          },
        ],
      },
      {
        key: "string-flag",
        type: "string",
        salt: "s2",
        enabled: true,
        defaultValue: "control",
        offValue: "off",
        rolloutPercentage: 25.5,
        rules: [],
      },
      {
        key: "number-flag",
        type: "number",
        salt: "s3",
        enabled: false,
        defaultValue: 42,
        offValue: 0,
        rules: [{ id: "n", conditions: [], value: 7, rolloutPercentage: 10 }],
      },
    ],
  };
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error(`Expected ${label} to be an object`);
  }
  return value as Record<string, unknown>;
}

function flagAt(snapshot: Record<string, unknown>, index: number): Record<string, unknown> {
  const flags = snapshot.flags;
  if (!Array.isArray(flags)) throw new Error("Expected flags to be an array");
  return asRecord(flags[index], `flags[${index}]`);
}

function ruleAt(flag: Record<string, unknown>, index: number): Record<string, unknown> {
  const rules = flag.rules;
  if (!Array.isArray(rules)) throw new Error("Expected rules to be an array");
  return asRecord(rules[index], `rules[${index}]`);
}

function mutate(change: (snapshot: Record<string, unknown>) => void): unknown {
  const snapshot = validSnapshot();
  change(snapshot);
  return snapshot;
}

describe("validateSnapshot", () => {
  it("parses a valid snapshot with boolean, string, and number flags", () => {
    const result = validateSnapshot(validSnapshot());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.version).toBe(1);
      expect(result.value.revision).toBe("rev-1");
      expect(result.value.flags).toHaveLength(3);
    }
  });

  it("exposes delimiter-safe key and salt patterns", () => {
    expect(FLAG_KEY_PATTERN.test("new-checkout")).toBe(true);
    expect(FLAG_KEY_PATTERN.test("bad:key")).toBe(false);
    expect(SALT_PATTERN.test("v1")).toBe(true);
    expect(SALT_PATTERN.test("v:1")).toBe(false);
  });

  const invalidSnapshots: Array<{ name: string; build: () => unknown }> = [
    { name: "non-object", build: () => null },
    { name: "array", build: () => [] },
    { name: "wrong version", build: () => mutate((s) => Object.assign(s, { version: 2 })) },
    { name: "empty revision", build: () => mutate((s) => Object.assign(s, { revision: "" })) },
    {
      name: "overlong revision",
      build: () => mutate((s) => Object.assign(s, { revision: "x".repeat(129) })),
    },
    {
      name: "empty generatedAt",
      build: () => mutate((s) => Object.assign(s, { generatedAt: "" })),
    },
    { name: "non-array flags", build: () => mutate((s) => Object.assign(s, { flags: {} })) },
    {
      name: "duplicate flag keys",
      build: () =>
        mutate((s) => {
          const flags = s.flags;
          if (!Array.isArray(flags)) throw new Error("Expected flags array");
          flags[1] = Object.assign({}, asRecord(flags[1], "flags[1]"), { key: "bool-flag" });
        }),
    },
    {
      name: "duplicate rule ids",
      build: () =>
        mutate((s) => {
          const rules = flagAt(s, 0).rules;
          if (!Array.isArray(rules)) throw new Error("Expected rules array");
          rules.push(Object.assign({}, asRecord(rules[0], "rules[0]")));
        }),
    },
    {
      name: "uppercase flag key",
      build: () => mutate((s) => Object.assign(flagAt(s, 0), { key: "Bool-Flag" })),
    },
    {
      name: "flag key with spaces",
      build: () => mutate((s) => Object.assign(flagAt(s, 0), { key: "bad key" })),
    },
    {
      name: "flag key containing ':' (delimiter collision)",
      build: () => mutate((s) => Object.assign(flagAt(s, 0), { key: "bad:key" })),
    },
    { name: "empty salt", build: () => mutate((s) => Object.assign(flagAt(s, 0), { salt: "" })) },
    {
      name: "salt containing ':' (delimiter collision)",
      build: () => mutate((s) => Object.assign(flagAt(s, 0), { salt: "a:b" })),
    },
    {
      name: "salt containing whitespace",
      build: () => mutate((s) => Object.assign(flagAt(s, 0), { salt: "a b" })),
    },
    {
      name: "invalid flag type",
      build: () => mutate((s) => Object.assign(flagAt(s, 0), { type: "object" })),
    },
    {
      name: "non-boolean enabled",
      build: () => mutate((s) => Object.assign(flagAt(s, 0), { enabled: "true" })),
    },
    {
      name: "mismatched defaultValue type",
      build: () => mutate((s) => Object.assign(flagAt(s, 0), { defaultValue: "nope" })),
    },
    {
      name: "mismatched offValue type",
      build: () => mutate((s) => Object.assign(flagAt(s, 1), { offValue: 0 })),
    },
    {
      name: "NaN defaultValue",
      build: () => mutate((s) => Object.assign(flagAt(s, 2), { defaultValue: Number.NaN })),
    },
    {
      name: "Infinity offValue",
      build: () =>
        mutate((s) => Object.assign(flagAt(s, 2), { offValue: Number.POSITIVE_INFINITY })),
    },
    {
      name: "negative rolloutPercentage",
      build: () => mutate((s) => Object.assign(flagAt(s, 1), { rolloutPercentage: -0.01 })),
    },
    {
      name: "rolloutPercentage > 100",
      build: () => mutate((s) => Object.assign(flagAt(s, 1), { rolloutPercentage: 100.1 })),
    },
    {
      name: "NaN rolloutPercentage",
      build: () => mutate((s) => Object.assign(flagAt(s, 1), { rolloutPercentage: Number.NaN })),
    },
    {
      name: "unsupported operator including regex",
      build: () =>
        mutate((s) => {
          const condition = ruleAt(flagAt(s, 0), 0).conditions;
          if (!Array.isArray(condition)) throw new Error("Expected conditions array");
          Object.assign(asRecord(condition[0], "condition[0]"), {
            op: "regex",
            value: ".*",
          });
        }),
    },
    {
      name: "mismatched rule value type",
      build: () => mutate((s) => Object.assign(ruleAt(flagAt(s, 0), 0), { value: 1 })),
    },
    {
      name: "rule rolloutPercentage > 100",
      build: () =>
        mutate((s) => Object.assign(ruleAt(flagAt(s, 2), 0), { rolloutPercentage: 101 })),
    },
    {
      name: "missing rule conditions",
      build: () => mutate((s) => Object.assign(ruleAt(flagAt(s, 0), 0), { conditions: "all" })),
    },
  ];

  for (const testCase of invalidSnapshots) {
    it(`rejects ${testCase.name}`, () => {
      expect(validateSnapshot(testCase.build()).ok).toBe(false);
    });
  }
});

describe("parseSnapshot", () => {
  it("returns the parsed snapshot when valid", () => {
    expect(parseSnapshot(validSnapshot()).flags).toHaveLength(3);
  });

  it("throws a descriptive Error on invalid input", () => {
    expect(() => parseSnapshot({ version: 99 })).toThrow(/Invalid flag snapshot/);
  });
});
