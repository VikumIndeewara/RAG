import { scrubEvent } from "./scrub-event";

/**
 * Shared Sentry settings. Error tracking is off unless NEXT_PUBLIC_SENTRY_DSN
 * is set, so local development and CI send nothing.
 *
 * Privacy: Sentry 11 collects everything by default (its old sendDefaultPii
 * switch no longer exists), so every data category is turned off explicitly,
 * and scrubEvent strips anything that slips through. No IP addresses,
 * cookies, headers, query strings, request bodies, user details or local
 * variables are sent, so users' notes, questions and PDFs never leave the app.
 */
export const sentryOptions = {
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  enabled: Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN),
  environment: process.env.NEXT_PUBLIC_VERCEL_ENV ?? process.env.NODE_ENV,
  dataCollection: {
    userInfo: false,
    cookies: false,
    httpHeaders: false,
    httpBodies: [],
    urlQueryParams: false,
    stackFrameVariables: false,
    databaseQueryData: false,
    queues: false,
    graphQL: { document: false, variables: false },
    genAI: { inputs: false, outputs: false },
    mcp: { inputs: false, outputs: false },
  },
  beforeSend: scrubEvent,
  // Errors only; performance tracing would use up the free tier's quota.
  tracesSampleRate: 0,
};
