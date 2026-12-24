import { useEffect, useId, useRef, useState } from "react";
import { Button } from "react-aria-components";
import { m } from "../paraglide/messages.js";
import type { AgentConsent } from "./consents";
import type { ConsentState } from "./types";

type Answer = (id: string, state: ConsentState) => void;

/** Allow, Refuse and Ask again sleep this long, so they take no press meant for something else. */
export const ALLOW_WAKES_MS = 1000;

/**
 * False until `layout` has stood still for `ALLOW_WAKES_MS`. An answer moves the
 * next question to where the pointer still is, and a question can arrive at any
 * time, so every change of the list starts the wait again.
 */
export function useAwake(layout: string): boolean {
  const [awakeFor, setAwakeFor] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setAwakeFor(layout), ALLOW_WAKES_MS);
    return () => clearTimeout(timer);
  }, [layout]);
  return awakeFor === layout;
}

/**
 * One agent's question about the comments (decision 212): who asks, the code
 * to compare, then who could read what. The name is text the sender chose. The
 * only Allow there is: `more` questions wait behind it.
 */
export function AgentQuestion({
  agent,
  more,
  awake,
  focus,
  onAnswer,
}: {
  agent: AgentConsent;
  more: number;
  awake: boolean;
  /** True when the presenter asked for this question again: it takes the focus. */
  focus: boolean;
  onAnswer: Answer;
}) {
  const id = useId();
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) title.current?.focus();
  }, [focus]);
  return (
    <section className="docwalk-join-ask" aria-labelledby={`${id}-who`}>
      <h3 id={`${id}-who`} ref={title} tabIndex={-1} className="docwalk-join-card-title">
        {m.consent_asks({ name: agent.name })}
      </h3>
      <p id={`${id}-code`} className="docwalk-join-code">
        {m.consent_code()} <strong>{agent.code}</strong>
      </p>
      <p>{m.consent_compare()}</p>
      <p className="docwalk-join-muted">{m.consent_note()}</p>
      <div className="docwalk-join-ask-actions">
        <Button
          className="docwalk-join-copy"
          isDisabled={!awake}
          aria-describedby={`${id}-who ${id}-code`}
          onPress={() => onAnswer(agent.id, "allowed")}
        >
          {m.consent_allow()}
        </Button>
        <Button
          className="docwalk-join-copy"
          isDisabled={!awake}
          aria-describedby={`${id}-who ${id}-code`}
          onPress={() => onAnswer(agent.id, "refused")}
        >
          {m.consent_refuse()}
        </Button>
      </div>
      {more > 0 && <p className="docwalk-join-muted">{m.consent_more({ count: more })}</p>}
    </section>
  );
}

/**
 * The agents that got an answer. A yes is taken back here and never given: the
 * second press on Stop sharing would give it at once. Ask again brings the
 * question back instead.
 */
export function AnsweredAgents({
  agents,
  awake,
  onAnswer,
}: {
  agents: readonly AgentConsent[];
  awake: boolean;
  onAnswer: Answer;
}) {
  const listId = useId();
  if (agents.length === 0) return <p className="docwalk-join-muted">{m.consent_nobody()}</p>;
  return (
    <ul className="docwalk-join-readers">
      {agents.map((agent) => {
        const allowed = agent.state === "allowed";
        const who = `${listId}-${agent.id}`;
        return (
          <li key={agent.id}>
            <span id={who}>
              {allowed
                ? m.consent_reads({ name: agent.name })
                : m.consent_refused({ name: agent.name })}{" "}
              <span className="docwalk-join-muted">
                {m.consent_code()} {agent.code}
              </span>
            </span>
            <Button
              // Another button and not this one renamed, or a press begun on one ends on the other.
              key={agent.state}
              className="docwalk-join-copy"
              isDisabled={!allowed && !awake}
              aria-describedby={who}
              onPress={() => onAnswer(agent.id, allowed ? "refused" : "waiting")}
            >
              {allowed ? m.consent_stop() : m.consent_again()}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
