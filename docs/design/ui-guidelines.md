# UI and Design Guidelines

**Status:** ACTIVE FOUNDATION

## Canonical ownership

Reviewed product UI now lives in `apps/web` in this repository. The earlier `imadjinasi/hcis-ysq-foundation` repository is design/reference history only.

GitHub `sabilulquran/hcisysq` is the source of truth for product UI, domain rules, API contracts, and engineering work.

## Current MVP screens

1. Login/recovery foundation.
2. Employee app shell and dashboard.
3. Leave request form and preview.
4. Approval task detail/timeline.
5. Payslip read-only list/detail from imported data.
6. Foundation Board read-only statistics/report panel.
7. Super Admin access/audit minimum panel.
8. Empty, loading, error, forbidden, offline/slow, and mobile states.

## Brand

Follow `docs/design/brand-guideline.md`.

Employee self-service hierarchy, service discovery, and planned-feature presentation follow `docs/design/employee-self-service-experience.md` (UX-001).

## Design tokens

Define and reuse:

- typography scale;
- spacing scale;
- radius;
- elevation;
- semantic colors;
- focus ring;
- breakpoints;
- motion duration;
- density for table/form layouts.

Do not hardcode status meaning per page. Status needs label/icon/text and may use semantic color as secondary reinforcement.

## Interaction principles

- One obvious primary action per task.
- Destructive action requires confirmation appropriate to risk.
- Validation error stays close to the field.
- Tables support practical filter/sort/pagination. Lists of growing data are paginated server-side and record pickers above 50 options use typeahead search, per `docs/development/list-pagination-standard.md` (ENG-LIST-001).
- Approval view shows requester, request summary, policy context, history, and decision consequence.
- Do not reveal restricted data that is unnecessary for a decision.
- Payslip employee views are read-only.

## Umpan balik tindakan (UI-TOAST-001)

Keputusan 20 Desember 2026, setelah pemakaian nyata: pemberitahuan hasil sebuah tindakan **tidak
boleh ditaruh sebagai spanduk di puncak halaman**. Pada daftar yang panjang, pemakai yang menekan
tombol di baris bawah tidak melihat apa pun terjadi, menyimpulkan tombolnya rusak, lalu
menekannya lagi. Pada AUTH-003-WA tiap tekanan menggugurkan tautan aktivasi sebelumnya, jadi
akibatnya bukan sekadar rasa bingung.

Satu pola untuk seluruh HCIS: `apps/web/src/components/Toast.tsx`, dengan keputusannya di
`apps/web/src/components/umpanBalik.ts`.

- **Melayang, bukan mengalir.** Posisinya `fixed` di sudut layar (di atas bilah navigasi bawah
  pada ponsel), jadi terlihat sejauh apa pun halaman sudah digulir.
- **Terbaca pembaca layar.** `role="status"` untuk kabar berhasil, `role="alert"` untuk galat.
- **Tidak berkelebat.** Kabar berhasil bertahan sekurangnya 6 detik dan lebih lama untuk pesan
  yang panjang; **galat tidak pernah hilang sendiri** dan hanya tertutup oleh pemakai.
- **Tekanan kedua terlihat.** Tiap penampilan memakai nomor baru, walau teksnya sama persis, agar
  simpulnya diganti, hitungan mundurnya diulang, dan pembaca layar mengumumkannya lagi.
- Jangan menambah pola kedua. Panel yang punya pemberitahuan sendiri di dalam dialog atau di
  samping field tetap seperti adanya; yang diganti adalah spanduk hasil tindakan di puncak halaman.

Kotak hasil yang muncul jauh dari tombolnya kena aturan yang sama: gulirkan ke dalam pandangan dan
beri fokus. Pakai `useSorotHasil` di `apps/web/src/components/sorotHasil.ts`, beri simpulnya
`tabIndex={-1}`, dan beri tanda yang berubah pada tiap kejadian — termasuk ketika tombol yang sama
ditekan dua kali dengan hasil yang sama. Toast dan sorotan sama-sama menghormati
`prefers-reduced-motion`.

Cara memindahkan sebuah halaman: ganti sepasang `useState` untuk `notice` dan `error` dengan
`useKabar()` (`apps/web/src/components/useKabar.ts`), lalu ganti kedua spanduknya dengan
`<Toast toast={toast} onTutup={hapusKabar} />`. Nama `setNotice` dan `setError` sengaja
dipertahankan, jadi tidak satu pun penangan tindakan ikut berubah. Ketiga setter-nya tetap pada
identitas yang sama seumur hidup komponen, seperti setter `useState` yang digantikan.

Sapuan 20 Desember 2026 memindahkan 18 halaman admin. Daftar halaman yang sudah pindah dan yang
sengaja ditinggalkan, lengkap dengan alasannya, dijaga oleh
`apps/web/src/pages/kabar-admin.test.ts`: halaman admin baru yang memakai spanduk puncak halaman
membuat uji itu merah. Halaman yang masih memakai spanduk diperbaiki saat disentuh, dan barisnya
dihapus dari daftar itu dalam perubahan yang sama. Spanduk pada layar pegawai belum disentuh.

## Screen language (UI-LANG-001)

Everything an employee, HC, or board member reads on a main screen is everyday Indonesian: screen text, notifications, and the `message` of an API error, because the web shows that message as it is. No programming terms, no English enum, no slogan. Say what happened and what the reader can do next.

| Do not show | Write |
|---|---|
| approval, approver, approver unit | persetujuan, penyetuju, penyetuju unit |
| account, role, assignment, scope | akun, peran, penugasan peran, cakupan |
| canonical, materialized, dikalkulasi (status) | hasil, belum dihitung |
| snapshot, disnapshot | "ditetapkan saat diajukan", "data bulanan" |
| payslip, draft, publish, batch, commit | slip gaji, draf, terbitkan, berkas/impor, simpan |
| preview, dry-run, import, export | periksa, impor, ekspor |
| mapping, termap | hubungan PIN, terhubung |
| roster, evidence, blocker | jadwal, bukti, masalah |
| server, backend, rollout, MVP, roadmap | HCIS, (leave out) |

Rules:

- Only the words change. `code`, field names, enum values, routes, and permissions stay English and stay stable; tests and clients match on `code`, never on `message`.
- An error code may stay in brackets when HC needs it to help, for example `(Kode 500 / 42703)`.
- Technical detail is allowed in a panel or page named as technical and closed to ordinary readers: the ADMS diagnostics, physical-check, and device-operation pages, whose typed confirmations (`SYNC TIME …`) must match the API.
- The banner title "Mode persetujuan: Legacy — …" in Struktur Organisasi stays as decided in the Kepala HCM review (ORG-008 §4.1).
- The attendance and organization glossaries (ATT-011 §3, ORG-008 §3) still apply to their own screens.

## Lines

`apps/web/src/styles.css` gives every element `border-color: var(--border)` in the base layer. Tailwind v4 otherwise draws a border in the text colour, which made table and card lines black. Use `border`, `border-b`, or `divide-y` alone for an ordinary line, and add a colour class only when the line means something (danger, selected).

## Accessibility

- Target minimum WCAG 2.1 AA.
- Keyboard navigation and visible focus.
- Semantic HTML and form labels.
- Status not conveyed by color alone.
- Dialog focus management.
- Adequate touch targets on mobile.
- Respect reduced motion.

## Responsive strategy

- Mobile-first for employee self-service and quick approval.
- Desktop-efficient for administration, import, reconciliation, and reporting.
- Do not squeeze desktop tables onto mobile; use detail/card patterns when more appropriate.

## Mock data

All prototypes and fixtures use synthetic data. Production employee/payroll data must never be placed in prompts, screenshots, fixtures, or public repository history.
