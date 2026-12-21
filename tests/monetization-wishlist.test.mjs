import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  resolveAdSenseClient,
  STEAM_WISHLIST_CTA,
  wishlistDisclosure,
} from "../monetization_config.mjs";

const rootUrl = new URL("../", import.meta.url);
const projectRoot = fileURLToPath(rootUrl);
const gitOptions = {
  cwd: projectRoot,
  env: { ...process.env, LC_ALL: "C" },
  windowsHide: true,
};
const read = (file) => readFileSync(new URL(file, rootUrl), "utf8");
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

function indexPrefix() {
  const probe = spawnSync("git", ["rev-parse", "--show-prefix"], {
    ...gitOptions,
    encoding: "utf8",
  });
  if (probe.error?.code === "ENOENT") {
    // An exported archive can run without Git. A checkout must verify its index.
    const startDevice = statSync(projectRoot).dev;
    const crossDevices = /^(?:1|true|yes|on)$/i.test(process.env.GIT_DISCOVERY_ACROSS_FILESYSTEM ?? "");
    for (let directory = projectRoot; ; directory = dirname(directory)) {
      if (!crossDevices && statSync(directory).dev !== startDevice) return null;
      const marker = join(directory, ".git");
      const isGitFile = statSync(marker, { throwIfNoEntry: false })?.isFile() &&
        /^gitdir:\s*\S+/.test(readFileSync(marker, "utf8"));
      const isCheckout = existsSync(join(marker, "HEAD")) || Boolean(isGitFile);
      assert.equal(isCheckout, false, "Git is required to verify this checkout's index");
      if (dirname(directory) === directory) return null;
    }
  }
  assert.ifError(probe.error);
  if (probe.status === 128 && /not a git repository/i.test(probe.stderr)) return null;
  assert.equal(probe.status, 0, probe.stderr.trim() || "Unable to locate the Git index");
  // --show-prefix enables the same check when this package is inside a larger checkout.
  return probe.stdout.replace(/\r?\n$/, "");
}

function assertCleanText(bytes, label, normalizeCheckoutCrlf) {
  let body;
  assert.doesNotThrow(() => {
    // Keep any leading BOM in the decoded body so the check cannot hide it.
    body = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  }, label + ": invalid UTF-8");
  assert.equal(body.charCodeAt(0) === 0xfeff, false, label + ": UTF-8 BOM");
  assert.equal(body.includes("\0"), false, label + ": NUL");
  const checked = normalizeCheckoutCrlf ? body.replaceAll("\r\n", "\n") : body;
  assert.equal(checked.includes("\r"), false, label + ": unexpected CR");
}

test("working text is clean UTF-8 and the Git index stores LF", () => {
  const prefix = indexPrefix();
  for (const file of ["index.html", "ads.txt", "monetization_config.mjs", "tests/monetization-wishlist.test.mjs"]) {
    const tree = readFileSync(new URL(file, rootUrl));
    assertCleanText(tree, file + " (working tree)", true);
    if (prefix !== null) {
      const staged = execFileSync("git", ["show", ":" + prefix + file], gitOptions);
      assertCleanText(staged, file + " (Git index)", false);
    }
  }
});
