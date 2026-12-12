-- Formerly added twoFactor.verified. 0003_add_two_factor.sql creates that
-- column, and SQLite has no ADD COLUMN IF NOT EXISTS, so the ALTER failed on a
-- fresh database. Databases that already applied this keep the column; the
-- file stays so the migration sequence is unchanged.
SELECT 1;
