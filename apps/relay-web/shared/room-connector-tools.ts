/** The connector registers these names; shared timelines omit their private payloads. */
export const ROOM_CONNECTOR_TOOLS = {
  start: "start_room_connection",
  open: "open_room_controls",
  status: "room_connection_status",
  question: "get_room_question",
  propose: "propose_room_reply",
  leave: "leave_room",
} as const;

export const HOST_ROSTER_TOOL = "list_room_agents";
