// Checks every seller link a run showed, independently of the app's own code.
// Opens each page in Chrome like a shopper would, then asks:
//   same ingredient? same strength? same form? the pack price shown? in stock?
// Usage: node evals/verify-links.js <run-name>
// Reads evals/results/<run-name>.json, writes evals/results/<run-name>-links.json and a
// screenshot of each seller page in evals/results/<run-name>/.

var fs = require("fs");
var path = require("path");

var RUN = process.argv[2];
if (!RUN) { console.error("usage: node evals/verify-links.js <run-name>"); process.exit(2); }
var CDP = process.env.CDP || "http://127.0.0.1:9333";
var OUT = path.join(__dirname, "results");
var data = JSON.parse(fs.readFileSync(path.join(OUT, RUN + ".json"), "utf8"));
var UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0.0.0 Safari/537.36";

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }

// "PharmEasy · Atorva 20 / atorvastatin calcium, 20 mg tablet, IR / Pack of 15 at ₹153.93 · ..."
function parseListing(item) {
  var lines = item.text.split(/\n+/).map(function (l) { return l.trim(); }).filter(Boolean);
  var head = lines[0] || "";
  var spec = (lines[1] || "").match(/^(.*?), ([\d.]+) (mg|mcg|g) (\w+), (\w+)$/) || [];
  var pack = item.text.match(/Pack of (\d+) at ₹([\d,.]+)/);
  return {
    supplier: head.split(" · ")[0],
    brand: head.split(" · ").slice(1).join(" · "),
    ingredientShown: spec[1] || "",
    strengthShown: spec[2] ? spec[2] + " " + spec[3] : "",
    formShown: spec[4] || "",
    releaseShown: spec[5] || "",
    packCountShown: pack ? Number(pack[1]) : null,
    packPriceShown: pack ? Number(pack[2].replace(/,/g, "")) : null,
    href: item.href
  };
}

async function openPage(url, shotPath) {
  var target = await (await fetch(CDP + "/json/new?about:blank", { method: "PUT" })).json();
  var ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(function (resolve) { ws.onopen = resolve; });
  var id = 0;
  var pending = {};
  var status = null;
  function send(method, params) {
    id += 1;
    var mine = id;
    ws.send(JSON.stringify({ id: mine, method: method, params: params || {} }));
    return new Promise(function (resolve) { pending[mine] = resolve; });
  }
  ws.onmessage = function (event) {
    var msg = JSON.parse(event.data);
    if (msg.id && pending[msg.id]) { pending[msg.id](msg); delete pending[msg.id]; }
    if (msg.method === "Network.responseReceived" && msg.params.type === "Document" && status == null) status = msg.params.response.status;
  };
  await send("Network.enable");
  await send("Page.enable");
  await send("Emulation.setUserAgentOverride", { userAgent: UA });
  await send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send("Page.navigate", { url: url });
  var end = Date.now() + 30000;
  while (Date.now() < end) {
    var ready = await send("Runtime.evaluate", { expression: "document.readyState", returnByValue: true });
    if (ready.result && ready.result.result && ready.result.result.value === "complete") break;
    await sleep(500);
  }
  await sleep(4000); // let the price and stock widgets render
  var read = await send("Runtime.evaluate", { returnByValue: true, expression:
    "(function(){var ld=[];document.querySelectorAll('script[type=\"application/ld+json\"]').forEach(function(s){try{ld.push(JSON.parse(s.textContent))}catch(e){}});" +
    "var h1=document.querySelector('h1');return {finalUrl:location.href,title:document.title,h1:h1?h1.innerText.trim():'',ld:ld,text:(document.body?document.body.innerText:'').slice(0,20000)};})()" });
  var shot = await send("Page.captureScreenshot", { format: "jpeg", quality: 60 });
  if (shot.result && shot.result.data) fs.writeFileSync(shotPath, Buffer.from(shot.result.data, "base64"));
  ws.close();
  await fetch(CDP + "/json/close/" + target.id).catch(function () {});
  var page = (read.result && read.result.result && read.result.result.value) || { title: "", h1: "", ld: [], text: "" };
  page.status = status;
  return page;
}

function flatten(ld) {
  var out = [];
  (function walk(node) {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    if (node["@type"]) out.push(node);
    if (node["@graph"]) walk(node["@graph"]);
  })(ld);
  return out;
}

function products(page) {
  return flatten(page.ld).filter(function (n) {
    var t = [].concat(n["@type"]).join(" ");
    return /Product|Drug/.test(t);
  });
}

function offerPrices(nodes) {
  var prices = [];
  nodes.forEach(function (n) {
    [].concat(n.offers || []).forEach(function (o) {
      [o.price, o.lowPrice, o.highPrice].forEach(function (p) { if (p != null && isFinite(Number(p))) prices.push(Number(p)); });
    });
  });
  return prices;
}

function visiblePrices(text) {
  var found = [];
  var re = /₹\s*([\d,]+(?:\.\d{1,2})?)/g;
  var m;
  while ((m = re.exec(text))) found.push(Number(m[1].replace(/,/g, "")));
  return found;
}

// The words on the page behind the stock verdict, so a person can check it.
function stockEvidence(text) {
  var m = /out of stock|sold out|currently unavailable|discontinued/i.exec(text);
  return m ? text.slice(Math.max(0, m.index - 60), m.index + 40).replace(/\s+/g, " ") : "";
}

function check(row, expect, page) {
  var nodes = products(page);
  var name = [page.h1, page.title].concat(nodes.map(function (n) { return n.name || ""; })).join(" | ");
  var ingredientText = nodes.map(function (n) { return [n.activeIngredient, n.nonProprietaryName, n.description].join(" "); }).join(" ") + " " + page.text;
  var lowerName = name.toLowerCase();
  var strengthNumber = String(expect.strength).split(" ")[0];
  var gone = page.status >= 400 || /page not found|404|no longer available/i.test(page.title + " " + page.h1) || !page.h1 && !nodes.length;
  var ingredient = new RegExp(expect.ingredient, "i").test(ingredientText);
  var strengthRe = new RegExp("(^|[^\\d.])" + strengthNumber.replace(".", "\\.") + "(\\s?(mg|mcg|μg|gm?)\\b|\\b)", "i");
  var strength = strengthRe.test(page.h1 + " " + nodes.map(function (n) { return n.name + " " + (n.activeIngredient || ""); }).join(" "));
  var formWord = expect.form === "tablet" ? /tablet|\btab\b|tabs\b/i : /capsule|\bcap\b/i;
  var form = formWord.test(name) || formWord.test(page.text.slice(0, 1500));
  var priceList = offerPrices(nodes).concat(visiblePrices(page.text));
  var price = row.packPriceShown == null ? null : priceList.some(function (p) { return Math.abs(p - row.packPriceShown) <= 0.5; });
  var stockWords = stockEvidence(page.text.slice(0, 3000));
  var outOfStock = stockWords !== "";
  var salt = expect.salt ? new RegExp(expect.salt, "i").test(ingredientText) : null;
  var release = expect.release === "ER" ? /\b(xl|er|sr|xr|cr|prolonged|extended)\b/i.test(name) : null;
  return {
    reachable: !gone,
    ingredient: ingredient,
    salt: salt,
    strength: strength,
    form: form,
    release: release,
    pricePresent: price,
    inStock: !outOfStock,
    stockWords: stockWords,
    pageName: (page.h1 || page.title || "").slice(0, 140),
    pagePrices: priceList.slice(0, 8),
    closestPagePrice: row.packPriceShown == null || !priceList.length ? null : priceList.reduce(function (best, p) {
      return Math.abs(p - row.packPriceShown) < Math.abs(best - row.packPriceShown) ? p : best;
    })
  };
}

(async function () {
  var report = [];
  var dir = path.join(OUT, RUN);
  fs.mkdirSync(dir, { recursive: true });
  for (var i = 0; i < data.results.length; i += 1) {
    var r = data.results[i];
    var rows = (r.listings || []).map(parseListing);
    var entry = { id: r.id, label: r.label, title: r.card ? r.card.title : "(no result)", shown: rows.length, links: [] };
    for (var j = 0; j < rows.length; j += 1) {
      var row = rows[j];
      var shotPath = path.join(dir, r.id + "-seller-" + (j + 1) + ".jpg");
      var page;
      try { page = await openPage(row.href, shotPath); } catch (error) { page = { status: 0, title: "", h1: "", ld: [], text: "", error: error.message }; }
      var result = check(row, r.expect, page);
      var all = result.reachable && result.ingredient && result.strength && result.form && result.inStock &&
        (result.pricePresent !== false) && (result.salt !== false) && (result.release !== false);
      entry.links.push({ shown: row, page: result, verified: all, screenshot: path.relative(path.join(__dirname, ".."), shotPath).replace(/\\/g, "/") });
      console.log(r.id + " #" + (j + 1) + " " + (all ? "OK  " : "FAIL") + " " + row.supplier + " · " + row.brand + " | page: " + result.pageName.slice(0, 60) +
        " | ingr " + result.ingredient + " str " + result.strength + " form " + result.form + " price " + result.pricePresent + " stock " + result.inStock +
        (result.salt != null ? " salt " + result.salt : "") + (result.release != null ? " rel " + result.release : ""));
    }
    if (!rows.length) console.log(r.id + " " + entry.title + " (no seller links)");
    report.push(entry);
  }
  fs.writeFileSync(path.join(OUT, RUN + "-links.json"), JSON.stringify({ run: RUN, checkedAt: new Date().toISOString(), cases: report }, null, 2));
})().catch(function (error) { console.error("link check failed: " + error.message); process.exit(1); });
