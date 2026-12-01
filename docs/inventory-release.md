# Inventory release: QA and rollback

This is a draft release built on the existing Node/Express/PostgreSQL AERLON service. Do not deploy before current-head CI, PostgreSQL, browser and payment sandbox verification pass.

## Migration

The startup migration in `services/store/inventory-ledger.js` creates three tables, stock movement and identity triggers, and an expiry index. Existing quantities are not redistributed or reset. Product-level legacy stock remains on the old path: do not invent a size distribution. Before moving any legacy product to variant tracking, record and verify the real physical allocation by shade/size. Existing orders without reservations are never automatically credited. Back up database and record active deployment before rollout.

Optional configuration: `INVENTORY_LOW_STOCK_THRESHOLD=3` (1–100). New Razorpay reservations use a 20-minute deadline with one-minute reconciliation scans; unresolved or authorized payments stay held pending verification. Previous online orders without a deadline require owner reconciliation. A capture arriving after expiry is recorded as refund_required, not a new sale; owner must reconcile the actual payment separately. No automated refund is issued. The existing public checkout offers COD and funded gift cards; Razorpay backend must be tested in its sandbox before enabling it publicly.

## Test matrix (run against disposable data)

1. Create a variant XL with 10 units; place COD order for 2; see 8 available; cancel before dispatch; see 10.
2. Retry same checkout attempt; no extra debit.
3. Replay cancellation or restoration reference; no extra credit.
4. Two simultaneous orders for the final unit: exactly one succeeds.
5. Request 3 units when only 2 remain: checkout rejects without creating a paid/confirmed order.
6. Attempt negative admin stock and adjustment below zero: reject.
7. Adjust +10, retry identical request ID: exactly +10, movement reason/actor logged.
8. Open stock editor, place order in separate session, save stale editor: reject and reopen.
9. Remove a variant with stock or unresolved reservation: reject, including cascade.
10. Size XL zero and M positive: XL visibly disabled, diagonal line, no purchase via keyboard, M selectable.
11. All variants zero: listing remains clickable, Sold out tag, muted image and disabled purchase button on 390px and 1366px.
12. Low stock quantity 3: show Only 3 left; above threshold no line; zero never low.
13. Linked colour with own stock: root card remains available when linked child has stock.
14. Search and collection filters retain sold-out products; Available first places them last.
15. Notify Me signed-in request and retry: one saved subscription; owner filters and downloads CSV; nonowner denied.
16. Partial cancellation 1 of 2 units, later full cancellation: total restored 2 only.
17. Dispatch, mark cancelled/delivery failure: no stock until physical return; confirm received sellable RTO units, restore once.
18. Online sandbox: failed attempt then authorized/captured retry before expiry must not restore or double-debit.
19. Unpaid expired hold: gateway fetch shows no active payment, stock restored; replay no additional credit.
20. Late capture after expiry: refund_required, no extra stock deduction; owner reconciles payment.
21. Two separate customer accounts: cannot cancel another account's order.
22. Verify storefront stock refresh, checkout, keyboard focus, dark theme, 320/390/768/1366px.
23. CSV spreadsheet formula injection: text fields exported safely; no PII in ordinary stock activity response.
24. Rollback transaction after first line fails: no partial inventory debit/restoration or movement.

Automated commands: `npm ci`, `npm run check`, existing Chromium QA with Playwright, and `node scripts/qa-inventory-postgres.js` with a local disposable `INVENTORY_TEST_DATABASE_URL` pointing at database inventory_test only.

## Rollback

Before rollout, record live commit, deployment ID and a verified database snapshot. Stop writes if a stock discrepancy is suspected. For code regressions, revert the inventory release merge commit on main and deploy the known-good revision through the existing Render pipeline. Do not blindly restore an old DB snapshot: orders placed after the snapshot would be lost. Retain stock_movements and inventory_release_events as accounting records. A rollback to pre-ledger code must disable incompatible partial-restoration and expiry processing, and reconcile all partially restored or expired orders before allowing further cancellations. Only remove triggers in a reviewed migration after reconciling the ledger and order reservations; do not delete audit tables. Verify /health, catalogue, checkout, variant quantities and order restoration before reopening writes.
