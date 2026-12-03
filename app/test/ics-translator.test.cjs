const assert = require("node:assert/strict");
const test = require("node:test");
const { icsTranslator } = require("../dist/modules/ics-translator.js");

test("translates Windows timezones and removes Microsoft properties", () => {
  const input = [
    "BEGIN:VCALENDAR",
    "DTSTART;TZID=Eastern Standard Time:20261203T100000",
    "X-MICROSOFT-CDO-BUSYSTATUS:BUSY",
    "END:VCALENDAR",
  ].join("\r\n");

  const result = icsTranslator(input);

  assert.match(result, /DTSTART;TZID=America\/New_York:20261203T100000/);
  assert.doesNotMatch(result, /X-MICROSOFT-/);
});
