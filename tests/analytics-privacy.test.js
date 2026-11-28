// PostHog must never receive prescription details. Session replay stays off on every page,
// clicks are counted without the clicked element's text or link, and the app's own events
// carry only fields from a short list with no medicine, dose, chat text, or file name.
var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var vm = require("vm");

var root = path.join(__dirname, "..");
function read(file) {
  return fs.readFileSync(path.join(root, file), "utf8");
}

var FORBIDDEN = /drug|name|strength|dose|rxcui|frequency|quantity|file|text|message|content|seller_name/i;

test("session replay is off on both app copies and the product page", function () {
  ["prototype/index.html", "docs/prototype/index.html", "docs/index.html"].forEach(function (file) {
    var page = read(file);
    assert.match(page, /disable_session_recording:\s*true/, file + " keeps replay off");
    assert.doesNotMatch(page, /disable_session_recording:\s*false/, file);
    assert.doesNotMatch(page, /startSessionRecording\(/, file + " never starts a recording");
  });
});

test("clicks in the app are recorded without the element's text or link", function () {
  ["prototype/index.html", "docs/prototype/index.html"].forEach(function (file) {
    var page = read(file);
    assert.match(page, /mask_all_text:\s*true/, file);
    assert.match(page, /mask_all_element_attributes:\s*true/, file);
  });
});

test("every analytics event in the chat uses only the allowed fields", function () {
  var source = read("prototype/chat-ui.js");
  var allowed = JSON.parse(source.match(/var EVENT_FIELDS = (\[[^\]]*\]);/)[1]);
  allowed.forEach(function (field) {
    assert.doesNotMatch(field, FORBIDDEN, "the allowed list must not include " + field);
  });

  var calls = source.match(/\btrack\(/g).length - 1; // minus the function itself
  var pattern = /\btrack\(\s*"([a-z_]+)"\s*(?:,\s*\{([^{}]*)\})?\s*\)/g;
  var seen = 0;
  var match;
  while ((match = pattern.exec(source))) {
    seen += 1;
    var keys = (match[2] || "").match(/([A-Za-z_$][\w$]*)\s*:/g) || [];
    keys.forEach(function (key) {
      var field = key.replace(/\s*:$/, "");
      assert.ok(allowed.indexOf(field) !== -1, match[1] + " sends " + field + ", which is not on the allowed list");
    });
  }
  assert.equal(seen, calls, "every track() call is a plain call this test can read");
});

test("track() drops a medicine field even if a call passes one", function () {
  var source = read("prototype/chat-ui.js");
  var start = source.indexOf("  var EVENT_FIELDS");
  var end = source.indexOf("  function todayIso");
  var sent = [];
  var sandbox = { window: { posthog: { capture: function (name, props) { sent.push({ name: name, props: props }); } } } };
  vm.runInNewContext(source.slice(start, end) + "\nthis.track = track;", sandbox);
  sandbox.track("showed_result", {
    status: "suppliers",
    drug_name: "Lipitor",
    strength: "20 mg",
    rxcui: "617318",
    fileName: "rx1_simple.png",
    text: "I take Lipitor 20 mg",
    seller_id: { nested: "Lipitor" }
  });
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].props)), { status: "suppliers" });
  assert.equal(JSON.stringify(sent).indexOf("Lipitor"), -1);
  assert.equal(JSON.stringify(sent).indexOf("rx1_simple"), -1);
});
