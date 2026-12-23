# Design: shared shopping lists

Two or more people edit one list at the same time in an invented groceries app, also without a connection.

## Goals

- Edits show on other phones within a second.
- An edit made offline is never lost.
- No account is needed to join a list.

Out of scope: comments, prices, and lists with more than 20 people.

## User flow

One person shares a link. Anyone who opens it joins the list and sees who else is there. Leaving removes the list from the phone, not from the others.

```mermaid
flowchart TD
  A[Open list] --> B[Tap Share]
  B --> C[Send link]
  C --> D[Friend opens link]
  D --> E{App installed?}
  E -- yes --> F[Joins in the app]
  E -- no --> G[Joins in the browser]
  F --> H[Both edit]
  G --> H
```

## Sync

Each edit is an operation with the phone's id and a counter. The server orders operations and sends them back; phones apply them in that order and redraw.

### Online

The phone applies its own edit at once and keeps it in a pending queue until the server confirms it.

```mermaid
sequenceDiagram
  participant P as Phone A
  participant S as Server
  participant Q as Phone B
  P->>P: apply "add milk"
  P->>S: op A:7
  S->>S: order 118
  S-->>P: confirmed 118
  S-->>Q: op A:7 as 118
  Q->>Q: apply
```

### Offline

Edits wait in the queue, on disk. On reconnect the phone asks for every operation after the last one it saw, applies those, then sends its own. A tick on an item that somebody deleted meanwhile is dropped, since there is nothing left to tick.

## Conflicts

| Two edits                | Result                        |
| ------------------------ | ----------------------------- |
| Both tick one item       | Ticked                        |
| One renames, one ticks   | Renamed and ticked            |
| Both rename              | The later one in server order |
| One deletes, one renames | Deleted                       |

## Client modules

The client has four modules. Only the store knows the order of operations; the views read from it and never talk to the network.

```mermaid
classDiagram
  class ListStore {
    +items
    +apply(op)
    +pending()
  }
  class SyncClient {
    +connect()
    +send(op)
    +catchUp(from)
  }
  class DiskQueue {
    +push(op)
    +drain()
  }
  class ListView {
    +render(items)
  }
  ListView --> ListStore
  ListStore --> SyncClient
  SyncClient --> DiskQueue
```

## Plan

```mermaid
gantt
  title Shared lists
  dateFormat YYYY-MM-DD
  section Server
  Ordering and storage :a1, 2027-01-04, 14d
  Join links :a2, after a1, 7d
  section Client
  Store and queue :b1, 2027-01-04, 21d
  Presence :b2, after b1, 7d
  section Release
  Beta :c1, after b2, 14d
```

The server work and the client store start together. The beta runs for two weeks with 200 lists.

## Risks

- The queue on disk can grow without limit on a phone that never reconnects. We cap it at 5,000 operations and warn at 4,000.
- A link is a key. Whoever has it can edit, so the owner can revoke it and send a new one.
