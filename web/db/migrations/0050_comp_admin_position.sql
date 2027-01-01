-- The order of a competition's admins, as the organiser typed them.
--
-- The list was read with no ORDER BY, so it came back in user id order
-- whatever was typed in Access settings. 0 is first. Every existing row
-- starts at 0 and the reads break a tie by user id, so an existing
-- competition's list keeps the order it has until its Access settings are
-- next saved.
--
-- No index: the reads already find a competition's few admins by the primary
-- key. Not a scoring input, so no score bump.

ALTER TABLE comp_admin ADD COLUMN position INTEGER NOT NULL DEFAULT 0;
