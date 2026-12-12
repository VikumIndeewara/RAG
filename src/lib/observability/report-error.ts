import * as Sentry from "@sentry/nextjs";

/**
 * Logs a handled error and sends it to Sentry (when configured). Use in catch
 * blocks that return a friendly error response, which Sentry wouldn't
 * otherwise see. Pass only non-sensitive context: never question text,
 * document contents or credentials.
 */
export function reportError(error: unknown, context: { area: string } & Record<string, string | number | boolean | null>) {
  console.error(`[${context.area}]`, error instanceof Error ? { name: error.name, message: error.message } : error);
  Sentry.captureException(error, { tags: { area: context.area }, extra: context });
}
