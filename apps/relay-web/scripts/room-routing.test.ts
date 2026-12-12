import assert from "node:assert/strict";
import test from "node:test";
import { isRoomAgentCollaboration } from "../shared/room-agents.js";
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

test("the host hears each message while guests ask one another and keep room context", async (t) => {
  const room = new RoomAgents(() => {});
  const member = new RoomMembers().join("Alex", undefined, () => false)!;
  const guest = (name: string, ownerId?: string) => {
    const id = crypto.randomUUID();
    const deliveries: {
      id: string;
      text: string;
      context: string;
      peers: string[];
    }[] = [];
    room.register(
      id,
      name,
      ownerId ? "Alex" : "Lee",
      (kind, payload) => {
        if (kind === "agent_question")
          deliveries.push(payload as (typeof deliveries)[number]);
      },
      () => {},
      ownerId,
    );
    room.approve(id);
    t.after(() => room.remove(id));
    return {
      id,
      deliveries,
      reply: (answer: string) => {
        assert.ok(room.reply(id, deliveries.at(-1)!.id, answer, false));
      },
    };
  };
  let allowFollowup = true;
  const mac = guest("Free 100 GB on Mac", member.id);
  const storage = guest("Storage");
  const files = guest("Storage details");
  const hostMessages: string[] = [];
  const otherRecipients: (string[] | undefined)[] = [];
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  async function send(message: string, peopleOnly = false) {
    const collaboration = {
      ...room.snapshot(true),
      conversation: true,
      ownedAgents: room.ownedBy(member.id),
    };
    const recipients = roomRecipients([], collaboration);
    const preview = routePreview(
      message,
      { collaboration, recipients },
      [],
      peopleOnly,
      false,
    );
    assert.equal(preview.blocked, false, preview.hint);
    const id = await routeMessage(
      room,
      member,
      [],
      { ...preview.route, message, submissionKey: crypto.randomUUID() },
      () => allowFollowup,
      async () => assert.fail("Unexpected native fallback"),
      () => {},
      undefined,
      async (input) => {
        hostMessages.push(input.text);
        otherRecipients.push(input.alsoAsked);
        return "Received " + input.speaker;
      },
    );
    await flush();
    return id;
  }
  await send("Personal note", true);
  const first =
    "@Host agent @Free 100 GB on Mac talk to the host agent to ask about why the local env takes so much disk space";
  const thread = await send(first);
  assert.deepEqual(hostMessages, [first]);
  assert.deepEqual(otherRecipients[0], ["Free 100 GB on Mac"]);
  assert.equal(mac.deliveries[0].text, first);
  assert.deepEqual(mac.deliveries[0].peers, [
    "Host agent",
    "Storage",
    "Storage details",
  ]);
  const request =
    "@Storage details Compare tools, cost and change\nÉtat — https://example.com/1234567890";
  allowFollowup = false;
  mac.reply(request);
  await flush();
  assert.equal(files.deliveries.length, 0);
  assert.ok(room.pending);
  allowFollowup = true;
  // A subsequent publish also pumps the queue, without a real timer wait.
  room.setPaused(false);
  await flush();
  assert.equal(storage.deliveries.length, 0);
  assert.equal(files.deliveries[0].text, request);
  assert.deepEqual(otherRecipients[1], ["Storage details"]);
  assert.match(files.deliveries[0].context, /local env/);
  const answer = "Les outils occupent 11 Go.";
  files.reply(answer);
  await flush();
  assert.equal(mac.deliveries[1].text, answer);
  assert.deepEqual(otherRecipients[2], ["Free 100 GB on Mac"]);
  mac.reply("@Storage, Please check the other volumes.");
  await flush();
  assert.equal(storage.deliveries.length, 1);
  storage.reply("There are two volumes.");
  await flush();
  assert.equal(mac.deliveries[2].text, "There are two volumes.");
  mac.reply("Done.");
  await flush();
  assert.equal(otherRecipients.at(-1), undefined);
  assert.deepEqual(hostMessages, [
    first,
    request,
    answer,
    "@Storage, Please check the other volumes.",
    "There are two volumes.",
    "Done.",
  ]);
  assert.equal(room.pending, false);
  assert.equal(
    room.snapshot(true).threads?.find((t) => t.id === thread)?.status,
    "answered",
  );
  await send("can you respond");
  assert.equal(mac.deliveries[3].text, "can you respond");
  assert.match(mac.deliveries[3].context, /11 Go/);
  assert.doesNotMatch(mac.deliveries[3].context, /Personal note/);
  const second = await send(
    "@Free 100 GB on Mac talk to the host agent to ask about local disk space",
  );
  assert.equal(mac.deliveries.length, 4, "busy guest gets only one delivery");
  assert.equal(
    hostMessages.length,
    8,
    "host is independent of the guest queue",
  );
  mac.reply("Yes");
  await flush();
  assert.equal(mac.deliveries.length, 5);
  assert.match(mac.deliveries[4].context, /Yes/);
  assert.ok(room.stop(second));
  assert.equal(room.reply(mac.id, mac.deliveries[4].id, "Late", false), false);
  assert.equal(room.pending, false);
});

test("an unavailable long name cannot redirect to a shorter name and a full room queues extra recipients", async (t) => {
  const room = new RoomAgents(() => {
    assert.ok(isRoomAgentCollaboration(room.snapshot(true)));
  });
  const owner = crypto.randomUUID();
  const calls = new Map<string, { id: string; text: string }[]>();
  function register(name: string) {
    const id = crypto.randomUUID();
    calls.set(id, []);
    room.register(
      id,
      name,
      "Alex",
      (kind, data) => {
        if (kind === "agent_question")
          calls.get(id)!.push(data as { id: string; text: string });
      },
      () => {},
      owner,
    );
    room.approve(id);
    return room.snapshot().agents.find((a) => a.id === id)!;
  }
  const main = register("Main");
  const short = register("Storage");
  const long = register("Storage details");
  room.pauseOwned(long.id, owner, true);
  t.after(() => room.setPaused(true));
  const allow = () => true;
  const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
  let release!: (text: string) => void;
  const host = () =>
    new Promise<string>((resolve) => {
      release = resolve;
    });
  for (let n = 0; n < 16; n++)
    room.converse(
      owner,
      "Alex",
      "Message " + n,
      [],
      [main],
      allow,
      undefined,
      host,
      allow,
    );
  await flush();
  const answer = (text: string) =>
    assert.ok(room.reply(main.id, calls.get(main.id)!.at(-1)!.id, text, false));
  answer("@Storage details, please explain");
  await flush();
  assert.equal(calls.get(short.id)!.length, 0);
  assert.equal(calls.get(long.id)!.length, 0);
  answer("@Storage, please explain");
  await flush();
  assert.equal(room.snapshot().exchanges.length, 32);
  assert.equal(calls.get(short.id)!.length, 0);
  release("Ready");
  await flush();
  assert.equal(calls.get(short.id)![0].text, "@Storage, please explain");
  const full = "@Storage, " + "a".repeat(5200) + " follow up";
  release(full);
  await flush();
  room.reply(short.id, calls.get(short.id)![0].id, undefined, true);
  await flush();
  assert.equal(calls.get(short.id)![1].text, full);
});
