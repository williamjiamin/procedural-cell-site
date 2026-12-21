import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync,
  realpathSync, rmdirSync, unlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  resolveAdSenseClient,
  STEAM_WISHLIST_CTA,
  wishlistDisclosure,
} from "../monetization_config.mjs";
import { assertFooter, assertHold, assertLocalResources } from "./monetization-page.mjs";

const rootUrl = new URL("../", import.meta.url);
const projectRoot = fileURLToPath(rootUrl);
const read = (file) => readFileSync(new URL(file, rootUrl), "utf8");
const html = read("index.html");
const styles = read("styles.css");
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

test("Steam CTA follows the learning links and stays inert on HOLD", () => {
  assertHold(html);
});

test("HOLD rejects commented template tags, decoy attributes and live Steam links", () => {
  const exposed = html.replace('<template id="steam-wishlist-cta-hold">', "<!--$&-->")
    .replace("</template>", "<!--$&-->");
  assert.throws(() => assertHold(exposed), /exactly one template/);
  assert.throws(() => assertHold(html.replace("</main>", "<template></template></main>")), /exactly one template/);
  const shadow = html.replace("<template ", '<template shadowrootmode="open" ');
  assert.throws(() => assertHold(shadow), /Declarative shadow DOM/);
  const decoy = html.replace('href="' + STEAM_WISHLIST_CTA.url + '"', 'href="support.html" data-$&');
  assert.throws(() => assertHold(decoy), /Steam destination/);
  const live = html.replace("</main>", '<a href="//store.steampowered&#46;com/app/5658080">Play</a></main>');
  assert.throws(() => assertHold(live), /Live Steam link/);
  const hidden = html.replace(STEAM_WISHLIST_CTA.disclosure, "<!--$&-->");
  assert.throws(() => assertHold(hidden), /Steam disclosure/);
});

test("support and footer navigation must exist and remain visible with real destinations", () => {
  assertFooter(html);
  const button = '<a class="button secondary" href="support.html">Project updates &amp; support</a>';
  assert.throws(() => assertHold(html.replace(button, "")), /Project updates & support link/);
  const reordered = html.replace(button, "").replace("</main>", button + "</main>");
  assert.throws(() => assertHold(reordered), /HOLD must follow support/);
  for (const flag of ["hidden", "inert", 'aria-hidden="true"', 'style="display: none !important"', 'style="opacity:0"']) {
    const wrapped = html.replace("<footer>", "<div " + flag + "><footer>").replace("</footer>", "</footer></div>");
    assert.throws(() => assertFooter(wrapped), /hidden or inert/);
  }
  const decoy = html.replace('href="privacy.html">Privacy Policy', 'href="support.html" data-$&');
  assert.throws(() => assertFooter(decoy), /Privacy Policy destination/);
  const commented = html.replace('<a href="terms.html">Terms</a>', "<!--$&-->");
  assert.throws(() => assertFooter(commented), /Terms link/);
  const concealed = html.replace(">Terms</a>", "><span hidden>Terms</span></a>");
  assert.throws(() => assertFooter(concealed), /contains hidden text/);
});

test("no loader, tracking resource, provider request or publisher ID is shipped", () => {
  assertLocalResources(html, styles);
  assert.doesNotMatch(read("monetization_config.mjs"), /\bfetch\s*\(|\bdocument\b|\bwindow\b|ca-pub-[0-9]{16}/);
});

test("automatic loads are limited to local assets, leaving ordinary outbound links usable", () => {
  for (const [markup, reason] of [
    ['<img src="https://www.google-analytics.com/collect" alt="">', /Unapproved image source/],
    ['<link rel="stylesheet" href="//tracker.example/site.css">', /Unapproved stylesheet/],
    ['<link rel="preconnect" href="https://tracker.example">', /resource hint/],
    ['<link rel="dns-prefetch" href="//tracker.example">', /resource hint/],
    ['<link rel="preload" as="image" href="https://tracker.example/pixel">', /resource hint/],
    ['<img srcset="assets/cell-icon.png 1x, //tracker.example/pixel 2x">', /resource attribute srcset/],
    ['<a href="https://example.org/" ping="//tracker.example">Read</a>', /resource attribute ping/],
    ['<base href="https://tracker.example/">', /Unexpected loader/],
    ['<div style="background:url(//tracker.example/pixel)"></div>', /Unapproved CSS URL/],
    ['<style>body { background: url(//tracker.example/pixel) }</style>', /Unapproved CSS URL/],
    ['<style>body { background: image-set("//tracker.example/pixel" 1x) }</style>', /Unapproved CSS source/],
  ]) {
    const mutated = html.replace("</body>", markup + "</body>");
    assert.throws(() => assertLocalResources(mutated, styles), reason, markup);
  }
  assert.throws(() => assertLocalResources(html, '@import "https://tracker.example/a.css";' + styles), /CSS import/);
  assert.throws(() => assertLocalResources(html, styles + 'a{background:url("//tracker.example")}'), /CSS URL/);
  assertLocalResources(html.replace("</body>", '<a href="https://example.org/">Learn more</a></body>'), styles);
});

test("ads.txt contains only comment lines and the exact handoff note", () => {
  const rows = read("ads.txt").split(/\r?\n/).filter((line) => line.trim() !== "");
  assert.equal(rows[0], "# OWNER: replace pub-XXXXXXXXXXXXXXXX before AdSense launch");
  assert.ok(rows.every((row) => row.startsWith("#")));
  assert.doesNotMatch(rows.join("\n"), /pub-[0-9]{16}/);
});

function git(args) {
  const options = { cwd: projectRoot, env: { ...process.env, LC_ALL: "C" }, windowsHide: true };
  if (process.platform !== "win32") return spawnSync("git", args, options);

  // Restricted Windows processes can run Git but lack named-pipe access.
  // File descriptors preserve the raw index bytes, including CRs and BOMs.
  const dir = mkdtempSync(join(tmpdir(), "cell-site-git-"));
  const stdout = join(dir, "stdout");
  const stderr = join(dir, "stderr");
  const files = new Map();
  try {
    for (const file of [stdout, stderr]) files.set(file, openSync(file, "wx"));
    const result = spawnSync("git", args, { ...options, stdio: ["ignore", ...files.values()] });
    return { ...result, stdout: readFileSync(stdout), stderr: readFileSync(stderr) };
  } finally {
    for (const [file, fd] of files) {
      closeSync(fd);
      unlinkSync(file);
    }
    rmdirSync(dir);
  }
}

function* ancestors(root) {
  for (let directory = realpathSync(root); ; directory = dirname(directory)) {
    yield directory;
    if (dirname(directory) === directory) return;
  }
}

function indexPrefix(probe = git(["rev-parse", "--show-prefix"]), directories = ancestors(projectRoot)) {
  const missingGit = probe.error?.code === "ENOENT";
  if (!missingGit) assert.ifError(probe.error);
  const diagnostic = probe.stderr?.toString().trim();
  if (missingGit || (probe.status === 128 && /not a git repository/i.test(diagnostic))) {
    // A .git file, directory or dangling link is evidence of a checkout even
    // if its HEAD or its target on another drive is missing or malformed.
    for (const directory of directories) {
      const marker = join(directory, ".git");
      assert.ok(!lstatSync(marker, { throwIfNoEntry: false }),
        "Cannot verify Git index at " + marker + ": " + (missingGit ? "Git is required" : diagnostic));
    }
    return null;
  }
  assert.equal(probe.status, 0, diagnostic || "Unable to locate the Git index");
  // Preserve spaces and Unicode in a nested package's path.
  return probe.stdout.toString().replace(/\r?\n$/, "");
}

test("only a marker-free archive can omit the Git index", () => {
  const dir = mkdtempSync(join(tmpdir(), "cell site # "));
  const nested = join(dir, "nested µ");
  const marker = join(dir, ".git");
  const missing = { error: Object.assign(new Error("git missing"), { code: "ENOENT" }) };
  const outside = { status: 128, stderr: "fatal: not a git repository (or any of the parent directories): .git\r\n" };
  mkdirSync(nested);
  try {
    // The machine's temp directory may itself be inside an unrelated checkout.
    const archive = [nested, dir];
    assert.equal(indexPrefix(outside, archive), null);
    assert.equal(indexPrefix(missing, archive), null);
    assert.throws(() => indexPrefix({ status: 128, stderr: "fatal: bad config" }, archive), /bad config/);
    assert.equal(indexPrefix({ status: 0, stdout: "nested µ/\r\n" }, archive), "nested µ/");
    for (const pointer of ["gitdir: ../missing worktree\r\n", "invalid git pointer\n"]) {
      writeFileSync(marker, pointer);
      assert.throws(() => indexPrefix(outside, ancestors(nested)), /cell site # .*not a git repository/);
      assert.throws(() => indexPrefix(missing, ancestors(nested)), /cell site # .*Git is required/);
    }
    unlinkSync(marker);
    mkdirSync(marker);
    assert.throws(() => indexPrefix(outside, ancestors(nested)), /Cannot verify Git index.*cell site # /);
    assert.throws(() => indexPrefix(missing, ancestors(nested)), /cell site # .*Git is required/);
  } finally {
    const entry = lstatSync(marker, { throwIfNoEntry: false });
    if (entry?.isDirectory()) rmdirSync(marker);
    else if (entry) unlinkSync(marker);
    rmdirSync(nested);
    rmdirSync(dir);
  }
});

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

test("only the checkout permits CRLF, and neither location permits invalid text", () => {
  assertCleanText(Buffer.from("µ\r\n"), "checkout", true);
  assertCleanText(Buffer.from("µ\n"), "index", false);
  assert.throws(() => assertCleanText(Buffer.from("µ\r\n"), "index", false), /unexpected CR/);
  for (const checkout of [true, false]) {
    for (const [bytes, reason] of [
      [Buffer.from([0xc3, 0x28]), /invalid UTF-8/],
      [Buffer.from("\ufefftext"), /UTF-8 BOM/],
      [Buffer.from("a\0b"), /NUL/],
      [Buffer.from("a\rb"), /unexpected CR/],
    ]) assert.throws(() => assertCleanText(bytes, "fixture", checkout), reason);
  }
});

test("working text is clean UTF-8 and the Git index stores LF", () => {
  const prefix = indexPrefix();
  for (const file of ["index.html", "ads.txt", "monetization_config.mjs", "tests/monetization-wishlist.test.mjs"]) {
    const tree = readFileSync(new URL(file, rootUrl));
    assertCleanText(tree, file + " (working tree)", true);
    if (prefix !== null) {
      const staged = git(["show", ":" + prefix + file]);
      assert.ifError(staged.error);
      assert.equal(staged.status, 0, staged.stderr.toString() || "Cannot read staged " + file);
      assertCleanText(staged.stdout, file + " (Git index)", false);
    }
  }
});
