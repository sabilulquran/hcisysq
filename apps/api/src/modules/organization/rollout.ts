import type {
  OrganizationRolloutDecision,
  ResolvedAuthority,
  ResolvedLineAuthorities,
  RolloutAuthorityInput,
  RolloutAuthorityResult,
} from "./domain.js";
import { OrganizationResolutionError } from "./domain.js";
import { effectiveDateOrToday } from "./jakarta-date.js";
import type { OrganizationAuthorityResolver } from "./resolver.js";
import type { OrganizationWorkflowKey } from "./workflow-keys.js";

export interface OrganizationRolloutReader {
  /**
   * ORG-004 (DRAFT D-R2): mengembalikan baris yang dipakai, bukan hanya modenya, supaya
   * diagnostik dapat menyebut baris mana yang berlaku untuk pemohon ini.
   */
  resolveRolloutSetting(
    workflowKey: OrganizationWorkflowKey,
    employeeId: string,
    effectiveDate: string,
  ): Promise<OrganizationRolloutDecision>;
}

export class OrganizationRolloutService {
  constructor(
    private readonly repository: OrganizationRolloutReader,
    private readonly resolver: OrganizationAuthorityResolver,
  ) {}

  async resolveAuthorities(input: RolloutAuthorityInput): Promise<RolloutAuthorityResult> {
    const effectiveDate = effectiveDateOrToday(input.effectiveDate);
    const { mode, ...rolloutScope } = await this.repository.resolveRolloutSetting(
      input.workflowKey,
      input.requesterEmployeeId,
      effectiveDate,
    );
    const legacy = this.legacyAuthorities(input);
    // ORG-004 (D-R6): pada kolom lama, "penyetuju unit adalah pemohon" terbaca langsung dari
    // kolomnya. `legacyAuthorities` membuang rungnya, jadi keterangan ini harus diambil sebelum itu.
    const legacyUnitApproverIsRequester = Boolean(input.legacy.unitApproverEmployeeId)
      && input.legacy.unitApproverEmployeeId === input.requesterEmployeeId;
    if (mode === "LEGACY") {
      return {
        mode,
        authoritativeSource: "LEGACY",
        authorities: legacy,
        rolloutScope,
        unitApproverIsRequester: legacyUnitApproverIsRequester,
      };
    }

    if (mode === "STRUCTURE") {
      const structure = await this.resolveStructure(input, effectiveDate);
      return {
        mode,
        authoritativeSource: "STRUCTURE",
        authorities: structure.authorities,
        structure,
        rolloutScope,
        unitApproverIsRequester: structure.unitApproverIsRequester === true,
      };
    }

    try {
      const structure = await this.resolveStructure(input, effectiveDate);
      const mismatchReasons = compareAuthorities(legacy, structure.authorities);
      return {
        mode,
        authoritativeSource: "LEGACY",
        authorities: legacy,
        structure,
        shadow: {
          matches: mismatchReasons.length === 0,
          mismatchReasons,
          structural: structure,
        },
        rolloutScope,
        // SHADOW memutuskan dari kolom lama, jadi keterangannya pun dari sana.
        unitApproverIsRequester: legacyUnitApproverIsRequester,
      };
    } catch (error) {
      const diagnostic = error instanceof OrganizationResolutionError
        ? { code: error.code, message: error.message }
        : { code: "STRUCTURE_RESOLUTION_FAILED", message: "Structural authority resolution failed." };
      return {
        mode,
        authoritativeSource: "LEGACY",
        authorities: legacy,
        shadow: {
          matches: false,
          mismatchReasons: [diagnostic.code],
          error: diagnostic,
        },
        rolloutScope,
        unitApproverIsRequester: legacyUnitApproverIsRequester,
      };
    }
  }

  private async resolveStructure(
    input: RolloutAuthorityInput,
    effectiveDate: string,
  ): Promise<ResolvedLineAuthorities> {
    return this.resolver.resolveLineAuthorities(
      { ...input, effectiveDate },
      input.authorityRequirement ?? "LINE_AND_UNIT",
      input.approvalSeats ?? [],
    );
  }

  private legacyAuthorities(input: RolloutAuthorityInput): ResolvedAuthority[] {
    const result: ResolvedAuthority[] = [];
    const add = (employeeId: string | null, source: "DIRECT_MANAGER" | "UNIT_APPROVER") => {
      if (!employeeId || employeeId === input.requesterEmployeeId) return;
      const existing = result.find((item) => item.employeeId === employeeId);
      if (existing) {
        const sources = existing.sources ?? [existing.source];
        if (!sources.includes(source)) existing.sources = [...sources, source];
        return;
      }
      result.push({
        employeeId,
        source,
        sources: [source],
        path: ["legacy"],
        incumbentKind: "OVERRIDE",
        positionKey: null,
      });
    };
    // LOAN-002: `UNIT_AND_APPROVAL_SEATS` takes this branch too, on purpose. LEGACY knows nothing
    // about seats — it has only the two columns — so a workflow on the new chain keeps resolving
    // exactly as it did before while its rollout mode is LEGACY.
    if (input.authorityRequirement !== "UNIT_ONLY") {
      add(input.legacy.directManagerEmployeeId, "DIRECT_MANAGER");
    }
    if (input.authorityRequirement !== "LINE_ONLY") {
      add(input.legacy.unitApproverEmployeeId, "UNIT_APPROVER");
    }
    return result;
  }
}

function compareAuthorities(
  legacy: ResolvedAuthority[],
  structural: ResolvedAuthority[],
): string[] {
  const reasons: string[] = [];
  const legacyIds = legacy.map((item) => item.employeeId);
  // ORG-016 (DRAFT A-5): the academic rung has no legacy column to agree with — it exists only on
  // the chart. SHADOW compares the administrative line, so a teacher whose chart adds the academic
  // supervisor still reads as matching; the rung is visible in `structural`.
  const structuralIds = structural
    .filter((item) => (item.sources ?? [item.source]).some((source) => source !== "ACADEMIC_SUPERVISOR"))
    .map((item) => item.employeeId);
  if (legacyIds.length !== structuralIds.length) reasons.push("APPROVER_COUNT_MISMATCH");
  const length = Math.max(legacyIds.length, structuralIds.length);
  for (let index = 0; index < length; index += 1) {
    if (legacyIds[index] !== structuralIds[index]) {
      reasons.push(`APPROVER_${index + 1}_MISMATCH`);
    }
  }
  return reasons;
}
