import { request } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import type { Env } from "../worker/core.ts";

export const fetchPublicConnector: NonNullable<Env["CONNECTOR_FETCH"]> = (url, options, addresses) =>
  new Promise((resolve, reject) => {
    const req = request(url, {
      method: options.method,
      headers: Object.fromEntries(new Headers(options.headers).entries()),
      signal: options.signal ?? undefined,
      agent: false,
      lookup: (_host, opts, done) => {
        const resolved = addresses.map((address) => ({ address, family: isIP(address) }));
        if (opts.all) done(null, resolved);
        else done(null, resolved[0].address, resolved[0].family);
      },
    }, (response) => {
      const headers = new Headers();
      for (const [name, value] of Object.entries(response.headers)) {
        if (value) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
      }
      const status = response.statusCode ?? 502;
      const noBody = options.method === "HEAD" || [204, 205, 304].includes(status);
      if (noBody) response.resume();
      resolve(new Response(noBody ? null : Readable.toWeb(response) as ReadableStream, { status, headers }));
    });
    req.on("error", reject);
    req.end(typeof options.body === "string" ? options.body : undefined);
  });
