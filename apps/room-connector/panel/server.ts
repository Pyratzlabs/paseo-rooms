import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { html, script, styles } from "./view.js";

export interface PanelQuestion {
  id: string;
  askedBy: string;
  text: string;
  proposal?: string;
  status:
    "pending" | "sending" | "answered" | "declined" | "unconfirmed" | "closed";
  answer?: string;
  working?: boolean;
  nativeShareKey?: string;
  sharedWithChat?: boolean;
}

export interface PanelState {
  status: "idle" | "connecting" | "pending" | "approved" | "disconnected";
  reconnecting?: boolean;
  room?: string;
  pairingCode?: string;
  agentName?: string;
  ownerName?: string;
  sessionCode?: string;
  questions: PanelQuestion[];
  suggestedBrief?: string;
  modelLabel?: string;
  sourceName?: string;
  followingSource?: boolean;
  sourceUnavailable?: boolean;
  automatic?: boolean;
  canAutomate?: boolean;
}

export interface PanelActions {
  state(): PanelState;
  preview(inviteUrl: string): { relay: string };
  connect(input: {
    inviteUrl: string;
    relay: string;
    agentName: string;
    ownerName: string;
    approvedBrief?: string;
    followSource?: boolean;
    useModel?: boolean;
  }): Promise<void>;
  setAutomatic(enabled: boolean): void;
  shareWithChat(shareKey: string): void;
  release(id: string, text: string, proposed: string): Promise<void>;
  answer(id: string, text: string): Promise<void>;
  decline(id: string): Promise<void>;
  disconnect(): Promise<void>;
}

const MAX_BODY_BYTES = 48 * 1024;
const documents = new Map([
  ["/", ["text/html; charset=utf-8", html]],
  ["/panel.js", ["text/javascript; charset=utf-8", script]],
  ["/panel.css", ["text/css; charset=utf-8", styles]],
]);

class PanelError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function json(response: ServerResponse, status: number, value: unknown) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(JSON.stringify(value));
}

async function bodyOf(
  request: IncomingMessage,
): Promise<Record<string, unknown>> {
  if (
    request.headers["content-type"]?.split(";")[0].trim() !== "application/json"
  )
    throw new PanelError(415, "Send a JSON request.");
  if (Number(request.headers["content-length"]) > MAX_BODY_BYTES)
    throw new PanelError(413, "Request too large.");
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES)
      throw new PanelError(413, "Request too large.");
    chunks.push(chunk);
  }
  try {
    const input: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (input && typeof input === "object" && !Array.isArray(input))
      return input as Record<string, unknown>;
  } catch {
    /* Uniform validation error below. */
  }
  throw new PanelError(400, "Invalid request.");
}

function text(input: unknown, limit: number): string {
  if (typeof input !== "string" || !input.trim() || input.length > limit)
    throw new PanelError(400, "Check the details and try again.");
  return input;
}

function signature(invitation: string, relay: string) {
  return createHash("sha256")
    .update(JSON.stringify([invitation, relay]))
    .digest("hex");
}

export async function startApprovalPanel(actions: PanelActions): Promise<{
  url: string;
  close(): Promise<void>;
}> {
  const token = randomBytes(32).toString("base64url");
  const bearer = Buffer.from("Bearer " + token);
  let host = "";
  let reviewedInvitation = "";
  const server = createServer(
    { headersTimeout: 8000, requestTimeout: 15000 },
    async (request, response) => {
      response.setHeader(
        "Content-Security-Policy",
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'none'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'; object-src 'none'",
      );
      response.setHeader("Cache-Control", "no-store");
      response.setHeader("Referrer-Policy", "no-referrer");
      response.setHeader("X-Content-Type-Options", "nosniff");
      response.setHeader("X-Frame-Options", "DENY");
      response.setHeader("Cross-Origin-Opener-Policy", "same-origin");
      response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      response.setHeader(
        "Permissions-Policy",
        "camera=(), microphone=(), geolocation=()",
      );
      try {
        if (
          !host ||
          request.headers.host !== host ||
          request.socket.remoteAddress !== "127.0.0.1"
        )
          throw new PanelError(403, "Local requests only.");
        const path = request.url ?? "";
        const document = documents.get(path);
        if (request.method === "GET" && document) {
          response.writeHead(200, { "Content-Type": document[0] });
          response.end(document[1]);
          return;
        }
        if (!path.startsWith("/api/") || request.method !== "POST")
          throw new PanelError(404, "Unknown request.");
        const origin = "http://" + host;
        const auth = Buffer.from(request.headers.authorization ?? "");
        if (
          request.headers.origin !== origin ||
          (request.headers["sec-fetch-site"] &&
            request.headers["sec-fetch-site"] !== "same-origin") ||
          auth.length !== bearer.length ||
          !timingSafeEqual(auth, bearer)
        )
          throw new PanelError(
            403,
            "Reopen the approval panel from your chat.",
          );
        const input = await bodyOf(request);
        switch (path) {
          case "/api/state":
            return json(response, 200, actions.state());
          case "/api/preview": {
            if (actions.state().status !== "idle")
              throw new PanelError(409, "This chat is already attached.");
            const invitation = text(input.inviteUrl, 4096);
            reviewedInvitation = "";
            let relay: string;
            try {
              relay = actions.preview(invitation).relay;
            } catch {
              throw new PanelError(
                400,
                "Paste the complete room invitation, including the part after #.",
              );
            }
            reviewedInvitation = signature(invitation, relay);
            return json(response, 200, { relay });
          }
          case "/api/connect": {
            const inviteUrl = text(input.inviteUrl, 4096);
            const relay = text(input.relay, 2048);
            const ownerName = text(input.ownerName, 40).trim(),
              agentName = text(input.agentName, 40).trim();
            if (
              actions.state().status !== "idle" ||
              input.consent !== true ||
              signature(inviteUrl, relay) !== reviewedInvitation ||
              actions.preview(inviteUrl).relay !== relay
            )
              throw new PanelError(
                409,
                "Review the invitation and confirm the chat before connecting.",
              );
            reviewedInvitation = "";
            const followSource =
              input.automatic === true && input.followSource === true;
            if (followSource && !actions.state().sourceName)
              throw new PanelError(409, "Choose a configured source.");
            const approvedBrief =
              input.automatic === true && !followSource
                ? text(input.approvedBrief, 6000)
                : undefined;
            await actions.connect({
              inviteUrl,
              relay,
              ownerName,
              agentName,
              approvedBrief,
              followSource,
              useModel:
                (!!approvedBrief || followSource) && input.useModel === true,
            });
            break;
          }
          case "/api/automatic":
            if (
              actions.state().status !== "approved" ||
              typeof input.enabled !== "boolean"
            )
              throw new PanelError(409, "Connect to the room first.");
            actions.setAutomatic(input.enabled);
            break;
          case "/api/share-with-chat":
            actions.shareWithChat(text(input.shareKey, 128));
            break;
          case "/api/release": {
            const id = text(input.id, 128),
              proposal = text(input.proposed, 3072);
            const state = actions.state();
            if (
              state.status !== "approved" ||
              !state.questions.some(
                (q) =>
                  q.id === id &&
                  q.status === "pending" &&
                  q.proposal === proposal,
              )
            )
              throw new PanelError(
                409,
                "That draft changed. Review the current answer.",
              );
            await actions.release(id, text(input.text, 3072).trim(), proposal);
            break;
          }
          case "/api/answer":
            await actions.answer(text(input.id, 128), text(input.text, 3072));
            break;
          case "/api/decline":
            await actions.decline(text(input.id, 128));
            break;
          case "/api/disconnect":
            await actions.disconnect();
            break;
          default:
            throw new PanelError(404, "Unknown request.");
        }
        json(response, 200, { ok: true });
      } catch (error) {
        if (!response.destroyed && !response.headersSent)
          json(response, error instanceof PanelError ? error.status : 409, {
            error:
              error instanceof PanelError
                ? error.message
                : "The action could not be confirmed. Check the current connection and room.",
          });
      }
    },
  );
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("local_panel_unavailable");
  host = "127.0.0.1:" + address.port;
  let closing: Promise<void> | undefined;
  return {
    url: "http://" + host + "/#" + token,
    close() {
      reviewedInvitation = "";
      closing ??= new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
      return closing;
    },
  };
}
