import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** Local stub that speaks the upstream shape. Records what the relay asked for. */
export type FakeUpstream = {
  url: string;
  calls: { method: string; path: string; authorization: string | undefined }[];
  failNext: number | undefined;
  close(): Promise<void>;
};

export async function startFakeUpstream(): Promise<FakeUpstream> {
  const calls: FakeUpstream["calls"] = [];
  const state = { failNext: undefined as number | undefined };

  const server: Server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    calls.push({ method: req.method ?? "", path, authorization: req.headers.authorization });
    if (state.failNext) {
      const status = state.failNext;
      state.failNext = undefined;
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "internal upstream detail that must not reach clients" } }));
      return;
    }
    const body = JSON.stringify({
      object: "list",
      data: [
        { id: "meta-llama/Llama-3-8b", object: "model", type: "chat" },
        { id: "togethercomputer/m2r", object: "model" },
      ],
    });
    res.writeHead(200, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
    res.end(body);
  });

  server.listen(0);
  await new Promise((r) => server.once("listening", r));
  const port = (server.address() as AddressInfo).port;

  const fake: FakeUpstream = {
    url: `http://127.0.0.1:${port}`,
    calls,
    get failNext() {
      return state.failNext;
    },
    set failNext(status: number | undefined) {
      state.failNext = status;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
  return fake;
}
