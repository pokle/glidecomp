-- A percentage penalty or bonus on a pilot's task score (FAI S7F 2026 §13.5,
-- issue #265).
--
-- §13.5 states a penalty either as points ("100 points") or as a percentage
-- of the task score ("10% of the pilot's score in the task"), and applies the
-- percentage first:
--
--   finalScore = score × (1 − percentagePenalty) − absolutePenalty
--
-- floored at 0 and rounded to one decimal after both. penalty_points holds
-- the absolute kind already; this column holds the percentage, in percent
-- (10 = 10% off). A negative value of either kind is a bonus. A track may
-- carry both, under the one penalty_reason.
--
-- 0 is "no percentage", so every existing row scores exactly as before. A
-- scoring input: the PATCH …/igc/:comp_pilot_id route audit-logs a change
-- and bumps the task's scores, as it does for penalty_points.

ALTER TABLE task_track ADD COLUMN penalty_percent REAL NOT NULL DEFAULT 0;
