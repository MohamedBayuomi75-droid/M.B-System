# Subcontractors (phase 1) + work item on stock issue

> For agentic workers: executed natively in one session (superpowers:executing-plans), TDD per task. No commit unless the user asks.

**Spec:** `docs/superpowers/specs/2026-12-14-subcontractors-design.md` (approved, including the additive migration).
**Architecture:** mirror `client-certificates` (relational tables, `NumberingService`, `ApprovalsService`, audit, GL posting templates). One new server module, one Angular page.

## Global constraints
- Money: `Money`, 6 decimals `HALF_UP`; quantities up to 5 decimals. No JS number math.
- 403 before 400/404 (guards). No hard delete. Additive migration only.
- WHT/VAT are manual, default 0, flagged unapproved.
- Page key `subcontractors.home`.

## Review focus
1. Two drafts of one contract: the second create is refused (409 `OPEN_CERTIFICATE`).
2. Quantity above remaining, including by 0.00001: 422 `OVER_CONTRACT`.
3. User with project scope: cannot see or create on another project (404).
4. Cancel of a non-latest approved certificate: 409 `NOT_LATEST`.
5. Editing contract items after an approved certificate: 409 `LOCKED`.

## Task 1 — calculation and tables
- `server/src/subcontractors/subcontractors-rules.ts`: `computeExtract(lines: {qty; price}[], retentionPct, withholdingPct, vatPct): {works; retentionAmount; withholdingAmount; vatAmount; payable; taxUnapproved; lineValues: string[]}`.
- Test `subcontractors-rules.spec.ts`: 10 × 200, ret 10, wht 1, vat 0 → `2000.000000 / 200.000000 / 20.000000 / 1780.000000`.
- Migration `1768000000000-Subcontractors.ts`: `subcontractors`, `subcontractor_contracts`, `subcontractor_contract_items`, `subcontractor_certificates`, `subcontractor_certificate_lines`.

## Task 2 — API
`/api/v1/subcontractors`: `GET options`, `GET|POST parties`, `PATCH parties/:id`, `GET|POST contracts`, `GET|PATCH contracts/:id`, `POST contracts/:id/status`, `GET|POST certificates`, `GET|PATCH certificates/:id`, `POST certificates/:id/{submit,cancel}`.
- Codes `SUB-00001`, `SC-YYYY-00001`, `SCC-YYYY-00001`. Approval doc type `subcontractor-certificate` (SoD mandatory).
- Test `server/test/subcontractors.e2e-spec.ts`: full flow plus every Review focus line.

## Task 3 — accounting and project cost
- Templates `subcontractor-certificate` and `-reversal` (accounts `cost.subcontractors` with cost centre, `ap.subcontractors`, `ap.retention`, input VAT, WHT payable).
- Approved certificates' `works` appear in project cost.
- Test `server/test/gl-subcontractor-posting.e2e-spec.ts`: balanced lines 2000 = 1780 + 200 + 20.

## Task 4 — screen
`frontend/src/app/features/subcontractors.page.ts` (tabs: المقاولين / العقود / المستخلصات), route, nav entry, page label.

## Task 5 — work item on stock issue
`IssueDto.workItem?: string` (≤200, optional), saved on the movement; input with suggestions on the issue form; shown in the stock-issue journal description. Test in `inventory.e2e-spec.ts`.

## Task 6 — live check
Regenerate OpenAPI and collections map, run related tests and builds, try the flow in the web app on a separate test database with synthetic data, compare the same numbers with H@rdsoft.
