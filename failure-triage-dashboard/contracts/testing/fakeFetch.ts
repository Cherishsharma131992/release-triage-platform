export interface Call {
  url: URL;
  method: string;
  headers: Record<string, string>;
  /** Request body: parsed JSON, the FormData itself, or undefined. */
  body: unknown;
}

/** Routes requests by pathname to canned JSON responses; unmatched paths return 404. */
export function fakeFetch(routes: Record<string, (url: URL, call: Call) => unknown>) {
  const calls: Call[] = [];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const raw = init?.body;
    const body = typeof raw === 'string' ? JSON.parse(raw) : raw ?? undefined;
    const call: Call = { url, method: init?.method ?? 'GET', headers: (init?.headers ?? {}) as Record<string, string>, body };
    calls.push(call);
    const route = Object.keys(routes).find((p) => url.pathname.endsWith(p));
    if (!route) return new Response(JSON.stringify({ message: 'not found' }), { status: 404 });
    return new Response(JSON.stringify(routes[route](url, call)), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  return { impl, calls };
}
