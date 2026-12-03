# yet-another-ics-proxy

A simple, lightweight, and stateless ICS proxy that converts Outlook-style ICS files into Google Calendar-compatible ICS content.

## Overview

`yet-another-ics-proxy` fetches an `.ics` file from a remote URL, translates Microsoft timezone identifiers to IANA timezones, removes proprietary Microsoft `X-` properties, and returns a cleaned ICS file for Google Calendar import.

## Features

- Stateless HTTP proxy
- Converts Windows timezone IDs to IANA timezones
- Strips Microsoft-specific `X-MICROSOFT-*` properties
- Supports simple health/status check
- Configurable via environment variables

## Environment Variables

- `ALLOWED_HOSTS` — comma-separated list of allowed target hostnames; only requests to these hosts are permitted
- `ENABLE_HTTP` — set to `true` to allow `http://` URLs; otherwise only `https://` is accepted
- `UPSTREAM_TIMEOUT_SECONDS` — total time allowed for an upstream request and its redirects (default: `15`)
- `MAX_RESPONSE_SIZE_MIB` — maximum upstream ICS response size in MiB (default: `10`)

`ALLOWED_HOSTS` must contain at least one valid hostname. Invalid boolean or limit values cause the application to fail at startup. Redirect destinations are checked against the same protocol and host restrictions as the original URL; at most five redirects are followed.

The proxy always listens on port `3000`. When running it in Docker, choose a host port with Docker's port mapping.

## Endpoints

- `GET /?uri=<remote_ics_url>`
  - Fetches and translates the ICS file from the provided `uri` query parameter
  - Returns `text/calendar; charset=utf-8` with `Content-Disposition: attachment; filename="calendar.ics"`
- `GET /status`
  - Returns plain text status: `yet-another-ics-proxy is running`

## Usage

1. Build the project:
   ```bash
   cd app
   npm ci
   npm run build
   ```
2. Run locally:
   ```bash
   npm start
   ```
   Set `ALLOWED_HOSTS`, `ENABLE_HTTP`, `UPSTREAM_TIMEOUT_SECONDS`, and `MAX_RESPONSE_SIZE_MIB` in your environment as needed. For `npm run start:dev`, copy `.env.example` to `.env` in `app/`.
3. Example request:
   ```bash
   curl "http://localhost:3000/?uri=https://example.com/calendar.ics"
   ```

Run the app tests with `npm test` from the `app/` directory.

## Docker

### Build image

```bash
docker build --platform linux/amd64 -t yet-another-ics-proxy .
```

ARM64 alternative:

```bash
docker build --platform linux/arm64 -t yet-another-ics-proxy .
```

### Test image

Install the E2E test dependencies, then run the same local-fixture test used by CI against the built image:

```bash
npm ci --prefix e2e
DOCKER_PLATFORM=linux/amd64 npm --prefix e2e run test:e2e
```

To test ARM64 instead, build with `--platform linux/arm64` and run:

```bash
DOCKER_PLATFORM=linux/arm64 npm --prefix e2e run test:e2e
```

CI tests both platforms. Pull requests and manual workflow runs test only; a push to `main` publishes the tested multi-platform image with `latest`, per-platform `sha-<full-SHA>-amd64` and `sha-<full-SHA>-arm64` tags, and the multi-platform manifest at `sha-<full-SHA>`. The current pipeline does not attach SBOM or provenance attestations.

### Run container

```bash
docker run -p 3000:3000 --name yet-another-ics-proxy yet-another-ics-proxy
```

## Docker Compose sample

```yaml
services:
  ics-proxy:
    container_name: yet-another-ics-proxy
    image: ghcr.io/lugieda/yet-another-ics-proxy:latest
    ports:
      - "3000:3000"
    environment:
      - ALLOWED_HOSTS=outlook.office365.com
      - ENABLE_HTTP=false
      - UPSTREAM_TIMEOUT_SECONDS=15
      - MAX_RESPONSE_SIZE_MIB=10
    restart: unless-stopped
```

## Project structure

- `app/package.json` — application scripts and dependencies
- `app/src/server.ts` — HTTP server bootstrap
- `app/src/modules/` — request handling, ICS translation, and environment parsing
- `app/.env.example` — local environment variable template
- `Dockerfile` — multi-stage Docker image build

## Requirements

- Node.js 26+

## Notes

- The proxy is intentionally lightweight and stateless: it does not cache or store remote ICS files.
- `ALLOWED_HOSTS` must include the hostname of the remote ICS source.
- If `ENABLE_HTTP` is not set to `true`, only `https://` sources are allowed.
- Use a valid, publicly reachable ICS URL for the `uri` parameter.
