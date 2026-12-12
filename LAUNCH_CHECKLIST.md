# Launch checklist

Manual steps before and after launch. The code-side work (security, CI,
deployment, observability, tests) is done; these are the things only an
operator can do or check.

## Before launch

### Secrets
- [ ] Rotate `PDF_PROCESSOR_TOKEN` (it was shared during setup). Generate with
      `python -c "import secrets; print(secrets.token_hex(32))"` and set the
      same value in **Render**, **Vercel** (then redeploy) and the local
      **Docling container** (`docker rm -f docling`, then recreate it).
      Also update `PDF_PROCESSOR_TOKEN` in your local `.env` and restart the
      local app, or the Docling container will reject its requests.
- [ ] Regenerate the **Render deploy hook** (Render → service → Settings) and
      update the `RENDER_DEPLOY_HOOK_URL` GitHub secret.
- [ ] Check no real secret uses a `NEXT_PUBLIC_` prefix in Vercel (only
      `NEXT_PUBLIC_SENTRY_DSN` should, and it's safe to expose).

### Verify the live site
- [ ] `https://<your-app>.vercel.app/api/health` returns `"status":"ok"`;
      `?db=1` also shows `"database":"ok"`.
- [ ] Sign in with GitHub and with Google.
- [ ] Ask a question about a known document: answer with sources.
- [ ] Ask an off-topic question: "No relevant material found".
- [ ] Upload a small PDF: success message names the extractor.
- [ ] **Delete account** end to end with a throwaway account: sign in, upload
      a PDF, ask a question, then Profile → Delete account. Afterwards the
      account can't sign in to the old data, and the admin dashboard counts
      drop accordingly.
- [ ] Admin dashboard: storage meter shows, PDF extraction panel shows pypdf
      online, and 6 wrong passwords in a row give "Too many sign-in attempts".

### Monitoring
- [ ] Sentry: trigger a test error in the browser console on the live site
      (`setTimeout(() => { throw new Error("Sentry test") })`) and confirm the
      event has no IP address, cookies, headers, request body or breadcrumbs.
- [ ] Sentry → Project Settings → Client Keys → **Allowed Domains**: your
      Vercel domain.
- [ ] UptimeRobot (or similar): HTTP monitor on `/api/health`, every 5
      minutes, with email alerts. (This also keeps the Render processor warm.)

### Data
- [ ] Neon: know how to restore. The free plan keeps a short point-in-time
      restore window; check its length in the Neon console, and take a branch
      snapshot before risky migrations.
- [ ] Run `npm run eval:rag` against the dev branch and keep the result as the
      launch baseline.

## After launch

- [ ] Watch the admin storage meter. At 70%, move stored PDFs to object
      storage (deferred phase 4).
- [ ] Watch for "The assistant has reached its daily usage limit" reports;
      raise `AI_DAILY_QUESTION_LIMIT` in Vercel if real usage needs it, then
      redeploy (environment changes only apply to new deployments).
- [ ] Add real user questions to `evals/rag-cases.json`, especially ones the
      app got wrong, and re-run the eval after search changes. The file is in
      git history permanently, so remove names, contact details and anything
      identifying first, or write a similar question of your own instead.
- [ ] Fix the Docling extraction dropping the letter "s" in some PDFs
      ("stati tic"), then re-index those documents and re-run the eval.
- [ ] Known issue: migrating a brand-new, empty database fails, because
      `20261204210000_add_retrieval_metadata` and `20261205174041_slow_ares`
      both create `documents` (the second without `IF NOT EXISTS`). Existing
      dev and production databases are unaffected: both were applied long ago.
      Fix the historical migrations and test the full sequence on an empty
      Neon branch before relying on a from-scratch setup.
- [ ] Re-run migrations on the dev branch first, then production:
      `$env:DATABASE_URL = "<production URL>"; npm run db:migrate; Remove-Item Env:DATABASE_URL`.
