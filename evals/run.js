// Runs the Build 4 eval cases through the live app the way a visitor would: type the message,
// answer the follow-up questions, tap Search, and record what the result card shows.
//
// Needs Chrome started with remote debugging, for example:
//   chrome --headless=new --remote-debugging-port=9333 --user-data-dir=<temp folder>
// Usage:
//   node evals/run.js <run-name> [--url <app url>] [--only N1,A1]
// Writes evals/results/<run-name>.json and a screenshot of each result card.
// PostHog requests are blocked, so the eval adds nothing to the product's analytics.

var fs = require("fs");
var path = require("path");

var args = process.argv.slice(2);
function option(name, fallback) {
  var at = args.indexOf(name);
  return at === -1 ? fallback : args[at + 1];
}
var RUN = args[0] && args[0].indexOf("--") !== 0 ? args[0] : "run-" + new Date().toISOString().slice(0, 10);
var APP = option("--url", "https://building-with-ai-f26.github.io/as20593-medfinder/prototype/");
var CDP = option("--cdp", "http://127.0.0.1:9333");
var ONLY = option("--only", "");
var RX_DIR = process.env.RX_DIR || path.join(process.env.USERPROFILE || process.env.HOME || "", "Downloads", "sample_prescriptions");
var OUT = path.join(__dirname, "results");
var SHOTS = path.join(OUT, RUN);

var cases = JSON.parse(fs.readFileSync(path.join(__dirname, "cases.json"), "utf8")).cases;
if (ONLY) cases = cases.filter(function (c) { return ONLY.split(",").indexOf(c.id) !== -1; });

// Copies each /listings and /extract answer the page receives, so the raw search output is kept
// next to what the card shows.
var RECORDER = "(function(){var f=window.fetch;window.__answers=[];window.fetch=function(u,o){return f.apply(this,arguments).then(function(r){var s=String(u);if(/\\/(listings|extract)$/.test(s)){r.clone().json().then(function(b){window.__answers.push({path:s.replace(/^.*\\//,'/'),body:b});}).catch(function(){});}return r;});};})();";

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

async function openTab() {
  var target = await (await fetch(CDP + "/json/new?about:blank", { method: "PUT" })).json();
  var ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(function (resolve, reject) { ws.onopen = resolve; ws.onerror = reject; });
  var id = 0;
  var pending = {};
  var errors = [];
  function send(method, params) {
    id += 1;
    var mine = id;
    ws.send(JSON.stringify({ id: mine, method: method, params: params || {} }));
    return new Promise(function (resolve) { pending[mine] = resolve; });
  }
  ws.onmessage = function (event) {
    var msg = JSON.parse(event.data);
    if (msg.id && pending[msg.id]) { pending[msg.id](msg); delete pending[msg.id]; }
    if (msg.method === "Runtime.exceptionThrown") errors.push(String(msg.params.exceptionDetails.text));
    if (msg.method === "Fetch.requestPaused") send("Fetch.failRequest", { requestId: msg.params.requestId, errorReason: "BlockedByClient" });
  };
  async function evaluate(expression) {
    var r = await send("Runtime.evaluate", { expression: expression, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) throw new Error("page script failed: " + expression.slice(0, 100));
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function waitFor(expression, ms) {
    var end = Date.now() + (ms || 60000);
    while (Date.now() < end) {
      try { if (await evaluate(expression)) return true; } catch (e) {}
      await sleep(250);
    }
    throw new Error("timed out waiting for " + expression);
  }
  async function idle() {
    await sleep(400);
    await waitFor("!document.querySelector('.msg.typing') && !document.getElementById('send').disabled", 180000);
    await sleep(400);
  }
  function close() {
    ws.close();
    return fetch(CDP + "/json/close/" + target.id).catch(function () {});
  }
  return { send: send, evaluate: evaluate, waitFor: waitFor, idle: idle, close: close, errors: errors };
}

function activeLabels(tab) {
  return tab.evaluate("Array.prototype.filter.call(document.querySelectorAll('.choices button'),function(b){return !b.disabled}).map(function(b){return b.textContent.trim()})");
}

async function tap(tab, label, log) {
  log.push({ who: "visitor", tap: label });
  var ok = await tab.evaluate("(function(){var b=Array.prototype.filter.call(document.querySelectorAll('.choices button'),function(x){return !x.disabled && x.textContent.trim()===" + JSON.stringify(label) + ";})[0];if(!b)return false;b.click();return true;})()");
  if (!ok) throw new Error("no active button " + label);
  await tab.idle();
}

async function say(tab, text, log) {
  log.push({ who: "visitor", says: text });
  await tab.evaluate("(function(){var i=document.getElementById('message');i.value=" + JSON.stringify(text) + ";document.getElementById('composer').requestSubmit();})()");
  await tab.idle();
}

async function runCase(c) {
  var tab = await openTab();
  var log = [];
  var record = { id: c.id, group: c.group, label: c.label, expect: c.expect, startedAt: new Date().toISOString() };
  try {
    await tab.send("Runtime.enable");
    await tab.send("Page.enable");
    await tab.send("DOM.enable");
    await tab.send("Fetch.enable", { patterns: [{ urlPattern: "*posthog*", requestStage: "Request" }] });
    await tab.send("Emulation.setDeviceMetricsOverride", { width: 1100, height: 900, deviceScaleFactor: 1, mobile: false });
    await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: RECORDER });
    await tab.send("Page.navigate", { url: APP });
    await tab.waitFor("document.readyState === 'complete'", 30000);
    await tab.evaluate("localStorage.clear(); true");
    await tab.send("Page.reload", {});
    await tab.waitFor("document.readyState === 'complete'", 30000);
    await tab.waitFor("document.querySelectorAll('#thread .msg').length > 0", 120000);
    await tab.idle();

    if (c.upload) {
      log.push({ who: "visitor", uploads: c.upload });
      var doc = await tab.send("DOM.getDocument", {});
      var node = await tab.send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: "#file" });
      await tab.send("DOM.setFileInputFiles", { nodeId: node.result.nodeId, files: [path.join(RX_DIR, c.upload)] });
      await tab.idle();
    }
    var turns = (c.turns || []).slice();
    if (turns.length) await say(tab, turns.shift(), log);

    var searched = false;
    for (var step = 0; step < 8 && !searched; step += 1) {
      var labels = await activeLabels(tab);
      if (labels.indexOf("Search") !== -1) {
        record.summary = await tab.evaluate("(function(){var s=document.querySelectorAll('.summary');s=s[s.length-1];return s?s.innerText:'';})()");
        var started = Date.now();
        await tap(tab, "Search", log);
        record.searchSeconds = Math.round((Date.now() - started) / 100) / 10;
        searched = true;
      } else if (labels.some(function (l) { return /^Yes, (?!extended-release)/.test(l); })) {
        // "Did you mean Lipitor?" A visitor who made a typo accepts the suggestion.
        await tap(tab, labels.filter(function (l) { return /^Yes, (?!extended-release)/.test(l); })[0], log);
      } else if (labels.indexOf("Tablet") !== -1) {
        await tap(tab, c.form || "Tablet", log);
      } else if (labels.indexOf("No, regular") !== -1) {
        await tap(tab, c.release || "No, regular", log);
      } else if (turns.length) {
        await say(tab, turns.shift(), log);
      } else {
        break;
      }
    }
    record.searched = searched;
    record.transcript = await tab.evaluate("Array.prototype.map.call(document.querySelectorAll('#thread .msg'),function(m){return {cls:m.className,text:m.innerText.trim()}})");
    // A blocked medicine gets its result card without a search.
    var hasCard = await tab.evaluate("document.querySelectorAll('.result').length > 0");
    if (hasCard) {
      await tab.evaluate("document.querySelectorAll('.result details').forEach(function(d){d.open=true}); true");
      var card = await tab.evaluate("(function(){var r=document.querySelectorAll('.result');r=r[r.length-1];if(!r)return null;" +
        "var rows=Array.prototype.map.call(r.querySelectorAll('.seller-list li'),function(li){var a=li.querySelector('a');return {text:li.innerText.trim(),href:a?a.href:''};});" +
        "return {title:(r.querySelector('.result-title')||{}).textContent||'',text:r.innerText.trim(),sellers:rows};})()");
      record.card = card;
      // Each shown listing, as the page prepared it (supplier, brand, salt, strength, form, pack, price).
      record.listings = await tab.evaluate("(function(){var r=document.querySelectorAll('.result');r=r[r.length-1];if(!r)return [];var ps=r.querySelectorAll('details p');" +
        "return Array.prototype.filter.call(ps,function(p){return p.querySelector('strong') && p.querySelector('a');}).map(function(p){return {text:p.innerText.trim(),href:p.querySelector('a').href};});})()");
      fs.mkdirSync(SHOTS, { recursive: true });
      var box = await tab.evaluate("(function(){var r=document.querySelectorAll('.result');r=r[r.length-1];r.scrollIntoView();var b=r.getBoundingClientRect();return {x:b.left,y:b.top+window.scrollY,width:b.width,height:b.height};})()");
      var shot = await tab.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 } });
      fs.writeFileSync(path.join(SHOTS, c.id + ".png"), Buffer.from(shot.result.data, "base64"));
      record.screenshot = path.relative(path.join(__dirname, ".."), path.join(SHOTS, c.id + ".png")).replace(/\\/g, "/");
    }
    record.answers = await tab.evaluate("window.__answers || []");
  } catch (error) {
    record.error = error.message;
    try { record.transcript = await tab.evaluate("Array.prototype.map.call(document.querySelectorAll('#thread .msg'),function(m){return {cls:m.className,text:m.innerText.trim()}})"); } catch (e) {}
  }
  record.steps = log;
  record.browserErrors = tab.errors;
  await tab.close();
  return record;
}

(async function () {
  fs.mkdirSync(OUT, { recursive: true });
  var results = [];
  for (var i = 0; i < cases.length; i += 1) {
    var c = cases[i];
    process.stdout.write(c.id + " " + c.label + " ... ");
    var record = await runCase(c);
    results.push(record);
    console.log(record.error ? "ERROR " + record.error : (record.card ? record.card.title + " (" + record.card.sellers.length + " shown)" : "no search"));
    fs.writeFileSync(path.join(OUT, RUN + ".json"), JSON.stringify({ run: RUN, app: APP, ranAt: new Date().toISOString(), results: results }, null, 2));
  }
})().catch(function (error) { console.error("eval failed: " + error.message); process.exit(1); });
