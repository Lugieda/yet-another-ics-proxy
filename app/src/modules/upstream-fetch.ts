import { request as httpRequest } from "node:http";
import type { IncomingMessage, RequestOptions } from "node:http";
import { request as httpsRequest } from "node:https";
import type { IEnvironment } from "./environment";

const MIB_IN_BYTES = 1024 * 1024;
const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export class DisallowedUpstreamUrlError extends Error {
  constructor() {
    super("The upstream URL or redirect destination is not allowed.");
    this.name = "DisallowedUpstreamUrlError";
  }
}

export class UpstreamResponseTooLargeError extends Error {
  constructor() {
    super("The upstream response exceeded the configured size limit.");
    this.name = "UpstreamResponseTooLargeError";
  }
}

export function isAllowedUpstreamUrl(url: URL, environment: IEnvironment): boolean {
  return getAllowedHostname(url, environment) !== undefined;
}

export async function fetchIcsText(
  initialUrl: URL,
  environment: IEnvironment,
): Promise<string> {
  const signal = AbortSignal.timeout(environment.UPSTREAM_TIMEOUT_SECONDS * 1000);
  const maxBytes = environment.MAX_RESPONSE_SIZE_MIB * MIB_IN_BYTES;
  let url = initialUrl;
  let redirects = 0;

  while (true) {
    const hostname = getAllowedHostname(url, environment);
    if (!hostname) {
      throw new DisallowedUpstreamUrlError();
    }

    const response = await requestUpstream(url, hostname, signal);
    const status = response.statusCode ?? 0;
    if (REDIRECT_STATUSES.has(status)) {
      const locationHeader = response.headers.location;
      const location = Array.isArray(locationHeader) ? locationHeader[0] : locationHeader;
      if (!location) {
        response.destroy();
        throw new Error("The upstream redirect did not include a Location header.");
      }

      if (redirects >= MAX_REDIRECTS) {
        response.destroy();
        throw new Error("The upstream exceeded the maximum number of redirects.");
      }

      let destination: URL;
      try {
        destination = new URL(location, url);
      } catch {
        response.destroy();
        throw new Error("The upstream returned an invalid redirect destination.");
      }

      response.destroy();
      if (!isAllowedUpstreamUrl(destination, environment)) {
        throw new DisallowedUpstreamUrlError();
      }

      url = destination;
      redirects += 1;
      continue;
    }

    if (status < 200 || status >= 300) {
      response.destroy();
      throw new Error(
        `Upstream server responded with: ${status} ${response.statusMessage ?? ""}`,
      );
    }

    return readResponseText(response, maxBytes);
  }
}

function getAllowedHostname(url: URL, environment: IEnvironment): string | undefined {
  const protocolAllowed =
    url.protocol === "https:" || (environment.ENABLE_HTTP && url.protocol === "http:");

  if (!protocolAllowed || url.username || url.password) {
    return undefined;
  }

  return environment.ALLOWED_HOSTS.find(
    (hostname) => hostname.toLowerCase() === url.hostname.toLowerCase(),
  );
}

function requestUpstream(
  url: URL,
  allowedHostname: string,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  const hostname =
    allowedHostname.startsWith("[") && allowedHostname.endsWith("]")
      ? allowedHostname.slice(1, -1)
      : allowedHostname;
  const options: RequestOptions = {
    hostname,
    port: url.port || undefined,
    path: `${url.pathname}${url.search}`,
    method: "GET",
    signal,
  };

  return new Promise((resolve, reject) => {
    const request =
      url.protocol === "https:"
        ? httpsRequest(options, resolve)
        : httpRequest(options, resolve);

    request.once("error", reject);
    request.end();
  });
}

async function readResponseText(
  response: IncomingMessage,
  maxBytes: number,
): Promise<string> {
  const decoder = new TextDecoder();
  let bytesRead = 0;
  let text = "";

  for await (const chunk of response) {
    const value = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
    bytesRead += value.byteLength;
    if (bytesRead > maxBytes) {
      response.destroy();
      throw new UpstreamResponseTooLargeError();
    }

    text += decoder.decode(value, { stream: true });
  }

  return text + decoder.decode();
}
