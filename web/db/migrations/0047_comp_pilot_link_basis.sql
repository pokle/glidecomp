-- ── comp_pilot.link_basis ──────────────────────────────────────────────────
--
-- What says that the account a roster entry is linked to (`pilot_id`) is this
-- pilot's own:
--
--   'email'      the account's address is the one the organiser entered
--   'organiser'  an organiser pressed Confirm
--   'self'       the account made the entry, by registering itself
--   NULL         nothing yet: the account was matched by an ID, or the pilot
--                picked the entry from the list when they uploaded
--
-- NULL is a link that is NOT CONFIRMED. It shows the pilot their flights and
-- files their tracks, and does not let them change what somebody else entered
-- (competition-api/src/entry-rights.ts). It is also what a link gets from
-- anything that forgets to say.
--
-- Read it only where `pilot_id` is set: deleting an account sets `pilot_id` to
-- NULL and leaves this as it was, so everything that sets `pilot_id` sets this
-- in the same statement (worker-kit's entry-links.ts).
--
-- Not a scoring input.

ALTER TABLE comp_pilot ADD COLUMN link_basis TEXT
  CHECK (link_basis IN ('email', 'organiser', 'self'));

-- The links that exist. The two facts that confirm one are on record: the two
-- addresses, and the line the public log has had since 3 August 2026 when a
-- pilot registers themselves. An organiser's unlink after that line ends what
-- it says. A pilot who registered themselves before that date is not
-- confirmed, unless the addresses say so.
UPDATE comp_pilot SET link_basis = 'email'
WHERE pilot_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM pilot p JOIN "user" u ON u.id = p.user_id
  WHERE p.pilot_id = comp_pilot.pilot_id
    AND u.email = comp_pilot.registered_pilot_email COLLATE NOCASE
);

UPDATE comp_pilot SET link_basis = 'self'
WHERE pilot_id IS NOT NULL AND link_basis IS NULL AND EXISTS (
  SELECT 1 FROM audit_log a JOIN pilot p ON p.user_id = a.actor_user_id
  WHERE p.pilot_id = comp_pilot.pilot_id
    AND a.comp_id = comp_pilot.comp_id
    AND a.subject_type = 'pilot'
    AND a.subject_id = comp_pilot.comp_pilot_id
    AND a.description LIKE 'Registered pilot "%) on first upload%'
    AND NOT EXISTS (
      SELECT 1 FROM audit_log b
      WHERE b.comp_id = a.comp_id
        AND b.subject_type = 'pilot'
        AND b.subject_id = a.subject_id
        AND b.audit_id > a.audit_id
        AND b.description LIKE 'Unlinked "%'
    )
);

-- ── comp_pilot_unlinked ────────────────────────────────────────────────────
--
-- The accounts an organiser unlinked from an entry. Nothing links one to that
-- entry again, whatever it matches, until an organiser enters its address on
-- the entry or links it again; that deletes the row.

CREATE TABLE "comp_pilot_unlinked" (
  "comp_pilot_id" INTEGER NOT NULL REFERENCES "comp_pilot"("comp_pilot_id") ON DELETE CASCADE,
  "pilot_id" INTEGER NOT NULL REFERENCES "pilot"("pilot_id") ON DELETE CASCADE,
  PRIMARY KEY ("comp_pilot_id", "pilot_id")
);

-- An account's deletion looks here by the second half of the key.
CREATE INDEX "idx_comp_pilot_unlinked_pilot"
  ON "comp_pilot_unlinked"("pilot_id");

-- ── The sign-in's lookup ───────────────────────────────────────────────────
--
-- Every sign-in asks for the entries with the account's address. It now asks
-- about linked entries too, and it compares without regard to capitals, which
-- an index has to be made for.

DROP INDEX "idx_comp_pilot_unclaimed_email";
CREATE INDEX "idx_comp_pilot_by_email"
  ON comp_pilot(registered_pilot_email COLLATE NOCASE)
  WHERE registered_pilot_email IS NOT NULL;
