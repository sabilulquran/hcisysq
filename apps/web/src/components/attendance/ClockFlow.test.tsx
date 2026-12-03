import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ClockFlow, FinalPhotoPreview } from "@/components/attendance/ClockFlow";
import { photoFromBlob } from "@/lib/attendancePhoto";
import type { WorkforceSnapshot } from "@/lib/workforceAttendance";

// ATT-006-UX2: the shared clock form. Node has no DOM, so this checks the rendered first step and
// the confirm preview; the camera/GPS/compression run in the browser check (see PR evidence).

const snapshot = {
  employee: { id: "uji-1", fullName: "Pegawai Uji", employeeNumber: "000000" },
  workDate: "2099-01-05",
  mobileEnabled: true,
  mobileReadiness: { captureReady: true, captureReason: "ready", scheduleState: "scheduled", scheduleReason: null, hasWorkLocation: true, workLocationId: "loc" },
  schedule: { state: "scheduled", scheduleTemplateId: "t", rosterId: null, scheduledStartAt: null, scheduledEndAt: null, workLocation: null },
  result: null,
  clarifications: [],
  overtimeRequests: [],
} as unknown as WorkforceSnapshot;

describe("ClockFlow first step", () => {
  const html = renderToStaticMarkup(<ClockFlow snapshot={snapshot} action="check_in" onFinish={() => undefined} finishLabel="Selesai" />);

  it("shows only the camera step, with its own primary action", () => {
    expect(html).toContain("Ambil foto untuk clock in");
    expect(html).toContain("<video");
    expect(html).not.toContain("Atur posisi foto");
    expect(html).not.toContain("Periksa lalu kirim");
    expect(html).not.toContain("Kirim clock in");
  });

  it("is camera-only: no file or gallery picker anywhere", () => {
    expect(html).not.toContain('type="file"');
    expect(html).not.toContain("capture=");
    expect(html).not.toMatch(/galeri/i);
  });

  it("frames the live camera as a square, unmirrored", () => {
    expect(html).toContain("aspect-square");
    expect(html).toContain("object-cover");
    expect(html).not.toContain("scale-x-[-1]");
    expect(html).not.toContain("-scale-x");
  });

  it("marks the step with the numbered step indicator", () => {
    expect(html).toContain('aria-current="step"');
    expect(html).toContain("Ambil foto");
  });
});

describe("FinalPhotoPreview renders the uploaded blob", () => {
  it("uses the object URL of the same blob whose bytes are uploaded, at its real size", async () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
    const blob = new Blob([bytes], { type: "image/jpeg" });
    const photo = await photoFromBlob(blob, { side: 720, quality: 0.85 }, () => "blob:uji-final");
    const html = renderToStaticMarkup(<FinalPhotoPreview photo={photo} />);
    expect(html).toContain('src="blob:uji-final"');
    expect(html).toContain('width="720"');
    expect(html).toContain("720×720 px");
    expect(atob(photo.base64)).toBe(String.fromCharCode(...bytes));
  });
});
