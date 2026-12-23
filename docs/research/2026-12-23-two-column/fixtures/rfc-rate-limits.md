# RFC: Rate limits for the public API

This RFC proposes one limiter in front of the public API of an invented weather service, with limits per key and per plan.

## Motivation

Three customers produce 71% of the traffic. When one of them runs a backfill, everyone's latency doubles. Today the only tool is to revoke the key.

## Where the limiter sits

The limiter runs in the gateway, before authentication reaches the services, so a refused request costs one Redis call and nothing else. Services never see limits and need no change.

```mermaid
flowchart TB
  C[Client] --> G[Gateway]
  G --> A{Key valid?}
  A -- no --> E401[401]
  A -- yes --> L{Tokens left?}
  L -- no --> E429[429 with Retry-After]
  L -- yes --> R[Router]
  R --> F[Forecast service]
  R --> H[History service]
```

## Algorithm

We use a token bucket per key. The bucket holds the plan's burst size and refills at the plan's steady rate.

| Plan     | Steady rate | Burst |
| -------- | ----------- | ----- |
| Free     | 1/s         | 10    |
| Team     | 20/s        | 100   |
| Business | 100/s       | 500   |

## A refused request

When the bucket is empty the gateway answers at once. The answer names the time to wait, so a client library can sleep and try again without guessing.

```mermaid
sequenceDiagram
  participant C as Client
  participant G as Gateway
  participant R as Redis
  C->>G: GET /v1/forecast
  G->>R: take 1 token
  R-->>G: 0 left, 1.4 s to refill
  G-->>C: 429, Retry-After: 2
  Note over C: waits 2 s
  C->>G: GET /v1/forecast
  G->>R: take 1 token
  R-->>G: ok
  G-->>C: 200
```

## Failure mode

If Redis does not answer within 5 ms, the gateway lets the request through and counts it. A limiter that is down must never take the API down with it. An alarm fires when more than 1% of requests pass this way for five minutes.

## Rollout

1. Log what would be refused, for two weeks.
2. Send the numbers to the ten largest customers.
3. Enforce on Free, then Team, then Business, one week apart.

## Open questions

- Do history queries cost more than one token?
- Should a customer see their remaining tokens in every response?
