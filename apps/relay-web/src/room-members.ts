import { randomBytes } from "node:crypto";

const key = (bytes = 32) => randomBytes(bytes).toString("base64url");
const MAX_MEMBERS = 512;

export type RoomMember = {
  id: string;
  name: string;
  secret: string;
  agentKey: string;
  connections: number;
  left: boolean;
};

/** Browser resumption and agent admission use different bearer capabilities. */
export class RoomMembers {
  // A retired secret from this host generation must never recreate its owner.
  private generation = key(8);
  private members = new Map<string, RoomMember>();

  join(
    name: string,
    secret: string | undefined,
    ownsAgent: (id: string) => boolean,
  ): RoomMember | null {
    if (secret?.startsWith(this.generation)) {
      const member = this.members.get(secret);
      if (!member) return null;
      member.connections++;
      // Keep recently resumed, idle participants when reclaiming unused slots.
      this.members.delete(secret);
      this.members.set(secret, member);
      return member;
    }

    if (this.members.size >= MAX_MEMBERS) {
      const idle = [...this.members.values()].find(
        (m) => m.connections === 0 && !ownsAgent(m.id),
      );
      if (!idle) throw new Error("room busy");
      this.members.delete(idle.secret);
    }
    const member: RoomMember = {
      id: key(16),
      name,
      secret: this.generation + key(24),
      agentKey: key(),
      connections: 1,
      left: false,
    };
    this.members.set(member.secret, member);
    return member;
  }

  agentOwner(agentKey: string): RoomMember | undefined {
    return [...this.members.values()].find((m) => m.agentKey === agentKey);
  }

  useAgentKey(member: RoomMember) {
    member.agentKey = key();
  }

  leave(member: RoomMember) {
    member.left = true;
    this.members.delete(member.secret);
  }
}
