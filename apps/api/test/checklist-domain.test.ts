import { describe, expect, it } from "vitest";

import { remindersDue, whatsappText } from "../src/modules/checklists/domain.js";

describe("EMP-014 reminder schedule (A-06)", () => {
  it("asks for nothing before the due date or without one", () => {
    expect(remindersDue(null, "2026-12-10")).toEqual([]);
    expect(remindersDue("2026-12-11", "2026-12-10")).toEqual([]);
  });

  it("reminds the assignee once on the due date", () => {
    expect(remindersDue("2026-12-10", "2026-12-10")).toEqual([{ event: "DUE_TODAY", periodKey: "2026-12-10" }]);
  });

  it("reminds once per overdue week for four weeks (H+1 … H+22) and tells the owner once", () => {
    const at = (today: string) => remindersDue("2026-12-10", today);
    expect(at("2026-12-11")).toEqual([{ event: "OVERDUE", periodKey: "w0" }, { event: "OWNER_OVERDUE", periodKey: "once" }]);
    // A runner that was down on H+1 still reminds on H+2, inside the same week.
    expect(at("2026-12-12")[0]).toEqual({ event: "OVERDUE", periodKey: "w0" });
    expect(at("2026-12-17")[0]).toEqual({ event: "OVERDUE", periodKey: "w0" });
    expect(at("2026-12-18")[0]).toEqual({ event: "OVERDUE", periodKey: "w1" });
    expect(at("2027-01-01")[0]).toEqual({ event: "OVERDUE", periodKey: "w3" });
    // Four weeks, then the assignee is left alone; the owner was told once already.
    expect(at("2027-01-07")[0]).toEqual({ event: "OVERDUE", periodKey: "w3" });
    expect(at("2027-01-08")).toEqual([{ event: "OWNER_OVERDUE", periodKey: "once" }]);
    expect(at("2027-06-01")).toEqual([{ event: "OWNER_OVERDUE", periodKey: "once" }]);
  });
});

describe("EMP-014 WhatsApp text (§7)", () => {
  const facts = { title: "Siapkan kartu akses", checklistName: "Pegawai baru — guru", subjectName: "Fulan", dueOn: "2026-12-10", assigneeName: "Petugas", link: "https://hcis.example/app/checklists" };

  it("names the task, the checklist and the due date, and links to HCIS", () => {
    const text = whatsappText("DUE_TODAY", facts);
    expect(text).toContain("*Siapkan kartu akses*");
    expect(text).toContain("Pegawai baru — guru — Fulan");
    expect(text).toContain("https://hcis.example/app/checklists");
    expect(text).not.toContain("Penanggung jawab");
  });

  it("tells the owner who holds the task, and works without a link", () => {
    const text = whatsappText("OWNER_OVERDUE", { ...facts, link: null });
    expect(text).toContain("Penanggung jawab: Petugas");
    expect(text).toContain("tandai di HCIS");
  });
});
