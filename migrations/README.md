# D1 migrations

`pnpm run deploy` applies pending migrations to the remote database before the new Worker goes live, so for a short time the **previous** Worker version runs against the new schema. Every migration must therefore stay additive or backward-compatible with the version before it:

- Add tables, columns (nullable or with a default) and indexes freely.
- Don't drop or rename a table or column, or tighten a constraint, in the same release as the code that stops using it. Ship the code first, then remove the old schema in a later migration.

Name files `NNNN_description.sql`, next number in sequence. Apply locally with `pnpm migrate:dev`.
