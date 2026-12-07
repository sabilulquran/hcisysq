// EMP-013 client: the employee's own profile (docs/domain/employee-profile.md). The API takes the
// employee from the session and decides what is sent; this module only shapes the response.

import { EmploymentApiError, type EmploymentCategory, type EmploymentState } from "@/lib/employment";
import type { DocumentTypeCode } from "@/lib/employeeDocuments";

export interface ProfileAddress {
  kind: "DOMISILI" | "KTP";
  addressLine: string;
  village: string | null;
  district: string | null;
  city: string;
  province: string | null;
  postalCode: string | null;
  validFrom: string;
}

export interface MyProfile {
  date: string;
  main: {
    employeeNumber: string;
    fullName: string;
    status: string;
    employmentStatus: string | null;
    employmentType: string | null;
    unitName: string | null;
    positionName: string | null;
    functionalPosition: string | null;
    structuralPosition: string | null;
    startedOn: string | null;
    education: string | null;
    managerName: string | null;
    managementScope: "MANAGED" | "OUTSIDE_HCIS";
  };
  sensitive: {
    identityNumbers: { documentType: DocumentTypeCode; label: string; numberMasked: string | null; onFile: boolean }[];
    ktpAddress: ProfileAddress | null;
    family: { relation: string; fullName: string; birthDate: string | null; gender: "L" | "P" | null; isDependent: boolean }[];
    familyTruncated: boolean;
  };
  contact: {
    email: string | null;
    phone: string | null;
    domicileAddress: ProfileAddress | null;
    emergencyContacts: { fullName: string; relation: string; phone: string | null; priority: number | null }[];
    emergencyContactsTruncated: boolean;
  };
  education: {
    rows: {
      level: string; institutionName: string; major: string | null; startedYear: number | null; completedYear: number | null;
      completionStatus: string; degreeTitle: string | null; verificationStatus: "DILAPORKAN" | "DIVERIFIKASI";
    }[];
    truncated: boolean;
  };
  skills: {
    rows: {
      kind: "KEAHLIAN" | "SERTIFIKAT"; name: string; category: string; proficiency: string | null; issuer: string | null;
      issuedOn: string | null; expiresOn: string | null; verificationStatus: "DILAPORKAN" | "DIVERIFIKASI";
    }[];
    truncated: boolean;
  };
  canPropose: boolean;
}

/** D-17 (EMP-005 Package 1 §13.7): the employee's own employment, without HC's notes. */
export interface MyEmployment {
  date: string;
  state: EmploymentState;
  current: {
    category: EmploymentCategory | null;
    termFrom: string | null;
    termTo: string | null;
    startedOn: string | null;
    endedOn: string | null;
    jobTitleLabel: string | null;
    unitName: string | null;
    since: string | null;
  } | null;
  timeline: {
    actionType: string;
    effectiveOn: string | null;
    state: "RECORDED" | "REVERSED";
    jobTitleLabel: string | null;
    documents: { kind: "PERJANJIAN_KERJA" | "SURAT_KEPUTUSAN"; number: string }[];
  }[];
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { credentials: "include", headers: { Accept: "application/json" } });
  if (response.ok) return (await response.json()) as T;
  const body = (await response.json().catch(() => null)) as { code?: string; message?: string } | null;
  throw new EmploymentApiError(response.status, body?.code ?? "REQUEST_FAILED", body?.message ?? "Profil tidak dapat dimuat.");
}

export const getMyProfile = () => getJson<MyProfile>("/api/employees/me/profile");
export const getMyEmployment = () => getJson<MyEmployment>("/api/employees/me/employment");

export const RELATION_LABEL: Record<string, string> = {
  PASANGAN: "Pasangan",
  ANAK: "Anak",
  ORANG_TUA: "Orang tua",
  SAUDARA: "Saudara",
  LAINNYA: "Lainnya",
};


export function addressText(address: ProfileAddress | null): string | null {
  if (!address) return null;
  return [address.addressLine, address.village, address.district, address.city, address.province, address.postalCode]
    .filter(Boolean)
    .join(", ");
}
