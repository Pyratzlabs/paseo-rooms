import type { PluginServerContext } from "@getpaseo/plugin/server";
import {
  configuredRelayOrigin,
  ensureManagedRoomServer,
} from "./runtime.server";
import {
  connectAgentRpc,
  consultationModelRpc,
  consultationExcerptsRpc,
  consultationsRpc,
  hostedAgentsRpc,
  openHostRoomRpc,
  manageConsultationRpc,
  manageHostedAgentRpc,
} from "./consultation.shared";

async function local(path: string, method = "GET", body?: unknown) {
  const { baseUrl, adminToken } = await ensureManagedRoomServer();
  const response = await fetch(baseUrl + path, {
    method,
    redirect: "error",
    headers: {
      authorization: `Bearer ${adminToken}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    // The local service can handle an untrusted relay: never surface raw bodies or invitation fragments.
    const failures: Record<number, string> = {
      400: "Check the invitation, selected session and message.",
      403: "The room no longer permits this action.",
      404: "The room, session or question is no longer available.",
      409: "The request changed. Refresh its status and try again.",
      429: "The room is at its question or connection limit.",
    };
    throw new Error(
      failures[response.status] ||
        `Paseo Rooms could not complete the request (${response.status}).`,
    );
  }
  return response;
}
const part = encodeURIComponent;
export function registerConsultations(plugin: PluginServerContext) {
  plugin.handle(consultationsRpc, async () =>
    consultationsRpc.output.parse({
      ...(await (await local("/api/consultations")).json()),
      defaultRelay: configuredRelayOrigin(),
    }),
  );
  plugin.handle(consultationModelRpc, async ({ sourceAgentId }) =>
    consultationModelRpc.output.parse(
      await (
        await local(`/api/consultation-sources/${part(sourceAgentId)}/model`)
      ).json(),
    ),
  );
  plugin.handle(consultationExcerptsRpc, async ({ sourceAgentId }) =>
    consultationExcerptsRpc.output.parse(
      await (
        await local(`/api/consultation-sources/${part(sourceAgentId)}/excerpts`)
      ).json(),
    ),
  );
  plugin.handle(connectAgentRpc, async (input) =>
    connectAgentRpc.output.parse(
      await (await local("/api/consultations", "POST", input)).json(),
    ),
  );
  plugin.handle(manageConsultationRpc, async ({ action, id, ...payload }) => {
    const path = `/api/consultations/${part(id)}`;
    if (action === "dismiss") await local(path, "DELETE");
    else await local(path + "/" + action, "POST", payload);
    return { ok: true as const };
  });
  plugin.handle(openHostRoomRpc, async ({ token }) =>
    openHostRoomRpc.output.parse(
      await (
        await local(`/api/rooms/${part(token)}/host-access`, "POST")
      ).json(),
    ),
  );
  plugin.handle(hostedAgentsRpc, async ({ token }) =>
    hostedAgentsRpc.output.parse(
      await (await local(`/api/rooms/${part(token)}/agents`)).json(),
    ),
  );
  plugin.handle(manageHostedAgentRpc, async (input) => {
    const path = `/api/rooms/${part(input.token)}/agents/${part(input.id)}`;
    if (input.action === "remove") await local(path, "DELETE");
    else
      await local(
        path + "/" + input.action,
        "POST",
        input.action === "ask" ? { text: input.text } : {},
      );
    return { ok: true as const };
  });
}
