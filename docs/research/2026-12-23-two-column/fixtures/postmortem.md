# Postmortem: search returned stale results for 47 minutes

An invented incident at an invented recipe site. No customer data was lost.

## Summary

On a Tuesday morning the search index stopped taking updates. New and edited recipes were missing from search for 47 minutes. Pages, comments and saving worked throughout.

## Timeline

| Time  | Event                                     |
| ----- | ----------------------------------------- |
| 09:12 | Deploy 4131 renames the field `cook_time` |
| 09:14 | The indexer rejects every document        |
| 09:31 | Support reports missing recipes           |
| 09:44 | On-call finds the mapping error           |
| 09:52 | Rollback finished                         |
| 09:59 | Backlog empty, search current             |

## What happened

The deploy renamed a field in the API and in the indexer, but the index mapping is strict and still had the old name. The indexer treated each refusal as a poison message, moved it aside and went on, so its lag stayed at zero and no alarm fired.

```mermaid
flowchart LR
  API[API] -->|recipe changed| K[[Topic]]
  K --> IX[Indexer]
  IX -->|rejected| DLQ[[Dead letters]]
  IX -. nothing arrives .-> ES[(Search index)]
  ES --> SP[Search page]
```

## Why it took 17 minutes to notice

We alert on lag. Lag measures how far the indexer is behind, not whether its writes succeed.

- The dead-letter queue had a dashboard and no alarm.
- The canary searches for a recipe that never changes.
- The deploy checklist names the mapping, in step 14 of 19.

## Finding the cause

```mermaid
sequenceDiagram
  participant S as Support
  participant O as On-call
  participant D as Dashboards
  S->>O: recipes missing in search
  O->>D: indexer lag?
  D-->>O: 0 s
  O->>D: writes per minute?
  D-->>O: 0
  O->>D: dead letters?
  D-->>O: 31,204
  O->>O: read one: unknown field
  O->>S: rolling back
```

## Actions

1. Alarm when dead letters exceed 1% of messages for five minutes.
2. The canary writes a recipe and searches for it.
3. The deploy job applies mapping changes before code.
4. Replay tooling for the dead-letter queue, with a dry run.

## What went well

The rollback took eight minutes with no manual step, and the replay needed no code.
