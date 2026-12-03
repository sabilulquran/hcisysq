import { DeviceAdminProvider } from "@/components/attendance/device-admin/DeviceAdminContext";
import { DeviceDetailShell, type DeviceAdminSection } from "@/components/attendance/device-admin/DeviceDetailShell";
import { LongRangeRecoveryPanel } from "@/components/attendance/device-admin/LongRangeRecoveryPanel";
import { MappingReviewPanel } from "@/components/attendance/device-admin/MappingReviewPanel";
import { PanelTeknis } from "@/components/attendance/device-admin/PanelTeknis";
import { AdminAdmsDeviceBiometricsPage } from "@/pages/AdminAdmsDeviceBiometricsPage";
import { AdminAdmsDeviceDataPage } from "@/pages/AdminAdmsDeviceDataPage";
import { AdminAdmsDeviceDiagnosticsPage } from "@/pages/AdminAdmsDeviceDiagnosticsPage";
import { AdminAdmsDeviceOperationsPage } from "@/pages/AdminAdmsDeviceOperationsPage";
import { AdminAdmsDeviceMaintenancePage } from "@/pages/AdminAdmsDeviceMaintenancePage";
import { AdminAdmsDeviceOverviewPage } from "@/pages/AdminAdmsDeviceOverviewPage";
import { AdminAdmsDevicePhysicalDeliveryPanel } from "@/pages/AdminAdmsDevicePhysicalDeliveryPanel";
import { AdminAdmsDevicePhysicalParityPage } from "@/pages/AdminAdmsDevicePhysicalParityPage";
import { AdminAdmsDeviceSettingsPage } from "@/pages/AdminAdmsDeviceSettingsPage";
import { AdminAdmsDeviceTransactionsPage } from "@/pages/AdminAdmsDeviceTransactionsPage";
import { AdminAdmsDeviceUsersPage } from "@/pages/AdminAdmsDeviceUsersPage";

function sectionContent(section: DeviceAdminSection) {
  if (section === "overview") return <AdminAdmsDeviceOverviewPage />;
  if (section === "users") {
    // Daftar pengguna adalah pekerjaan utama bagian ini, jadi ia lebih dulu; antrean
    // review mapping menyusul sebagai panel yang dapat dibuka. Urutannya diubah di DOM,
    // bukan lewat CSS, supaya urutan fokus keyboard tetap sama dengan urutan yang terlihat.
    return (
      <>
        <div id="device-user-list">
          <AdminAdmsDeviceUsersPage />
        </div>
        <MappingReviewPanel />
      </>
    );
  }
  if (section === "biometrics") return <AdminAdmsDeviceBiometricsPage />;
  if (section === "data") return <AdminAdmsDeviceDataPage />;
  if (section === "transactions") {
    return (
      <>
        <AdminAdmsDeviceTransactionsPage />
        <LongRangeRecoveryPanel />
      </>
    );
  }
  if (section === "commands") return <AdminAdmsDeviceMaintenancePage />;
  if (section === "settings") return <AdminAdmsDeviceSettingsPage />;
  if (section === "maintenance" || section === "operations") return <AdminAdmsDeviceMaintenancePage />;
  if (section === "diagnostics") {
    // Kondisi mesin dan temuan penting dibiarkan terbuka; tiga permukaan teknisi yang
    // panjang dikelompokkan di balik panel berlabel supaya layar tidak menjadi satu
    // tumpukan. Isi, aksi, dan izin di dalam tiap panel tidak berubah.
    return (
      <div className="space-y-4">
        <AdminAdmsDeviceDiagnosticsPage />
        {/* Judul pembungkus sengaja berbeda dari heading layanan di dalamnya
            ("Operasional WDMS"), supaya keduanya tidak terbaca sebagai judul kembar. */}
        <PanelTeknis
          judul="Operasi dan kesiapan mesin"
          ringkas="Kode kegiatan, pesan perangkat, transfer data, impor luring, dan kesiapan tindakan per kemampuan mesin."
        >
          <AdminAdmsDeviceOperationsPage />
        </PanelTeknis>
        <PanelTeknis
          judul="Bukti kesesuaian perangkat fisik"
          ringkas="Bukti handshake dan transfer, kemampuan per perintah, gerbang biometrik, firmware, serta riwayat operasi fisik."
        >
          <AdminAdmsDevicePhysicalParityPage />
        </PanelTeknis>
        <PanelTeknis
          judul="Pengiriman fisik ke perangkat"
          ringkas="Kendali pengiriman berkas ke mesin beserta syarat dan statusnya."
        >
          <AdminAdmsDevicePhysicalDeliveryPanel />
        </PanelTeknis>
      </div>
    );
  }
  return null;
}

export function AdminAdmsDevicePage({ deviceId, section }: { deviceId: string; section: DeviceAdminSection }) {
  return (
    <DeviceAdminProvider deviceId={deviceId}>
      <DeviceDetailShell section={section}>
        {sectionContent(section)}
      </DeviceDetailShell>
    </DeviceAdminProvider>
  );
}
