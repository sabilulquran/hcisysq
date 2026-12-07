import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { TruncatedNotice } from "@/pages/EmployeeProfilePage";

// EMP-013 §4 / ENG-LIST-001-C: a profile list capped at 50 rows says so; an uncapped one says nothing.
describe("EMP-013 profile truncated notice", () => {
  it("renders the notice only when the API marks the list truncated", () => {
    expect(renderToStaticMarkup(<TruncatedNotice show />)).toContain("Menampilkan 50 baris pertama");
    expect(renderToStaticMarkup(<TruncatedNotice show={false} />)).toBe("");
  });
});
