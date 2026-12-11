import { describe, expect, it } from "vitest";

import {
  employeeLabel,
  formatRupiah,
  payrollInputLabel,
  payrollInputValue,
  thrAverageWageNote,
  type PayrollThrAverageWage,
  payrollActionLabel,
  payrollOperationLabel,
  payrollStateLabel,
  payrollTransfersCsvUrl,
} from "@/lib/payroll";

describe("PAY-003 amounts on screen", () => {
  it("groups thousands the way every other YSQ document does", () => {
    expect(formatRupiah("3000000")).toBe("Rp3.000.000");
    expect(formatRupiah("4087766")).toBe("Rp4.087.766");
  });

  it("leaves a small amount ungrouped", () => {
    expect(formatRupiah("0")).toBe("Rp0");
    expect(formatRupiah("750")).toBe("Rp750");
  });

  it("keeps a negative amount negative, which a reopened period can produce", () => {
    expect(formatRupiah("-250000")).toBe("-Rp250.000");
  });

  it("returns the value untouched when it carries no digits", () => {
    expect(formatRupiah("")).toBe("");
    expect(formatRupiah("—")).toBe("—");
  });

  it("shows only the rupiah of a value that arrives with a fraction", () => {
    // Dropping the separator instead would read 3000000.00 as three hundred
    // million, which is the same amount times a hundred.
    expect(formatRupiah("3000000.00")).toBe("Rp3.000.000");
    expect(formatRupiah("1500,50")).toBe("Rp1.500");
  });
});

describe("PAY-003 period vocabulary", () => {
  it("names every lifecycle state in Indonesian", () => {
    expect(payrollStateLabel("COLLECTING")).toBe("Pengumpulan input");
    expect(payrollStateLabel("PAYMENT_CONFIRMED")).toBe("Pembayaran dikonfirmasi");
    expect(payrollStateLabel("REOPEN_REQUESTED")).toBe("Menunggu keputusan buka ulang");
  });

  it("names every action an operator can be offered", () => {
    expect(payrollActionLabel("calculate")).toBe("Hitung periode");
    expect(payrollActionLabel("approve_reopen")).toBe("Setujui buka ulang");
  });

  it("names the work that is not a lifecycle transition", () => {
    expect(payrollOperationLabel("resolve_attendance")).toBe("Ambil lembur & kehadiran");
    expect(payrollOperationLabel("draft_payslips")).toBe("Siapkan slip");
    expect(payrollOperationLabel("publish_payslips")).toBe("Terbitkan slip");
  });

  it("downloads the CSV the server builds, not one assembled in the browser", () => {
    expect(payrollTransfersCsvUrl("abc-123")).toBe("/api/payroll/periods/abc-123/transfers?format=csv");
  });

  it("escapes a period id rather than pasting it into the path", () => {
    expect(payrollTransfersCsvUrl("a/b c")).toBe("/api/payroll/periods/a%2Fb%20c/transfers?format=csv");
  });
});

describe("PAY-003 who a row belongs to", () => {
  const identities = new Map([
    ["emp-1", { employmentId: "emp-1", employeeNumber: "YSQ-0042", fullName: "Siti Aminah" }],
    ["emp-2", { employmentId: "emp-2", employeeNumber: "", fullName: "Budi Santoso" }],
  ]);

  it("names the employee and the number a reviewer checks against", () => {
    expect(employeeLabel("emp-1", identities)).toBe("Siti Aminah · YSQ-0042");
  });

  it("names someone whose employee number has not been filled in", () => {
    expect(employeeLabel("emp-2", identities)).toBe("Budi Santoso");
  });

  it("falls back to the identifier rather than an empty cell", () => {
    // An employment with no employee record is a data problem the reviewer has
    // to see, so the row stays on screen with something to search for.
    expect(employeeLabel("0f8a1c7d-2b64-4a9e-9d1f-77a0c2b3e456", identities)).toBe("0f8a1c7d");
  });
});

describe("PAY-003 period input vocabulary", () => {
  it("names the inputs an operator types", () => {
    expect(payrollInputLabel("ADJUSTMENT")).toBe("Penyesuaian");
    expect(payrollInputLabel("PRORATION_FACTOR")).toBe("Faktor prorata");
    // PAY-003 section 5.6: the rupiah path says rupiah, and the count has a key of its own.
    expect(payrollInputLabel("PJ_MEDIA")).toBe("Insentif Pj. Media (rupiah)");
    expect(payrollInputLabel("PJ_MEDIA_CONTENT_COUNT")).toBe("Jumlah konten Pj. Media");
  });

  it("names the ones the attendance resolver writes, which are read-only here", () => {
    expect(payrollInputLabel("OVERTIME_HOURS")).toBe("Jam lembur");
    expect(payrollInputLabel("CONTRACT_ATTENDANCE_DAYS")).toBe("Hari hadir PKWT");
  });
});

describe("PAY-003 how an input value reads", () => {
  it("shows rupiah where the value is rupiah", () => {
    expect(payrollInputValue("ADJUSTMENT", "250000.0000")).toBe("Rp250.000");
    expect(payrollInputValue("ARREARS", "1500000")).toBe("Rp1.500.000");
    // The label used to call PJ_MEDIA a count while the engine paid it as rupiah; both now agree.
    expect(payrollInputValue("PJ_MEDIA", "120000")).toBe("Rp120.000");
  });

  it("leaves a factor or an hour count as a number", () => {
    // A proration factor is not money, and 0.5 must not read as fifty rupiah.
    expect(payrollInputValue("PRORATION_FACTOR", "0.5000")).toBe("0.5");
    expect(payrollInputValue("CONTRACT_TEACHING_HOURS", "18.0000")).toBe("18");
    expect(payrollInputValue("PJ_MEDIA_CONTENT_COUNT", "3")).toBe("3");
  });
});

// PAY-003-THR T5 (payroll-thr.md section 2.1): the honorarium average wage on the period screen.
describe("THR average wage of an honorarium worker", () => {
  const base: PayrollThrAverageWage = {
    source: "SYSTEM",
    windowStart: "2026-03",
    windowEnd: "2027-02",
    requiredMonths: 12,
    coveredMonths: 12,
    monthsWithPay: 12,
    systemTotal: 11_920_000,
    systemAverage: 993_334,
    partialAverage: 993_334,
    monthlyWage: 993_334,
    hcInput: null,
    periods: [{ id: "00000000-0000-4000-8000-000000000001", month: "2026-03", reopenCount: 0 }],
  };

  it("labels the input and reads its value as rupiah", () => {
    expect(payrollInputLabel("THR_AVERAGE_WAGE")).toBe("Rata-rata upah THR (honorer/lepas)");
    expect(payrollInputValue("THR_AVERAGE_WAGE", "1250000.0000")).toBe("Rp1.250.000");
  });

  it("says the system covered the whole window, and how many of those months paid a wage", () => {
    expect(thrAverageWageNote(base)).toBe(
      "Rata-rata upah Rp993.334 dari sistem. Sistem mencakup 12 dari 12 bulan (2026-03 s.d. 2027-02), berisi upah pada 12 bulan.",
    );
  });

  it("points at the months that paid nothing, which is what makes a complete window read too low", () => {
    expect(thrAverageWageNote({ ...base, monthsWithPay: 4, systemTotal: 4_000_000, systemAverage: 333_334, monthlyWage: 333_334 })).toBe(
      "Rata-rata upah Rp333.334 dari sistem. Sistem mencakup 12 dari 12 bulan (2026-03 s.d. 2027-02), berisi upah pada 4 bulan."
      + " Periksa bulan tanpa upah bila pegawai ini dibayar di luar HCIS.",
    );
  });

  it("shows the partial system figure beside a typed one", () => {
    expect(
      thrAverageWageNote({
        ...base,
        source: "HC_INPUT",
        coveredMonths: 3,
        monthsWithPay: 3,
        systemAverage: null,
        partialAverage: 1_070_000,
        monthlyWage: 1_000_000,
        hcInput: 1_000_000,
      }),
    ).toBe(
      "Rata-rata upah Rp1.000.000 dari input HC. Sistem mencakup 3 dari 12 bulan (2026-03 s.d. 2027-02), berisi upah pada 3 bulan; rata-rata 3 bulan itu Rp1.070.000 (pembanding).",
    );
  });

  it("asks for the input when neither the system nor human capital established a wage", () => {
    expect(
      thrAverageWageNote({
        ...base, source: "NONE", coveredMonths: 0, monthsWithPay: 0,
        systemAverage: null, partialAverage: null, monthlyWage: 0,
      }),
    ).toBe(
      "Sistem mencakup 0 dari 12 bulan (2026-03 s.d. 2027-02), berisi upah pada 0 bulan; belum ada angka sistem. Isi input “Rata-rata upah THR” untuk pegawai ini.",
    );
    // No month before the THR month lies in the service at all: there is no window to name.
    expect(
      thrAverageWageNote({
        ...base, source: "NONE", windowStart: null, windowEnd: null, requiredMonths: 0, coveredMonths: 0,
        monthsWithPay: 0, systemAverage: null, partialAverage: null, monthlyWage: 0,
      }),
    ).toBe(
      "Sistem mencakup 0 dari 0 bulan, berisi upah pada 0 bulan; belum ada angka sistem. Isi input “Rata-rata upah THR” untuk pegawai ini.",
    );
  });
});
