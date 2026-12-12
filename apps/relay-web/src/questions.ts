export interface RoomQuestion {
  id: string;
  kind: "question";
  title: string | null;
  description: string | null;
  actions: Array<{ id: string; label: string }>;
  prompts: RoomQuestionPrompt[];
  plan: null;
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

interface PermissionRequest {
  id: string;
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

// Only adapters whose payload represents a question can use this channel.
// A mislabeled plan, MCP request or tool must not become an approval.
const questionNames = new Set([
  "AskUserQuestion",
  "request_user_input",
  "request_user_input_async",
  "question",
  "ask",
  "ask_user",
  "ask_user_question",
  "MockQuestions",
  "Pi ask_user_question",
  "Pi ask_user",
  "Pi select",
  "Pi input",
  "Pi editor",
  "OMP ask",
  "OMP select",
  "OMP input",
  "OMP editor",
]);
const approvalActions = new Set([
  "implement",
  "implement_resume",
  "dismiss",
  "reject",
  "approve",
  "always",
  "once",
  "allow",
  "deny",
  "allow_once",
  "allow_always",
]);

function markedSecret(value: Record<string, unknown>) {
  return (
    (value.isSecret !== undefined && value.isSecret !== false) ||
    value.secret === true
  );
}

function isQuestion(value: unknown): value is PermissionRequest {
  if (
    !isRecord(value) ||
    value.kind !== "question" ||
    typeof value.id !== "string" ||
    !value.id.trim() ||
    (value.name !== undefined &&
      (typeof value.name !== "string" || !questionNames.has(value.name))) ||
    value.mcp !== undefined ||
    (value.detail !== undefined &&
      (!isRecord(value.detail) ||
        (value.detail.type !== undefined &&
          value.detail.type !== "plain_text"))) ||
    (value.suggestions !== undefined &&
      (!Array.isArray(value.suggestions) || value.suggestions.length)) ||
    (value.actions !== undefined && !Array.isArray(value.actions))
  )
    return false;
  for (const fields of [value, value.input, value.metadata]) {
    if (fields === undefined) continue;
    if (
      !isRecord(fields) ||
      markedSecret(fields) ||
      fields.extensionUiMethod === "confirm" ||
      fields.extensionUiMethod === "form" ||
      [
        "plan",
        "planText",
        "planFilePath",
        "command",
        "mode",
        "tool",
        "permissions",
        "updatedPermissions",
      ].some((key) => Object.hasOwn(fields, key))
    )
      return false;
  }
  return (
    !Array.isArray(value.actions) ||
    value.actions.every(
      (action) =>
        isRecord(action) &&
        !markedSecret(action) &&
        action.intent === undefined &&
        typeof action.id === "string" &&
        !approvalActions.has(action.id.trim().toLowerCase()),
    )
  );
}

function projectActions(actions: unknown): RoomQuestion["actions"] {
  if (!Array.isArray(actions)) return [];
  const choices: RoomQuestion["actions"] = [];
  const ids = new Set<string>();
  for (const action of actions) {
    if (
      !isRecord(action) ||
      typeof action.id !== "string" ||
      !action.id.trim() ||
      ids.has(action.id) ||
      typeof action.label !== "string" ||
      !action.label.trim() ||
      (action.behavior !== "allow" && action.behavior !== "deny")
    )
      return [];
    ids.add(action.id);
    choices.push({ id: action.id, label: action.label });
  }
  return choices;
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
  if (!isRecord(input) || !Array.isArray(input.questions)) return null;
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
  for (const prompt of input.questions) {
    if (
      !isRecord(prompt) ||
      typeof prompt.question !== "string" ||
      !prompt.question.trim() ||
      typeof prompt.header !== "string" ||
      !prompt.header.trim() ||
      (prompt.options !== undefined && !Array.isArray(prompt.options))
    )
      return null;
    // Codex can include entered answers in its timeline. A room shares the
    // timeline with all guests even when the channel itself is encrypted.
    if (
      markedSecret(prompt) ||
      ["multiSelect", "isOther", "allowOther", "allowEmpty"].some(
        (key) => prompt[key] !== undefined && typeof prompt[key] !== "boolean",
      )
    )
      return null;
    const rawOptions = (prompt.options ?? []) as unknown[];
    const options = rawOptions.flatMap((option) =>
      isRecord(option) &&
      !markedSecret(option) &&
      typeof option.label === "string" &&
      option.label.trim()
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
export function projectRoomQuestion(request: unknown): RoomQuestion | null {
  if (!isQuestion(request)) return null;
  const structured =
    isRecord(request.input) && Object.hasOwn(request.input, "questions");
  const actions = structured ? [] : projectActions(request.actions);
  const prompts = structured ? (projectPrompts(request)?.prompts ?? []) : [];
  if (!prompts.length && !actions.length) return null;
  return {
    id: request.id,
    kind: "question",
    title: typeof request.title === "string" ? request.title : null,
    description:
      typeof request.description === "string" ? request.description : null,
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
    (candidate) => candidate?.id === actionId,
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
  if (
    !isQuestion(request) ||
    !isRecord(response) ||
    Object.keys(response).some((key) => key !== "answers")
  )
    return null;
  const projected = projectPrompts(request);
  if (!projected?.prompts.length) return null;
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
      !isRecord(answer) ||
      Object.keys(answer).some(
        (key) => !["questionIndex", "optionLabels", "other"].includes(key),
      ) ||
      !Number.isSafeInteger(answer.questionIndex) ||
      !Array.isArray(answer.optionLabels) ||
      !answer.optionLabels.every((label) => typeof label === "string") ||
      (answer.other !== undefined && typeof answer.other !== "string")
    )
      return null;
    const optionLabels = [...new Set(answer.optionLabels)];
    if (optionLabels.length !== answer.optionLabels.length) return null;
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

  if (!isRecord(request.input)) return null;
  return { ...request.input, answers: answerMap };
}
