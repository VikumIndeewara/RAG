/**
 * Removes personal data from a Sentry event before it is sent: the user's
 * identity and IP address, cookies, headers, query strings, request bodies,
 * breadcrumbs and stack-frame local variables. Runs on every event, so privacy doesn't depend
 * on the SDK's data-collection defaults, which changed between versions.
 *
 * Kept free of SDK imports so it can be unit-tested.
 */
type ScrubbableEvent = {
  user?: unknown;
  breadcrumbs?: unknown;
  request?: { url?: string; cookies?: unknown; headers?: unknown; data?: unknown; query_string?: unknown; env?: unknown };
  exception?: { values?: { stacktrace?: { frames?: { vars?: unknown }[] } }[] };
};

export function scrubEvent<T extends ScrubbableEvent>(event: T): T {
  delete event.user;
  // Breadcrumbs record UI clicks and console output, which can include
  // attachment filenames (e.g. "Remove my-notes.pdf") or error messages.
  delete event.breadcrumbs;
  if (event.request) {
    delete event.request.cookies;
    delete event.request.headers;
    delete event.request.data;
    delete event.request.query_string;
    delete event.request.env;
    if (event.request.url) event.request.url = event.request.url.split("?")[0];
  }
  for (const value of event.exception?.values ?? []) {
    for (const frame of value.stacktrace?.frames ?? []) delete frame.vars;
  }
  return event;
}
