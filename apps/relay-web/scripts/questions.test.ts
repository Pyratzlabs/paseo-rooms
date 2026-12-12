import assert from "node:assert/strict";
import test from "node:test";
import {
  buildRoomQuestionUpdatedInput,
  canAnswerRoomQuestion,
  projectRoomQuestion,
  roomQuestionActionBehavior,
} from "../src/questions.js";

const question = {
  id: "ask-visual-direction",
  kind: "question",
  title: "Which visual direction should we take?",
  description: "This changes the room renderer only.",
  input: { secret: "must not leave the daemon" },
  actions: [
    { id: "paseo", label: "Paseo-aligned", behavior: "allow" },
    { id: "distinct", label: "Distinct identity", behavior: "allow" },
  ],
  metadata: { workspacePath: "/private" },
};

test("projects only safe structured question fields", () => {
  assert.deepEqual(projectRoomQuestion(question), {
    id: "ask-visual-direction",
    kind: "question",
    title: "Which visual direction should we take?",
    description: "This changes the room renderer only.",
    actions: [
      { id: "paseo", label: "Paseo-aligned" },
      { id: "distinct", label: "Distinct identity" },
    ],
    prompts: [],
    plan: null,
  });
});

const askUserQuestion = {
  id: "ask-plan-scope",
  kind: "question",
  name: "AskUserQuestion",
  title: "Choose planning scope",
  input: {
    questions: [
      {
        question: "What should we improve?",
        header: "Focus",
        options: [
          { label: "Mobile", description: "Small screen layout" },
          { label: "Sync", description: "Live room behavior" },
        ],
        multiSelect: false,
      },
      {
        question: "Which checks?",
        header: "Checks",
        options: [{ label: "Visual", description: "Browser QA" }],
        multiSelect: true,
      },
    ],
    metadata: { private: true },
  },
};

test("projects AskUserQuestion prompts without exposing raw tool input", () => {
  assert.deepEqual(projectRoomQuestion(askUserQuestion), {
    id: "ask-plan-scope",
    kind: "question",
    title: "Choose planning scope",
    description: null,
    actions: [],
    prompts: [
      {
        question: "What should we improve?",
        header: "Focus",
        options: [
          { label: "Mobile", description: "Small screen layout" },
          { label: "Sync", description: "Live room behavior" },
        ],
        multiSelect: false,
        allowOther: true,
      },
      {
        question: "Which checks?",
        header: "Checks",
        options: [{ label: "Visual", description: "Browser QA" }],
        multiSelect: true,
        allowOther: true,
      },
    ],
    plan: null,
  });
});

test("rebuilds AskUserQuestion updated input from only valid selections", () => {
  const updated = buildRoomQuestionUpdatedInput(askUserQuestion, {
    answers: [
      { questionIndex: 0, optionLabels: ["Mobile"] },
      {
        questionIndex: 1,
        optionLabels: ["Visual"],
        other: "Include a real phone",
      },
    ],
  });
  assert.deepEqual(updated, {
    ...askUserQuestion.input,
    answers: {
      "What should we improve?": "Mobile",
      "Which checks?": "Visual, Include a real phone",
    },
  });
  assert.equal(
    buildRoomQuestionUpdatedInput(askUserQuestion, {
      answers: [
        { questionIndex: 0, optionLabels: ["Unknown"] },
        { questionIndex: 1, optionLabels: ["Visual"] },
      ],
    }),
    null,
  );
});

test("uses the originating provider's key and custom-input rules for AskUserQuestion", () => {
  const prompt = askUserQuestion.input.questions[0];
  const answer = { answers: [{ questionIndex: 0, optionLabels: ["Mobile"] }] };
  for (const [provider, key, allowOther] of [
    ["claude", prompt.question, true],
    ["copilot", prompt.header, false],
  ] as const) {
    const request = {
      id: "elicitation:call-1:1",
      kind: "question",
      name: "AskUserQuestion",
      provider,
      input: { questions: [prompt] },
    };
    assert.equal(
      projectRoomQuestion(request)?.prompts[0].allowOther,
      allowOther,
    );
    assert.deepEqual(buildRoomQuestionUpdatedInput(request, answer)?.answers, {
      [key]: "Mobile",
    });
  }
});

test("keeps ACP text defaults private while preserving real fixed choices", () => {
  const textField = {
    id: "token",
    header: "Token",
    question: "Credential",
    options: [{ label: "prefilled-value", description: "Default" }],
    multiSelect: false,
    allowOther: true,
    allowEmpty: true,
  };
  const request = {
    id: "elicitation:tool-2:1",
    kind: "question",
    name: "AskUserQuestion",
    provider: "copilot",
    title: "Private details",
    input: { questions: [askUserQuestion.input.questions[0], textField] },
  };
  const projected = projectRoomQuestion(request);
  assert.equal(projected, null);
  assert.doesNotMatch(
    JSON.stringify(projected),
    /prefilled-value|Private details/,
  );
  assert.equal(
    buildRoomQuestionUpdatedInput(request, {
      answers: [
        { questionIndex: 0, optionLabels: ["Mobile"] },
        { questionIndex: 1, optionLabels: ["prefilled-value"] },
      ],
    }),
    null,
  );
  const fixedChoice = {
    ...textField,
    options: [{ label: "Local", description: "Default" }],
    allowOther: false,
  };
  assert.equal(
    projectRoomQuestion({ ...request, input: { questions: [fixedChoice] } })
      ?.prompts[0].options[0].label,
    "Local",
  );
});

test("never projects or answers non-question permission kinds", () => {
  for (const kind of ["tool", "plan", "mode", "other"]) {
    const request = { ...question, kind };
    assert.equal(projectRoomQuestion(request), null);
    assert.equal(canAnswerRoomQuestion(request, "paseo"), false);
  }
});

test("only accepts an action advertised by the live question", () => {
  assert.equal(canAnswerRoomQuestion(question, "paseo"), true);
  assert.equal(canAnswerRoomQuestion(question, "made-up-action"), false);
  assert.equal(canAnswerRoomQuestion(question, { id: "paseo" }), false);
});

test("projects a Codex synchronous prompt and serializes header-keyed answers", () => {
  const request = {
    id: "codex-sync",
    provider: "codex",
    kind: "question",
    name: "request_user_input",
    input: {
      questions: [
        {
          id: "0",
          header: "Question 1",
          question: "Choose the next task",
          options: [{ label: "Research" }, { label: "Implement" }],
          isOther: true,
        },
        {
          id: "1",
          header: "Question 2",
          question: "When should we review it?",
          options: [],
          isOther: true,
        },
      ],
      privateContext: "host only",
    },
  };
  const projected = projectRoomQuestion(request);
  assert.equal(projected?.prompts.length, 2);
  assert.equal(projected.prompts[1].allowOther, true);
  assert.doesNotMatch(JSON.stringify(projected), /privateContext|host only/);
  assert.deepEqual(
    buildRoomQuestionUpdatedInput(request, {
      answers: [
        { questionIndex: 0, optionLabels: ["Research"] },
        { questionIndex: 1, optionLabels: [], other: "Tomorrow" },
      ],
    }),
    {
      ...request.input,
      answers: { "Question 1": "Research", "Question 2": "Tomorrow" },
    },
  );
  assert.equal(
    buildRoomQuestionUpdatedInput(request, {
      answers: [{ questionIndex: 0, optionLabels: ["Research"] }],
    }),
    null,
  );
});

test("offers only explicit choices for a Codex async request that may reappear in conversation", () => {
  const prompt = {
    id: "0",
    header: "Question 1",
    question: "Choose the next task",
    options: [{ label: "Research" }, { label: "Implement" }],
    isOther: true,
  };
  const request = {
    id: "codex-async",
    provider: "codex",
    kind: "question",
    name: "request_user_input_async",
    input: { questions: [prompt] },
  };
  assert.equal(projectRoomQuestion(request)?.prompts[0].allowOther, false);
  assert.deepEqual(
    buildRoomQuestionUpdatedInput(request, {
      answers: [{ questionIndex: 0, optionLabels: ["Research"] }],
    })?.answers,
    { "Question 1": "Research" },
  );
  assert.equal(
    buildRoomQuestionUpdatedInput(request, {
      answers: [{ questionIndex: 0, optionLabels: [], other: "Custom text" }],
    }),
    null,
  );
  const freeText = {
    ...request,
    input: { questions: [{ ...prompt, options: [] }] },
  };
  assert.equal(projectRoomQuestion(freeText), null);
});

test("keeps ambiguous Codex multiselect labels on the host", () => {
  const prompt = {
    header: "Scope",
    question: "What should we include?",
    multiSelect: true,
    isOther: true,
  };
  const request = {
    id: "codex-multiselect",
    kind: "question",
    name: "request_user_input",
    input: { questions: [{ ...prompt, options: [{ label: "QA, E2E" }] }] },
  };
  assert.equal(projectRoomQuestion(request), null);
  assert.equal(
    buildRoomQuestionUpdatedInput(
      {
        ...request,
        input: { questions: [{ ...prompt, options: [{ label: "QA" }] }] },
      },
      { answers: [{ questionIndex: 0, optionLabels: [], other: "QA, E2E" }] },
    ),
    null,
  );
});

test("enforces the exact comma-space boundary for OMP and Pi multiselect results", () => {
  const prompt = {
    header: "Scope",
    question: "What should we include?",
    multiSelect: true,
    allowOther: true,
  };
  for (const provider of ["omp", "pi"]) {
    const request = {
      id: "native-multiselect",
      provider,
      kind: "question",
      name: provider === "omp" ? "OMP ask" : "Pi ask_user_question",
      metadata: provider === "omp" ? { ompAsk: true } : undefined,
      input: {
        questions: [{ ...prompt, options: [{ label: "Fast, simple" }] }],
      },
    };
    assert.equal(projectRoomQuestion(request), null);
    const choices = {
      ...request,
      input: {
        questions: [
          { ...prompt, options: [{ label: "Fast,simple" }, { label: "QA" }] },
        ],
      },
    };
    assert.equal(
      projectRoomQuestion(choices)?.prompts[0].allowOther,
      provider === "omp",
    );
    assert.deepEqual(
      buildRoomQuestionUpdatedInput(choices, {
        answers: [{ questionIndex: 0, optionLabels: ["Fast,simple", "QA"] }],
      })?.answers,
      { Scope: "Fast,simple, QA" },
    );
    for (const other of ["QA", "QA, E2E"]) {
      assert.equal(
        buildRoomQuestionUpdatedInput(choices, {
          answers: [{ questionIndex: 0, optionLabels: ["Fast,simple"], other }],
        }),
        null,
      );
    }
    assert.deepEqual(
      buildRoomQuestionUpdatedInput(choices, {
        answers: [
          { questionIndex: 0, optionLabels: ["Fast,simple"], other: "E2E" },
        ],
      })?.answers,
      provider === "omp" ? { Scope: "Fast,simple, E2E" } : undefined,
    );
    const single = {
      ...request,
      input: {
        questions: [
          {
            ...prompt,
            multiSelect: false,
            options: [{ label: "Fast, simple" }],
          },
        ],
      },
    };
    assert.equal(
      projectRoomQuestion(single)?.prompts[0].options[0].label,
      "Fast, simple",
    );
  }
});

test("sends exact OpenCode v2 choice values without ambiguous label parsing", () => {
  const request = {
    id: "open-code-form",
    provider: "opencode",
    kind: "question",
    name: "question",
    input: {
      questions: [
        {
          header: "Targets",
          question: "What should we update?",
          options: [
            { label: "Build, compile, and test", value: "combined" },
            { label: "Build", value: "build" },
            { label: "Compile, and test", value: "test" },
          ],
          multiSelect: true,
          allowOther: true,
        },
      ],
    },
  };
  const projected = projectRoomQuestion(request);
  assert.equal(projected?.prompts[0].multiSelect, true);
  assert.equal(projected?.prompts[0].allowOther, false);
  assert.doesNotMatch(JSON.stringify(projected), /combined/);
  assert.deepEqual(
    buildRoomQuestionUpdatedInput(request, {
      answers: [
        {
          questionIndex: 0,
          optionLabels: ["Build", "Compile, and test"],
        },
      ],
    })?.answers,
    { Targets: ["build", "test"] },
  );
  assert.equal(
    buildRoomQuestionUpdatedInput(request, {
      answers: [
        { questionIndex: 0, optionLabels: [], other: "Unlisted option" },
      ],
    }),
    null,
  );

  const prompt = request.input.questions[0];
  for (const questions of [
    [{ header: "Option", question: "Unsupported input" }],
    [prompt, { ...prompt, header: "Different title with unseen key" }],
    [{ ...prompt, options: [{ label: "Build" }] }],
    [
      {
        ...prompt,
        options: [
          { label: "One", value: "same" },
          { label: "Two", value: "same" },
        ],
      },
    ],
  ]) {
    const ambiguous = { ...request, input: { questions } };
    assert.equal(projectRoomQuestion(ambiguous), null);
  }
});

test("rejects OpenCode v1 comma-bearing answers even on single-choice prompts", () => {
  const prompt = {
    header: "Targets",
    question: "What should we update?",
    options: [{ label: "Documentation" }],
    multiSelect: false,
    allowOther: true,
  };
  const request = {
    id: "open-code-v1-question",
    provider: "opencode",
    kind: "question",
    name: "question",
    metadata: { source: "opencode_question" },
    input: { questions: [prompt] },
  };
  assert.equal(projectRoomQuestion(request)?.prompts[0].allowOther, true);
  assert.deepEqual(
    buildRoomQuestionUpdatedInput(request, {
      answers: [{ questionIndex: 0, optionLabels: ["Documentation"] }],
    })?.answers,
    { Targets: "Documentation" },
  );
  assert.equal(
    buildRoomQuestionUpdatedInput(request, {
      answers: [
        { questionIndex: 0, optionLabels: [], other: "Build, compile" },
      ],
    }),
    null,
  );
  const commaLabel = {
    ...request,
    input: {
      questions: [{ ...prompt, options: [{ label: "Build, compile" }] }],
    },
  };
  assert.equal(projectRoomQuestion(commaLabel), null);
});

test("keeps OMP HTML forms and their potentially sensitive prefilled values on the host", () => {
  const request = {
    id: "form",
    provider: "omp",
    name: "OMP ask",
    kind: "question",
    metadata: { extensionUiMethod: "form" },
    title: "Prefilled token",
    input: {
      questions: [
        {
          header: "Token",
          question: "What is the token?",
          options: [{ label: "prefilled-secret" }],
          allowOther: true,
        },
      ],
    },
  };
  const projected = projectRoomQuestion(request);
  assert.equal(projected, null);
  assert.doesNotMatch(JSON.stringify(projected), /prefilled-secret|token/i);
  assert.equal(
    buildRoomQuestionUpdatedInput(request, {
      answers: [{ questionIndex: 0, optionLabels: ["prefilled-secret"] }],
    }),
    null,
  );
});

test("supports optional multiline input without treating a secret or malformed form as actionable", () => {
  const request = {
    id: "editor",
    provider: "pi",
    name: "Pi editor",
    kind: "question",
    metadata: { extensionUiMethod: "editor" },
    input: {
      questions: [
        {
          header: "Notes",
          question: "Any optional notes?",
          options: [],
          allowEmpty: true,
          dismissLabel: "Skip",
          placeholder: "Leave a note",
        },
      ],
    },
  };
  const projected = projectRoomQuestion(request);
  assert.deepEqual(projected?.prompts[0], {
    header: "Notes",
    question: "Any optional notes?",
    options: [],
    allowOther: true,
    allowEmpty: true,
    dismissLabel: "Skip",
    placeholder: "Leave a note",
    multiline: true,
    multiSelect: false,
  });
  assert.deepEqual(
    buildRoomQuestionUpdatedInput(request, {
      answers: [{ questionIndex: 0, optionLabels: [] }],
    })?.answers,
    { Notes: "" },
  );

  for (const questions of [
    [{ ...request.input.questions[0], isSecret: true }],
    [...request.input.questions, { header: "Invalid" }],
    [...request.input.questions, ...request.input.questions],
  ]) {
    const hostOnly = {
      ...request,
      title: "Private title",
      description: "Private description",
      input: { questions },
      actions: question.actions,
    };
    assert.equal(projectRoomQuestion(hostOnly), null);
    assert.doesNotMatch(
      JSON.stringify(projectRoomQuestion(hostOnly)),
      /Private/,
    );
    assert.equal(canAnswerRoomQuestion(hostOnly, "paseo"), false);
    assert.equal(
      buildRoomQuestionUpdatedInput(hostOnly, {
        answers: [{ questionIndex: 0, optionLabels: [], other: "private" }],
      }),
      null,
    );
  }
});

test("rooms cannot see or act on Claude plan approval prompts", () => {
  const request = {
    id: "plan-1",
    kind: "plan",
    name: "ExitPlanMode",
    input: { plan: "# Ship it", planFilePath: "/private/plan.md" },
    metadata: { secret: true },
    actions: [
      { id: "reject", label: "Reject", behavior: "deny" },
      { id: "implement", label: "Implement", behavior: "allow" },
      { id: "other", label: "Do something else", behavior: "allow" },
    ],
  };
  assert.equal(projectRoomQuestion(request), null);
});

test("rooms cannot see or act on Codex plan approval prompts", () => {
  const request = {
    id: "codex-plan",
    provider: "codex",
    kind: "plan",
    name: "CodexPlanApproval",
    input: { plan: "# Proposed plan" },
    actions: [
      { id: "dismiss", label: "Dismiss", behavior: "deny" },
      { id: "implement", label: "Implement", behavior: "allow" },
      {
        id: "implement_resume",
        label: "Resume unrestricted",
        behavior: "allow",
      },
    ],
  };
  assert.equal(projectRoomQuestion(request), null);
});

test("new permission kinds and malformed requests stay private by default", () => {
  for (const kind of ["command", "file_change", "unknown", "other", null]) {
    assert.equal(projectRoomQuestion({ ...question, kind }), null);
  }
  assert.equal(projectRoomQuestion(null), null);
});

test("privileged or malformed shapes cannot be disguised as an ordinary question", () => {
  for (const patch of [
    { name: "ExitPlanMode" },
    { name: "CodexPlanApproval" },
    { name: "Bash" },
    { mcp: { server: "service", tool: "action" } },
    { suggestions: [{ type: "addRules" }] },
    { input: { plan: "do it" } },
    { input: { command: "run" } },
    { input: { isSecret: true } },
    { metadata: { isSecret: true } },
    {
      actions: [
        { id: "yes", label: "Yes", behavior: "allow", intent: "implement" },
      ],
    },
    {
      actions: [{ id: "implement_resume", label: "Resume", behavior: "allow" }],
    },
    { actions: [question.actions[0], null] },
    { actions: [question.actions[0], question.actions[0]] },
    { actions: [{ ...question.actions[0], behavior: "other" }] },
  ]) {
    const request = { ...question, ...patch };
    assert.equal(projectRoomQuestion(request), null);
    assert.equal(roomQuestionActionBehavior(request, "paseo"), null);
    assert.equal(roomQuestionActionBehavior(request, "implement_resume"), null);
  }
  const prompt = askUserQuestion.input.questions[0];
  const response = {
    answers: [{ questionIndex: 0, optionLabels: ["Mobile"] }],
  };
  const form = { ...askUserQuestion, input: { questions: [prompt] } };
  for (const request of [
    { ...form, kind: "plan" },
    { ...form, name: "Bash" },
    { ...form, input: { questions: [{ ...prompt, isSecret: "true" }] } },
    {
      ...form,
      input: {
        questions: [
          { ...prompt, options: [{ label: "Mobile", isSecret: true }] },
        ],
      },
    },
    { ...form, input: { questions: [{ ...prompt, multiSelect: "false" }] } },
  ]) {
    assert.equal(projectRoomQuestion(request), null);
    assert.equal(buildRoomQuestionUpdatedInput(request, response), null);
  }
  assert.equal(
    buildRoomQuestionUpdatedInput(form, { ...response, actionId: "yes" }),
    null,
  );
  assert.equal(
    buildRoomQuestionUpdatedInput(form, {
      answers: [{ ...response.answers[0], optionLabels: ["Mobile", "Mobile"] }],
    }),
    null,
  );
});
