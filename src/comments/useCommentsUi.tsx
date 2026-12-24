import type { Root } from "mdast";
import { MessageSquare } from "lucide-react";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { DeckController, SlideInfo } from "../deck/controller";
import { slideAddress } from "../deck/pages";
import type { LoadedDocument } from "../inputs/types";
import { m } from "../paraglide/messages.js";
import type { SectionPlan } from "../sectioning/sectionize";
import type { Command } from "../shell/CommandPalette";
import type { MoreAction } from "../shell/MoreMenu";
import { loadedEmoji } from "../render/emoji";
import { lazyPart } from "../shell/lazyPart";
import { isApplePlatform } from "../shell/platform";
import type { Notice } from "../shell/useDocument";
import { useMediaQuery } from "../shell/useMediaQuery";
import { buildAnchorIndex, countBySection, type DiagramNodes } from "./anchors";
import { collectDiagramNodes } from "./diagramNodes";
import { CommentChip, CommentsToggle } from "./CommentControls";
import { anchorFor, commentsForAgent, type AgentComments } from "./forAgents";
import { markDiagramNodes, markHeadings } from "./markers";
import { encodeComments } from "./payload";
import { sidecarFileName } from "./sidecar";
import { keptTexts, quoteRanges, textUnderHeadings } from "./quoteText";
import { SelectionButton } from "./SelectionButton";
import { attachSlideMarkers } from "./slideMarkers";
import type { Anchor, DocComment } from "./types";
import { useComments } from "./useComments";
import { useProposals } from "./useProposals";
import { useTextComments } from "./useTextComments";

// The panel (forms, lists, the sidecar writer) loads on first open, outside the first-load bundle.
const CommentsPanel = lazyPart(() =>
  import("./CommentsPanel").then((mod) => ({ default: mod.CommentsPanel })),
);

/** Below this width the shell stacks its panes, so the panel becomes a sheet. */
const SHEET = "(max-width: 900px)";

const NO_NODES: DiagramNodes = new Map();

const hasWords = (anchor: Anchor) => anchor.kind === "heading" && anchor.quote !== undefined;

/** The heading an anchor's words are under, without the words. */
const headingOf = ({ slug }: Extract<Anchor, { kind: "heading" }>): Anchor => ({
  kind: "heading",
  slug,
});

interface CommentsUiInput {
  doc: LoadedDocument | null;
  /** Changes whenever another document opens (`openedId`). */
  documentId: number;
  title: string;
  root: Root;
  plan: SectionPlan;
  controller: DeckController | null;
  current: SlideInfo | null;
  /** False on a follower screen and while slides or the map are presented: no panel, no markers to act on. */
  enabled: boolean;
  /** False while a pen tool or the whiteboard takes the pointer: no comments on selected words then. */
  picking: boolean;
  /** True while an agent's question about the comments waits: its notice comes before others' (decision 212). */
  asked: boolean;
  /** The header moves secondary actions into the More menu on a phone. */
  phone: boolean;
  setNotice: (notice: Notice | null) => void;
  goTo: (address: string) => void;
}

/** Comment payload for the share dialog. */
export interface ShareComments {
  count: number;
  /** True when a comment carries its writer's display name (decision 97): the link shows it in the clear. */
  named: boolean;
  /** The link values, fullest first: with the deletions, then without when the first does not fit (decision 95). */
  encode: () => Promise<string[]>;
}

/**
 * Everything the shell needs for comments (decision 55), so App only places
 * the pieces: the header toggle (or a More-menu item on a phone), a palette
 * command, the slide chip, outline counts, the panel, the share payload,
 * and markers on the deck and the document view.
 */
export function useCommentsUi({
  doc,
  documentId,
  title,
  root,
  plan,
  controller,
  current,
  enabled,
  asked,
  picking,
  phone,
  setNotice,
  goTo,
}: CommentsUiInput) {
  const sheet = useMediaQuery(SHEET);
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [focusAnchor, setFocusAnchor] = useState<Anchor | null>(null);
  /** The comment to put in focus: the one whose words were pressed (decision 208). */
  const [focusComment, setFocusComment] = useState<{ id: string } | null>(null);
  /** The words the panel was asked to show, marked on the page (decision 208). */
  const [shownWords, setShownWords] = useState<Anchor | null>(null);

  const show = useCallback((next: boolean, anchor: Anchor | null = null) => {
    if (next) setMounted(true);
    // Words picked for a comment wait with its text (decision 135) until they are used, dropped
    // or replaced by others: a heading in their place would change what the text is about.
    setFocusAnchor((had) => (had && hasWords(had) && !(anchor && hasWords(anchor)) ? had : anchor));
    setFocusComment(null);
    setShownWords(null);
    setOpen(next);
    if (!next) {
      // The panel's buttons are gone: give focus back to the toggle.
      requestAnimationFrame(() =>
        document.querySelector<HTMLElement>("[data-comments-toggle]")?.focus(),
      );
    }
  }, []);

  const api = useComments({
    doc,
    onNotice: useCallback(
      (n) =>
        setNotice({
          ...n,
          // A notice that asks something (decision 119) keeps its own action.
          ...(n.tone === "info" && !n.action
            ? { action: { label: m.comments_show(), run: () => show(true) } }
            : {}),
        }),
      [setNotice, show],
    ),
  });

  // Another document drops the words in hand, as the panel drops its text (decision 135); a key
  // that arrives is this document's first.
  const [wordsKey, setWordsKey] = useState(api.key);
  if (wordsKey !== api.key) {
    setWordsKey(api.key);
    if (wordsKey !== null) setFocusAnchor(null);
  }

  // The first page with an emoji loads the list; from then on a comment's words hold them too (208).
  const emoji = loadedEmoji();
  const [texts] = useState(keptTexts);
  const index = useMemo(
    () =>
      buildAnchorIndex(
        root,
        plan,
        // A follower has no comments, and no document of its own to read them against.
        doc ? textUnderHeadings(root, plan, emoji, doc.markdown, texts) : undefined,
      ),
    [root, plan, emoji, doc, texts],
  );
  const nodes = useMemo(
    () => (controller ? collectDiagramNodes(controller.stage(), index) : NO_NODES),
    [controller, index],
  );
  const counts = useMemo(
    () => countBySection(api.comments, index, nodes),
    [api.comments, index, nodes],
  );
  const openCount = useMemo(() => api.comments.filter((c) => !c.resolved).length, [api.comments]);

  // No glow on commented nodes while comments are off (decision 94): the audience sees the slide.
  useEffect(() => {
    if (controller) markDiagramNodes(controller.stage(), index, enabled ? api.comments : []);
  }, [controller, index, api.comments, enabled]);

  // Markers beside the headings of the current slide, in a layer of their own on the stage
  // (decision 94). Absent when comments are off: a follower screen, presenting.
  useEffect(() => {
    if (!controller || !enabled) return;
    const markers = attachSlideMarkers(
      controller.stage(),
      () => controller.current(),
      (slug) => show(true, { kind: "heading", slug }),
    );
    markers.update(index, api.comments);
    const stop = controller.onChange(() => markers.layout());
    return () => {
      stop();
      markers.destroy();
    };
  }, [controller, enabled, index, api.comments, show]);

  // Document mode renders on its own; it reports each finished render here.
  const [article, setArticle] = useState<{ el: HTMLElement } | null>(null);
  const onDocumentRendered = useCallback((el: HTMLElement) => setArticle({ el }), []);
  useEffect(() => {
    if (!article) return;
    markHeadings(article.el, index, api.comments, (slug) => show(true, { kind: "heading", slug }));
    markDiagramNodes(article.el, index, api.comments);
  }, [article, index, api.comments, show]);

  // What an agent in the room gets and may propose (decision 212); consents.ts says which agent may.
  const proposals = useProposals({ document: documentId, add: api.add });
  const { items: proposed, propose } = proposals;
  const agents: AgentComments = useMemo(
    () => ({
      key: api.key,
      document: documentId,
      index,
      list: () => commentsForAgent(api.comments, index, nodes),
      propose: (place, text, name) => {
        const anchor = anchorFor(place, index, nodes);
        return anchor ? propose(anchor, text, name) : "no-place";
      },
    }),
    [api.key, documentId, api.comments, index, nodes, propose],
  );
  // Said once per proposal, without its text. While the slides are presented comments are off
  // the screen (decision 94), so the notice waits until the presenter is back. It waits behind
  // an agent's question too: the two would come up together, and one would push the other out.
  const announced = useRef(new Set<string>());
  useEffect(() => {
    const fresh = proposed.filter((p) => !announced.current.has(p.id));
    const last = fresh.at(-1);
    if (!enabled || asked || !last) return;
    for (const p of fresh) announced.current.add(p.id);
    setNotice({
      message: m.agent_proposed({ count: fresh.length, name: last.name }),
      tone: "info",
      offStage: true,
      action: { label: m.comments_show(), run: () => show(true) },
    });
  }, [enabled, asked, proposed, setNotice, show]);
  // Comments on selected words (decision 208): the tint, and the button beside a selection.
  const { picked, pick } = useTextComments({
    controller,
    article,
    index,
    comments: api.comments,
    // Those shown, else those being commented on.
    active: shownWords ?? (open ? focusAnchor : null),
    enabled,
    picking,
    onPick: useCallback((anchor: Anchor) => show(true, anchor), [show]),
    onOpen: useCallback(
      (comment: DocComment) => {
        show(true, comment.anchor.kind === "heading" ? headingOf(comment.anchor) : null);
        setFocusComment({ id: comment.id });
        setShownWords(comment.anchor);
      },
      [show],
    ),
  });
  /** Goes to a comment's words: scrolls the document view, or shows the slide that holds them. */
  const showWords = (comment: DocComment) => {
    setShownWords(comment.anchor);
    // The sheet covers the page it is about.
    if (sheet) setOpen(false);
    const reading = article?.el.isConnected === true;
    const surface = reading ? article.el : controller?.stage();
    const [ranges] = surface ? quoteRanges(surface, index, [comment.anchor]) : [];
    const at = ranges?.[0]?.startContainer.parentElement;
    if (reading) at?.scrollIntoView({ block: "center" });
    else {
      const page = at?.closest<HTMLElement>("section[data-docwalk-id]");
      // A deck of chosen sections can leave the words out: the heading's section, as its link does.
      const section = comment.anchor.kind === "heading" && index.bySlug.get(comment.anchor.slug);
      if (page) goTo(slideAddress(page));
      else if (section && section.sectionId) goTo(`${section.sectionId}/1`);
    }
  };

  const defaultAnchor: Anchor | null =
    current && index.bySlug.has(current.sectionId)
      ? { kind: "heading", slug: current.sectionId }
      : null;
  const currentCount = current ? (counts.get(current.sectionId) ?? 0) : 0;
  const label = open ? m.comments_hide() : m.comments_show();

  const toggle: ReactNode =
    enabled && !phone ? (
      <CommentsToggle isOpen={open} onChange={(next) => show(next)} count={openCount} />
    ) : null;
  const moreAction: MoreAction | null =
    enabled && phone
      ? {
          id: "comments",
          label: openCount > 0 ? m.comments_more_count({ count: openCount }) : m.comments_title(),
          Icon: MessageSquare,
          run: () => show(true),
        }
      : null;
  const command: Command | null = enabled
    ? { id: "comments", label, run: () => show(!open) }
    : null;
  const selectionCommand: Command | null = picked
    ? {
        id: "comment-selection",
        label: m.comments_on_selection(),
        hint: isApplePlatform() ? "⌘⌥M" : "Ctrl+Alt+M",
        run: pick,
      }
    : null;
  const selection: ReactNode = picked ? (
    <SelectionButton range={picked.range} onPress={pick} />
  ) : null;
  const chip: ReactNode =
    enabled && currentCount > 0 ? (
      <CommentChip count={currentCount} onPress={() => show(true, defaultAnchor)} />
    ) : null;

  // Mounted, and closed, while comments are off: the panel keeps typed text while it is
  // mounted (decision 135), and presenting would otherwise drop it.
  const panel: ReactNode = mounted ? (
    <Suspense fallback={null}>
      <CommentsPanel
        isOpen={open && enabled}
        onClose={() => show(false)}
        sheet={sheet}
        api={api}
        proposals={proposals}
        index={index}
        nodes={nodes}
        defaultAnchor={defaultAnchor}
        focusAnchor={focusAnchor}
        focusComment={focusComment}
        onGoTo={(sectionId) => goTo(`${sectionId}/1`)}
        onShowWords={showWords}
        onWordsDone={() =>
          setFocusAnchor((anchor) => (anchor?.kind === "heading" ? headingOf(anchor) : anchor))
        }
        sidecarName={doc ? sidecarFileName(doc.source, title) : "document.comments.json"}
      />
    </Suspense>
  ) : null;

  const share: ShareComments = useMemo(
    () => ({
      count: api.comments.length,
      named: api.comments.some((c) => c.author !== undefined),
      encode: async () => {
        const full = await encodeComments(api.comments, api.deleted);
        return api.deleted.length === 0 ? [full] : [full, await encodeComments(api.comments)];
      },
    }),
    [api.comments, api.deleted],
  );

  return {
    toggle,
    moreAction,
    command,
    /** The palette's way to comment on the selected words, while there are some (decision 208). */
    selectionCommand,
    /** The button beside the selected words. */
    selection,
    chip,
    panel,
    outlineCounts: counts,
    share,
    agents,
    markEdit: api.markEdit,
    /** The document's identity, which saved marks key by (decision 105). */
    documentKey: api.key,
    /** The key the document had before decision 120, which saved marks move from. */
    documentLegacyKey: api.legacyKey,
    /** True when the document cannot be hashed, so it never gets a key. */
    documentUnidentified: api.unidentified,
    onDocumentRendered,
  };
}
