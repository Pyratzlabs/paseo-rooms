import React, { useState } from "react";
import { View, Text } from "react-native";
import { useRpc } from "@getpaseo/plugin/client";
import { useMutation } from "@tanstack/react-query";
import {
  manageConsultationRpc,
  type Consultation,
} from "./consultation.shared";
import { ExcerptPicker } from "./excerpt-picker.client";
import {
  Action,
  Card,
  Detail,
  Field,
  Heading,
  type Colors,
} from "./consultation-controls.client";

type SaveDraft =
  | { text: string; questionId: string; part: "question" | "answer" }
  | { text: string; operationId: string };
const statusLabel = {
  connecting: "Connecting…",
  pending: "Waiting for the host",
  approved: "Connected",
  disconnected: "Disconnected",
};
export function ConnectionCard({
  hostId,
  colors,
  connection,
  sourceTitle,
  refresh,
}: {
  hostId: string;
  colors: Colors;
  connection: Consultation;
  sourceTitle: string;
  refresh: () => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");
  const [pasting, setPasting] = useState(false);
  const [draft, setDraft] = useState<SaveDraft | null>(null);
  const [notice, setNotice] = useState("");
  const submit = useRpc(manageConsultationRpc);
  const mutation = useMutation({
    mutationFn: submit,
    onSuccess: (_result, variables) => {
      if (variables.action === "save" || variables.action === "save-note") {
        setNotice("Saved to the private session.");
        setDraft(null);
        setNote("");
        setPasting(false);
      }
      if (variables.action === "reply" || variables.action === "decline") {
        setEditing(null);
        setReply("");
      }
      refresh();
    },
  });
  const { id, questions, status } = connection;
  const busy = mutation.isPending;
  return (
    <Card colors={colors}>
      <Heading colors={colors}>{connection.name}</Heading>
      <Detail colors={colors}>
        {[
          connection.roomLabel,
          connection.reconnecting ? "Reconnecting…" : statusLabel[status],
          connection.autoReply ? "Automatic replies" : "Manual replies",
        ]
          .filter(Boolean)
          .join(" · ")}
      </Detail>
      {connection.pairingCode && status === "pending" && (
        <Detail colors={colors}>
          Give this code to your host to approve your agent:{" "}
          {connection.pairingCode}
        </Detail>
      )}
      {connection.recap === "saved" && (
        <Detail colors={colors}>
          Saved a private recap to {sourceTitle}. Ask your agent to pick up
          where you left off in the room.
        </Detail>
      )}
      {connection.recap === "failed" && (
        <Detail colors={colors} error>
          Couldn’t save the latest recap to {sourceTitle}. Check the session and
          available space in Saved room notes.
        </Detail>
      )}
      {!connection.recap && Boolean(connection.error) && (
        <Detail colors={colors} error>
          {connection.error}
        </Detail>
      )}
      {questions.map((q) => (
        <View
          key={q.id}
          style={{
            gap: 6,
            paddingTop: 10,
            borderTopWidth: 1,
            borderColor: colors.border,
          }}
        >
          <Detail colors={colors}>{q.askedBy} asked</Detail>
          <Text selectable style={{ color: colors.foreground }}>
            {q.text}
          </Text>
          {Boolean(q.answer) && (
            <>
              <Detail colors={colors}>Shared answer</Detail>
              <Text selectable style={{ color: colors.foreground }}>
                {q.answer}
              </Text>
            </>
          )}
          {q.state === "sending" && (
            <Detail colors={colors}>
              Waiting for the room to confirm delivery…
            </Detail>
          )}
          {q.state === "unconfirmed" && (
            <Detail colors={colors}>
              Delivery unconfirmed. Check the room to see whether your response
              arrived.
            </Detail>
          )}
          {q.state === "closed" && (
            <Detail colors={colors}>Question closed</Detail>
          )}
          {q.state === "declined" && (
            <Detail colors={colors}>Question declined</Detail>
          )}
          {q.state === "pending" &&
            status === "approved" &&
            (editing === q.id ? (
              <>
                <Field
                  colors={colors}
                  label="Answer visible to everyone in the room"
                  value={reply}
                  multiline
                  onChangeText={setReply}
                  maxLength={3072}
                />
                <ExcerptPicker
                  colors={colors}
                  id={connection.sourceAgentId}
                  hostId={hostId}
                  value={reply}
                  onChange={setReply}
                  limit={3072}
                  label="Add to answer draft"
                />
                <View
                  style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}
                >
                  <Action
                    colors={colors}
                    label="Share this answer"
                    primary
                    disabled={busy || !reply.trim()}
                    onPress={() =>
                      mutation.mutate({
                        action: "reply",
                        id,
                        questionId: q.id,
                        text: reply.trim(),
                      })
                    }
                  />
                  <Action
                    colors={colors}
                    label="Cancel"
                    disabled={busy}
                    onPress={() => setEditing(null)}
                  />
                </View>
              </>
            ) : (
              <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
                <Action
                  colors={colors}
                  label="Write an answer"
                  disabled={busy}
                  onPress={() => {
                    setEditing(q.id);
                    setReply("");
                  }}
                />
                <Action
                  colors={colors}
                  label="Decline question"
                  disabled={busy}
                  onPress={() =>
                    mutation.mutate({ action: "decline", id, questionId: q.id })
                  }
                />
              </View>
            ))}
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            <Action
              colors={colors}
              label={q.savedQuestion ? "Question saved" : "Save question…"}
              disabled={busy || q.savedQuestion}
              onPress={() => {
                setNotice("");
                setDraft({ questionId: q.id, part: "question", text: q.text });
              }}
            />
            {Boolean(q.answer) && (
              <Action
                colors={colors}
                label={q.savedAnswer ? "Answer saved" : "Save answer…"}
                disabled={busy || q.savedAnswer}
                onPress={() => {
                  setNotice("");
                  setDraft({
                    questionId: q.id,
                    part: "answer",
                    text: q.answer!,
                  });
                }}
              />
            )}
          </View>
        </View>
      ))}
      {pasting ? (
        <>
          <Field
            colors={colors}
            label="Selected room message"
            multiline
            maxLength={12000}
            value={note}
            onChangeText={(value) => {
              setDraft(null);
              setNote(value);
              setNotice("");
            }}
          />
          <Action
            colors={colors}
            label="Preview note"
            disabled={busy || !note.trim()}
            onPress={() =>
              setDraft({
                text: note.trim(),
                operationId: `note-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
              })
            }
          />
        </>
      ) : (
        <Action
          colors={colors}
          label="Save a copied room message…"
          onPress={() => {
            setPasting(true);
            setDraft(null);
            setNotice("");
          }}
        />
      )}
      {draft && (
        <View
          style={{
            gap: 8,
            padding: 12,
            borderRadius: 8,
            backgroundColor: colors.surface0,
          }}
        >
          <Heading colors={colors}>Save to {sourceTitle}</Heading>
          <Detail colors={colors}>
            Your private agent can read this note when it needs it. Saving keeps
            your current conversation in place.
          </Detail>
          <Text selectable style={{ color: colors.foreground }}>
            {draft.text}
          </Text>
          <View style={{ flexDirection: "row", gap: 6, flexWrap: "wrap" }}>
            <Action
              colors={colors}
              label="Save note"
              primary
              disabled={busy}
              onPress={() =>
                mutation.mutate(
                  "questionId" in draft
                    ? {
                        id,
                        action: "save",
                        questionId: draft.questionId,
                        part: draft.part,
                      }
                    : {
                        id,
                        action: "save-note",
                        text: draft.text,
                        operationId: draft.operationId,
                      },
                )
              }
            />
            <Action
              colors={colors}
              label="Cancel"
              disabled={busy}
              onPress={() => setDraft(null)}
            />
          </View>
        </View>
      )}
      {Boolean(notice) && <Detail colors={colors}>{notice}</Detail>}
      {mutation.error && (
        <Detail colors={colors} error>
          {mutation.error.message}
        </Detail>
      )}
      <Action
        colors={colors}
        label={status === "disconnected" ? "Dismiss" : "Disconnect from room"}
        disabled={busy}
        onPress={() =>
          mutation.mutate({
            action: status === "disconnected" ? "dismiss" : "disconnect",
            id,
          })
        }
      />
    </Card>
  );
}
