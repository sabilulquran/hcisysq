import { describe, expect, it } from "vitest";

import {
  deviceCommandWireBody,
  userInfoNameUpdateWireCommand,
} from "../src/modules/attendance/adms/protocol.js";

describe("ATT-005 Wave 2 safe USERINFO update protocol", () => {
  it("preserves leading zero PIN and emits only Name field", () => {
    const command = userInfoNameUpdateWireCommand("0042", "Muhammad Contoh Pegawai");
    expect(command).toBe("DATA UPDATE USERINFO PIN=0042\tName=Muhammad Contoh Pegawai");
    expect(deviceCommandWireBody("17", command)).toBe(
      "C:17:DATA UPDATE USERINFO PIN=0042\tName=Muhammad Contoh Pegawai\n",
    );
  });

  it("rejects control-character field injection", () => {
    expect(() => userInfoNameUpdateWireCommand("0042", "Contoh\tPri=14")).toThrow(
      "Invalid ADMS USERINFO name",
    );
    expect(() => userInfoNameUpdateWireCommand("0042", "Contoh\nDATA DELETE USERINFO PIN=1")).toThrow(
      "Invalid ADMS USERINFO name",
    );
  });

  it("rejects arbitrary PIN injection", () => {
    expect(() => userInfoNameUpdateWireCommand("0042\tName=Injected", "Contoh")).toThrow(
      "Invalid ADMS USERINFO PIN",
    );
  });
});
