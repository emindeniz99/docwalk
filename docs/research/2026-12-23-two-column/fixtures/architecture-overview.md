# Parcel tracker: architecture overview

An overview of an invented parcel tracking product for new team members. It goes from the outside in: people and systems first, then containers, then the parts that change most.

## System context

Shoppers follow a parcel on a page that a web shop links to. Couriers push scan events to us; we never poll them. Support staff look parcels up by number and can correct a wrong status.

```mermaid
flowchart TB
  Shopper((Shopper)) --> T[Parcel tracker]
  Support((Support)) --> T
  Shop[Web shops] -->|creates parcels| T
  T -->|status mails| Mail[Mail provider]
  Courier[Couriers] -->|scan events| T
```

## Containers

- **Tracking page**: static, served from the edge.
- **API**: reads and writes parcels.
- **Ingest**: accepts scan events and answers in 50 ms.
- **Projector**: turns events into the current status.
- **Mailer**: sends at most one mail per status.

```mermaid
flowchart LR
  subgraph Edge
    P[Tracking page]
  end
  subgraph Core
    API[API]
    I[Ingest]
    PR[Projector]
    M[Mailer]
  end
  subgraph Data
    E[(Events)]
    S[(Status)]
  end
  P --> API --> S
  I --> E --> PR --> S
  PR --> M
```

## Data model

A parcel has many events and one status. The status is derived: dropping the table and replaying the events gives the same rows.

```mermaid
erDiagram
  SHOP ||--o{ PARCEL : owns
  PARCEL ||--o{ EVENT : has
  PARCEL ||--|| STATUS : shows
  PARCEL {
    string number PK
    string shop_id FK
    string postcode
    datetime created_at
  }
  EVENT {
    string id PK
    string parcel FK
    string kind
    datetime scanned_at
    datetime received_at
  }
  STATUS {
    string parcel PK
    string state
    datetime changed_at
  }
```

## Status rules

Events arrive late and out of order, so the projector sorts by scan time and applies these rules:

- _Delivered_ wins over everything except _returned_.
- A scan older than the current status changes nothing on the page, but it is kept.
- Two scans of one kind within a minute count as one.

```mermaid
stateDiagram-v2
  [*] --> Announced
  Announced --> InTransit
  InTransit --> OutForDelivery
  OutForDelivery --> Delivered
  OutForDelivery --> InTransit: nobody home
  InTransit --> Returned
  Delivered --> Returned
  Returned --> [*]
```

## Deployment

Every container runs in two regions. Ingest writes to both event stores; the projector runs in one region at a time and moves within a minute.

![Region map](https://parcels.example/region-map.png)

## Where to start reading

1. `ingest/handler.go`, the only write path from couriers.
2. `projector/rules.go`, the rules above as a table.
3. `web/page.tsx`, the page itself.
