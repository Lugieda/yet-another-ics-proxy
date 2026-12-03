const assert = require("node:assert/strict");
const test = require("node:test");

process.env.ALLOWED_HOSTS = "localhost";
const { createEnvironment } = require("../dist/modules/environment.js");

test("uses documented defaults for upstream limits", () => {
  const environment = createEnvironment({ ALLOWED_HOSTS: "Example.com" });

  assert.equal(environment.UPSTREAM_TIMEOUT_SECONDS, 15);
  assert.equal(environment.MAX_RESPONSE_SIZE_MIB, 10);
  assert.deepEqual(environment.ALLOWED_HOSTS, ["example.com"]);
});

test("rejects an empty or malformed host allowlist", () => {
  assert.throws(() => createEnvironment({ ALLOWED_HOSTS: " , " }), /ALLOWED_HOSTS/);
  assert.throws(() => createEnvironment({ ALLOWED_HOSTS: "example.com/path" }), /ALLOWED_HOSTS/);
  assert.throws(() => createEnvironment({ ALLOWED_HOSTS: "example.com:443" }), /ALLOWED_HOSTS/);
});

test("rejects malformed or non-positive limit and boolean values", () => {
  assert.throws(
    () => createEnvironment({ ALLOWED_HOSTS: "example.com", UPSTREAM_TIMEOUT_SECONDS: "0" }),
    /UPSTREAM_TIMEOUT_SECONDS/,
  );
  assert.throws(
    () => createEnvironment({ ALLOWED_HOSTS: "example.com", MAX_RESPONSE_SIZE_MIB: "1.5" }),
    /MAX_RESPONSE_SIZE_MIB/,
  );
  assert.throws(
    () => createEnvironment({ ALLOWED_HOSTS: "example.com", ENABLE_HTTP: "yes" }),
    /ENABLE_HTTP/,
  );
});
