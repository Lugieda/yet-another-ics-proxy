import { env } from "node:process";

export interface IEnvironment {
  ENABLE_HTTP: boolean;
  ALLOWED_HOSTS: string[];
  UPSTREAM_TIMEOUT_SECONDS: number;
  MAX_RESPONSE_SIZE_MIB: number;
}

const MIB_IN_BYTES = 1024 * 1024;
const MAX_TIMEOUT_SECONDS = Math.floor(2_147_483_647 / 1000);
const MAX_RESPONSE_SIZE_MIB = Math.floor(Number.MAX_SAFE_INTEGER / MIB_IN_BYTES);

function positiveInteger(
  name: string,
  value: string | undefined,
  defaultValue: number,
  maximum: number,
): number {
  if (value === undefined) {
    return defaultValue;
  }

  const parsed = Number(value.trim());
  if (
    !/^[1-9]\d*$/.test(value.trim()) ||
    !Number.isSafeInteger(parsed) ||
    parsed > maximum
  ) {
    throw new Error(`${name} must be a positive integer no greater than ${maximum}.`);
  }

  return parsed;
}

export function createEnvironment(source: NodeJS.ProcessEnv): IEnvironment {
  const enabledHttpValue = source.ENABLE_HTTP?.trim().toLowerCase();
  if (
    source.ENABLE_HTTP !== undefined &&
    enabledHttpValue !== "true" &&
    enabledHttpValue !== "false"
  ) {
    throw new Error("ENABLE_HTTP must be either 'true' or 'false'.");
  }

  const rawAllowedHosts = (source.ALLOWED_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean);

  if (rawAllowedHosts.length === 0) {
    throw new Error("ALLOWED_HOSTS must contain at least one hostname.");
  }

  const allowedHosts = rawAllowedHosts.map((host) => {
    if (
      (host.startsWith("[") && !host.endsWith("]")) ||
      (!host.startsWith("[") && host.includes(":"))
    ) {
      throw new Error(`ALLOWED_HOSTS contains an invalid hostname: ${host}`);
    }

    let parsedHost: URL;
    try {
      parsedHost = new URL(`https://${host}`);
    } catch {
      throw new Error(`ALLOWED_HOSTS contains an invalid hostname: ${host}`);
    }

    if (
      parsedHost.username ||
      parsedHost.password ||
      parsedHost.port ||
      parsedHost.pathname !== "/" ||
      parsedHost.search ||
      parsedHost.hash
    ) {
      throw new Error(`ALLOWED_HOSTS contains an invalid hostname: ${host}`);
    }

    return parsedHost.hostname.toLowerCase();
  });

  return {
    ENABLE_HTTP: enabledHttpValue === "true",
    ALLOWED_HOSTS: allowedHosts,
    UPSTREAM_TIMEOUT_SECONDS: positiveInteger(
      "UPSTREAM_TIMEOUT_SECONDS",
      source.UPSTREAM_TIMEOUT_SECONDS,
      15,
      MAX_TIMEOUT_SECONDS,
    ),
    MAX_RESPONSE_SIZE_MIB: positiveInteger(
      "MAX_RESPONSE_SIZE_MIB",
      source.MAX_RESPONSE_SIZE_MIB,
      10,
      MAX_RESPONSE_SIZE_MIB,
    ),
  };
}

export const Environment = createEnvironment(env);
