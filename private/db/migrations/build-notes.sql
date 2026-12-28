-- Build notes: standing instructions the user gives every resume build.
--
-- "List my jobs before my personal projects", "never lead with the
-- contract role". Instructions about how to assemble the resume, not facts
-- about the user, so they are not part of the dump: shapeDump leaves them out
-- and a rebuild does not clear them (the same as letter_blocks), because they
-- were never part of source_text.
--
-- Null or empty means no notes. Safe to run more than once.

ALTER TABLE resume_dumps
    ADD COLUMN IF NOT EXISTS build_notes TEXT;
