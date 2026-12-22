-- AUTH-MON-001: izin baca pantauan aktivasi. Spesifikasi: docs/domain/account-activation.md.
-- Tidak ada penugasan akun yang dibuat di sini.
--
-- Keputusan owner 22 Des 2026, kata-katanya "untuk kepala hcm aja", dijawab ketika ia menanyakan
-- pantauan aktivasi dan pemberitahuan pegawai yang baru aktif.
--
-- activation.monitor.read -- human_capital_admin dan human_capital_lead.
--
-- Sengaja kunci tersendiri, bukan access.manage. Izin itu juga membuka pengiriman aktivasi,
-- pembuatan tautan WhatsApp, dan pengelolaan akses; yang diminta untuk Kepala HC adalah melihat
-- siapa yang masih menggantung, bukan kuasa bertindak atas tiap akun.
--
-- Administrator HC ikut diberi kunci ini: dialah yang mengirim aktivasi, jadi daftar ini adalah
-- daftar pekerjaannya, dan aturan rutenya tetap satu kunci.
--
-- Staf Human Capital biasa (peran human_capital) tidak diberi apa pun di sini.
--
-- MASUK ADMIN_PERMISSIONS, dan itu disengaja: akun break-glass sudah melihat pantauan ini sejak
-- rilis 21 Des lewat access.manage, dan menaruh kunci baru di luar daftar itu akan mencabutnya
-- darinya diam-diam. Keanggotaan di sana tidak memberikan apa pun kepada peran mana pun.
--
-- Namanya sengaja bukan access.* . Awalan itu berarti pengurusan identitas, akun, dan peran, dan
-- AUTH-015 melarang izin ber-awalan access. mengikuti jabatan; menamainya begitu akan diam-diam
-- mencabut kemampuan human_capital_lead mengikuti kursi.
--
-- Urutan penyebaran (OPS-MI8-REL-001 §4.5), dikatakan apa adanya. Antara migrate dan cutover,
-- build lama melihat kunci ini pada human_capital_lead sedangkan HCIS_PERMISSIONS miliknya belum
-- memuatnya. canDelegateRole menolak SELURUH peran yang membawa satu izin di luar daftar itu,
-- jadi dalam jendela tersebut peran human_capital_admin dan human_capital_lead hilang dari daftar
-- yang ditawarkan dan pemberiannya dijawab 403. Tidak ada yang melonggar -- build lama masih menjaga kedua rute
-- pantauan dengan access.manage -- dan jendelanya berakhir pada cutover, biasanya beberapa menit.
--
-- WAJIB pada rollback: bila BUILD dikembalikan ke rilis sebelumnya sementara migrasi ini tetap
-- terpasang, keadaan itu TIDAK berakhir sendiri -- pemberian dan pencabutan peran
-- kedua peran HC terpenting mati tanpa tanda apa pun. Jalankan dua DELETE di bawah ini segera setelah
-- build dikembalikan.
--
-- Down: DELETE FROM role_permissions WHERE permission_key = 'activation.monitor.read';
--       DELETE FROM permissions WHERE permission_key = 'activation.monitor.read';
INSERT INTO permissions (permission_key, description) VALUES
  ('activation.monitor.read', 'AUTH-MON-001: lihat pantauan aktivasi akun pegawai dan lencana "baru aktif"')
ON CONFLICT (permission_key) DO NOTHING;

INSERT INTO role_permissions (role_id, permission_key)
SELECT role.id, 'activation.monitor.read'
FROM roles role
WHERE role.role_key IN ('human_capital_admin', 'human_capital_lead')
ON CONFLICT DO NOTHING;
