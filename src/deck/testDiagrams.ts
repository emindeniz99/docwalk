import mermaid from "mermaid";
import { vi } from "vitest";

/** Counts the diagrams Mermaid draws, until `vi.restoreAllMocks()`. */
export function countDraws() {
  const api = mermaid.mermaidAPI;
  const render = vi.fn<typeof api.render>(api.render);
  vi.spyOn(mermaid, "mermaidAPI", "get").mockReturnValue({ ...api, render });
  return render;
}

/**
 * Two small diagrams of every type Mermaid 12.4 ships, by the id its registry gives the
 * type. The two share their ids and names where the syntax has any, as two versions of one
 * document do, and differ in the words `One` and `Two`, so a test can tell whose content a
 * picture shows. `mermaidQueue.browser.test.ts` fails when Mermaid ships a type without a
 * pair here.
 */
const both = (source: (word: "One" | "Two", n: number) => string) =>
  [source("One", 1), source("Two", 2)] as const;

export const DIAGRAM_PAIRS: Readonly<Record<string, readonly [string, string]>> = {
  c4: both(
    (w) =>
      `C4Context\n  title System ${w}\n  Person(p, "Reader${w}", "Reads")\n  System(s, "Store${w}", "Keeps")\n  Rel(p, s, "Uses${w}")`,
  ),
  "flowchart-v2": both((w) => `flowchart LR\n  accTitle: Flow ${w}\n  a[Start${w}] --> b[End${w}]`),
  agentflow: both((w) => `agentflow-beta\n  accTitle: Agent ${w}\n  a[Start${w}] --> b[End${w}]`),
  swimlane: both(
    (w) =>
      `swimlane-beta LR\n  accTitle: Lanes ${w}\n  subgraph l1 [Lane${w}]\n    a[Start${w}] --> b[End${w}]\n  end`,
  ),
  er: both((w) => `erDiagram\n  accTitle: Tables ${w}\n  ORDER${w} ||--o{ LINE${w} : has${w}`),
  gitGraph: both(
    (w, n) =>
      `gitGraph\n  commit id: "init${w}"\n  branch dev${n === 1 ? "" : "Two"}\n  commit id: "work${w}"\n  checkout main\n  commit id: "fix${w}"`,
  ),
  gantt: both(
    (w, n) =>
      `gantt\n  title Plan ${w}\n  dateFormat YYYY-MM-DD\n  section Part${w}\n  Task${w} :t1, 2026-01-0${n}, 5d\n  Next${w} :after t1, 3d`,
  ),
  info: both((w) => `info\n%% ${w}`),
  pie: both((w, n) => `pie title Share ${w}\n  "Left${w}" : ${n * 10}\n  "Right${w}" : 30`),
  quadrantChart: both(
    (w, n) =>
      `quadrantChart\n  title Reach ${w}\n  x-axis Low${w} --> High${w}\n  Item${w}: [0.${n * 3}, 0.6]`,
  ),
  xychart: both(
    (w, n) =>
      `xychart-beta\n  title "Sales ${w}"\n  x-axis [jan${w}, feb${w}]\n  bar [${n * 10}, 20]`,
  ),
  requirement: both(
    (w, n) =>
      `requirementDiagram\n  accTitle: Needs ${w}\n  requirement req${w} {\n    id: ${n}\n    text: Text${w}\n    risk: high\n    verifymethod: test\n  }\n  element part${w} {\n    type: simulation\n  }\n  part${w} - satisfies -> req${w}`,
  ),
  sequence: both(
    (w) =>
      `sequenceDiagram\n  accTitle: Calls ${w}\n  participant a as Ann${w}\n  a->>b: Hello${w}`,
  ),
  classDiagram: both((w) => `classDiagram\n  accTitle: Types ${w}\n  Base${w} <|-- Child${w}`),
  stateDiagram: both(
    (w) =>
      `stateDiagram-v2\n  accTitle: States ${w}\n  [*] --> Open${w}\n  Open${w} --> Closed${w}`,
  ),
  journey: both(
    (w, n) => `journey\n  title Day ${w}\n  section Part${w}\n    Make${w}: ${n + 2}: Me${w}`,
  ),
  "flowchart-elk": both(
    (w) => `flowchart-elk LR\n  accTitle: Elk ${w}\n  a[Start${w}] --> b[End${w}]`,
  ),
  timeline: both((w) => `timeline\n  title History ${w}\n  2001 : First${w}\n  2002 : Second${w}`),
  mindmap: both((w) => `mindmap\n  root((Root${w}))\n    Left${w}\n    Right${w}`),
  kanban: both(
    (w) => `kanban\n  todo[Todo${w}]\n    t1[Task${w}]\n  done[Done${w}]\n    t2[Past${w}]`,
  ),
  sankey: both((w, n) => `sankey-beta\n\nIn${w},Mid${w},${n * 10}\nMid${w},Out${w},5`),
  packet: both(
    (w) => `packet-beta\n  title Packet ${w}\n  0-15: "Source${w}"\n  16-31: "Target${w}"`,
  ),
  radar: both(
    (w, n) =>
      `radar-beta\n  title Skills ${w}\n  axis a["Axis${w}"], b["B${w}"], c["C${w}"]\n  curve x["Curve${w}"]{${n}, 2, 3}`,
  ),
  block: both((w) => `block-beta\n  columns 2\n  a["Start${w}"] b["End${w}"]\n  a --> b`),
  treeView: both((w) => `treeView-beta\n  "root${w}"\n    "child${w}"\n    "other${w}"`),
  architecture: both(
    (w) =>
      `architecture-beta\n  group api(cloud)[Api${w}]\n  service db(database)[Data${w}] in api\n  service web(server)[Web${w}] in api\n  db:L -- R:web`,
  ),
  eventmodeling: both(
    (w) =>
      `eventmodeling\n\ntf 01 ui Shop${w}.Screen\ntf 02 cmd Shop${w}.Add\ntf 03 evt Shop${w}.Added`,
  ),
  ishikawa: both((w) => `ishikawa-beta\n  Problem${w}\n    Cause${w}\n      Detail${w}`),
  venn: both(
    (w) =>
      `venn-beta\n  title Sets ${w}\n  set A["Left${w}"]\n  set B["Right${w}"]\n  union A,B["Both${w}"]`,
  ),
  treemap: both((w, n) => `treemap-beta\n"Root${w}"\n  "Leaf${w}": ${n * 10}\n  "Other${w}": 20`),
  usecase: both((w) => `usecase-beta\n  actor User${w}\n  r(Read${w})\n  User${w} --> r`),
  wardley: both(
    (w, n) =>
      `wardley-beta\ntitle Map ${w}\nanchor User${w} [0.95, 0.${n + 5}]\ncomponent Tea${w} [0.6, 0.5]\nUser${w} -> Tea${w}`,
  ),
  cynefin: both(
    (w) => `cynefin-beta\n  title Cases ${w}\n  complex\n    "Probe${w}"\n  clear\n    "Sort${w}"`,
  ),
  railroad: both(
    (w) => `railroad-beta\nrule${w} = sequence(terminal("a${w}"), nonterminal("b${w}")) ;`,
  ),
  railroadEbnf: both((w) => `railroad-ebnf-beta\nrule${w} = "a${w}" , other${w} ;`),
  railroadAbnf: both((w) => `railroad-abnf-beta\nrule${w} = "a${w}" other${w} ;`),
  railroadPeg: both((w) => `railroad-peg-beta\nRule${w} <- "a${w}" Other${w} ;`),
};
