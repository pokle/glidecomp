/**
 * "Not sent yet": the tracks kept on this device because Submit got no answer
 * (src/outbox.ts; docs/track-submission.md, "When there is no signal").
 *
 * In the flow of `/submit`, above the form, for as long as anything is kept.
 * A pilot who pressed Submit with one bar of signal must be able to see, at
 * any later time, that their track has NOT reached the organiser — and to
 * send it, or drop it, by hand. The app sends a waiting track by itself too
 * (lib/outbox-sender.ts); this is where the pilot watches that happen.
 *
 * What a row offers follows from why it is still here:
 *
 * - waiting for a connection: Send now;
 * - refused by the server: the reason, and a way to put the file back in the
 *   form, where what was refused can be changed;
 * - made under another account: neither. A track goes only as the person who
 *   submitted it.
 *
 * Every row can be removed. The file itself is wherever the pilot's logger
 * saved it; removing only takes it out of this list.
 */
import { useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/react/rac/alert";
import { Button } from "@/react/rac/button";
import { Card } from "@/react/rac/card";
import { ActionErrorBanner, useAction, type ActionState, type SubmitResponse } from "@/react/rac/form";
import {
  listOutbox,
  mayBeSentBy,
  removeFromOutbox,
  sendOutboxItem,
  subscribeOutbox,
  type OutboxItem,
} from "../../outbox";
import { SUBMIT_STRINGS as S } from "./submit-strings";

/** The kept tracks, read again whenever the outbox says it has changed. */
export function useOutboxItems(): OutboxItem[] {
  const [items, setItems] = useState<OutboxItem[]>([]);
  useEffect(() => {
    let stopped = false;
    const read = () =>
      void listOutbox().then((next) => {
        if (!stopped) setItems(next);
      });
    read();
    const stop = subscribeOutbox(read);
    // Another tab may have kept one, or sent one.
    const onVisible = () => {
      if (document.visibilityState === "visible") read();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      stop();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return items;
}

/** The server said yes: nothing for the action's banner to show. */
const DONE: SubmitResponse = {
  ok: true,
  status: 200,
  text: async () => "",
  json: async () => ({}),
};

export function OutboxPanel({
  items,
  userId,
  justSaved,
  onOpenInForm,
}: {
  items: readonly OutboxItem[];
  /** Who is signed in now, or null. */
  userId: string | null;
  /** The pilot has just pressed Submit and one of these is the result. */
  justSaved: boolean;
  /** Put a refused track's file back in the form. */
  onOpenInForm: (item: OutboxItem) => void;
}) {
  // One press at a time, and "could not reach GlideComp" said where the
  // button is, never in a toast (docs/interaction-guide.md, 5.6).
  const action = useAction();
  if (items.length === 0) return null;
  const anyWaiting = items.some((item) => item.refused === null);

  return (
    <Card data-testid="outbox" className="gap-3">
      {justSaved && anyWaiting ? (
        // The answer to the Submit just pressed, and not the one hoped for:
        // an alert, so it is read out, and worded so nobody takes it for done.
        <Alert>
          <AlertTitle>{S.savedNotSent}</AlertTitle>
          <AlertDescription>{S.savedNotSentBody}</AlertDescription>
        </Alert>
      ) : null}
      <h2 className="text-sm font-semibold">{S.outboxTitle}</h2>
      <ActionErrorBanner action={action} />
      <ul className="flex flex-col divide-y">
        {items.map((item) => (
          <OutboxRow
            key={item.id}
            item={item}
            userId={userId}
            action={action}
            onOpenInForm={onOpenInForm}
          />
        ))}
      </ul>
    </Card>
  );
}

function OutboxRow({
  item,
  userId,
  action,
  onOpenInForm,
}: {
  item: OutboxItem;
  userId: string | null;
  action: ActionState;
  onOpenInForm: (item: OutboxItem) => void;
}) {
  const mine = mayBeSentBy(item, userId);
  const status = item.refused
    ? S.outboxRefused(item.refused.error)
    : mine
      ? S.outboxWaiting
      : userId === null
        ? S.outboxSignIn
        : S.outboxOtherAccount;
  const about = [item.taskName, item.compName].filter(Boolean).join(", ");

  const send = () =>
    void action.run(
      async () => {
        const outcome = await sendOutboxItem(item);
        // No answer again. Thrown, so the kit says it could not reach
        // GlideComp, in the words every other action uses. A refusal is the
        // server's answer: it is on the row from now on, with its reason.
        if (outcome.kind === "no-answer") throw new Error("no answer");
        return DONE;
      },
      { key: item.id }
    );

  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0" data-testid="outbox-item">
      <div className="min-w-0">
        <p className="text-sm font-medium break-all">{item.fileName}</p>
        {about ? <p className="text-sm text-muted-foreground">{about}</p> : null}
      </div>
      <p role="status" className={item.refused ? "text-sm text-danger" : "text-sm text-muted-foreground"}>
        {status}
      </p>
      <div className="flex flex-wrap gap-2">
        {item.refused ? (
          <Button variant="outline" size="sm" onPress={() => onOpenInForm(item)}>
            {S.openInForm}
          </Button>
        ) : mine ? (
          <Button
            size="sm"
            isPending={action.pendingKey === item.id}
            pendingLabel={S.sendingNow}
            onPress={send}
          >
            {S.sendNow}
          </Button>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          aria-label={S.removeSaved(item.fileName)}
          onPress={() => void removeFromOutbox(item.id)}
        >
          {S.remove}
        </Button>
      </div>
    </li>
  );
}
