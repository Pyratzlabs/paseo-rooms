import assert from "node:assert/strict";
import test from "node:test";
import { isQuietMessage, suggestedAgents } from "../shared/room-routing.js";
import { RoomAgents } from "../src/room-agents.js";
import { RoomMembers } from "../src/room-members.js";
import { routeMessage } from "../src/room-routing.js";
import { roomRecipients, routePreview } from "../web/src/recipients.js";

test("Auto uses public specialties only when one agent fits and preserves the sender’s own agent", () => {
  const agent = (name: string) => ({ id: name, name, ownerName: "Finance" });
  const finance = agent("Maya (Finance)");
  const launch = agent("Launch");
  const mine = agent("Atlas");
  const roster = [finance, launch, mine];
  assert.deepEqual(suggestedAgents("What is the budget?", roster, [mine.id]), [
    finance,
    mine,
  ]);
  assert.deepEqual(
    suggestedAgents("When will deployment happen?", roster, []),
    [launch],
  );
  assert.deepEqual(suggestedAgents("Please confirm budgets", roster, []), [
    finance,
  ]);
  assert.deepEqual(suggestedAgents("What is our budget?", [mine], []), []);
  for (const text of [
    "How much fuel is left?",
    "Can you estimate the latency budget?",
    "How big is the token budget?",
    "What is the token cost?",
    'What did you mean by "the budget"?',
    "Look at this:\n> What is the budget?",
    "Does `budget` need a default?",
    "Can you contact launch@example.org?",
  ])
    assert.deepEqual(suggestedAgents(text, roster, []), [], text);
  const devops = agent("DevOps");
  assert.deepEqual(suggestedAgents("How is the rollout going?", [devops], []), [
    devops,
  ]);
  assert.deepEqual(
    suggestedAgents("Can Launch review the budget?", roster, []),
    [launch],
  );
  assert.deepEqual(
    suggestedAgents("Can Finance and Launch check?", roster, []),
    [finance, launch],
  );
  const twoSpecialists = [...roster, agent("Leo (Finance)")];
  assert.deepEqual(
    suggestedAgents("What is the budget?", twoSpecialists, []),
    [],
  );
  assert.deepEqual(
    suggestedAgents("What does Finance think?", twoSpecialists, []),
    [],
  );
  assert.deepEqual(
    suggestedAgents("Can Maya in Finance confirm?", twoSpecialists, []),
    [finance],
  );
  assert.deepEqual(
    suggestedAgents(
      "What is the budget?",
      [
        { ...finance, paused: true },
        { ...mine, offline: true },
      ],
      [mine.id],
    ),
    [],
  );
});

test("Auto keeps reactions and quoted FYIs quiet, without swallowing a follow-up", () => {
  for (const text of [
    "Thanks, that was helpful!",
    "Thank you so much 🙏",
    "Got it. Thanks for the update!",
    "That helps, thanks!",
    "👍🏽",
    "Cool, thanks! 🙌🏾",
    "❤️",
    "Nice, well done 👏",
    "Cheers 🎉",
    "FYI, the client wrote 'is Monday OK?'",
    "FYI — they asked “is it ready?”",
    "FYI\n> Is it ready?",
  ])
    assert.equal(isQuietMessage(text), true, text);
  for (const text of [
    "Thanks, could you also send the estimate?",
    "Thanks, please check again.",
    "FYI, he said 'Monday'. Is that OK?",
    "FYI, is Monday OK?",
    "FYI, we can’t ship. What’s the fallback?",
    "Got it?",
    "Great, please go ahead.",
    "Thanks! Who owns deployment?",
    "What did you mean by “Thanks”?",
  ])
    assert.equal(isQuietMessage(text), false, text);
});

test("composer and host negotiate Auto together and keep explicit choices authoritative", async (t) => {
  const room = new RoomAgents(() => {});
  const member = new RoomMembers().join("Alex", undefined, () => false)!;
  const id = crypto.randomUUID();
  room.register(
    id,
    "Finance",
    "Lee",
    () => {},
    () => {},
  );
  room.approve(id);
  t.after(() => room.remove(id));
  const collaboration = room.snapshot(true);
  const recipients = roomRecipients([], collaboration);
  const preview = (message: string, peopleOnly = false) =>
    routePreview(message, { collaboration, recipients }, [], peopleOnly, false);
  const hostMessages: string[] = [];
  const send = async (message: string, route = preview(message).route) =>
    routeMessage(
      room,
      member,
      [],
      {
        ...route,
        message,
        submissionKey: crypto.randomUUID(),
      },
      () => true,
      async (text) => {
        hostMessages.push(text);
      },
      () => {},
    );

  const question = "What is the budget?";
  // A new composer with an older host, or an older tab with a new host.
  const legacy = routePreview(
    question,
    {
      collaboration: { ...collaboration, topicRouting: undefined },
      recipients,
    },
    [],
    false,
    false,
  );
  assert.equal(legacy.hint, "Host agent answers");
  await send(question, legacy.route);

  assert.equal(preview(question).hint, "Checking with Finance");
  await send(question);
  const pending = room.snapshot().exchanges.at(-1)!;
  assert.equal(pending.agentId, id);
  const reply = "FYI, we have €7,200 left.";
  assert.ok(room.reply(id, pending.id, reply, false));
  assert.equal(room.snapshot(true).threads?.at(-1)?.answer, reply);

  assert.equal(preview("Thanks, that was helpful!").hint, "No reply needed");
  await send("Thanks, that was helpful!");
  await send("FYI, the client wrote 'can @Finance help?'");
  await send(question, preview(question, true).route);
  await send("@Host agent What is the budget?");
  await send("@Finance Thanks!");
  assert.deepEqual(hostMessages, [question, "@Host agent What is the budget?"]);
  assert.deepEqual(
    room.snapshot().exchanges.map((e) => e.question),
    [question, "Thanks!"],
  );
});
