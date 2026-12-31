import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const ALLOWED_SDK_RUNTIME_DEPS = new Set(["@rolloutkit/evaluator"]);

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function fail(message) {
  console.error(`ERROR: ${message}`);
  process.exit(1);
}

// 1. Verify @rolloutkit/evaluator has zero runtime/optional/peer deps.
const evaluatorPkg = readJson(resolve("packages/evaluator/package.json"));
for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
  const keys = Object.keys(evaluatorPkg[field] ?? {});
  if (keys.length > 0) {
    fail(`@rolloutkit/evaluator must have zero ${field}, found: ${keys.join(", ")}`);
  }
}

// 2. Verify @rolloutkit/sdk manifest allows only @rolloutkit/evaluator (workspace:*).
const sdkPkg = readJson(resolve("packages/sdk/package.json"));
for (const field of ["optionalDependencies", "peerDependencies"]) {
  const keys = Object.keys(sdkPkg[field] ?? {});
  if (keys.length > 0) {
    fail(`@rolloutkit/sdk must have zero ${field}, found: ${keys.join(", ")}`);
  }
}
for (const [dep, version] of Object.entries(sdkPkg.dependencies ?? {})) {
  if (!ALLOWED_SDK_RUNTIME_DEPS.has(dep) || version !== "workspace:*") {
    fail(
      `@rolloutkit/sdk has disallowed runtime dependency "${dep}": "${version}". ` +
        'Only "@rolloutkit/evaluator": "workspace:*" is permitted.',
    );
  }
}

// 3. Verify the full transitive production dependency graph via pnpm.
const pnpmArgs = ["ls", "--prod", "--json", "--filter", "@rolloutkit/sdk", "--depth", "Infinity"];
const isWin = process.platform === "win32";
// Fixed arguments only (no user input) — invoking cmd.exe directly avoids the
// `shell: true` deprecation (DEP0190) while still resolving pnpm.cmd on Windows.
const command = isWin ? (process.env.ComSpec ?? "cmd.exe") : "pnpm";
const commandArgs = isWin ? ["/d", "/s", "/c", `pnpm ${pnpmArgs.join(" ")}`] : pnpmArgs;
const result = spawnSync(command, commandArgs, { encoding: "utf8" });
if (result.error) {
  fail(`Failed to run pnpm ls: ${result.error.message}`);
}
if (result.status !== 0) {
  fail(`pnpm ls failed: ${result.stderr?.trim() ?? "unknown error"}`);
}
const stdout = result.stdout;

const tree = JSON.parse(stdout);
if (!Array.isArray(tree) || tree.length === 0) {
  fail("pnpm ls returned no entries for @rolloutkit/sdk");
}

const visited = new Set();
function walkDeps(node, trail) {
  const id = `${node.name ?? "unknown"}@${node.path ?? node.version ?? ""}`;
  if (visited.has(id)) return;
  visited.add(id);

  for (const field of ["dependencies", "optionalDependencies"]) {
    const deps = node[field];
    if (!deps || typeof deps !== "object") continue;
    for (const [name, child] of Object.entries(deps)) {
      if (!ALLOWED_SDK_RUNTIME_DEPS.has(name)) {
        fail(
          `@rolloutkit/sdk has disallowed transitive runtime dependency "${name}" ` +
            `(via ${trail.join(" -> ")})`,
        );
      }
      walkDeps(child, [...trail, name]);
    }
  }
}

for (const root of tree) {
  walkDeps(root, [root.name ?? "@rolloutkit/sdk"]);
}

console.log(
  "OK: @rolloutkit/evaluator has 0 runtime deps; " +
    "@rolloutkit/sdk has 0 external runtime deps (transitive checked).",
);
