import { IncomingMessage, ServerResponse } from "node:http";
import { icsTranslator } from "./ics-translator";
import { Environment } from "./environment";
import {
  DisallowedUpstreamUrlError,
  fetchIcsText,
  isAllowedUpstreamUrl,
} from "./upstream-fetch";

export async function requestHandler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  console.log(`Request Recieved: ${req.url}`);
  const reqUrl = new URL(req.url ?? "", `http://${req.headers.host}`);

  switch (reqUrl.pathname) {
    case "/":
      return handleProxyRequest(res, reqUrl.searchParams);
    case "/status":
      return handleStatusRequest(res);
    default:
      return handleNotFoundException(res);
  }
}

async function handleProxyRequest(
  res: ServerResponse,
  search: URLSearchParams,
) {
  const targetUri = search.get("uri");

  if (!targetUri) {
    return handleBadRequestException(res);
  }

  try {
    const url = new URL(targetUri);

    if (!isAllowedUpstreamUrl(url, Environment)) {
      console.log(`Forbidden URL: ${url}`);
      return handleForbiddenException(res);
    }

    console.log("Fetching URL:", url.toString());
    const ics = icsTranslator(await fetchIcsText(url, Environment));

    res.writeHead(200, {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="calendar.ics"',
      "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
    });

    res.end(ics);
  } catch (error) {
    if (error instanceof DisallowedUpstreamUrlError) {
      console.log("Rejected a disallowed upstream redirect.");
      return handleForbiddenException(res);
    }

    console.error("Failed to process ICS URI:", error);
    return handleInternalServerErrorException(res);
  }
}

function handleStatusRequest(res: ServerResponse) {
  res.writeHead(200, {
    "Content-Type": "text/plain",
    "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  });
  res.end("yet-another-ics-proxy is running");
}

function handleNotFoundException(res: ServerResponse) {
  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
}

function handleBadRequestException(res: ServerResponse) {
  res.writeHead(400, { "Content-Type": "text/plain" });
  res.end("Bad Request");
}

function handleInternalServerErrorException(res: ServerResponse) {
  res.writeHead(500, { "Content-Type": "text/plain" });
  res.end("Internal Server Error");
}

function handleForbiddenException(res: ServerResponse) {
  res.writeHead(403, { "Content-Type": "text/plain" });
  res.end("Forbidden");
}
