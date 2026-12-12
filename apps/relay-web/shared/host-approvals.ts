import { isObject, validId } from "./room-attachments.js";

/** A host sees who requested access, never the code they must verify. */
export interface HostRequest {
  id: string;
  name: string;
  ownerName: string;
  owner: "self" | "verified" | "unknown";
}

export function isHostRequests(value: unknown): value is HostRequest[] {
  return (
    Array.isArray(value) &&
    value.length <= 4 &&
    value.every(
      (item) =>
        isObject(item) &&
        validId(item.id) &&
        typeof item.name === "string" &&
        item.name.length <= 40 &&
        typeof item.ownerName === "string" &&
        item.ownerName.length <= 40 &&
        (item.owner === "self" ||
          item.owner === "verified" ||
          item.owner === "unknown"),
    )
  );
}
