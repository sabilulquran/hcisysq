// Dev-only fixture for the employee attendance screen (/app/attendance).
//
// NOT part of any build: `vite.config.ts` mounts it as dev middleware only when UJI_KEHADIRAN=1
// or the untracked marker `uji/aktif` exists, and when it is mounted the /api proxy to the real
// API is switched off, so this dev server can only ever reach synthetic data.
//
// It exists because the design evidence for this screen needs states a database cannot be asked
// for on demand — an empty history, a failing transactions call, a scan that landed after the
// calculation — at three viewports, and because a signed-in session is not available offline.
//
// Every figure is invented. No production data, no real employee, no network call leaves the host.

const DAY = 86_400_000;

function jakartaDate(offsetDays = 0) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(Date.now() + offsetDays * DAY));
}

/** An ISO instant at a Jakarta wall-clock time on a work date. */
function at(workDate, hours, minutes) {
  const [y, m, d] = workDate.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d, hours, minutes) - 7 * 60 * 60_000).toISOString();
}

function schedule(workDate, state = "scheduled") {
  return {
    state,
    scheduleTemplateId: state === "scheduled" ? "tmpl-uji" : null,
    rosterId: null,
    scheduledStartAt: state === "scheduled" ? at(workDate, 7, 0) : null,
    scheduledEndAt: state === "scheduled" ? at(workDate, 16, 0) : null,
    workLocation: state === "scheduled"
      ? { id: "loc-uji", name: "Kampus Utama", latitude: -7.1, longitude: 112.7, radiusMeters: 120 }
      : null,
  };
}

function result(workDate, over = {}) {
  return {
    id: `res-${workDate}`, workDate, version: 1, status: "present",
    scheduledStartAt: at(workDate, 7, 0), scheduledEndAt: at(workDate, 16, 0),
    firstCheckInAt: at(workDate, 7, 4), lastCheckOutAt: at(workDate, 16, 12),
    workedMinutes: 488, breakMinutes: 60, lateMinutes: 0, earlyLeaveMinutes: 0,
    incompleteSession: false, justified: false, lateJustified: false,
    earlyLeaveJustified: false, outsideGeofenceJustified: false, overtimeMinutes: 0,
    sessions: [
      { sequence: 1, checkInAt: at(workDate, 7, 4), checkOutAt: at(workDate, 12, 0), workedMinutes: 296, complete: true },
      { sequence: 2, checkInAt: at(workDate, 13, 0), checkOutAt: at(workDate, 16, 12), workedMinutes: 192, complete: true },
    ],
    ...over,
  };
}

/** Weekdays carry a schedule; the two most recent are deliberately left uncalculated. */
function historyRange(from, to, mode) {
  // "kosong" is the real empty state of this screen: no day on record at all.
  if (mode === "kosong") return [];
  const items = [];
  const end = new Date(to + "T00:00:00Z");
  for (let cursor = new Date(from + "T00:00:00Z"); cursor <= end; cursor = new Date(cursor.getTime() + DAY)) {
    const workDate = cursor.toISOString().slice(0, 10);
    const weekday = cursor.getUTCDay();
    if (weekday === 0 || weekday === 6) {
      items.push({ workDate, schedule: schedule(workDate, "off"), result: null, pendingScans: null });
      continue;
    }
    const age = Math.round((end - cursor) / DAY);
    if (age <= 1) {
      items.push({ workDate, schedule: schedule(workDate), result: null, pendingScans: { firstScanAt: at(workDate, 7, 2), lastScanAt: at(workDate, 16, 20), scanCount: 2 } });
      continue;
    }
    const late = age % 7 === 3;
    items.push({
      workDate,
      schedule: schedule(workDate),
      result: result(workDate, late ? { status: "late", lateMinutes: 24, firstCheckInAt: at(workDate, 7, 24), workedMinutes: 464 } : {}),
      pendingScans: null,
    });
  }
  return items;
}

function transactionsFor(items, mode) {
  const days = []; const list = [];
  for (const item of items) {
    if (item.schedule.state !== "scheduled" || mode === "kosong") continue;
    const first = item.result?.firstCheckInAt ?? item.pendingScans?.firstScanAt ?? null;
    const last = item.result?.lastCheckOutAt ?? item.pendingScans?.lastScanAt ?? null;
    if (!first) continue;
    // One calculated date carries a scan that landed afterwards, so "Ada scan baru" is real.
    const newSince = item.result !== null && days.filter((d) => d.calculatedAt).length === 1;
    days.push({
      workDate: item.workDate, firstScanAt: first, lastScanAt: last,
      scanCount: newSince ? 3 : 2,
      calculatedAt: item.result ? at(item.workDate, 18, 0) : null,
      newSinceCalculation: newSince,
    });
    list.push({ occurredAt: first, workDate: item.workDate, source: "adms", kind: "check_in", deviceName: "Lobi Utama", reviewState: null, afterCalculation: false });
    if (last) list.push({ occurredAt: last, workDate: item.workDate, source: "adms", kind: "check_out", deviceName: "Lobi Utama", reviewState: null, afterCalculation: false });
    if (newSince) list.push({ occurredAt: at(item.workDate, 19, 5), workDate: item.workDate, source: "mobile", kind: null, deviceName: null, reviewState: "needs_review", afterCalculation: true });
  }
  return { days, list };
}

/**
 * ATT-006-UX2 Beranda/Clock evidence. `?hari=<state>` picks today's attendance:
 *   belum (default) · masuk · keluar · libur · izin · nonaktif
 * `?kirim=gagal-sekali` makes the next clock POST answer 503 once (retry evidence);
 * `?kirim=lambat` delays the next one by 2.5 s (in-flight evidence).
 * A clock POST is answered like the real API and the uploaded photo is kept in memory only, so
 * GET /api/uji/unggahan-terakhir can prove the previewed blob is the uploaded one. Synthetic.
 */
function todayState(state, today) {
  const sched = state === "libur" ? schedule(today, "off") : schedule(today);
  if (state === "masuk") {
    return { schedule: sched, result: result(today, { status: "pending", lastCheckOutAt: null, incompleteSession: true, workedMinutes: 0,
      sessions: [{ sequence: 1, checkInAt: at(today, 7, 4), checkOutAt: null, workedMinutes: null, complete: false, sourceSummary: "mobile" }] }) };
  }
  if (state === "keluar") return { schedule: sched, result: result(today) };
  if (state === "izin") return { schedule: sched, result: result(today, { status: "leave", firstCheckInAt: null, lastCheckOutAt: null, sessions: [], workedMinutes: 0 }) };
  return { schedule: sched, result: null };
}

function jpegSize(bytes) {
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      return { height: (bytes[offset + 5] << 8) | bytes[offset + 6], width: (bytes[offset + 7] << 8) | bytes[offset + 8] };
    }
    offset += 2 + length;
  }
  return null;
}

/**
 * `?uji=<mode>` on the page picks the state; the mode is remembered per browser session so the
 * app's own fetches (which carry no query of their own) stay in it.
 *   terisi (default) · kosong · error · lambat
 */
export function attendanceFixture() {
  let mode = "terisi";
  let hari = "belum";
  let kirim = "normal";
  let lastUpload = null;
  const seenKeys = new Set();
  const postedKeys = [];
  return {
    name: "uji-kehadiran",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = new URL(req.url, "http://127.0.0.1");
        const asked = url.searchParams.get("uji");
        if (asked) mode = asked;
        if (url.searchParams.get("hari")) hari = url.searchParams.get("hari");
        if (url.searchParams.get("kirim")) kirim = url.searchParams.get("kirim");
        if (!url.pathname.startsWith("/api/")) return next();

        const send = (status, body) => {
          res.statusCode = status;
          res.setHeader("Content-Type", "application/json");
          res.setHeader("Cache-Control", "no-store");
          res.end(JSON.stringify(body));
        };
        const today = jakartaDate();
        const from = jakartaDate(-29);

        if (url.pathname === "/api/auth/me") {
          return send(200, {
            principal: {
              id: "uji-1",
              email: mode === "hc" ? "hc@uji.invalid" : "pegawai@uji.invalid",
              principalType: mode === "hc" ? "ADMIN" : "EMPLOYEE",
            },
            expiresAt: "2099-01-01T00:00:00Z",
            // ORG-017 Paket 3: ?uji=hc memakai satu kunci sempit saja, supaya layar pengisian
            // dapat dilihat tanpa masuk sebagai siapa pun.
            authorization: { organizationPermissions: mode === "hc" ? ["organization_information.manage"] : [] },
          });
        }

        // ORG-017 Paket 3: layar pengisian informasi organisasi, dengan isi karangan.
        if (url.pathname === "/api/admin/organization-information/subjects") {
          const scope = url.searchParams.get("scope") ?? "UNIT";
          const semua = scope === "UNIT"
            ? [
              { key: "u1", name: "Yayasan Sabilul Qur'an", context: null, status: "PUBLISHED", updatedAt: `${today}T03:00:00Z` },
              { key: "u4", name: "SDIT Sabilul Qur'an", context: "Yayasan Sabilul Qur'an", status: "DRAFT", updatedAt: `${today}T03:00:00Z` },
              { key: "u5", name: "SMPIT Sabilul Qur'an", context: "Yayasan Sabilul Qur'an", status: "EMPTY", updatedAt: null },
              { key: "u6", name: "Pondok Tahfizh", context: "Yayasan Sabilul Qur'an", status: "EMPTY", updatedAt: null },
            ]
            : [
              { key: "p5", name: "Kepala Sekolah", context: "SDIT Sabilul Qur'an", status: "PUBLISHED", updatedAt: `${today}T03:00:00Z` },
              { key: "p8", name: "Wakil Kepala Kurikulum", context: "SDIT Sabilul Qur'an", status: "DRAFT", updatedAt: `${today}T03:00:00Z` },
              { key: "p9", name: "Wakil Kepala Kesiswaan", context: "SDIT Sabilul Qur'an", status: "EMPTY", updatedAt: null },
            ];
          const q = (url.searchParams.get("q") ?? "").toLowerCase();
          const items = q ? semua.filter((item) => item.name.toLowerCase().includes(q)) : semua;
          return send(200, {
            scope,
            items,
            pagination: { page: 1, pageSize: 25, total: items.length, pageCount: 1 },
            chartPublished: true,
          });
        }

        if (url.pathname === "/api/admin/organization-information/revisions") {
          return send(200, {
            items: [
              { version: 3, status: "PUBLISHED", changeNote: "Perbaikan kalimat misi", origin: "SCREEN", actorAccountId: "uji-1", createdAt: `${today}T03:00:00Z` },
              { version: 2, status: "DRAFT", changeNote: "Impor berkas 1a2b3c4d", origin: "IMPORT", actorAccountId: "uji-1", createdAt: `${today}T02:00:00Z` },
              { version: 1, status: "DRAFT", changeNote: null, origin: "SCREEN", actorAccountId: "uji-1", createdAt: `${today}T01:00:00Z` },
            ],
            limit: 50,
          });
        }

        if (url.pathname === "/api/admin/organization-information") {
          const scope = url.searchParams.get("scope") ?? "FOUNDATION";
          const isi = scope === "FOUNDATION"
            ? {
              vision: "Menjadi rumah pendidikan Qur'an yang melahirkan generasi berakhlak dan mandiri.",
              mission: ["Menyelenggarakan pendidikan yang memadukan hafalan, pemahaman, dan adab.", "Melayani wali santri dengan terbuka."],
              values: [{ title: "Amanah", description: "Menjaga titipan, baik santri maupun kepercayaan." }],
            }
            : scope === "UNIT"
              ? { vision: "Sekolah dasar yang lulusannya hafal dan paham.", mission: ["Menuntaskan target hafalan tiap jenjang."] }
              : {
                purpose: "Memastikan pembelajaran berjalan runtut dan terukur.",
                responsibilities: ["Menyusun jadwal pembelajaran tiap semester."],
                authorities: ["Menetapkan pembagian jam mengajar."],
                targets: ["Ketuntasan materi minimal 95%."],
              };
          return send(200, {
            scope,
            subjectKey: url.searchParams.get("subjectKey"),
            record: {
              id: "info-uji", scope, subjectKey: url.searchParams.get("subjectKey"),
              status: "PUBLISHED", content: isi, publishedContent: isi, hasUnpublishedChanges: false,
              version: 3, publishedAt: `${today}T03:00:00Z`, updatedAt: `${today}T03:00:00Z`,
            },
          });
        }

        if (url.pathname === "/api/admin/organization-information/imports") {
          return send(200, {
            importId: "1a2b3c4d-0000-4000-8000-000000000000",
            dryRun: url.searchParams.get("dryRun") !== "false",
            applied: url.searchParams.get("dryRun") === "false",
            summary: { rows: 9, filled: 7, skipped: 1, error: 1, subjects: 2, overPublished: 1 },
            rows: [
              { sheet: "UNIT", line: 6, subject: null, outcome: "error", errorCode: "SUBJECT_UNKNOWN", message: 'Unit "Unit Karangan" tidak ada pada bagan organisasi, jadi barisnya tidak dipakai.' },
            ],
            subjects: [
              { sheet: "UNIT", scope: "UNIT", subjectKey: "u4", subject: "SDIT Sabilul Qur'an", action: "DRAFT_OVER_PUBLISHED", note: "Sudah terbit. Impor hanya mengubah draf; yang dibaca pegawai tetap kalimat lama sampai Anda menekan Terbitkan. Draf akan berisi bagian yang ada di berkas saja: visi. Bagian lain yang kini terbit akan hilang begitu draf ini diterbitkan." },
              { sheet: "UNIT", scope: "UNIT", subjectKey: "u5", subject: "SMPIT Sabilul Qur'an", action: "CREATE_DRAFT", note: "Baru \u2014 masuk sebagai draf. Draf akan berisi bagian yang ada di berkas saja: visi." },
            ],
          });
        }

        if (url.pathname === "/api/attendance/me/workforce") {
          const todayRow = todayState(hari, today);
          return send(200, {
            employee: { id: "uji-1", fullName: "Pegawai Uji", employeeNumber: "000000" },
            workDate: today,
            mobileEnabled: hari !== "nonaktif",
            mobileReadiness: { captureReady: hari !== "nonaktif", captureReason: hari === "nonaktif" ? "runtime_disabled" : "ready", scheduleState: todayRow.schedule.state, scheduleReason: null, hasWorkLocation: true, workLocationId: "loc-uji", workLocationSource: "shift" },
            schedule: todayRow.schedule,
            result: todayRow.result,
            clarifications: [],
            overtimeRequests: mode === "kosong" ? [] : [
              { id: "ot-1", workDate: jakartaDate(-2), requestedMinutes: 90, approvedMinutes: null, note: "Menyiapkan laporan bulanan", status: "submitted", decisionNote: null, createdAt: at(jakartaDate(-2), 17, 0), decidedAt: null, initiatedBy: "employee", supervisorName: "Atasan Uji", awaiting: "supervisor" },
              { id: "ot-2", workDate: jakartaDate(-4), requestedMinutes: 60, approvedMinutes: 60, note: null, status: "approved", decisionNote: "Disetujui penuh", createdAt: at(jakartaDate(-4), 17, 0), decidedAt: at(jakartaDate(-3), 9, 0), initiatedBy: "employee", supervisorName: "Atasan Uji", awaiting: null },
              { id: "ot-3", workDate: jakartaDate(-1), requestedMinutes: 120, approvedMinutes: null, note: "Piket akhir pekan", status: "submitted", decisionNote: null, createdAt: at(jakartaDate(-1), 8, 0), decidedAt: null, initiatedBy: "supervisor", supervisorName: "Atasan Uji", awaiting: "employee" },
            ],
            mobileEvidence: [],
          });
        }

        if (url.pathname === "/api/attendance/me/schedule") {
          return send(200, { items: historyRange(url.searchParams.get("from") ?? from, url.searchParams.get("to") ?? today, mode) });
        }

        if (url.pathname === "/api/attendance/me/transactions") {
          if (mode === "error") return send(503, { code: "UJI_ERROR", message: "Layanan transaksi sedang tidak dapat dihubungi." });
          if (mode === "lambat") return; // never answers, so the loading state stays on screen
          const { days, list } = transactionsFor(historyRange(from, today, mode), mode);
          return send(200, { from, to: today, generatedAt: new Date().toISOString(), truncated: false, items: list, days });
        }

        if (url.pathname === "/api/attendance/clarifications/me") {
          if (mode === "kosong") return send(200, { items: [] });
          return send(200, { items: [
            { id: "kl-1", workDate: jakartaDate(-3), kind: "lateness", mode: "justification", reason: "Menunggu jemputan", status: "submitted", proposedCheckInAt: null, proposedCheckOutAt: null, decisionNote: null, createdAt: at(jakartaDate(-3), 17, 30) },
            { id: "kl-2", workDate: jakartaDate(-6), kind: "missing_check_out", mode: "correction", reason: "Lupa scan pulang", status: "approved", proposedCheckInAt: null, proposedCheckOutAt: at(jakartaDate(-6), 16, 10), decisionNote: "Dikoreksi HC", createdAt: at(jakartaDate(-6), 18, 0) },
          ] });
        }

        if (url.pathname === "/api/uji/unggahan-terakhir") return send(200, { ...(lastUpload ?? { none: true }), postedKeys });

        // ORG-017 "Jabatan Saya": bukti rancangan pada lebar ponsel dan laptop. Semua nama
        // karangan. `?uji=tanpa-jabatan` menunjukkan pegawai yang belum memegang jabatan.
        // ORG-017 Paket 2 "Bagan Organisasi": bagan karangan yang cukup lebar untuk menguji
        // geseran kanvas, siku, pencarian, dan "Jalur saya saja" pada lebar ponsel dan laptop.
        if (url.pathname === "/api/employees/me/organization-chart") {
          const unit = (key, name, parentKey, nodeType, memberCount, leaderPositionKey, visualRankOffset = 0) =>
            ({ key, name, parentKey, nodeType, memberCount, leaderPositionKey, visualRankOffset });
          const kursi = (key, unitKey, title, parentPositionKey, holderName, over = {}) =>
            ({ key, unitKey, title, parentPositionKey, holderName, filled: holderName !== null, acting: false, visualRankOffset: 0, ...over });
          return send(200, {
            asOf: today,
            published: true,
            units: [
              unit("u1", "Yayasan Sabilul Qur'an", null, "FOUNDATION", 6, "p1"),
              unit("u2", "Bidang Pendidikan", "u1", "DIRECTORATE", 3, "p3"),
              unit("u3", "Bidang Keuangan dan Umum", "u1", "DIRECTORATE", 4, "p4"),
              unit("u4", "SDIT Sabilul Qur'an", "u2", "UNIT", 25, "p5"),
              unit("u5", "SMPIT Sabilul Qur'an", "u2", "UNIT", 18, "p6"),
              unit("u6", "Tata Usaha SDIT", "u4", "DEPARTMENT", 4, "p7", 1),
            ],
            positions: [
              kursi("p1", "u1", "Ketua Yayasan", null, "Hasan Basri"),
              kursi("p2", "u1", "Sekretaris Yayasan", "p1", null, { filled: true }),
              kursi("p3", "u2", "Direktur Pendidikan", "p1", null),
              kursi("p4", "u3", "Direktur Keuangan dan Umum", "p1", "Rahmat Hakim"),
              kursi("p5", "u4", "Kepala Sekolah SDIT", "p3", "Nurul Hidayah"),
              kursi("p6", "u5", "Kepala Sekolah SMPIT", "p3", "Dewi Lestari", { acting: true }),
              kursi("p7", "u6", "Kepala Tata Usaha", "p5", "Zahra Maulida"),
              kursi("p8", "u4", "Wakil Kepala Kurikulum", "p5", "Pegawai Uji"),
              kursi("p9", "u4", "Wakil Kepala Kesiswaan", "p5", "Siti Aminah"),
            ],
            me: mode === "tanpa-jabatan" ? { unitKey: "u4", positionKey: null } : { unitKey: "u4", positionKey: "p8" },
            truncated: false,
          });
        }

        if (url.pathname === "/api/employees/me/position") {
          const seat = (unitName, positionTitle, name, over = {}) => ({
            unitName, positionTitle, name, acting: false, filled: name !== null, heldByAccount: false, isMe: false, isDirectManager: false, ...over,
          });
          const tanpaJabatan = mode === "tanpa-jabatan";
          return send(200, {
            asOf: today,
            employeeName: "Pegawai Uji",
            published: true,
            position: {
              placed: true,
              unit: { name: "SDIT Sabilul Qur'an", path: ["Yayasan Sabilul Qur'an", "SDIT Sabilul Qur'an"] },
              position: tanpaJabatan ? null : { title: "Wakil Kepala Kurikulum" },
              chain: [
                seat("Yayasan Sabilul Qur'an", "Ketua Yayasan", "Hasan Basri"),
                seat("Yayasan Sabilul Qur'an", "Direktur Pendidikan", null),
                seat("SDIT Sabilul Qur'an", "Kepala Sekolah", "Nurul Hidayah", { isDirectManager: true }),
                tanpaJabatan
                  ? seat("SDIT Sabilul Qur'an", null, "Pegawai Uji", { isMe: true })
                  : seat("SDIT Sabilul Qur'an", "Wakil Kepala Kurikulum", "Pegawai Uji", { isMe: true }),
              ],
              directManager: seat("SDIT Sabilul Qur'an", "Kepala Sekolah", "Nurul Hidayah", { isDirectManager: true }),
              reports: tanpaJabatan ? [] : [
                seat("SDIT Sabilul Qur'an", "Koordinator Tahfizh", "Ahmad Fauzi"),
                seat("SDIT Sabilul Qur'an", "Koordinator Ekstrakurikuler", "Dewi Lestari", { acting: true }),
                seat("SDIT Sabilul Qur'an", null, "Rahmat Hakim"),
              ],
              reportsTotal: tanpaJabatan ? 0 : 53,
              peers: tanpaJabatan
                ? [seat("SDIT Sabilul Qur'an", null, "Siti Aminah"), seat("SDIT Sabilul Qur'an", null, "Zahra Maulida")]
                : [seat("SDIT Sabilul Qur'an", "Wakil Kepala Kesiswaan", "Siti Aminah")],
              peersTotal: tanpaJabatan ? 2 : 1,
            },
            rubric: { indicators: [
              { label: "Hasil kerja", description: "Mutu dan ketuntasan tugas pokok pada periode ini.", weight: 30 },
              { label: "Disiplin dan kehadiran", description: "Ketepatan waktu, kehadiran, dan kepatuhan pada aturan kerja.", weight: 20 },
              { label: "Akhlak dan adab", description: "Adab kepada santri, rekan, dan atasan; amanah dan kejujuran.", weight: 20 },
              { label: "Kerja sama dan komunikasi", description: "Kesediaan membantu, koordinasi, dan cara menyampaikan informasi.", weight: 15 },
              { label: "Inisiatif dan pengembangan diri", description: "Usulan perbaikan, belajar hal baru, dan tanggung jawab di luar tugas pokok.", weight: 15 },
            ] },
            approvalChain: [
              { name: "Nurul Hidayah", sources: ["DIRECT_MANAGER"] },
              { name: "Hasan Basri", sources: ["UNIT_APPROVER"] },
            ],
            // ORG-017 Paket 3: naskah karangan, seolah-olah sudah diterbitkan Human Capital.
            foundation: mode === "tanpa-informasi" ? null : {
              vision: "Menjadi rumah pendidikan Qur'an yang melahirkan generasi berakhlak dan mandiri.",
              mission: [
                "Menyelenggarakan pendidikan yang memadukan hafalan, pemahaman, dan adab.",
                "Membina pendidik yang terus belajar dan diteladani.",
                "Melayani wali santri dengan terbuka dan tepat waktu.",
              ],
              values: [
                { title: "Amanah", description: "Menjaga titipan, baik berupa santri, harta, maupun kepercayaan." },
                { title: "Istiqamah", description: "Konsisten pada kebaikan meski tidak sedang dilihat." },
                { title: "Khidmah", description: "Melayani dengan sepenuh hati, bukan sekadar memenuhi tugas." },
              ],
            },
            unitDirection: mode === "tanpa-informasi" ? null : {
              vision: "Sekolah dasar yang lulusannya hafal dan paham, serta santun kepada siapa pun.",
              mission: [
                "Menuntaskan target hafalan tiap jenjang tanpa mengorbankan pemahaman.",
                "Menjaga kelas tetap hidup dengan pembelajaran yang runtut.",
              ],
            },
            jobDescription: mode === "tanpa-informasi" || tanpaJabatan ? null : {
              purpose: "Memastikan pembelajaran di SDIT berjalan runtut, terukur, dan sesuai kurikulum yayasan.",
              responsibilities: [
                "Menyusun dan menjaga jadwal pembelajaran tiap semester.",
                "Mendampingi guru menyiapkan perangkat ajar.",
                "Memeriksa ketuntasan materi setiap bulan.",
              ],
              authorities: [
                "Menetapkan pembagian jam mengajar di lingkup kurikulum.",
                "Mengusulkan pelatihan untuk guru yang membutuhkan.",
              ],
              targets: [
                "Ketuntasan materi tiap kelas minimal 95% pada akhir semester.",
                "Perangkat ajar lengkap sebelum pekan pertama.",
              ],
            },
          });
        }

        // ORG-012 D-21: bagian Kepanitiaan di Jabatan Saya, dengan isi karangan.
        //   ?uji=bukan-panitia  bagian tidak tampil · ?uji=riwayat-saja  hanya riwayat
        //   ?uji=kepanitiaan-gagal  daftar gagal dimuat
        if (url.pathname.startsWith("/api/me/committees")) {
          const tahun = Number(today.slice(0, 4));
          const panitia = (id, name, category, role, section, startOn, endOn, status, decreeNumber) => ({
            id, name, category, description: null, organizer: "SDIT Sabilul Qur'an", startOn, endOn, status,
            activatedAt: `${startOn}T02:00:00Z`, completedAt: status === "COMPLETED" ? `${endOn}T17:05:00Z` : null,
            cancelledAt: status === "CANCELLED" ? `${startOn}T05:00:00Z` : null,
            cancelReason: status === "CANCELLED" ? "Kegiatan ditiadakan oleh yayasan." : null,
            decreeNumber, role, section, joinedOn: startOn, leftOn: status === "ACTIVE" ? null : endOn,
          });
          const berjalan = mode === "riwayat-saja" ? [] : [
            panitia("00000000-0000-4000-8000-0000000000c1", `Panitia SPMB ${tahun}/${tahun + 1}`, "ADMISSION", "SECRETARY", null, jakartaDate(-20), jakartaDate(150), "ACTIVE", `003/SKP/YSQ/I/${tahun}`),
            panitia("00000000-0000-4000-8000-0000000000c2", `Panitia Wisuda Tahfizh ${tahun}`, "GRADUATION", "SECTION_COORDINATOR", "Seksi Acara", jakartaDate(-5), jakartaDate(60), "ACTIVE", "045/SK-KS/SD/I/LUAR"),
          ];
          const riwayat = [
            panitia("00000000-0000-4000-8000-0000000000c3", `Panitia Ramadhan ${tahun - 1}`, "RAMADAN", "CHAIR", null, `${tahun - 1}-03-01`, `${tahun - 1}-04-05`, "COMPLETED", `002/SKP/YSQ/II/${tahun - 1}`),
            panitia("00000000-0000-4000-8000-0000000000c4", `Panitia Ujian Semester Ganjil ${tahun - 1}`, "EXAM", "MEMBER", null, `${tahun - 1}-11-20`, `${tahun - 1}-12-15`, "COMPLETED", `011/SKP/YSQ/XI/${tahun - 1}`),
            panitia("00000000-0000-4000-8000-0000000000c5", `Panitia Lomba Antarunit ${tahun - 1}`, "EVENT", "TREASURER", null, `${tahun - 1}-08-01`, `${tahun - 1}-08-20`, "CANCELLED", `007/SKP/YSQ/VII/${tahun - 1}`),
          ];
          if (mode === "bukan-panitia") {
            if (url.pathname === "/api/me/committees/overview") {
              return send(200, { year: tahun, currentTotal: 0, historyTotal: 0, participation: { total: 0, asChair: 0, asCore: 0, ongoing: 0 } });
            }
            if (url.pathname === "/api/me/committees") return send(200, { items: [], pagination: { page: 1, pageSize: 25, total: 0, pageCount: 1 } });
            return send(404, { code: "COMMITTEE_NOT_FOUND", message: "Kepanitiaan tidak ditemukan." });
          }
          if (url.pathname === "/api/me/committees/overview") {
            return send(200, {
              year: tahun, currentTotal: berjalan.length, historyTotal: riwayat.length,
              participation: { total: berjalan.length, asChair: 0, asCore: berjalan.length ? 1 : 0, ongoing: berjalan.length },
            });
          }
          if (url.pathname === "/api/me/committees") {
            if (mode === "kepanitiaan-gagal") return send(500, { code: "UJI_GAGAL", message: "Kepanitiaan tidak dapat dimuat." });
            const items = url.searchParams.get("scope") === "history" ? riwayat : berjalan;
            return send(200, { items, pagination: { page: 1, pageSize: 25, total: items.length, pageCount: 1 } });
          }
          const satu = [...berjalan, ...riwayat].find((item) => url.pathname.endsWith(`/${item.id}`));
          if (!satu) return send(404, { code: "COMMITTEE_NOT_FOUND", message: "Kepanitiaan tidak ditemukan." });
          const anggota = (id, fullName, unitName, role, section) => ({ id, fullName, unitName, role, section, joinedOn: satu.startOn, leftOn: satu.leftOn });
          const terbitDiHcis = satu.decreeNumber.includes("/SKP/");
          const members = [
            anggota("m1", "Nurul Hidayah", "SDIT Sabilul Qur'an", "CHAIR", null),
            anggota("m2", "Pegawai Uji", "Unit Uji", satu.role === "CHAIR" ? "SECRETARY" : satu.role, satu.section),
            anggota("m3", "Ahmad Fauzi", "SMPIT Sabilul Qur'an", "TREASURER", null),
            anggota("m4", "Siti Aminah", "Pondok Tahfizh", "SECTION_COORDINATOR", "Seksi Konsumsi"),
            anggota("m5", "Muhammad Ridwan", "SDIT Sabilul Qur'an", "MEMBER", null),
          ];
          const { role: _role, section: _section, joinedOn: _joinedOn, leftOn: _leftOn, ...dasar } = satu;
          return send(200, {
            ...dasar,
            decreeMode: terbitDiHcis ? "ISSUED" : "EXTERNAL", decreeDate: satu.startOn,
            decreeStatus: terbitDiHcis ? (satu.status === "CANCELLED" ? "REVOKED" : "ISSUED") : null,
            decreeSigner: terbitDiHcis ? { title: "Ketua Yayasan", name: "Hasan Basri" } : null,
            decreeSnapshot: terbitDiHcis ? {
              name: satu.name, category: satu.category, organizer: satu.organizer, startOn: satu.startOn, endOn: satu.endOn,
              members: members.map(({ fullName, unitName, role, section }) => ({ fullName, unitName, role, section })),
              carbonCopies: ["Kepala Human Capital Management"],
            } : null,
            members, myMemberIds: ["m2"],
          });
        }

        if (url.pathname === "/api/leave/me/summary") {
          return send(200, {
            referenceDate: today,
            employee: { id: "uji-1", employeeNumber: "000000", fullName: "Pegawai Uji", unitName: "Unit Uji", positionName: "Staf Uji", leaveEntitlementGroup: "non_education", startedOn: "2020-01-01" },
            annualPolicy: { key: "annual", name: "Cuti Tahunan", minimumNoticeDays: 3 },
            annualLeave: { annualEntitlementDays: 12, eligibleFrom: "2021-01-01", eligible: true, availableNowDays: 3, periods: [{ status: "current", label: "Periode uji", remainingDays: 3, allocationDays: 3 }] },
            requests: [], pendingApprovalCount: 0,
          });
        }
        if (url.pathname === "/api/leave/special/me/summary") return send(200, { requests: [], hasHumanCapitalRole: false, policies: [] });
        if (url.pathname === "/api/attendance/resolutions/me") return send(200, { items: [] });
        if (url.pathname === "/api/notifications/me") return send(200, { items: [], unreadCount: 0 });

        if (url.pathname === "/api/attendance/mobile/clock" && req.method === "POST") {
          const chunks = [];
          req.on("data", (chunk) => chunks.push(chunk));
          req.on("end", async () => {
            const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            const key = req.headers["idempotency-key"];
            postedKeys.push(key);
            if (kirim === "lambat") { kirim = "normal"; await new Promise((resolve) => setTimeout(resolve, 2500)); }
            if (kirim === "gagal-sekali") { kirim = "normal"; return send(503, { code: "UJI_SERVER_BUSY", message: "Server uji sengaja menolak sekali." }); }
            const bytes = Buffer.from(body.photoBase64, "base64");
            const { createHash } = await import("node:crypto");
            const duplicate = seenKeys.has(key);
            seenKeys.add(key);
            lastUpload = { action: body.action, idempotencyKey: key, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"),
              jpeg: bytes[0] === 0xff && bytes[1] === 0xd8, exif: bytes.includes(Buffer.from("Exif  ", "latin1")), size: jpegSize(bytes),
              accuracyMeters: body.accuracyMeters, attempts: (lastUpload?.idempotencyKey === key ? lastUpload.attempts : 0) + 1 };
            if (!duplicate) hari = body.action === "check_in" ? "masuk" : "keluar";
            const row = todayState(hari, today);
            return send(duplicate ? 200 : 201, { duplicate, evidenceId: "ev-uji", workDate: today, geofenceStatus: "inside", reviewState: "accepted", distanceMeters: 12, workLocationId: "loc-uji", workLocationSource: "shift", result: row.result });
          });
          return;
        }

        // Writes answer success without storing anything: the flows are exercised, nothing persists.
        if (req.method === "POST" || req.method === "PATCH" || req.method === "DELETE") {
          if (url.pathname.endsWith("/overtime") || url.pathname.includes("/overtime")) return send(200, { warnings: [] });
          return send(200, { ok: true });
        }

        return send(200, {});
      });
    },
  };
}
