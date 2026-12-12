import { createHash, randomBytes } from "node:crypto";

const key = (bytes = 32) => randomBytes(bytes).toString("base64url");
const proof = (secret: string) =>
  createHash("sha256").update(secret).digest("base64url");
const MAX_MEMBERS = 512;

export type RoomMember = {
  id: string;
  name: string;
  secret: string;
  agentKey: string;
  connections: number;
  left: boolean;
};

type MemberCheckpoint = {
  generation: string;
  identities: { hash: string; id: string; name: string }[];
};

/** Browser resumption and agent admission use different bearer capabilities. */
export class RoomMembers {
  // A retired secret from this invitation must never recreate its owner.
  private generation = key(8);
  private members = new Map<string, RoomMember>();

  constructor(saved?: MemberCheckpoint) {
    if (!saved) return;
    this.generation = saved.generation;
    for (const { hash, id, name } of saved.identities) {
      this.members.set(hash, {
        id,
        name,
        // The returning browser proves possession of this secret. A restart
        // also invalidates unused one-time agent invitations.
        secret: "",
        agentKey: key(),
        connections: 0,
        left: false,
      });
    }
  }

  checkpoint(): MemberCheckpoint {
    return {
      generation: this.generation,
      identities: Array.from(this.members, ([hash, { id, name }]) => ({
        hash,
        id,
        name,
      })),
    };
  }

  join(
    name: string,
    secret: string | undefined,
    ownsAgent: (id: string) => boolean,
  ): RoomMember | null {
    if (secret?.startsWith(this.generation)) {
      const hash = proof(secret);
      const member = this.members.get(hash);
      if (!member) return null;
      member.secret = secret;
      member.connections++;
      // Keep recently resumed, idle participants when reclaiming unused slots.
      this.members.delete(hash);
      this.members.set(hash, member);
      return member;
    }

    if (this.members.size >= MAX_MEMBERS) {
      const idle = [...this.members].find(
        ([, m]) => m.connections === 0 && !ownsAgent(m.id),
      );
      if (!idle) throw new Error("room busy");
      this.members.delete(idle[0]);
    }
    const member: RoomMember = {
      id: key(16),
      name,
      secret: this.generation + key(24),
      agentKey: key(),
      connections: 1,
      left: false,
    };
    this.members.set(proof(member.secret), member);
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
    this.members.delete(proof(member.secret));
  }
}
