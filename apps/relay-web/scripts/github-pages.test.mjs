import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const output = path.join(root, ".pages-site");

test("building Pages preserves the relay's root-relative room shell", () => {
  const shell = readFileSync(
    path.join(root, "apps/relay-web/public/room.html"),
    "utf8",
  );
  assert.match(shell, /src="\/assets\/room-/);
  assert.doesNotMatch(shell, /(?:src|href)="\/paseo-rooms\/assets\//);
});

test("Pages deep-link fallback loads the same app with project-relative assets", () => {
  const html = readFileSync(path.join(output, "index.html"), "utf8");
  assert.equal(readFileSync(path.join(output, "404.html"), "utf8"), html);
  const assets = [
    ...html.matchAll(/(?:src|href)="([^"]+\/assets\/[^"]+)"/g),
  ].map((match) => match[1]);
  assert.ok(
    assets.some((asset) => asset.endsWith(".js")),
    "the fallback must load an executable app",
  );
  for (const asset of assets) {
    assert.ok(asset.startsWith("/paseo-rooms/assets/"), asset);
    assert.ok(
      existsSync(path.join(output, asset.slice("/paseo-rooms/".length))),
      asset,
    );
  }
  assert.doesNotMatch(html, /(?:src|href)="\/assets\//);
});

test("the Pages artifact contains only the client and its public assets", () => {
  assert.deepEqual(readdirSync(output).sort(), [
    ".nojekyll",
    "404.html",
    "assets",
    "index.html",
  ]);
});

test("room setup links download the matching standalone connector builds on Pages", () => {
  const html = readFileSync(path.join(output, "index.html"), "utf8");
  const script = html.match(
    /src="(\/paseo-rooms\/assets\/room-[^"]+\.js)"/,
  )?.[1];
  assert.ok(script);
  const bundle = readFileSync(
    path.join(output, script.slice("/paseo-rooms/".length)),
    "utf8",
  );
  for (const [pattern, source] of [
    [
      /\/paseo-rooms\/assets\/paseo-rooms-connector-[\w-]+\.cjs/,
      "paseo-rooms-connector.cjs",
    ],
    [/\/paseo-rooms\/assets\/paseo-rooms-[\w-]+\.mcpb/, "paseo-rooms.mcpb"],
  ]) {
    const url = bundle.match(pattern)?.[0];
    assert.ok(url, source + " must be downloadable from the guest setup");
    const delivered = readFileSync(
      path.join(output, url.slice("/paseo-rooms/".length)),
    );
    const expected = readFileSync(
      path.join(root, "apps/room-connector/dist", source),
    );
    assert.deepEqual(delivered, expected);
  }
});
