const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const test = require("node:test");
const {
  DisallowedUpstreamUrlError,
  UpstreamResponseTooLargeError,
  fetchIcsText,
} = require("../dist/modules/upstream-fetch.js");

function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
}

test("bounds upstream fetches and revalidates redirects", async () => {
  const observedRequests = [];
  const server = createServer((req, res) => {
    observedRequests.push({ host: req.headers.host, path: req.url });

    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "/calendar" });
      res.end();
      return;
    }

    if (req.url === "/blocked-redirect") {
      res.writeHead(302, { Location: "http://not-allowed.invalid/calendar" });
      res.end();
      return;
    }

    if (req.url === "/loop") {
      res.writeHead(302, { Location: "/loop" });
      res.end();
      return;
    }

    if (req.url === "/large") {
      res.end(Buffer.alloc(1024 * 1024 + 1, "x"));
      return;
    }

    if (req.url === "/slow") {
      const timer = setTimeout(() => res.end("late"), 2_000);
      res.on("close", () => clearTimeout(timer));
      return;
    }

    res.end("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n");
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });

  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const environment = {
    ALLOWED_HOSTS: ["127.0.0.1"],
    ENABLE_HTTP: true,
    UPSTREAM_TIMEOUT_SECONDS: 1,
    MAX_RESPONSE_SIZE_MIB: 1,
  };
  const origin = `http://127.0.0.1:${address.port}`;

  try {
    assert.match(
      await fetchIcsText(new URL("/redirect", origin), environment),
      /BEGIN:VCALENDAR/,
    );
    await assert.rejects(
      fetchIcsText(new URL("/blocked-redirect", origin), environment),
      DisallowedUpstreamUrlError,
    );
    assert.deepEqual(observedRequests.slice(0, 2), [
      { host: `127.0.0.1:${address.port}`, path: "/redirect" },
      { host: `127.0.0.1:${address.port}`, path: "/calendar" },
    ]);

    await fetchIcsText(new URL("/calendar?view=week#fragment", origin), environment);
    assert.deepEqual(observedRequests[3], {
      host: `127.0.0.1:${address.port}`,
      path: "/calendar?view=week",
    });

    await assert.rejects(
      fetchIcsText(
        new URL(`http://user:pass@127.0.0.1:${address.port}/calendar`),
        environment,
      ),
      DisallowedUpstreamUrlError,
    );
    await assert.rejects(fetchIcsText(new URL("/loop", origin), environment), /redirects/);
    await assert.rejects(
      fetchIcsText(new URL("/large", origin), environment),
      UpstreamResponseTooLargeError,
    );
    await assert.rejects(fetchIcsText(new URL("/slow", origin), environment));
  } finally {
    await closeServer(server);
  }
});
