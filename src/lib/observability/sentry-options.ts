/**
 * Shared Sentry settings. Error tracking is off unless NEXT_PUBLIC_SENTRY_DSN
 * is set, so local development and CI send nothing.
 *
 * Privacy: no default PII (cookies, IP addresses, user emails) and no request
 * bodies, so users' notes, questions and PDFs never leave the app.
 */
export const sentryOptions = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN),
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.NODE_ENV,
  sendDefaultPii: false,
  // Errors only; performance tracing would use up the free tier's quota.
  tracesSampleRate: 0,
};
