# Authentication setup

This app uses Better Auth with GitHub and Google OAuth. Google sign-in works with Google accounts, including Gmail accounts.

## Environment variables

Set the values from `.env.example` in your local environment and in your deployment. Keep OAuth client secrets private. A local `BETTER_AUTH_SECRET` has been generated in `.env`; use a separate random secret for each deployed environment.

Create OAuth apps with these callback URLs:

- GitHub: `http://localhost:3000/api/auth/callback/github`
- Google: `http://localhost:3000/api/auth/callback/google`

Replace `localhost:3000` with your deployed app's origin when configuring production OAuth apps. Set `BETTER_AUTH_URL` to that same origin.

## Database

The Better Auth tables are defined in `src/app/db/auth-schema.ts` and included by the existing Drizzle schema. The migration in `src/db/migrations/20261127191841_spotty_excalibur` has been applied to the database configured in this workspace. Apply pending migrations with `npm run db:migrate` in each additional environment.
