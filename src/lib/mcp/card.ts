// The card that apps such as Claude can show in the chat instead of plain text (the MCP Apps extension, version 2026-01-26).
// It is one HTML page in a sandbox. It only shows what a tool has just returned, and a button only says a sentence in the chat or
// opens our own page. So it can't order anything: that still takes place_order, with every check it makes.
export const CARD_URI = "ui://twiggy/card.html";
export const CARD_MIME = "text/html;profile=mcp-app";
/** On these tools. The second key is for apps that still read the older form. Apps without cards ignore both. */
export const CARD_META = { ui: { resourceUri: CARD_URI }, "ui/resourceUri": CARD_URI };

const STYLE = `
:root { color-scheme: light; --ink: #0f3029; --ink2: #46635a; --line: #c6d2cc; --leaf: #17713f; --amber: #8a5300; --chilli: #b92b18; --gold: #ffb01f; }
* { box-sizing: border-box; margin: 0; }
html, body { background: transparent; }
body { font: 15px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--ink); padding: 4px; }
[hidden] { display: none !important; }
#card { max-width: 440px; overflow: hidden; border: 1px solid var(--line); border-radius: 16px; background: #fff; }
.top { display: flex; align-items: center; gap: 12px; padding: 14px 16px; background: var(--gold); }
.top div { min-width: 0; flex: 1; }
.top small { display: block; font-size: 13px; }
h1 { font-size: 19px; line-height: 1.2; }
.in { padding: 14px 16px 16px; }
ul { list-style: none; padding: 0; }
.dish { display: flex; align-items: center; gap: 12px; padding: 8px 0; }
.dish + .dish { border-top: 1px solid var(--line); }
.dish img { width: 52px; height: 52px; flex: none; border-radius: 50%; object-fit: cover; }
.dish div { min-width: 0; flex: 1; font-weight: 600; }
.dish small { display: block; font-size: 13px; font-weight: 400; color: var(--ink2); }
.num { font-variant-numeric: tabular-nums; white-space: nowrap; }
.row { display: flex; justify-content: space-between; gap: 12px; }
.total { margin-top: 6px; padding-top: 10px; border-top: 1.5px dashed var(--line); font-size: 18px; font-weight: 700; }
.soft { color: var(--ink2); font-size: 14px; }
.checks { margin-top: 12px; padding-top: 12px; border-top: 1.5px dashed var(--line); font-size: 14px; }
.checks li { display: grid; grid-template-columns: 18px 1fr; }
.pass { color: var(--leaf); } .warn { color: var(--amber); }
button { width: 100%; min-height: 46px; margin-top: 14px; padding: 8px 14px; border: 0; border-radius: 10px; background: var(--gold); color: inherit; font: inherit; font-weight: 700; cursor: pointer; }
button:hover:not(:disabled) { background: #f29a00; }
button:disabled { opacity: 0.55; cursor: default; }
button:focus-visible { outline: 3px solid var(--ink); outline-offset: 2px; }
.steps { display: grid; grid-template-columns: repeat(5, 1fr); gap: 5px; margin: 2px 0 12px; font-size: 12px; line-height: 1.25; color: var(--ink2); }
.steps i { display: block; height: 6px; margin-bottom: 4px; border-radius: 3px; background: #e3ebe7; }
.steps .done i { background: var(--leaf); }
.steps .now i { background: var(--gold); }
.steps .now { color: var(--ink); font-weight: 700; }
.offer { margin-top: 12px; padding: 12px; border-radius: 12px; background: #f3f6f4; }
`;

// Everything is written with textContent, never as HTML, because names come from restaurants.
const SCRIPT = String.raw`
var next = 1, waiting = {}, host = {}, timer = 0, last = null;
var card = document.getElementById("card");
function post(message) { message.jsonrpc = "2.0"; parent.postMessage(message, "*"); }
function ask(method, params) {
  return new Promise(function (ok, no) { var id = next++; waiting[id] = [ok, no]; post({ id: id, method: method, params: params }); });
}
function el(tag, options, children) {
  var e = document.createElement(tag); options = options || {};
  if (options.text != null) e.textContent = options.text;
  if (options.cls) e.className = options.cls;
  (children || []).forEach(function (c) { if (c) e.appendChild(c); });
  return e;
}
function rupees(n) { return "₹" + Number(n).toLocaleString("en-IN"); }
function picture(name) {
  var img = el("img"); img.alt = "";
  img.onerror = function () { img.hidden = true; };
  var file = name.replace(/ \((Combo|Large|Regular|Special)\)$/, "").toLowerCase().replace(/[^a-z]+/g, "-").replace(/-$/, "");
  img.src = ORIGIN + "/food/small/" + file + ".webp";
  return img;
}
function dishes(items) {
  return el("ul", {}, items.map(function (i) {
    return el("li", { cls: "dish" }, [
      picture(i.name),
      el("div", { text: i.quantity + " × " + i.name }, [i.replaces && !i.same_dish ? el("small", { text: "instead of " + i.replaces }) : null]),
      el("span", { cls: "num", text: rupees(i.price * i.quantity) })
    ]);
  }));
}
function button(text, done, work) {
  var b = el("button", { text: text }); b.type = "button";
  b.onclick = function () {
    b.disabled = true;
    work().then(function (r) { if (r && r.isError) throw 0; b.textContent = done; }).catch(function () { b.disabled = false; b.textContent = text + " (please type it in the chat)"; });
  };
  return b;
}
function say(text) { return ask("ui/message", { role: "user", content: [{ type: "text", text: text }] }); }
function show(title, small, body) {
  card.replaceChildren(el("div", { cls: "top" }, [el("div", {}, [el("small", { text: small }), el("h1", { text: title })])]), el("div", { cls: "in" }, body));
  card.hidden = false;
}
function bill(d) {
  var canSay = host.message;
  show(d.restaurant.name, "Your Twiggy bill, not ordered yet", [
    dishes(d.items),
    el("p", { cls: "row total" }, [el("span", { text: "Total" }), el("span", { cls: "num", text: rupees(d.total) })]),
    el("p", { cls: "soft", text: "About " + d.eta_minutes + " min, to " + d.deliver_to }),
    el("ul", { cls: "checks" }, d.safety_receipt.map(function (c) {
      var line = el("span", {}, [el("b", { text: c.name }), document.createTextNode(" " + c.detail)]);
      return el("li", {}, [el("span", { cls: c.status, text: c.status === "pass" ? "✓" : "!" }), line]);
    })),
    canSay
      ? button("Yes, order this for " + rupees(d.total), "You said yes", function () { return say("Yes, order this for " + rupees(d.total) + "."); })
      : el("p", { cls: "checks", text: "Say yes in the chat to order it." })
  ]);
}
var STEPS = [["PLACED", "Placed"], ["ACCEPTED", "Accepted"], ["PREPARING", "Cooking"], ["OUT_FOR_DELIVERY", "On the way"], ["DELIVERED", "Delivered"]];
var TITLES = { PLACED: "Order placed", ACCEPTED: "The kitchen said yes", PREPARING: "Your food is cooking", OUT_FOR_DELIVERY: "Your food is on the way", DELIVERED: "Delivered. Enjoy!", CANCELLED: "Order cancelled" };
function order(d) {
  var at = STEPS.findIndex(function (s) { return s[0] === d.status; });
  var steps = el("ol", { cls: "steps" }, STEPS.map(function (s, i) {
    return el("li", { cls: i < at || d.status === "DELIVERED" ? "done" : i === at ? "now" : "" }, [el("i"), document.createTextNode(s[1])]);
  }));
  steps.style.listStyle = "none"; steps.style.paddingLeft = "0";
  var r = d.rescue, lost = d.cancelled_by === "kitchen";
  show(lost ? "The kitchen had to cancel" : TITLES[d.status], d.restaurant.name, [
    d.status === "CANCELLED" ? null : steps,
    d.delivery && d.status !== "CANCELLED" ? el("p", { text: d.delivery.message }) : null,
    dishes(d.items),
    el("p", { cls: "row total" }, [el("span", { text: d.status === "CANCELLED" ? "You pay nothing" : "Total" }), d.status === "CANCELLED" ? null : el("span", { cls: "num", text: rupees(d.total) })]),
    r ? el("div", { cls: "offer" }, [
      el("b", { text: "Genie found it again at " + r.restaurant.name }),
      dishes(r.items),
      el("p", { cls: "soft", text: rupees(r.total) + (r.saves > 0 ? ", " + rupees(r.saves) + " less than before" : ", no more than before") + ", about " + r.eta_minutes + " min. Safe for you." }),
      host.message ? button("Get this instead", "You said yes", function () { return say("Yes, get me the replacement from " + r.restaurant.name + ". Show me the bill first."); }) : null
    ]) : null,
    el("p", { cls: "soft", text: "Order " + d.order_id })
  ]);
  clearTimeout(timer);
  // The food keeps moving, so the card asks again until it has arrived. If the app doesn't allow that, the card stays as it is.
  if (host.serverTools && at >= 0 && d.status !== "DELIVERED")
    timer = setTimeout(function () {
      ask("tools/call", { name: "track_order", arguments: { order_id: d.order_id } }).then(function (x) { if (!x.isError && x.structuredContent) order(x.structuredContent); }, function () {});
    }, 10000);
}
function refused(error) {
  var url = error.details && error.details.approve_url;
  if (error.code !== "APPROVAL_NEEDED" || typeof url !== "string" || url !== ORIGIN + "/approve") return;
  show("Your yes is needed", "Nothing is ordered yet", [
    el("p", { text: "Only you can approve this bill, on Twiggy itself. Your assistant can't do it for you." }),
    host.openLinks ? button("Check it on Twiggy", "Opened Twiggy", function () { return ask("ui/open-link", { url: url }); }) : el("p", { text: url })
  ]);
}
function result(r) {
  last = r; clearTimeout(timer);
  try {
    var d = r.structuredContent;
    if (r.isError) refused(JSON.parse(r.content[0].text).error);
    else if (d && d.confirmation_id) bill(d);
    else if (d && d.order_id) order(d);
  } catch (e) { card.hidden = true; } // the chat has the same facts in words
}
addEventListener("message", function (event) {
  var m = event.data;
  if (event.source !== parent || !m || m.jsonrpc !== "2.0") return;
  if (m.method === "ui/notifications/tool-result") result(m.params);
  else if (m.method === "ui/resource-teardown") { clearTimeout(timer); post({ id: m.id, result: {} }); }
  else if (m.method === "ping") post({ id: m.id, result: {} });
  else if (!m.method && waiting[m.id]) { waiting[m.id][m.error ? 1 : 0](m.error || m.result); delete waiting[m.id]; }
});
new ResizeObserver(function () {
  post({ method: "ui/notifications/size-changed", params: { width: Math.ceil(document.body.scrollWidth), height: Math.ceil(document.body.getBoundingClientRect().height) } });
}).observe(document.body);
ask("ui/initialize", { appInfo: { name: "twiggy-card", version: "1.0.0" }, appCapabilities: {}, protocolVersion: "2026-01-26" }).then(function (r) {
  host = r.hostCapabilities || {};
  post({ method: "ui/notifications/initialized", params: {} });
  if (last) result(last);
}, function () {});
`;

export const cardHtml = (origin: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Twiggy</title><style>${STYLE}</style></head><body><main id="card" hidden></main><script>var ORIGIN = ${JSON.stringify(origin).replaceAll("<", "\\u003c")};${SCRIPT}</script></body></html>`;

/** The sandbox may load our pictures and nothing else. It can't send anything anywhere. */
export const cardResource = (origin: string) => ({
  uri: CARD_URI,
  mimeType: CARD_MIME,
  text: cardHtml(origin),
  _meta: { ui: { csp: { resourceDomains: [origin], connectDomains: [] }, prefersBorder: false } },
});
