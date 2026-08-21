export interface RequestContext {
  readonly method: string;
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly query: URLSearchParams;
  readonly body: unknown;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly ip: string;
  readonly requestId: string;
}

export interface HttpResponse {
  readonly status: number;
  readonly body?: unknown;
  readonly headers?: Readonly<Record<string, string>>;
  /** Set for redirects; `body` is ignored when present. */
  readonly location?: string;
}

export type Handler = (ctx: RequestContext) => Promise<HttpResponse> | HttpResponse;

interface Route {
  readonly method: string;
  readonly segments: readonly string[];
  readonly handler: Handler;
  readonly pattern: string;
}

/** Minimal path router: literal segments plus `:name` parameters. */
export class Router {
  private readonly routes: Route[] = [];

  add(method: string, pattern: string, handler: Handler): this {
    this.routes.push({
      method: method.toUpperCase(),
      pattern,
      segments: pattern.split('/').filter(Boolean),
      handler,
    });
    return this;
  }

  get(pattern: string, handler: Handler): this { return this.add('GET', pattern, handler); }
  post(pattern: string, handler: Handler): this { return this.add('POST', pattern, handler); }
  delete(pattern: string, handler: Handler): this { return this.add('DELETE', pattern, handler); }

  match(method: string, path: string): { route: Route; params: Record<string, string> } | null {
    const parts = path.split('/').filter(Boolean);
    let pathMatchedButNotMethod = false;

    for (const route of this.routes) {
      if (route.segments.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let matched = true;
      for (const [index, segment] of route.segments.entries()) {
        const part = parts[index] as string;
        if (segment.startsWith(':')) {
          params[segment.slice(1)] = decodeURIComponent(part);
        } else if (segment !== part) {
          matched = false;
          break;
        }
      }
      if (!matched) continue;
      if (route.method !== method.toUpperCase()) {
        pathMatchedButNotMethod = true;
        continue;
      }
      return { route, params };
    }

    // Distinguish 405 from 404 so clients get an actionable error.
    if (pathMatchedButNotMethod) {
      return {
        route: {
          method,
          pattern: path,
          segments: [],
          handler: () => ({
            status: 405,
            body: { error: { code: 'method_not_allowed', message: `${method} is not allowed here` } },
          }),
        },
        params: {},
      };
    }
    return null;
  }
}
