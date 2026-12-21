import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  resolveAdSenseClient,
  STEAM_WISHLIST_CTA,
  wishlistDisclosure,
} from "../monetization_config.mjs";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const html = read("index.html");
// An in-memory syntax fixture only: never written as a site ID or sent to a provider.
const testClient = ["ca", "pub", "7".repeat(16)].join("-");

test("missing settings and anything except explicit boolean consent return null", () => {
  assert.equal(resolveAdSenseClient(undefined, true), null);
  assert.equal(resolveAdSenseClient({}, true), null);
  for (const consent of [undefined, false, 0, 1, "true", "yes", {}, []]) {
    assert.equal(resolveAdSenseClient({ ADSENSE_CLIENT: testClient }, consent), null);
  }
});

test("valid publisher syntax is returned only from explicit config", () => {
  const frozen = Object.freeze({ ADSENSE_CLIENT: testClient });
  assert.equal(resolveAdSenseClient(frozen, true), testClient);
  assert.equal(resolveAdSenseClient(Object.create(frozen), true), null);
  assert.equal(resolveAdSenseClient({ OTHER_SETTING: testClient }, true), null);
  assert.equal(resolveAdSenseClient(frozen, true), testClient);
});

test("placeholder, empty, non-string, all-zero and malformed IDs are denied", () => {
  for (const value of [
    "ca-pub-XXXXXXXXXXXXXXXX", undefined, null, 0, "", testClient.slice(1),
    testClient + "2", " " + testClient, testClient + "\n",
    "ca-pub-" + "0".repeat(16), "ca-pub-" + "７".repeat(16),
  ]) {
    assert.equal(resolveAdSenseClient({ ADSENSE_CLIENT: value }, true), null);
  }
});

test("draft wishlist metadata pins the exact untracked Steam destination and label", () => {
  assert.equal(STEAM_WISHLIST_CTA.url, "https://store.steampowered.com/app/5658080");
  const url = new URL(STEAM_WISHLIST_CTA.url);
  assert.equal(url.search, "");
  assert.equal(url.hash, "");
  assert.equal(STEAM_WISHLIST_CTA.label, "Wishlist Game of All Games — Universe-in-Cell Stage");
  assert.equal(STEAM_WISHLIST_CTA.status, "hold");
  assert.ok(Object.isFrozen(STEAM_WISHLIST_CTA));
});

test("first-party and commission disclosures cannot be mistaken for each other", () => {
  assert.equal(STEAM_WISHLIST_CTA.relationship, "owned");
  assert.equal(STEAM_WISHLIST_CTA.disclosure, wishlistDisclosure("owned"));
  assert.match(wishlistDisclosure("owned"), /our game.*not an affiliate link/i);
  assert.match(wishlistDisclosure("affiliate"), /earn a commission.*buy.*link/i);
  assert.equal(wishlistDisclosure(undefined), null);
});

test("Steam CTA is positioned after the existing learning links, but inert on HOLD", () => {
  const template = html.match(/<template id="steam-wishlist-cta-hold">([\s\S]*?)<\/template>/);
  assert.ok(template);
  assert.ok(html.indexOf("Project updates &amp; support") < template.index);
  assert.ok(template.index < html.indexOf("</main>"));
  assert.ok(template[1].includes(`href="${STEAM_WISHLIST_CTA.url}"`));
  assert.ok(template[1].includes(STEAM_WISHLIST_CTA.label));
  assert.ok(template[1].indexOf(STEAM_WISHLIST_CTA.disclosure) < template[1].indexOf("<a "));
  assert.ok(template[1].includes(STEAM_WISHLIST_CTA.disclosure));
  assert.match(template[1], /referrerpolicy="no-referrer"/);
  assert.doesNotMatch(html.replace(template[0], ""), /store\.steampowered\.com|Wishlist Game of All Games/);
});

test("footer links remain visible and local", () => {
  const footer = html.match(/<footer>([\s\S]*?)<\/footer>/)?.[1];
  assert.ok(footer);
  assert.match(footer, /href="privacy\.html">Privacy Policy<\/a>/);
  assert.match(footer, /href="terms\.html">Terms<\/a>/);
});

test("no loader, tracking resource, provider request or publisher ID is shipped", () => {
  assert.doesNotMatch(html, /<script\b|<iframe\b|googlesyndication\.com|googleadservices|data-ad-client|ca-pub-[0-9]{16}/i);
  assert.doesNotMatch(read("monetization_config.mjs"), /\bfetch\s*\(|\bdocument\b|\bwindow\b|ca-pub-[0-9]{16}/);
});

test("ads.txt contains only comment lines and the exact handoff note", () => {
  const rows = read("ads.txt").split(/\r?\n/).filter((line) => line.trim() !== "");
  assert.equal(rows[0], "# OWNER: replace pub-XXXXXXXXXXXXXXXX before AdSense launch");
  assert.ok(rows.every((row) => row.startsWith("#")));
  assert.doesNotMatch(rows.join("\n"), /pub-[0-9]{16}/);
});

test("all writable text is UTF-8 without BOM and uses LF", () => {
  for (const file of ["index.html", "ads.txt", "monetization_config.mjs", "tests/monetization-wishlist.test.mjs"]) {
    const body = read(file);
    assert.equal(body.charCodeAt(0) === 0xfeff, false, file);
    assert.equal(body.includes("\r"), false, file);
  }
});
