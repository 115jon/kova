-- Formerly added session.timezone, regionCode and colo. 0000_init.sql creates
-- those columns, and SQLite has no ADD COLUMN IF NOT EXISTS, so the ALTERs
-- failed on a fresh database. Databases that already applied this keep their
-- columns; the file stays so the migration sequence is unchanged.
SELECT 1;
