# Runbook
Operational notes for [[ACME Launch]].

## Load test
Run `k6 run checkout.js` against staging.example.com. Expect 200 requests per second.

## Rollback
1. Flip the `store.enabled` flag off.
2. Redeploy the last green build.
3. Post in the launch channel.
