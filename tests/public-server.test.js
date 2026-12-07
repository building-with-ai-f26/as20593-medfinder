// The published page on GitHub Pages calls the Render server. These checks cover where the page
// sends requests, which sites the server answers in a browser, and the health check.
var http = require("http");
var test = require("node:test");
var assert = require("node:assert/strict");
var fs = require("fs");
var path = require("path");
var config = require("../prototype/config.js");
var serverLib = require("../server.js");

test("the page calls its own server, and GitHub Pages calls the Render service", function () {
  assert.equal(config.apiBaseFor("building-with-ai-f26.github.io", ""), config.PUBLIC_SERVER);
  assert.equal(config.apiBaseFor("127.0.0.1", ""), "");
  assert.equal(config.apiBaseFor("as20593-medfinder.onrender.com", ""), "");
  assert.equal(config.apiBaseFor("localhost", "?api=http://127.0.0.1:8787"), "http://127.0.0.1:8787");
});

test("a public page ignores ?api=, so a link cannot send a prescription elsewhere", function () {
  assert.equal(config.apiBaseFor("building-with-ai-f26.github.io", "?api=https://evil.example"), config.PUBLIC_SERVER);
  assert.equal(config.apiBaseFor("127.0.0.1", "?api=https://evil.example"), "");
  assert.equal(config.apiBaseFor("127.0.0.1", "?api=http://127.0.0.1.evil.example"), "");
});

test("the Render service name matches the address the page calls", function () {
  var blueprint = fs.readFileSync(path.join(__dirname, "..", "render.yaml"), "utf8");
  var name = blueprint.match(/^\s+name:\s*(\S+)/m)[1];
  assert.equal(config.PUBLIC_SERVER, "https://" + name + ".onrender.com");
  assert.match(blueprint, /healthCheckPath: \/health/);
  assert.match(blueprint, /plan: free/);
});

function listen(server) {
  return new Promise(function (resolve) {
    server.listen(0, "127.0.0.1", function () { resolve(server.address().port); });
  });
}

function call(port, method, pathname, headers, body) {
  return new Promise(function (resolve, reject) {
    var req = http.request({ hostname: "127.0.0.1", port: port, method: method, path: pathname, headers: headers || {} }, function (response) {
      var chunks = [];
      response.on("data", function (chunk) { chunks.push(chunk); });
      response.on("end", function () {
        var text = Buffer.concat(chunks).toString("utf8");
        var parsed = text;
        try { parsed = JSON.parse(text); } catch (error) {}
        resolve({ status: response.statusCode, headers: response.headers, body: parsed });
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

test("only the published site may read answers from another origin", async function () {
  var server = serverLib.createServer({
    allowedOrigins: serverLib.allowedOrigins({ ALLOWED_ORIGINS: "http://127.0.0.1:8791" }),
    chat: { turn: function () { return Promise.resolve({ ok: true, status: "ok", reply: "What strength is it?", draft: {}, next: "strength" }); } }
  });
  var port = await listen(server);
  var pages = "https://building-with-ai-f26.github.io";
  try {
    var preflight = await call(port, "OPTIONS", "/chat", { Origin: pages, "Access-Control-Request-Method": "POST" });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers["access-control-allow-origin"], pages);
    assert.match(preflight.headers["access-control-allow-headers"], /Content-Type/);

    var chat = await call(port, "POST", "/chat", { Origin: pages, "Content-Type": "application/json" }, JSON.stringify({ messages: [{ role: "user", content: "Lipitor" }] }));
    assert.equal(chat.status, 200);
    assert.equal(chat.headers["access-control-allow-origin"], pages);

    var extra = await call(port, "OPTIONS", "/extract", { Origin: "http://127.0.0.1:8791" });
    assert.equal(extra.status, 204);

    var stranger = await call(port, "OPTIONS", "/chat", { Origin: "https://evil.example" });
    assert.equal(stranger.status, 403);
    assert.equal(stranger.headers["access-control-allow-origin"], undefined);

    var strangerPost = await call(port, "POST", "/chat", { Origin: "https://evil.example", "Content-Type": "application/json" }, JSON.stringify({ messages: [{ role: "user", content: "x" }] }));
    assert.equal(strangerPost.headers["access-control-allow-origin"], undefined);

    var file = await call(port, "GET", "/prototype/config.js", { Origin: pages });
    assert.equal(file.status, 200);
    assert.equal(file.headers["access-control-allow-origin"], undefined, "static files are not opened to other sites");
  } finally {
    await new Promise(function (resolve) { server.close(resolve); });
  }
});

test("an empty live search is retried once, a full one is not, and both costs are counted", async function () {
  var calls = 0;
  var answers = [
    { ok: true, suppliers: [], outOfStock: 2, us: null, costUsd: 0.005 },
    { ok: true, suppliers: [{ supplier: "PharmEasy" }], outOfStock: 1, us: null, costUsd: 0.006 },
    { ok: true, suppliers: [{ supplier: "Netmeds" }], us: null, costUsd: 0.006 }
  ];
  var server = serverLib.createServer({ rateLimit: 100, ask: function () { calls += 1; return Promise.resolve(answers[calls - 1]); } });
  var port = await listen(server);
  try {
    var body = JSON.stringify({ name: "Lipitor", strength: "20 mg", form: "tablet", release: "IR" });
    var retried = await call(port, "POST", "/listings", { "Content-Type": "application/json" }, body);
    assert.equal(calls, 2);
    assert.equal(retried.body.suppliers[0].supplier, "PharmEasy");
    assert.equal(retried.body.attempts, 2);
    assert.equal(retried.body.outOfStock, 2, "the larger out-of-stock count is kept, since both attempts can find the same listings");
    assert.equal(Math.round(retried.body.costUsd * 1000), 11);
    var once = await call(port, "POST", "/listings", { "Content-Type": "application/json" }, body);
    assert.equal(calls, 3, "a search that found listings is not repeated");
    assert.equal(once.body.suppliers[0].supplier, "Netmeds");
  } finally {
    await new Promise(function (resolve) { server.close(resolve); });
  }
});

test("the health check says whether the OpenRouter key is set, without showing it", async function () {
  var saved = process.env.OPENROUTER_API_KEY;
  var server = serverLib.createServer({});
  var port = await listen(server);
  try {
    process.env.OPENROUTER_API_KEY = "";
    var off = await call(port, "GET", "/health", {});
    assert.deepEqual([off.body.ok, off.body.ready], [true, false]);
    process.env.OPENROUTER_API_KEY = "test-value-not-a-key";
    var on = await call(port, "GET", "/health", { Origin: "https://building-with-ai-f26.github.io" });
    assert.deepEqual([on.body.ok, on.body.ready], [true, true]);
    assert.deepEqual(Object.keys(on.body).sort(), ["commit", "ok", "ready"], "nothing else is in the health check");
    assert.equal(on.headers["access-control-allow-origin"], "https://building-with-ai-f26.github.io");
    assert.equal(JSON.stringify(on.body).indexOf("test-value"), -1);
  } finally {
    if (saved === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = saved;
    await new Promise(function (resolve) { server.close(resolve); });
  }
});

test("runtime logs name the route and status, never the medicine or the query", async function () {
  var lines = [];
  var server = serverLib.createServer({
    log: function (line) { lines.push(line); },
    chat: { turn: function () { return Promise.resolve({ ok: true, status: "ok", reply: "What strength is it?", draft: {}, next: "strength" }); } }
  });
  var port = await listen(server);
  try {
    var body = JSON.stringify({ messages: [{ role: "user", content: "Lipitor 20 mg for my grandma" }] });
    var chat = await call(port, "POST", "/chat?drug=Lipitor", { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.9" }, body);
    assert.equal(chat.status, 200);
    await call(port, "GET", "/health");
    await call(port, "GET", "/prototype/index.html");
    await new Promise(function (resolve) { setImmediate(resolve); });
    assert.equal(lines.length, 2, "only API calls are logged, not static files: " + JSON.stringify(lines));
    assert.match(lines[0], /^\[request\] POST \/chat 200 \d+ms$/);
    assert.match(lines[1], /^\[request\] GET \/health 200 \d+ms$/);
    lines.forEach(function (line) {
      assert.doesNotMatch(line, /lipitor|20 mg|grandma|drug=|203\.0\.113/i);
    });
  } finally {
    server.close();
  }
});

test("Render uses the same reader and chat models as the code defaults", function () {
  // google/gemini-2.5-flash was retired by OpenRouter on Dec 6, 2026 and every prescription read failed.
  var root = path.join(__dirname, "..");
  var blueprint = fs.readFileSync(path.join(root, "render.yaml"), "utf8");
  function blueprintValue(name) {
    return blueprint.match(new RegExp("key: " + name + "[\\s]+value: ([^\\s]+)"))[1];
  }
  var extractDefault = fs.readFileSync(path.join(root, "lib", "extractor.js"), "utf8").match(/OPENROUTER_EXTRACT_MODEL \|\| "([^"]+)"/)[1];
  var chatDefault = fs.readFileSync(path.join(root, "server.js"), "utf8").match(/OPENROUTER_CHAT_MODEL \|\| "([^"]+)"/)[1];
  assert.equal(blueprintValue("OPENROUTER_EXTRACT_MODEL"), extractDefault);
  assert.equal(blueprintValue("OPENROUTER_CHAT_MODEL"), chatDefault);
  assert.notEqual(extractDefault, "google/gemini-2.5-flash");
});
