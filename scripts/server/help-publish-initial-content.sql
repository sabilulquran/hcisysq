-- HELP-001 §8.5: publish the initial help content in one environment (owner, 2027-01-02).
-- Spec: docs/domain/help-center.md §8.5.
--
-- What it does, in one transaction:
--   publish : every initial article (origin SEED) of the chosen topics that is still an untouched
--             draft (status DRAFT, version 1, never published, never saved, published, archived or
--             restored by a person) becomes PUBLISHED. One `help.article.published` audit event per article, without an
--             actor, tagged with the operation id below.
--   rollback: every article of the chosen topics that this operation published, and that no person
--             has acted on since, goes back to an untouched draft. One
--             `help.article.publication_reverted` event each.
--
-- "Acted on by a person" is read from help_articles.updated_by_account_id, which every route that
-- saves, publishes, archives or restores an article sets and which this script and the migrations
-- leave NULL, plus the absence of a revision with an actor.
--
-- The operation id (HELP-PUBLISH-20270102) names the publication of the initial content as a whole,
-- so later batches for the remaining topics carry it too, and a rollback with the default topics
-- (ALL) reverts every batch. Pass `-v topics=...` to revert one batch only.
--
-- Topics (`-v topics=A,B,...`, or `-v topics=ALL`):
--   publish  defaults to GENERAL,PROFILE,ATTENDANCE,LEAVE,PAYSLIP,APPROVALS: the services employees
--            are being opened to first (OPS-CLOSE-001 W10/W11). The other topics stay drafts until
--            the owner decides which menus open; run again with their codes, or ALL, to publish them.
--   rollback defaults to ALL.
--
-- It never touches an article a person wrote, saved, published or archived, and it changes no text.
-- It refuses to run before migration 0207 (the articles of removed features must be gone first).
--
-- Dry-run is the default: the transaction is rolled back after the report is printed.
--   psql -X -v ON_ERROR_STOP=1 -d <database> -f help-publish-initial-content.sql
--   psql -X -v ON_ERROR_STOP=1 -v apply=1 -d <database> -f help-publish-initial-content.sql
--   psql -X -v ON_ERROR_STOP=1 -v apply=1 -v topics=OVERTIME,TRIPS -d <database> -f help-publish-initial-content.sql
--   psql -X -v ON_ERROR_STOP=1 -v mode=rollback [-v apply=1] -d <database> -f help-publish-initial-content.sql
--
-- The report holds counts and article titles only; help articles carry no personal data.

\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply 0
\endif
\if :{?mode}
\else
  \set mode publish
\endif
SELECT :'mode' = 'rollback' AS is_rollback, :'mode' IN ('publish', 'rollback') AS mode_ok \gset
\if :mode_ok
\else
  \echo 'mode must be publish or rollback'
  DO $$ BEGIN RAISE EXCEPTION 'mode must be publish or rollback; nothing changed'; END $$;
\endif
\if :{?topics}
\else
  \if :is_rollback
    \set topics ALL
  \else
    \set topics GENERAL,PROFILE,ATTENDANCE,LEAVE,PAYSLIP,APPROVALS
  \endif
\endif
\echo 'mode=':mode' topics=':topics' apply=':apply

BEGIN;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = '0207_help_center_remaining_menus.sql') THEN
    RAISE EXCEPTION 'migration 0207_help_center_remaining_menus.sql has not been applied';
  END IF;
END
$$;

\echo '== before: articles by status =='
SELECT status, count(*) FROM help_articles GROUP BY status ORDER BY status;

CREATE TEMP TABLE help_publish_changed (id uuid PRIMARY KEY) ON COMMIT DROP;
CREATE TEMP TABLE help_publish_topics ON COMMIT DROP AS
SELECT DISTINCT article.topic
  FROM help_articles article
 WHERE upper(:'topics') = 'ALL'
    OR article.topic = ANY (string_to_array(upper(regexp_replace(:'topics', '\s', '', 'g')), ','));

-- A topic code that names no article is a typo, not a no-op.
SELECT count(*) = 0 AS topics_ok
  FROM unnest(string_to_array(upper(regexp_replace(:'topics', '\s', '', 'g')), ',')) AS wanted(topic)
 WHERE upper(:'topics') <> 'ALL'
   AND NOT EXISTS (SELECT 1 FROM help_publish_topics chosen WHERE chosen.topic = wanted.topic) \gset
\if :topics_ok
\else
  \echo 'unknown topic, or a topic without articles, in topics'
  DO $$ BEGIN RAISE EXCEPTION 'unknown topic, or a topic without articles, in topics; nothing changed'; END $$;
\endif

\if :is_rollback
  WITH reverted AS (
    UPDATE help_articles article
       SET status = 'DRAFT', published_at = NULL, updated_at = now()
     WHERE article.origin = 'SEED' AND article.status = 'PUBLISHED' AND article.version = 1
       AND article.topic IN (SELECT topic FROM help_publish_topics)
       AND EXISTS (SELECT 1 FROM help_audit_events event
                    WHERE event.article_id = article.id AND event.event_type = 'help.article.published'
                      AND event.metadata->>'operation' = 'HELP-PUBLISH-20270102')
       AND article.updated_by_account_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM help_article_revisions saved
                        WHERE saved.article_id = article.id AND saved.actor_account_id IS NOT NULL)
    RETURNING article.id, article.kind, article.topic, article.title, article.version
  ),
  audit AS (
    INSERT INTO help_audit_events (id, event_type, article_id, reason, metadata)
    SELECT gen_random_uuid(), 'help.article.publication_reverted', reverted.id,
           'Penerbitan isi awal 2027-01-02 dibatalkan; artikel kembali menjadi draf awal.',
           jsonb_build_object('kind', reverted.kind, 'topic', reverted.topic, 'title', reverted.title,
                              'version', reverted.version, 'origin', 'SEED',
                              'operation', 'HELP-PUBLISH-20270102')
      FROM reverted
    RETURNING article_id
  )
  INSERT INTO help_publish_changed (id) SELECT article_id FROM audit;
\else
  WITH published AS (
    UPDATE help_articles article
       SET status = 'PUBLISHED', published_at = now(), updated_at = now()
     WHERE article.origin = 'SEED' AND article.status = 'DRAFT' AND article.version = 1
       AND article.published_at IS NULL AND article.archived_at IS NULL
       AND article.updated_by_account_id IS NULL
       AND article.topic IN (SELECT topic FROM help_publish_topics)
       AND NOT EXISTS (SELECT 1 FROM help_article_revisions saved
                        WHERE saved.article_id = article.id AND saved.actor_account_id IS NOT NULL)
    RETURNING article.id, article.kind, article.topic, article.title, article.version
  ),
  audit AS (
    INSERT INTO help_audit_events (id, event_type, article_id, reason, metadata)
    SELECT gen_random_uuid(), 'help.article.published', published.id,
           'Isi awal diterbitkan atas keputusan owner 2027-01-02.',
           jsonb_build_object('kind', published.kind, 'topic', published.topic, 'title', published.title,
                              'version', published.version, 'origin', 'SEED',
                              'operation', 'HELP-PUBLISH-20270102')
      FROM published
    RETURNING article_id
  )
  INSERT INTO help_publish_changed (id) SELECT article_id FROM audit;
\endif

\echo '== changed by this run: count by topic =='
SELECT article.topic, count(*)
  FROM help_publish_changed changed JOIN help_articles article ON article.id = changed.id
 GROUP BY article.topic ORDER BY article.topic;

\echo '== changed by this run: titles =='
SELECT article.topic, article.kind, article.title
  FROM help_publish_changed changed JOIN help_articles article ON article.id = changed.id
 ORDER BY article.topic, article.sort_order, article.title;

\echo '== after: articles by status =='
SELECT status, count(*) FROM help_articles GROUP BY status ORDER BY status;

\echo '== after: articles by topic and status =='
SELECT topic, status, count(*) FROM help_articles GROUP BY topic, status ORDER BY topic, status;

\if :is_rollback
  \echo '== after: drafts in the chosen topics (reverted by this run, or drafts before it) =='
\else
  \echo '== after: drafts left in the chosen topics (touched by a person, so not published here) =='
\endif
SELECT topic, kind, version, origin, title FROM help_articles
 WHERE status = 'DRAFT' AND topic IN (SELECT topic FROM help_publish_topics)
 ORDER BY topic, sort_order, title;

\if :apply
  COMMIT;
  \echo 'APPLIED'
\else
  ROLLBACK;
  \echo 'DRY-RUN: rolled back, nothing changed'
\endif
