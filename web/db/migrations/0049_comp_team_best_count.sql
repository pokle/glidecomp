-- How many of a team's pilots count on each task (FAI S7A 2026 §5.2.4.2).
--
-- NULL (the default, and every existing competition): a team's total is the
-- sum of all its pilots' competition totals, as it has always been.
--
-- N: on each task a team scores its N best pilots, and its total is the sum
-- of those task scores (S7A §5.2.5.2). FAI championships use 2 in
-- paragliding and 3 in hang gliding, or 2 at the Women's Worlds (§5.2.4.2).
-- From 1 January 2027 §2.5 says 2 without naming a sport, so the organiser
-- types the number and nothing here picks it.
--
-- Not a scoring input: no pilot's score reads it. The team table is summed
-- from the stored scores when it is shown, so a change bumps no task.

ALTER TABLE comp ADD COLUMN team_best_count INTEGER
  CHECK ("team_best_count" IS NULL OR "team_best_count" >= 1);
