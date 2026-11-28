# ADR-0009: Reports aggregate in the repository, not in database views

- **Status**: Accepted
- **Date**: 2026-11-29
- **Deciders**: Project owner
- **Amends**: [05 · Data and tenancy](../05-data-and-tenancy.md) §12

## Context

[05 §12](../05-data-and-tenancy.md) says aggregation belongs in SQL and sketches `v_trial_balance` as a
database view, with the rule "views live in migrations and are versioned with the schema."

Implementing the four M2 reports (trial balance, general ledger, balance sheet, income statement)
showed two problems with that rule as written:

1. **Every report is parameterised by a date range.** A MySQL view cannot take parameters. A
   `v_trial_balance` grouped by `(company_id, account_id, period_id)` therefore either has to be queried
   with an outer `WHERE` that MySQL pushes down inconsistently, or it computes the whole history every
   time and throws most of it away. The balance sheet, which takes an arbitrary as-of date rather than a
   period, cannot be expressed over a period-keyed view at all.
2. **A view is schema that code must track.** Every report change becomes a migration, and the rule that
   a migration must still run against the previously deployed version (expand → contract) now covers
   query shape as well as tables. For a single-developer project that is a tax with no matching benefit.

## Decision

1. **Report aggregation lives in the repository layer**, as Drizzle `groupBy` queries on
   `DrizzleLedgerRepository`. The domain declares the contract in `LedgerRepository`
   (`totalsByAccount`, `balanceBefore`, `linesForAccount`); `packages/db` supplies the SQL.
2. **No database views in the MVP.** ADR-0008 already notes that MySQL's weaker analytics SQL will push
   reports towards subqueries; keeping the SQL in typed repository code is where those subqueries are
   easiest to test.
3. **The application layer never sums money.** It joins repository totals to the chart of accounts and
   applies the sign rules in `packages/domain/src/accounting/reports.ts`. Adding up rows in TypeScript
   would mean pulling the ledger into memory.
4. **`05 §12` is amended in place** to record this, because it is a data-access rule rather than an
   architectural decision with its own trade-offs.

## Consequences

### What we keep

- Date ranges are ordinary query parameters; no per-report migrations.
- The running balance on the general ledger uses a window function
  (`SUM(...) OVER (ORDER BY ... ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW)`), which MySQL 8 has
  and a view would make harder to limit correctly.
- Integration tests exercise the real SQL against a real MySQL instance, which a view would not improve.

### What we give up

- **A DBA cannot read the reporting SQL in the database.** They read it in
  `packages/db/src/repositories/ledger.repository.ts` instead. For an on-premises product this is a
  documentation job, not a capability loss.
- **No shared SQL between reports.** Three reports call `totalsByAccount`; that sharing lives one layer
  up, in `loadReportContext`. If a report later needs a shape the repository cannot serve, a new method
  is added rather than a new view.

## Re-evaluation triggers

- A report query becomes slow enough that a materialised summary is needed (roadmap M6 performance pass)
- A customer's DBA needs to write their own reports against the database
- Aggregation SQL grows past what a typed query builder can express readably
