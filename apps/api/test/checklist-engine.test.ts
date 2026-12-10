import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { dueDate, dueState, resolveAssignee, type AssignmentRule, type OrgFacts } from "../src/modules/checklists/engine.js";

// SQ-Hub ADR-0016 D1: the same vectors run in SQ-Hub (apps/api/test/kerja.checklist-engine.unit.test.ts). The engine
// file is byte-identical in both repositories; its hash is pinned in the vectors, so changing one
// copy without the other fails here or there.
const vectors = JSON.parse(readFileSync(new URL("./fixtures/checklist-conformance.v1.json", import.meta.url), "utf8")) as {
  engineSha256: string;
  org: {
    active: string[];
    notEligible: string[];
    incumbents: Record<string, string[]>;
    leaders: Record<string, string[]>;
    managers: Record<string, string>;
  };
  assignment: Array<{ name: string; rule: AssignmentRule; subject: string | null; owner: string | null; expect: { assigneeId: string | null; fallback: string | null } }>;
  dueDate: Array<{ anchor: string; offset: number | null; expect: string | null }>;
  dueState: Array<{ due: string | null; today: string; expect: string }>;
};

const facts: OrgFacts = {
  isActive: (id) => vectors.org.active.includes(id),
  incumbentsOf: (id) => vectors.org.incumbents[id] ?? [],
  leadersOf: (id) => vectors.org.leaders[id] ?? [],
  managerOf: (id) => vectors.org.managers[id] ?? null,
  isEligible: (id) => !vectors.org.notEligible.includes(id),
};

describe("checklist engine conformance (ADR-0016)", () => {
  it("is the pinned engine file", () => {
    const source = readFileSync(new URL("../src/modules/checklists/engine.ts", import.meta.url), "utf8").replace(/\r\n/g, "\n");
    expect(createHash("sha256").update(source).digest("hex")).toBe(vectors.engineSha256);
  });

  for (const vector of vectors.assignment) {
    it(`assignment: ${vector.name}`, () => {
      expect(resolveAssignee(vector.rule, { subjectId: vector.subject, ownerId: vector.owner, facts })).toEqual(vector.expect);
    });
  }

  it("due dates", () => {
    for (const vector of vectors.dueDate) expect(dueDate(vector.anchor, vector.offset)).toBe(vector.expect);
    expect(() => dueDate("10-12-2026", 1)).toThrow(RangeError);
  });

  it("due states", () => {
    for (const vector of vectors.dueState) expect(dueState(vector.due, vector.today)).toBe(vector.expect);
  });
});
