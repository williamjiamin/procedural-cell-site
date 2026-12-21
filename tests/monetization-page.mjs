import assert from "node:assert/strict";
import * as css from "css-tree";
import { html, parse } from "parse5";
import { STEAM_WISHLIST_CTA as wishlist } from "../monetization_config.mjs";

export const supportLabel = "Project updates & support";
export const footerLinks = [
  ["Support", "support.html"],
  ["Privacy Policy", "privacy.html"],
  ["Terms", "terms.html"],
  ["Website repository", "https://github.com/williamjiamin/procedural-cell-site"],
];

const attr = (node, name) => node.attrs.find((item) => item.name === name)?.value;
const tokens = (node, name) => (attr(node, name) ?? "").split(/\s+/);
const text = (node) => node.nodeName === "#text" ? node.value : (node.childNodes ?? []).map(text).join("");
const label = (node) => text(node).trim().replace(/\s+/g, " ");

// Templates own a separate DocumentFragment, outside live document order.
function elements(root, includeTemplates = false) {
  return root.childNodes.filter((node) => node.tagName).flatMap((node) =>
    [node, ...elements(includeTemplates && node.content ? node.content : node, includeTemplates)]);
}

function one(nodes, tag, description = tag, matches = () => true) {
  const found = nodes.filter((node) => node.namespaceURI === html.NS.HTML && node.tagName === tag && matches(node));
  assert.equal(found.length, 1, "Expected exactly one " + description);
  return found[0];
}

const cssName = (name) => css.ident.decode(name).toLowerCase();
const parseCss = (source, context) => css.parse(source, {
  context, parseCustomProperty: true, onParseError(error) { throw error; },
});

function hiddenStyle(style) {
  if (!style) return false;
  return css.find(parseCss(style, "declarationList"), (node) => {
    if (node.type !== "Declaration") return false;
    const property = cssName(node.property);
    const value = cssName(css.generate(node.value));
    return (property === "display" && value === "none") ||
      (property === "visibility" && ["hidden", "collapse"].includes(value)) ||
      (property === "content-visibility" && value === "hidden") ||
      (property === "opacity" && Number.parseFloat(value) <= 0);
  });
}

function isHidden(node) {
  return attr(node, "hidden") !== undefined || attr(node, "inert") !== undefined ||
    attr(node, "aria-hidden")?.trim().toLowerCase() === "true" || hiddenStyle(attr(node, "style")) ||
    (["details", "dialog"].includes(node.tagName) && attr(node, "open") === undefined);
}

function assertExposed(node) {
  for (let parent = node; parent?.tagName; parent = parent.parentNode) {
    assert.ok(!isHidden(parent), label(node) + " is hidden or inert in " + parent.tagName);
  }
  assert.ok(!elements(node).some((child) => isHidden(child) && label(child)), label(node) + " contains hidden text");
}

function navigationLink(nodes, name, destination) {
  const anchor = one(nodes, "a", name + " link", (node) => label(node) === name);
  assert.equal(attr(anchor, "href"), destination, name + " destination");
  assertExposed(anchor);
  return anchor;
}

export function assertHold(source) {
  const document = parse(source);
  const live = elements(document);
  const template = one(live, "template");
  assert.equal(attr(template, "id"), "steam-wishlist-cta-hold");
  assert.equal(attr(template, "shadowrootmode"), undefined, "Declarative shadow DOM would expose the CTA");
  const main = elements(one(live, "main"));
  const support = navigationLink(main, supportLabel, "support.html");
  assert.ok(tokens(support, "class").includes("button"), "Expected the support button");
  assert.ok(main.indexOf(support) < main.indexOf(template), "HOLD must follow support inside main");

  const draft = elements(template.content);
  assert.ok(!draft.some((node) => node.tagName === "template"), "Unexpected nested template");
  const anchor = one(draft, "a", "draft Steam link");
  assert.equal(attr(anchor, "href"), wishlist.url, "Steam destination");
  assert.equal(label(anchor), wishlist.label, "Steam label");
  assert.equal(attr(anchor, "referrerpolicy"), "no-referrer");
  for (const rel of ["external", "noreferrer"]) assert.ok(tokens(anchor, "rel").includes(rel), rel);
  const disclosure = one(draft, "p", "Steam disclosure", (node) => label(node) === wishlist.disclosure);
  assert.ok(disclosure.parentNode === anchor.parentNode && draft.indexOf(disclosure) < draft.indexOf(anchor),
    "Disclosure must precede the Steam link in the same card");
  assertExposed(disclosure);
  assertExposed(anchor);

  const promotion = /store\.steampowered\.com|Wishlist Game of All Games/i;
  assert.doesNotMatch(label(document), promotion);
  for (const node of live) {
    for (const { name, value } of node.attrs) {
      if (name === "href") {
        const url = new URL(value, site);
        assert.doesNotMatch(url.hostname, /(^|\.)(?:steampowered|steamcommunity)\.com\.?$/i, "Live Steam link");
      }
      assert.doesNotMatch(value, promotion, "Live Steam promotion");
    }
  }
}

export function assertFooter(source) {
  const footer = one(elements(parse(source)), "footer");
  const links = elements(one(elements(footer), "nav"));
  for (const [name, href] of footerLinks) navigationLink(links, name, href);
}

// Only the shipped icon and stylesheet may load automatically. Never resolve
// untrusted paths against the filesystem or fetch a URL to validate it.
const site = new URL("https://site.invalid/");
const icon = "assets/cell-icon.png";
const passiveAttributes = new Set([
  "alt", "charset", "class", "content", "decoding", "dir", "download", "height", "hidden", "hreflang",
  "id", "inert", "lang", "loading", "media", "name", "open", "referrerpolicy", "rel", "role",
  "tabindex", "target", "title", "type", "width",
]);

function assertAsset(value, path, message) {
  assert.ok(value === path || value === "./" + path, message + ": " + value);
}

function assertResourceLink(node) {
  const rel = attr(node, "rel")?.trim().toLowerCase();
  const href = attr(node, "href");
  if (rel === "canonical") {
    assert.equal(new URL(href).protocol, "https:", "Expected HTTPS canonical metadata");
    return;
  }
  assert.ok(rel === "stylesheet" || rel === "icon", "Unexpected resource hint or link");
  assertAsset(href, rel === "stylesheet" ? "styles.css" : icon, "Unapproved " + rel);
}

function assertLocalCss(source, context = "stylesheet") {
  css.walk(parseCss(source, context), (node) => {
    if (node.type === "Url") assertAsset(node.value, icon, "Unapproved CSS URL");
    if (node.type === "Atrule") assert.notEqual(cssName(node.name), "import", "Unexpected CSS import");
    // These can take bare strings as URLs, including through custom properties.
    if (node.type === "Function") {
      assert.doesNotMatch(cssName(node.name), /^(?:url|src|image|(?:-webkit-)?image-set)$/, "Unapproved CSS source");
    }
    assert.notEqual(node.type, "Raw", "Unparsed CSS dependency");
  });
}

export function assertLocalResources(source, stylesheet) {
  assert.doesNotMatch(source, /googlesyndication\.com|googleadservices|data-ad-client|ca-pub-[0-9]{16}/i);
  const document = parse(source, { onParseError(error) { assert.fail("HTML parse error: " + error.code); } });
  for (const node of elements(document, true)) {
    const tag = node.tagName;
    assert.equal(node.namespaceURI, html.NS.HTML, "Unreviewed foreign resource markup");
    assert.doesNotMatch(tag, /^(?:base|script|noscript|iframe|frame|embed|object|applet)$/, "Unexpected loader");
    if (tag === "style") assertLocalCss(text(node));
    if (tag === "link") assertResourceLink(node);
    for (const { name, value } of node.attrs) {
      if (passiveAttributes.has(name) || name.startsWith("aria-") || name.startsWith("data-")) continue;
      if (name === "style") {
        assertLocalCss(value, "declarationList");
      } else if (name === "src") {
        assert.equal(tag, "img", "Unexpected resource source");
        assertAsset(value, icon, "Unapproved image source");
      } else if (name === "href") {
        if (tag === "link") continue;
        assert.ok(tag === "a" || tag === "area", "Unexpected resource link");
        assert.match(new URL(value, site).protocol, /^(?:https?|mailto|tel):$/, "Unexpected navigation scheme");
      } else {
        assert.fail("Unexpected resource attribute " + name + " on " + tag);
      }
    }
  }
  assertLocalCss(stylesheet);
}
