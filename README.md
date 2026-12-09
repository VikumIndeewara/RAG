This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
# Admin Google Drive imports

The admin dashboard can index every PDF in a Google Drive folder using a durable Vercel Workflow. Configure `GOOGLE_DRIVE_SERVICE_ACCOUNT_EMAIL` and `GOOGLE_DRIVE_SERVICE_ACCOUNT_PRIVATE_KEY` in the Next.js/Vercel environment, enable the Google Drive API for the service account's project, and share each source folder with the service account email as a viewer. Store the private key with its line breaks escaped as `\\n` when entering it in an environment variable.

Set `PDF_PROCESSOR_URL` to the reachable FastAPI processor URL and `PDF_PROCESSOR_TOKEN` to a shared secret of at least 32 characters (both are required in production, and the production URL must use `https://`, such as the Cloud Run service URL, because every request carries the token). The processor must be started with the same `PDF_PROCESSOR_TOKEN`. The processor must provide `/extract-pdf` and `/embed-batch`; configure its embedding provider as described in `src/services/pdf-processor/README.md`. Apply `src/db/migrations/20261208120000_bulk_drive_import/migration.sql` before starting imports. Vercel deployments must use the `withWorkflow` Next.js integration already configured in `next.config.ts`.

Imports are limited to one active batch at a time and process at most three PDFs concurrently. Transient network, rate-limit, and server failures retry up to three times with a short backoff. Indexed files are persisted by Drive file ID and skipped on later runs; the dashboard can retry only failed files from a completed batch. Drive-imported documents have no user owner and are included in every signed-in user's resource search.
