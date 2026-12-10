import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

/**
 * AGENTS.md section 4 and ADR-0003 keep the payroll calculation rules free of HTTP,
 * database, storage, queue and vendor SDK dependencies. The engine lives inside
 * apps/api for now, so nothing but this test stops an import from creeping in.
 */
const enginePath = fileURLToPath(new URL("../src/modules/payroll/engine.ts", import.meta.url));
const source = readFileSync(enginePath, "utf8");

const FORBIDDEN = [
  "pg",
  "fastify",
  "node:fs",
  "node:http",
  "node:https",
  "node:crypto",
  "exceljs",
  "openid-client",
  "jose",
];

describe("PAY-003 engine purity", () => {
  it("imports nothing at all", () => {
    const imports = source.match(/^\s*import\s[^\n]*from\s+["'][^"']+["']/gm) ?? [];
    expect(imports).toEqual([]);
  });

  it("names no infrastructure dependency", () => {
    for (const dependency of FORBIDDEN) {
      expect(source).not.toContain(`from "${dependency}"`);
      expect(source).not.toContain(`require("${dependency}")`);
    }
  });

  it("reaches for no ambient state that would make a result non-deterministic", () => {
    expect(source).not.toMatch(/\bnew Date\s*\(\s*\)/);
    expect(source).not.toMatch(/\bDate\.now\s*\(/);
    expect(source).not.toMatch(/\bMath\.random\s*\(/);
    expect(source).not.toMatch(/\bprocess\.env\b/);
  });
});

/**
 * The PPh21 TER report is held to the same rule: its arithmetic is a pure
 * function of the result rows and the policy, and only the store reads them.
 */
const pph21Path = fileURLToPath(new URL("../src/modules/payroll/pph21.ts", import.meta.url));
const pph21Source = readFileSync(pph21Path, "utf8");

/** Every module an import statement names, single-line or spread over several lines. */
function importedModules(source: string): string[] {
  return [...source.matchAll(/^\s*import\s[\s\S]*?\sfrom\s+["']([^"']+)["']/gm)].map((match) => match[1]!).sort();
}

describe("PAY-003 PPh21 report purity", () => {
  it("imports only the engine and the policy shape", () => {
    expect(importedModules(pph21Source)).toEqual(["./engine.js", "./policy.js"]);
  });

  it("reaches for no ambient state", () => {
    expect(pph21Source).not.toMatch(/\bnew Date\s*\(\s*\)/);
    expect(pph21Source).not.toMatch(/\bDate\.now\s*\(/);
    expect(pph21Source).not.toMatch(/\bMath\.random\s*\(/);
    expect(pph21Source).not.toMatch(/\bprocess\.env\b/);
  });
});

/** The annual settlement (§7.4) and the employer line (§7.5) are held to the same rule. */
describe.each([
  // PAY-006: the statutory BPJS Ketenagakerjaan codes come from the engine, which imports nothing.
  ["pph21-annual.ts", ["./engine.js", "./policy.js", "./policy.js", "./pph21.js"]],
  ["pph21-employer.ts", ["./policy.js", "./pph21-annual.js", "./pph21.js"]],
])("PAY-003 %s purity", (file, expected) => {
  const source = readFileSync(fileURLToPath(new URL(`../src/modules/payroll/${file}`, import.meta.url)), "utf8");

  it("imports only pure payroll modules", () => {
    expect(importedModules(source)).toEqual([...expected].sort());
  });

  it("reaches for no ambient state", () => {
    expect(source).not.toMatch(/\bnew Date\s*\(\s*\)/);
    expect(source).not.toMatch(/\bDate\.now\s*\(/);
    expect(source).not.toMatch(/\bMath\.random\s*\(/);
    expect(source).not.toMatch(/\bprocess\.env\b/);
  });
});

/** PAY-003-THR: the THR rule is held to the same rule, and leans on the engine only. */
const thrPath = fileURLToPath(new URL("../src/modules/payroll/thr.ts", import.meta.url));
const thrSource = readFileSync(thrPath, "utf8");

describe("PAY-003-THR purity", () => {
  it("imports only the engine", () => {
    const sources = [...thrSource.matchAll(/\bfrom\s+["']([^"']+)["']/g)].map((match) => match[1]);
    expect([...new Set(sources)]).toEqual(["./engine.js"]);
  });

  it("reaches for no ambient state", () => {
    expect(thrSource).not.toMatch(/\bnew Date\s*\(/);
    expect(thrSource).not.toMatch(/\bDate\.now\s*\(/);
    expect(thrSource).not.toMatch(/\bMath\.random\s*\(/);
    expect(thrSource).not.toMatch(/\bprocess\.env\b/);
  });
});
