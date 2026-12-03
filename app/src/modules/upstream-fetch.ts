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
  const protocolAllowed =
    url.protocol === "https:" || (environment.ENABLE_HTTP && url.protocol === "http:");

  return protocolAllowed && environment.ALLOWED_HOSTS.includes(url.hostname.toLowerCase());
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
    if (!isAllowedUpstreamUrl(url, environment)) {
      throw new DisallowedUpstreamUrlError();
    }

    // codeql[js/request-forgery] - url is revalidated against the allowlist
    // immediately above and again whenever a redirect destination is followed.
    const response = await fetch(url, { redirect: "manual", signal });
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get("location");
      if (!location) {
        await response.body?.cancel();
        throw new Error("The upstream redirect did not include a Location header.");
      }

      if (redirects >= MAX_REDIRECTS) {
        await response.body?.cancel();
        throw new Error("The upstream exceeded the maximum number of redirects.");
      }

      let destination: URL;
      try {
        destination = new URL(location, url);
      } catch {
        await response.body?.cancel();
        throw new Error("The upstream returned an invalid redirect destination.");
      }

      await response.body?.cancel();
      if (!isAllowedUpstreamUrl(destination, environment)) {
        throw new DisallowedUpstreamUrlError();
      }

      url = destination;
      redirects += 1;
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(
        `Upstream server responded with: ${response.status} ${response.statusText}`,
      );
    }

    return readResponseText(response, maxBytes);
  }
}

async function readResponseText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return "";
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytesRead = 0;
  let text = "";

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        return text + decoder.decode();
      }

      bytesRead += value.byteLength;
      if (bytesRead > maxBytes) {
        await reader.cancel();
        throw new UpstreamResponseTooLargeError();
      }

      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.releaseLock();
  }
}
