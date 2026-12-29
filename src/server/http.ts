import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";

export type Handler = (request: Request) => Promise<Response>;

/** Connects a standard Request/Response handler to Node's server, streaming both ways. */
export function forNode(handler: Handler) {
  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    try {
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers)) if (value !== undefined) headers.set(name, String(value));
      const hasBody = req.method !== "GET" && req.method !== "HEAD";
      const response = await handler(new Request(new URL(req.url ?? "/", "http://stet.local"), {
        method: req.method ?? "GET", headers,
        ...(hasBody ? { body: Readable.toWeb(req) as unknown as ReadableStream, duplex: "half" } : {}),
      } as RequestInit));
      res.writeHead(response.status, Object.fromEntries(response.headers));
      if (response.body) for await (const chunk of response.body) if (!res.write(chunk)) await new Promise((r) => { res.once("drain", r); res.once("close", r); });
      res.end();
    } catch (error) {
      console.error(error);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  };
}
