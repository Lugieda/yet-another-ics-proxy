import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const image = process.env.DOCKER_IMAGE?.trim() || "yet-another-ics-proxy";
const platform = process.env.DOCKER_PLATFORM || "linux/amd64";
const containerName = `ics-proxy-e2e-${platform.replace("/", "-")}-${process.pid}`;
const fixtureIcs = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "DTSTART;TZID=Eastern Standard Time:20261203T100000",
  "X-MICROSOFT-CDO-BUSYSTATUS:BUSY",
  "SUMMARY:Docker image E2E",
  "END:VEVENT",
  "END:VCALENDAR",
  "",
].join("\r\n");
const fixtureRequests = [];
let fixtureServer;
let fixturePort;
let containerStarted = false;

if (!["linux/amd64", "linux/arm64"].includes(platform)) {
  throw new Error(`Unsupported E2E platform: ${platform}`);
}

async function docker(args) {
  const { stdout } = await execFileAsync("docker", args, {
    encoding: "utf8",
    timeout: 60_000,
  });
  return stdout.trim();
}

async function waitForStatus(port) {
  const deadline = Date.now() + 30_000;
  let lastError = "Container did not respond";

  while (Date.now() < deadline) {
    let response;
    try {
      response = await fetch(`http://127.0.0.1:${port}/status`, {
        signal: AbortSignal.timeout(2_000),
      });
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      await new Promise((resolve) => setTimeout(resolve, 500));
      continue;
    }

    if (response.status === 200) {
      return;
    }

    lastError = `GET /status returned HTTP ${response.status}`;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error(`Timed out waiting for the container status endpoint: ${lastError}`);
}

async function waitForHealthy() {
  const deadline = Date.now() + 30_000;

  while (Date.now() < deadline) {
    const health = await docker([
      "inspect",
      "--format",
      "{{if .State.Health}}{{.State.Health.Status}}{{else}}missing{{end}}",
      containerName,
    ]);

    if (health === "healthy") {
      return;
    }
    if (health === "unhealthy" || health === "missing") {
      throw new Error(`Container health check reported ${health}.`);
    }

    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  throw new Error("Timed out waiting for the Docker health check.");
}

async function logContainerAfterFailure() {
  if (!containerStarted) {
    return;
  }

  try {
    console.error("Container logs:\n" + (await docker(["logs", containerName])));
  } catch (error) {
    console.error("Unable to retrieve container logs:", error);
  }
}

async function stopContainer() {
  if (!containerStarted) {
    return;
  }

  try {
    await docker(["rm", "--force", containerName]);
  } finally {
    containerStarted = false;
  }
}

async function withContainer(environment, test) {
  const args = [
    "run",
    "--detach",
    "--name",
    containerName,
    "--platform",
    platform,
    "--publish",
    "127.0.0.1::3000",
    "--add-host",
    "host.docker.internal:host-gateway",
    "--health-interval",
    "2s",
    "--health-start-period",
    "0s",
    "--health-retries",
    "5",
  ];

  for (const [name, value] of Object.entries(environment)) {
    args.push("--env", `${name}=${value}`);
  }
  args.push(image);

  try {
    await docker(args);
    containerStarted = true;

    const portMapping = await docker(["port", containerName, "3000/tcp"]);
    const hostPort = Number(portMapping.slice(portMapping.lastIndexOf(":") + 1));
    if (!Number.isInteger(hostPort) || hostPort <= 0) {
      throw new Error(`Invalid Docker port mapping: ${portMapping}`);
    }

    await waitForStatus(hostPort);
    await waitForHealthy();
    return await test(`http://127.0.0.1:${hostPort}`);
  } catch (error) {
    await logContainerAfterFailure();
    throw error;
  } finally {
    await stopContainer();
  }
}

function proxyUrl(origin, uri) {
  const url = new URL("/", origin);
  if (uri !== undefined) {
    url.searchParams.set("uri", uri);
  }
  return url;
}

describe(`built Docker image (${platform})`, () => {
  beforeAll(async () => {
    fixtureServer = createServer((req, res) => {
      fixtureRequests.push(req.url);
      if (req.url === "/calendar.ics") {
        res.writeHead(200, { "Content-Type": "text/calendar; charset=utf-8" });
        res.end(fixtureIcs);
        return;
      }

      if (req.url === "/unavailable.ics") {
        res.writeHead(503, { "Content-Type": "text/plain" });
        res.end("Upstream unavailable");
        return;
      }

      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
    });

    await new Promise((resolve, reject) => {
      fixtureServer.once("error", reject);
      fixtureServer.listen(0, "0.0.0.0", resolve);
    });

    const address = fixtureServer.address();
    if (!address || typeof address === "string") {
      throw new Error("Unable to determine the local ICS fixture port.");
    }
    fixturePort = address.port;
  }, 10_000);

  afterAll(async () => {
    if (fixtureServer?.listening) {
      await new Promise((resolve, reject) => {
        fixtureServer.close((error) => (error ? reject(error) : resolve()));
      });
    }
  });

  it(
    "enforces the default HTTP and host restrictions independently",
    async () => {
      await withContainer({ ALLOWED_HOSTS: "host.docker.internal" }, async (origin) => {
        const denied = await fetch(
          proxyUrl(origin, `http://host.docker.internal:${fixturePort}/calendar.ics`),
        );
        expect(denied.status).toBe(403);
        expect(fixtureRequests).toHaveLength(0);
      });

      await withContainer({ ENABLE_HTTP: "true" }, async (origin) => {
        const denied = await fetch(
          proxyUrl(origin, `http://host.docker.internal:${fixturePort}/calendar.ics`),
        );
        expect(denied.status).toBe(403);
        expect(fixtureRequests).toHaveLength(0);
      });
    },
    150_000,
  );

  it(
    "proxies calendars and handles invalid requests and upstream failures",
    async () => {
      await withContainer(
        {
          ENABLE_HTTP: "true",
          ALLOWED_HOSTS: "host.docker.internal",
        },
        async (origin) => {
          const status = await fetch(`${origin}/status`);
          expect(status.status).toBe(200);
          expect(await status.text()).toBe("yet-another-ics-proxy is running");

          const response = await fetch(
            proxyUrl(origin, `http://host.docker.internal:${fixturePort}/calendar.ics`),
          );
          const body = await response.text();

          expect(response.status).toBe(200);
          expect(response.headers.get("content-type")).toMatch(
            /^text\/calendar;\s*charset=utf-8$/i,
          );
          expect(response.headers.get("content-disposition")).toBe(
            'attachment; filename="calendar.ics"',
          );
          expect(body).toContain("DTSTART;TZID=America/New_York:20261203T100000");
          expect(body).not.toContain("X-MICROSOFT-");

          expect((await fetch(proxyUrl(origin))).status).toBe(400);
          expect(
            (
              await fetch(
                proxyUrl(origin, `http://untrusted.invalid:${fixturePort}/calendar.ics`),
              )
            ).status,
          ).toBe(403);
          expect(
            (
              await fetch(
                proxyUrl(origin, `ftp://host.docker.internal:${fixturePort}/calendar.ics`),
              )
            ).status,
          ).toBe(403);
          expect(
            (
              await fetch(
                proxyUrl(origin, `http://host.docker.internal:${fixturePort}/unavailable.ics`),
              )
            ).status,
          ).toBe(500);
          expect((await fetch(`${origin}/not-found`)).status).toBe(404);
          expect(fixtureRequests).toEqual(["/calendar.ics", "/unavailable.ics"]);
        },
      );
    },
    150_000,
  );
});
