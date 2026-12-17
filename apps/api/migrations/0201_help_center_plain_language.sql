-- UI-LANG-001 / HELP-001: the screens no longer say "Approval", "approver", "server" or "kalkulasi",
-- and the bottom tab on phones is now "Persetujuan". The initial Help Center articles still quote
-- the old words, so they would send employees looking for a tab that is gone.
-- Spec: docs/design/ui-guidelines.md (Screen language), docs/domain/help-center.md §8.4.
--
-- Same guard as 0186/0195: HC's own edits always win. Only initial content nobody has saved changes:
-- an untouched draft is corrected in place, a published-but-never-saved seed is edited as a normal
-- save, archived articles stay as they are. Words are replaced, not whole bodies, so a CRLF-seeded
-- row matches too. Re-running is harmless: once the words are gone, nothing matches. No meaning,
-- rule or number in the articles changes.
--
-- Down: none needed for safety. The previous text of a published article is its previous revision;
-- HC can also edit any article on the admin screen.

-- The status and text are read before they are written below, so an HC save that lands in between
-- would be overwritten. HC's writes wait for this short migration instead; reading is not blocked.
LOCK TABLE help_articles IN EXCLUSIVE MODE;

WITH RECURSIVE phrases(n, old_text, new_text) AS (VALUES
  (1, $help$Beranda, Hadir, Cuti, Approval, dan Lainnya$help$, $help$Beranda, Hadir, Cuti, Persetujuan, dan Lainnya$help$),
  (2, $help$(di HP: Approval)$help$, $help$(di HP: di bilah bawah)$help$),
  (3, $help$Tidak ada approval yang menunggu$help$, $help$Tidak ada pengajuan cuti yang menunggu persetujuan$help$),
  (4, $help$Belum ada slip gaji yang dipublikasikan$help$, $help$Belum ada slip gaji yang diterbitkan$help$),
  (5, $help$untuk atasan dan approver$help$, $help$untuk atasan dan penyetuju$help$),
  (6, $help$approver unit$help$, $help$penyetuju unit$help$),
  (7, $help$Approver unit$help$, $help$Penyetuju unit$help$),
  (8, $help$sudah diterima server$help$, $help$sudah diterima HCIS$help$),
  (9, $help$begitu diterima server$help$, $help$begitu diterima HCIS$help$),
  (10, $help$server belum menjawab$help$, $help$HCIS belum menjawab$help$),
  (11, $help$server tidak akan mencatat$help$, $help$HCIS tidak akan mencatat$help$),
  (12, $help$belum dikalkulasi HC$help$, $help$belum dihitung HC$help$),
  (13, $help$menjalankan Kalkulasi untuk$help$, $help$menjalankan perhitungan untuk$help$)
),
rewritten(id, n, title, body) AS (
  SELECT article.id, 0, article.title, article.body
    FROM help_articles article
   WHERE article.origin = 'SEED'
     AND ((article.status = 'DRAFT' AND article.version = 1 AND article.published_at IS NULL)
          OR article.status = 'PUBLISHED')
     AND NOT EXISTS (SELECT 1 FROM help_article_revisions saved
                      WHERE saved.article_id = article.id AND saved.actor_account_id IS NOT NULL)
  UNION ALL
  SELECT rewritten.id, phrases.n,
         replace(rewritten.title, phrases.old_text, phrases.new_text),
         replace(rewritten.body, phrases.old_text, phrases.new_text)
    FROM rewritten
    JOIN phrases ON phrases.n = rewritten.n + 1
),
changes AS (
  SELECT article.id, article.status, article.title AS old_title,
         rewritten.title AS new_title, rewritten.body AS new_body,
         $help$Istilah mengikuti layar: Persetujuan, penyetuju, dan HCIS (UI-LANG-001).$help$ AS change_note
    FROM rewritten
    JOIN help_articles article ON article.id = rewritten.id
   WHERE rewritten.n = (SELECT max(n) FROM phrases)
     AND (rewritten.title, rewritten.body) IS DISTINCT FROM (article.title, article.body)
),
draft AS (
  UPDATE help_articles article
     SET title = changes.new_title, body = changes.new_body, updated_at = now()
    FROM changes
   WHERE article.id = changes.id AND changes.status = 'DRAFT'
  RETURNING article.id, article.kind, article.topic, article.title, article.body, changes.change_note
),
draft_revision AS (
  UPDATE help_article_revisions revision
     SET title = draft.title, body = draft.body
    FROM draft
   WHERE revision.article_id = draft.id AND revision.version = 1
  RETURNING revision.article_id
),
live AS (
  UPDATE help_articles article
     SET title = changes.new_title, body = changes.new_body,
         version = article.version + 1, updated_at = now()
    FROM changes
   WHERE article.id = changes.id AND changes.status = 'PUBLISHED'
  RETURNING article.id, article.kind, article.topic, article.title, article.body, article.status,
            article.version, changes.change_note, changes.old_title
),
live_revision AS (
  INSERT INTO help_article_revisions (id, article_id, version, kind, topic, title, body, status, change_note)
  SELECT gen_random_uuid(), live.id, live.version, live.kind, live.topic, live.title, live.body, live.status,
         live.change_note
    FROM live
  RETURNING article_id
),
draft_audit AS (
  INSERT INTO help_audit_events (id, event_type, article_id, reason, metadata)
  SELECT gen_random_uuid(), 'help.article.seed_corrected', draft.id, draft.change_note,
         jsonb_build_object('kind', draft.kind, 'topic', draft.topic, 'title', draft.title,
                            'version', 1, 'origin', 'SEED', 'migration', '0201')
    FROM draft
  RETURNING id
)
INSERT INTO help_audit_events (id, event_type, article_id, reason, metadata)
SELECT gen_random_uuid(), 'help.article.edited', live.id, live.change_note,
       jsonb_build_object('kind', live.kind, 'topic', live.topic, 'title', live.title,
                          'version', live.version, 'status', live.status, 'previousTitle', live.old_title,
                          'origin', 'SEED', 'migration', '0201')
  FROM live;
