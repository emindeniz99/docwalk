# ADR 14: Move image resizing to a queue

A photo-sharing service resizes uploads inside the request. This record moves the work to a queue. Everything here is invented.

## Context

Uploads above 10 MB hold a web worker for up to nine seconds while four sizes are made. At peak hours the pool runs out of workers, and pages that have nothing to do with photos start to fail.

- 6% of uploads are larger than 10 MB.
- The p99 of the upload endpoint is 8.7 s.
- Two incidents last quarter started with this pool.

## Decision

The upload endpoint stores the original and writes a job. A separate worker pool makes the sizes and reports each one when it is ready.

```mermaid
flowchart LR
  B[Browser] --> U[Upload API]
  U --> S[(Object store)]
  U --> Q[[Resize queue]]
  Q --> W[Resize worker]
  W --> S
  W --> N[Notifier]
  N --> B
```

## Job states

A job moves through five states. Only the worker that holds the lease may move it, and a lease lasts 60 seconds.

```mermaid
stateDiagram-v2
  [*] --> Queued
  Queued --> Leased: worker takes it
  Leased --> Done: all sizes stored
  Leased --> Queued: lease expired
  Leased --> Failed: 5 attempts
  Failed --> Queued: replay
  Done --> [*]
```

A failed job stays for 14 days, so support can replay it from the admin page.

## Alternatives

1. **More web workers.** Cheap today, but the pool still shares its limit with every other page.
2. **Resize on first view.** Saves storage; the first viewer waits instead.
3. **A hosted image service.** No code to run, but every photo leaves our storage region.

## Consequences

- The upload returns in under 300 ms at any size.
- Clients must show a placeholder until the sizes arrive.
- We run one more pool and one more alarm.
