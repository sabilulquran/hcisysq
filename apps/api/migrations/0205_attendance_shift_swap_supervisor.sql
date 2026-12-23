-- ATT-008 (keputusan owner 24 Des 2026, "pindah atasan"): keputusan akhir tukar shift pindah dari
-- Human Capital ke atasan langsung pemohon. Spesifikasi: docs/domain/attendance-shift-exchange.md.
--
-- Atasan ditetapkan dari bagan organisasi saat pengajuan dan disimpan di baris pengajuan (APR-001).
-- `awaiting_hc` tetap ada sebagai jalur cadangan yang terlihat: dipakai hanya bila bagan tidak
-- menunjuk atasan yang bisa memutus. Tidak ada izin atau penugasan peran yang berubah di sini.
--
-- Constraint lama dihapus tanpa IF EXISTS dengan sengaja: bila namanya berbeda, migrasi harus gagal,
-- bukan meninggalkan dua aturan status yang saling bertentangan.
--
-- Mundur ke kode lama: skema ini boleh tetap terpasang, dan pengajuan baru berjalan seperti dulu. Tetapi
-- kode lama tidak mengenal awaiting_supervisor, sehingga pengajuan yang sedang menunggu atasan tidak bisa
-- diputus maupun dibatalkan. Sesudah mundur, serahkan ke HC:
--   UPDATE attendance_shift_swap_requests SET status = 'awaiting_hc', updated_at = now()
--    WHERE status = 'awaiting_supervisor';
-- Down skema hanya aman selama belum ada keputusan atasan yang tersimpan.

ALTER TABLE attendance_shift_swap_requests
  ADD COLUMN supervisor_employee_id uuid NULL REFERENCES employees(id) ON DELETE RESTRICT,
  ADD COLUMN approver_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN supervisor_decision text NULL
    CONSTRAINT attendance_shift_swap_requests_supervisor_decision_check
    CHECK (supervisor_decision IN ('approved', 'rejected')),
  ADD COLUMN supervisor_decided_by_account_id uuid NULL REFERENCES accounts(id) ON DELETE RESTRICT,
  ADD COLUMN supervisor_decision_note text NULL
    CONSTRAINT attendance_shift_swap_requests_supervisor_note_check
    CHECK (supervisor_decision_note IS NULL OR char_length(supervisor_decision_note) <= 2000),
  ADD COLUMN supervisor_decided_at timestamptz NULL;

ALTER TABLE attendance_shift_swap_requests
  DROP CONSTRAINT attendance_shift_swap_requests_status_check,
  DROP CONSTRAINT attendance_shift_swap_requests_check2;

ALTER TABLE attendance_shift_swap_requests
  ADD CONSTRAINT attendance_shift_swap_requests_status_check CHECK (status IN (
    'awaiting_counterpart',
    'awaiting_supervisor',
    'awaiting_hc',
    'approved',
    'rejected_by_counterpart',
    'rejected_by_supervisor',
    'rejected_by_hc',
    'cancelled'
  )),
  -- Tidak ada yang memutus tukar shiftnya sendiri, sebagai pemohon maupun sebagai rekan.
  ADD CONSTRAINT attendance_shift_swap_requests_supervisor_other_check CHECK (
    supervisor_employee_id IS NULL
    OR (supervisor_employee_id <> requester_employee_id AND supervisor_employee_id <> counterpart_employee_id)
  ),
  -- Satu tahap keputusan selalu lengkap (siapa dan kapan) atau kosong sama sekali.
  ADD CONSTRAINT attendance_shift_swap_requests_decision_facts_check CHECK (
    (counterpart_decision IS NULL OR (counterpart_decided_by_account_id IS NOT NULL AND counterpart_decided_at IS NOT NULL))
    AND (supervisor_decision IS NOT NULL) = (supervisor_decided_by_account_id IS NOT NULL)
    AND (supervisor_decision IS NOT NULL) = (supervisor_decided_at IS NOT NULL)
    AND (supervisor_decision IS NULL OR supervisor_employee_id IS NOT NULL)
    AND (hc_decision IS NOT NULL) = (hc_decided_by_account_id IS NOT NULL)
    AND (hc_decision IS NOT NULL) = (hc_decided_at IS NOT NULL)
    AND (status = 'approved') = (published_roster_id IS NOT NULL)
  ),
  ADD CONSTRAINT attendance_shift_swap_requests_state_check CHECK (
    CASE status
      WHEN 'awaiting_counterpart' THEN
        counterpart_decision IS NULL AND counterpart_decided_by_account_id IS NULL AND counterpart_decided_at IS NULL
        AND supervisor_decision IS NULL AND hc_decision IS NULL
      WHEN 'awaiting_supervisor' THEN
        counterpart_decision IS NOT DISTINCT FROM 'accepted' AND supervisor_employee_id IS NOT NULL
        AND supervisor_decision IS NULL AND hc_decision IS NULL
      WHEN 'awaiting_hc' THEN
        counterpart_decision IS NOT DISTINCT FROM 'accepted'
        AND supervisor_decision IS NULL AND hc_decision IS NULL
      WHEN 'rejected_by_counterpart' THEN
        counterpart_decision IS NOT DISTINCT FROM 'rejected'
        AND supervisor_decision IS NULL AND hc_decision IS NULL
      WHEN 'rejected_by_supervisor' THEN
        counterpart_decision IS NOT DISTINCT FROM 'accepted'
        AND supervisor_decision IS NOT DISTINCT FROM 'rejected' AND hc_decision IS NULL
      WHEN 'rejected_by_hc' THEN
        counterpart_decision IS NOT DISTINCT FROM 'accepted'
        AND supervisor_decision IS NULL AND hc_decision IS NOT DISTINCT FROM 'rejected'
      -- Disetujui oleh tepat satu pihak: atasan, atau HC pada jalur cadangan.
      WHEN 'approved' THEN
        counterpart_decision IS NOT DISTINCT FROM 'accepted'
        AND (
          (supervisor_decision IS NOT DISTINCT FROM 'approved' AND hc_decision IS NULL)
          OR (supervisor_decision IS NULL AND hc_decision IS NOT DISTINCT FROM 'approved')
        )
      WHEN 'cancelled' THEN supervisor_decision IS NULL AND hc_decision IS NULL
      ELSE false
    END
  );

ALTER TABLE attendance_shift_swap_events
  DROP CONSTRAINT attendance_shift_swap_events_event_type_check;
ALTER TABLE attendance_shift_swap_events
  ADD CONSTRAINT attendance_shift_swap_events_event_type_check CHECK (event_type IN (
    'submitted',
    'counterpart_accepted',
    'counterpart_rejected',
    'supervisor_approved',
    'supervisor_rejected',
    'hc_approved',
    'hc_rejected',
    'cancelled'
  ));

CREATE INDEX attendance_shift_swap_supervisor_idx
  ON attendance_shift_swap_requests (supervisor_employee_id, status, work_date)
  WHERE supervisor_employee_id IS NOT NULL;

COMMENT ON TABLE attendance_shift_swap_requests IS
  'ATT-008 same-date shift exchange snapshot. Counterpart consent precedes the direct supervisor decision (HC only when no supervisor can decide); approved requests publish a new roster version.';
