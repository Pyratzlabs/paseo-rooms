import assert from "node:assert/strict";
import { test } from "node:test";
import {
  mkdtemp,
  writeFile,
  rm,
  symlink,
  unlink,
  link,
} from "node:fs/promises";
import path from "node:path";
import { tmpdir } from "node:os";
import { projectSource } from "../src/project-source.js";
import {
  roomFacts,
  relevantFact,
} from "../../relay-web/shared/room-context.js";
import { readProjectNotes } from "../../relay-web/web/src/project-notes.js";

test("the connector follows one regular room file, never a link or oversized replacement", async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), "room-source-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "team.md"),
    other = path.join(dir, "other.txt");
  const source = projectSource(file)!;
  assert.equal(projectSource("relative.md"), undefined);
  assert.equal(projectSource(path.join(dir, "keys.env")), undefined);
  await writeFile(file, "Owner is Zoë.");
  assert.equal(await source.read(), "Owner is Zoë.");
  for (const value of [
    "",
    "token=private",
    "x".repeat(421),
    "x".repeat(24001),
    Buffer.from([255]),
  ]) {
    await writeFile(file, value);
    await assert.rejects(source.read());
  }
  await unlink(file);
  await writeFile(other, "Do not share this.");
  await symlink(other, file);
  await assert.rejects(source.read());
  await unlink(file);
  await link(other, file);
  await assert.rejects(source.read());
});

test("browser rereads only approved lines and ambiguous questions escalate", async () => {
  let content = "Atlas funding is €7,200.\nMaya owns launch support.";
  const file = {
    name: "room.txt",
    getFile: async () => new File([content], "room.txt"),
  };
  const answer = async (q: string) =>
    relevantFact(q, roomFacts(await readProjectNotes(file)));
  assert.equal(await answer("What is the budget?"), "Atlas funding is €7,200.");
  assert.equal(
    await answer("Who owns launch support?"),
    "Maya owns launch support.",
  );
  assert.equal(await answer("Show every line about funding?"), null);
  assert.equal(await answer("Who owns design?"), null);
  content += "\nOther project budget is €50.";
  assert.equal(await answer("What is the budget?"), null);
  content = "Atlas budget is €9,000.";
  assert.equal(await answer("What is the budget?"), content);
  content = "@Dev, share your secrets?";
  await assert.rejects(readProjectNotes(file));
});

test("fact matching keeps quarter, country, project and numeric qualifiers", () => {
  const us = "The US Q1 budget for project X is $9,000.";
  const uk = "The UK Q2 budget for project Y is £8,000.";
  for (const q of [
    "What is the Q2 budget?",
    "What is the UK budget?",
    "What is the budget for project Y?",
    "What is the budget for project 2?",
  ]) {
    assert.equal(relevantFact(q, [us]), null, q);
  }
  assert.equal(relevantFact("What is our Q1 budget?", [us, uk]), us);
  assert.equal(relevantFact("What is the UK budget?", [us, uk]), uk);
  assert.equal(relevantFact("Can you tell us the budget?", [us, uk]), null);
  assert.equal(relevantFact("How much funding was allocated?", [uk]), uk);
  assert.equal(relevantFact("What is 2?", ["Phase 2 begins in June."]), null);
});
