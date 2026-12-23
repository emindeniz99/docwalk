import { useId } from "react";
import { Button } from "react-aria-components";
import { m } from "../paraglide/messages.js";
import { resolveAnchor, type AnchorIndex, type DiagramNodes } from "./anchors";
import { MAX_COMMENTS } from "./types";
import type { CommentNotice } from "./useComments";
import type { ProposalsApi } from "./useProposals";

/**
 * The comments agents propose (decision 212), above the reader's own and
 * apart from them: each shows its place, its text as plain text and the agent's name, and
 * becomes a comment only with Add. The buttons go with the proposal, so
 * `answered` moves focus.
 */
export function ProposalList({
  proposals,
  index,
  nodes,
  announce,
  answered,
}: {
  proposals: ProposalsApi;
  index: AnchorIndex;
  nodes: DiagramNodes;
  announce: (notice: CommentNotice) => void;
  answered: (notice: CommentNotice) => void;
}) {
  const titleId = useId();
  const { items, accept, drop } = proposals;
  if (items.length === 0) return null;
  const dropAll = (ids: string[]) => {
    drop(ids);
    answered({ message: m.comments_proposals_dropped({ count: ids.length }), tone: "info" });
  };
  return (
    <section className="docwalk-comments-offers" aria-labelledby={titleId}>
      <h3 id={titleId} className="docwalk-comments-anchor">
        {m.comments_proposals({ count: items.length })}
      </h3>
      <ul className="docwalk-comments-items">
        {items.map((p) => (
          <li key={p.id} className="docwalk-comments-item">
            <p className="docwalk-comments-note">{resolveAnchor(p.anchor, index, nodes).label}</p>
            <p className="docwalk-comments-text">{p.text}</p>
            <p className="docwalk-comments-meta">
              {/* Plain text in its own bidi isolate, as a comment's name is. */}
              <bdi>{p.name}</bdi>
            </p>
            <div className="docwalk-comments-actions">
              <Button
                className="docwalk-button"
                onPress={() => {
                  if (accept(p.id)) answered({ message: m.comments_added(), tone: "info" });
                  else announce({ message: m.comments_full({ max: MAX_COMMENTS }), tone: "error" });
                }}
              >
                {m.comments_add()}
              </Button>
              <Button className="docwalk-button" onPress={() => dropAll([p.id])}>
                {m.comments_proposal_drop()}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {items.length > 1 && (
        <div className="docwalk-comments-actions">
          <Button className="docwalk-button" onPress={() => dropAll(items.map((p) => p.id))}>
            {m.comments_proposals_drop_all()}
          </Button>
        </div>
      )}
    </section>
  );
}
