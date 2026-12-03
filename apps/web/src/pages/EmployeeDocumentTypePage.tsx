// EMP-011 D-18: one document type's own archive and upload flow, a deep route under Profil Saya
// (/app/profile/dokumen/{jenis}). An unknown type is a missing page.

import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { useParams } from "@tanstack/react-router";

import { MyDocumentTypeArchive } from "@/components/employee-documents/MyDocumentsSection";
import { AppShell } from "@/layouts/AppShell";
import { typeFromSlug } from "@/lib/employeeDocuments";
import { employeeShellUser } from "@/lib/employeeIdentity";
import { getEmployeeLeaveSummary, type EmployeeLeaveSummary } from "@/lib/employeeLeave";

export function EmployeeDocumentTypePage() {
  const { jenis } = useParams({ from: "/app/profile/dokumen/$jenis" });
  const documentType = typeFromSlug(jenis);
  const [employee, setEmployee] = useState<EmployeeLeaveSummary["employee"] | null>(null);

  useEffect(() => {
    let mounted = true;
    void getEmployeeLeaveSummary()
      .then((summary) => { if (mounted) setEmployee(summary.employee); })
      .catch(() => undefined);
    return () => { mounted = false; };
  }, []);

  return (
    <AppShell user={employeeShellUser(employee)} activeItem="Profil Saya">
      <div className="grid gap-4">
        <a href="/app/profile" className="inline-flex min-h-11 w-fit items-center gap-1 text-sm font-semibold text-brand-primary">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Profil Saya
        </a>
        {documentType ? (
          <MyDocumentTypeArchive documentType={documentType} />
        ) : (
          <p className="rounded-2xl border border-border/70 bg-surface p-4 text-sm text-muted-foreground">Jenis dokumen tidak dikenal.</p>
        )}
      </div>
    </AppShell>
  );
}
