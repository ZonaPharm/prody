# prody-backup-trigger (Cloudflare Worker)

Starts the GitHub Action „Пълен бекъп на базата“ every night on time, because
GitHub's own schedule comes hours late. Logic and reasons: top of `worker.js`.

- Runs: every hour 00:45–05:45 UTC; starts the backup only if tonight (since
  00:00 UTC) has no running or successful run, at most 3 tries a night.
- Secret: `GITHUB_ACTIONS_TOKEN` (saved as `GITHIB_ACTIONS_TOKEN` on 11.12.2026; both names work) (Cloudflare → Workers & Pages →
  prody-backup-trigger → Settings → Variables and Secrets, type Secret). A
  fine-grained GitHub token, resource owner ZonaPharm, only the `prody`
  repository, Repository permissions → Actions: Read and write. When it expires,
  nights go missing and the app's usual alert (03:00 UTC, Discord + e-mail) says
  so: make a new token and replace the secret.
- Log: Cloudflare → the Worker → Observability (a refused start includes GitHub's own message; one JSON line per run:
  `started`, `wait`, `done`, `give_up`, `none` or `error` with the reason).
- Deploy after a change: `npx wrangler deploy` in this folder (keeps the secret),
  or the Cloudflare API upload with the same cron.
- Tests: `src/lib/backup-trigger-worker.test.ts` (`npm test`).
