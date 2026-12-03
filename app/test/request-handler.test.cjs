const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const test = require("node:test");

process.env.ALLOWED_HOSTS = "127.0.0.1";
process.env.ENABLE_HTTP = "true";
process.env.UPSTREAM_TIMEOUT_SECONDS = "2";
process.env.MAX_RESPONSE_SIZE_MIB = "1";
const { requestHandler } = require("../dist/modules/request-handler.js");

function listen(server) {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
}

function close(server) {
  return new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
    server.closeAllConnections();
  });
}

test("serves status, proxies calendars, and rejects unsafe or oversized upstreams", async () => {
  const fixture = createServer((req, res) => {
    if (req.url === "/calendar") {
      res.end(
        [
          "BEGIN:VCALENDAR",
          "VERSION:2.0",
          "BEGIN:VEVENT",
          "DTSTART;TZID=Eastern Standard Time:20261203T100000",
          "X-MICROSOFT-CDO-BUSYSTATUS:BUSY",
          "END:VEVENT",
          "END:VCALENDAR",
          "",
        ].join("\r\n"),
      );
      return;
    }

    if (req.url === "/blocked-redirect") {
      res.writeHead(302, { Location: "http://not-allowed.invalid/calendar" });
      res.end();
      return;
    }

    if (req.url === "/large") {
      res.end(Buffer.alloc(1024 * 1024 + 1, "x"));
      return;
    }

    res.writeHead(404);
    res.end();
  });
  const app = createServer(requestHandler);

  await listen(fixture);
  await listen(app);

  const fixtureAddress = fixture.address();
  const appAddress = app.address();
  assert.ok(fixtureAddress && typeof fixtureAddress !== "string");
  assert.ok(appAddress && typeof appAddress !== "string");
  const fixtureOrigin = `http://127.0.0.1:${fixtureAddress.port}`;
  const appOrigin = `http://127.0.0.1:${appAddress.port}`;

  try {
    const status = await fetch(`${appOrigin}/status`);
    assert.equal(status.status, 200);
    assert.equal(await status.text(), "yet-another-ics-proxy is running");

    const calendar = await fetch(
      `${appOrigin}/?uri=${encodeURIComponent(`${fixtureOrigin}/calendar`)}`,
    );
    const calendarBody = await calendar.text();
    assert.equal(calendar.status, 200);
    assert.match(calendarBody, /DTSTART;TZID=America\/New_York:20261203T100000/);
    assert.doesNotMatch(calendarBody, /X-MICROSOFT-/);

    const blockedRedirect = await fetch(
      `${appOrigin}/?uri=${encodeURIComponent(`${fixtureOrigin}/blocked-redirect`)}`,
    );
    assert.equal(blockedRedirect.status, 403);

    const oversized = await fetch(
      `${appOrigin}/?uri=${encodeURIComponent(`${fixtureOrigin}/large`)}`,
    );
    assert.equal(oversized.status, 500);
  } finally {
    await Promise.all([close(fixture), close(app)]);
  }
});
