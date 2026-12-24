import { useEffect, useId, useState } from "react";
import { Button } from "react-aria-components";
import { m } from "../paraglide/messages.js";
import type { AgentConsent } from "./consents";

type Answer = (id: string, allow: boolean) => void;

/** Allow sleeps this long, so a question that lands under the pointer takes no press meant for something else. */
export const ALLOW_WAKES_MS = 1000;

/**
 * One agent's question about the comments (decision 212): who asks, the code
 * to compare, then who could read what. The name is text the sender chose.
 */
export function AgentQuestion({ agent, onAnswer }: { agent: AgentConsent; onAnswer: Answer }) {
  const id = useId();
  const [awake, setAwake] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setAwake(true), ALLOW_WAKES_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <section className="docwalk-join-ask" aria-labelledby={`${id}-who`}>
      <h3 id={`${id}-who`} className="docwalk-join-card-title">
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
          onPress={() => onAnswer(agent.id, true)}
        >
          {m.consent_allow()}
        </Button>
        <Button
          className="docwalk-join-copy"
          aria-describedby={`${id}-who ${id}-code`}
          onPress={() => onAnswer(agent.id, false)}
        >
          {m.consent_refuse()}
        </Button>
      </div>
    </section>
  );
}

/** The agents that got an answer, each with the way to change it. */
export function AnsweredAgents({
  agents,
  onAnswer,
}: {
  agents: readonly AgentConsent[];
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
              className="docwalk-join-copy"
              aria-describedby={who}
              onPress={() => onAnswer(agent.id, !allowed)}
            >
              {allowed ? m.consent_stop() : m.consent_allow()}
            </Button>
          </li>
        );
      })}
    </ul>
  );
}
