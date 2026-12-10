export interface RoomQuestion {
  id: string;
  kind: "question" | "plan";
  title: string | null;
  description: string | null;
  actions: Array<{ id: string; label: string }>;
  prompts: RoomQuestionPrompt[];
  plan: string | null;
}

export interface RoomQuestionPrompt {
  question: string;
  header: string;
  options: Array<{ label: string; description: string | null }>;
  multiSelect: boolean;
  allowOther: boolean;
  allowEmpty?: boolean;
  placeholder?: string;
  dismissLabel?: string;
  multiline?: boolean;
}

export interface RoomQuestionResponse {
  answers: Array<{
    questionIndex: number;
    optionLabels: string[];
    other?: string;
  }>;
}

interface PermissionAction {
  id?: unknown;
  label?: unknown;
  behavior?: unknown;
}
interface QuestionPrompt {
  question?: unknown;
  header?: unknown;
  options?: unknown;
  multiSelect?: unknown;
  isOther?: unknown;
  allowOther?: unknown;
  allowEmpty?: unknown;
  placeholder?: unknown;
  dismissLabel?: unknown;
  isSecret?: unknown;
}
interface PermissionRequest {
  id?: unknown;
  kind?: unknown;
  name?: unknown;
  provider?: unknown;
  title?: unknown;
  description?: unknown;
  input?: unknown;
  actions?: unknown;
  metadata?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function projectActions(
  actions: unknown,
): Array<{ id: string; label: string }> {
  if (!Array.isArray(actions)) return [];
  return actions.flatMap((action: PermissionAction) =>
    isRecord(action) &&
    typeof action.id === "string" &&
    action.id &&
    typeof action.label === "string" &&
    action.label &&
    (action.behavior === "allow" || action.behavior === "deny") &&
    actions.filter((candidate: PermissionAction) => candidate?.id === action.id)
      .length === 1
      ? [{ id: action.id, label: action.label }]
      : [],
  );
}

function projectExitPlanActions(
  actions: unknown,
  dismissId: "reject" | "dismiss",
): Array<{ id: string; label: string }> {
  if (!Array.isArray(actions)) return [];
  const required = [
    { id: dismissId, behavior: "deny" },
    { id: "implement", behavior: "allow" },
  ];
  return required.flatMap((expected) => {
    const matches = actions.filter(
      (candidate: PermissionAction) => candidate?.id === expected.id,
    );
    if (matches.length !== 1) return [];
    const action = matches[0];
    if (action.behavior !== expected.behavior) return [];
    return typeof action?.label === "string" && action.label
      ? [{ id: expected.id, label: action.label }]
      : [];
  });
}

function isOmpForm(request: PermissionRequest): boolean {
  return (
    request.provider === "omp" &&
    isRecord(request.metadata) &&
    request.metadata.extensionUiMethod === "form"
  );
}

function isClaudeQuestion(request: PermissionRequest): boolean {
  return (
    request.name === "AskUserQuestion" &&
    (request.provider === "claude" || request.provider == null)
  );
}

function isPiMultiSelect(
  request: PermissionRequest,
  multiSelect: boolean,
): boolean {
  return (
    multiSelect &&
    request.provider === "pi" &&
    request.name === "Pi ask_user_question"
  );
}

function answerDelimiter(
  request: PermissionRequest,
  multiSelect: boolean,
): string | null {
  const openCodeV1 =
    request.provider === "opencode" &&
    isRecord(request.metadata) &&
    request.metadata.source === "opencode_question";
  if (openCodeV1 || (multiSelect && request.name === "request_user_input"))
    return ",";
  const ompAsk =
    request.provider === "omp" &&
    isRecord(request.metadata) &&
    request.metadata.ompAsk === true;
  return isPiMultiSelect(request, multiSelect) || (multiSelect && ompAsk)
    ? ", "
    : null;
}

function projectPrompts(request: PermissionRequest): {
  prompts: RoomQuestionPrompt[];
  openCodeValues: Map<string, string> | null;
} | null {
  const input = request.input;
  // OMP's normalized HTML form frontloads defaults as options and loses field types.
  if (isOmpForm(request) || !isRecord(input) || !Array.isArray(input.questions))
    return null;
  const openCodeV2 =
    request.provider === "opencode" && !answerDelimiter(request, false);
  // OpenCode 0.20 v2 exposes field titles, but not the keys it checks first.
  // A single field can safely use the title fallback without colliding with other keys.
  if (openCodeV2 && input.questions.length !== 1) return null;
  const openCodeValues = openCodeV2 ? new Map<string, string>() : null;
  const codexAsync = request.name === "request_user_input_async";
  const acpElicitation =
    typeof request.id === "string" && request.id.startsWith("elicitation:");
  const prompts: RoomQuestionPrompt[] = [];
  const keys = new Set<string>();
  for (const value of input.questions) {
    const prompt = value as QuestionPrompt;
    if (
      !isRecord(prompt) ||
      typeof prompt.question !== "string" ||
      !prompt.question ||
      typeof prompt.header !== "string" ||
      !prompt.header ||
      (prompt.options !== undefined && !Array.isArray(prompt.options))
    )
      return null;
    // Codex can include entered answers in its timeline. A room shares the
    // timeline with all guests even when the channel itself is encrypted.
    if (prompt.isSecret === true) return null;
    const rawOptions = (prompt.options ?? []) as unknown[];
    const options = rawOptions.flatMap((option) =>
      isRecord(option) && typeof option.label === "string" && option.label
        ? [
            {
              label: option.label,
              description:
                typeof option.description === "string"
                  ? option.description
                  : null,
            },
          ]
        : [],
    );
    // Never drop a broken prompt/option and then answer the remaining subset.
    if (
      options.length !== rawOptions.length ||
      new Set(options.map(({ label }) => label)).size !== options.length
    )
      return null;
    const multiSelect = prompt.multiSelect === true;
    // An ACP text field's sole Default option holds its raw prefilled value.
    if (
      acpElicitation &&
      !multiSelect &&
      prompt.allowOther === true &&
      options.length === 1 &&
      options[0].description === "Default"
    )
      return null;
    // Reject labels that can be confused with several choices by the adapter.
    const delimiter = answerDelimiter(request, multiSelect);
    if (delimiter && options.some(({ label }) => label.includes(delimiter)))
      return null;
    // Codex async replies can reappear as ordinary chat messages. The async
    // schema has no secret marker, so the room only accepts listed choices.
    if (codexAsync && (!options.length || multiSelect)) return null;
    if (openCodeValues) {
      // The exact values bypass OpenCode's ambiguous comma-based label parser.
      if (!options.length) return null;
      const seen = new Set<string>();
      for (const option of rawOptions) {
        if (
          !isRecord(option) ||
          typeof option.label !== "string" ||
          typeof option.value !== "string" ||
          !option.value ||
          seen.has(option.value)
        )
          return null;
        seen.add(option.value);
        openCodeValues.set(option.label, option.value);
      }
    }
    const key = answerKey(request, {
      question: prompt.question,
      header: prompt.header,
    });
    if (key in Object.prototype || key === "prototype" || keys.has(key))
      return null;
    keys.add(key);
    prompts.push({
      question: prompt.question,
      header: prompt.header,
      options,
      multiSelect,
      allowOther:
        !codexAsync &&
        !openCodeV2 &&
        !isPiMultiSelect(request, multiSelect) &&
        (isClaudeQuestion(request) ||
          prompt.allowOther === true ||
          prompt.isOther === true ||
          !options.length),
      ...(!codexAsync && !openCodeV2 && prompt.allowEmpty === true
        ? { allowEmpty: true }
        : {}),
      ...(typeof prompt.placeholder === "string"
        ? { placeholder: prompt.placeholder }
        : {}),
      ...(typeof prompt.dismissLabel === "string"
        ? { dismissLabel: prompt.dismissLabel }
        : {}),
      ...(isRecord(request.metadata) &&
      request.metadata.extensionUiMethod === "editor"
        ? { multiline: true }
        : {}),
    });
  }
  return { prompts, openCodeValues };
}

function answerKey(
  request: PermissionRequest,
  prompt: Pick<RoomQuestionPrompt, "question" | "header">,
): string {
  // Claude's tool takes full question text. Other adapters map by header.
  return isClaudeQuestion(request) ? prompt.question : prompt.header;
}

/** Project exactly the safe, collaborator-answerable part of a Paseo request. */
export function projectRoomQuestion(
  request: PermissionRequest,
): RoomQuestion | null {
  if (typeof request.id !== "string" || !request.id) return null;
  if (
    request.kind === "plan" &&
    (request.name === "ExitPlanMode" || request.name === "CodexPlanApproval")
  ) {
    const plan =
      request.input && typeof request.input === "object"
        ? (request.input as { plan?: unknown }).plan
        : null;
    const actions = projectExitPlanActions(
      request.actions,
      request.name === "CodexPlanApproval" ? "dismiss" : "reject",
    );
    if (typeof plan !== "string" || !plan.trim() || actions.length !== 2)
      return null;
    return {
      id: request.id,
      kind: "plan",
      title: "Plan",
      description: null,
      actions,
      prompts: [],
      plan,
    };
  }
  if (request.kind !== "question") return null;
  const structured =
    isRecord(request.input) && Object.hasOwn(request.input, "questions");
  const actions =
    structured || isOmpForm(request) ? [] : projectActions(request.actions);
  const prompts = projectPrompts(request)?.prompts ?? [];
  const hostOnly = !prompts.length && !actions.length;
  return {
    id: request.id,
    kind: "question",
    title:
      !hostOnly && typeof request.title === "string" ? request.title : null,
    description: hostOnly
      ? "This question needs to be answered in Paseo."
      : typeof request.description === "string"
        ? request.description
        : null,
    actions,
    prompts,
    plan: null,
  };
}

export function canAnswerRoomQuestion(
  request: PermissionRequest,
  actionId: unknown,
): boolean {
  return Boolean(
    projectRoomQuestion(request)?.actions.some(
      (action) => action.id === actionId,
    ),
  );
}

export function roomQuestionActionBehavior(
  request: PermissionRequest,
  actionId: unknown,
): "allow" | "deny" | null {
  if (
    !canAnswerRoomQuestion(request, actionId) ||
    !Array.isArray(request.actions)
  )
    return null;
  const action = request.actions.find(
    (candidate: PermissionAction) => candidate?.id === actionId,
  );
  return action?.behavior === "deny"
    ? "deny"
    : action?.behavior === "allow"
      ? "allow"
      : null;
}

/**
 * Rebuild the provider's question answer shape from a compact
 * collaborator submission. The original tool input stays server-side.
 */
export function buildRoomQuestionUpdatedInput(
  request: PermissionRequest,
  response: unknown,
): Record<string, unknown> | null {
  if (request.kind !== "question") return null;
  const projected = projectPrompts(request);
  if (!projected?.prompts.length || !response || typeof response !== "object")
    return null;
  const { prompts, openCodeValues } = projected;
  const answers = (response as Partial<RoomQuestionResponse>).answers;
  if (!Array.isArray(answers) || answers.length !== prompts.length) return null;

  const answerMap: Record<string, string | string[]> = {};
  for (let index = 0; index < prompts.length; index++) {
    const prompt = prompts[index];
    const answer = answers.find(
      (candidate) => candidate?.questionIndex === index,
    );
    if (
      !answer ||
      !Number.isSafeInteger(answer.questionIndex) ||
      !Array.isArray(answer.optionLabels) ||
      !answer.optionLabels.every((label) => typeof label === "string") ||
      (answer.other !== undefined && typeof answer.other !== "string")
    )
      return null;
    const optionLabels = [...new Set(answer.optionLabels)];
    const known = new Set(prompt.options.map((option) => option.label));
    if (!optionLabels.every((label) => known.has(label))) return null;
    const other = typeof answer.other === "string" ? answer.other.trim() : "";
    const delimiter = answerDelimiter(request, prompt.multiSelect);
    if (
      (!prompt.multiSelect && optionLabels.length > 1) ||
      (!prompt.multiSelect && optionLabels.length > 0 && other) ||
      (delimiter && (other.includes(delimiter) || known.has(other))) ||
      (other && !prompt.allowOther) ||
      (!optionLabels.length && !other && !prompt.allowEmpty)
    )
      return null;
    const key = answerKey(request, prompt);
    if (openCodeValues) {
      const values = optionLabels.flatMap(
        (label) => openCodeValues.get(label) ?? [],
      );
      answerMap[key] = prompt.multiSelect ? values : values[0];
    } else {
      answerMap[key] = [...optionLabels, ...(other ? [other] : [])].join(", ");
    }
  }

  if (
    !request.input ||
    typeof request.input !== "object" ||
    Array.isArray(request.input)
  )
    return null;
  return { ...(request.input as Record<string, unknown>), answers: answerMap };
}
