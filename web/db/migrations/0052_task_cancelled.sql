-- A task can be cancelled, and keep its tracks.
--
-- An organiser calls a day off after the task was set. Until now a task with a
-- route and a track was scored, so the only way to stop it counting was to
-- delete it, and its tracks went with it. Leaving it in place was no answer
-- either: with no tracks it still counted as a task when the FTV discard was
-- worked out.
--
-- A cancelled task stays in the competition's list and says so. It keeps its
-- route, its tracks, its statuses and its penalties, but it scores nobody, and
-- nothing added up across tasks includes it (`countedTasksStatement()` in
-- score-store.ts).
--
-- It IS a scoring input: the change is audited and bumps the task's scores,
-- so a task that is put back is scored from what changed meanwhile.
--
-- DEFAULT 0 is provably a no-op for every existing row: no task is cancelled
-- until an organiser says so.

ALTER TABLE task ADD COLUMN cancelled INTEGER NOT NULL DEFAULT 0;
