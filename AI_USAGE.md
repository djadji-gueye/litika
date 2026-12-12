# AI usage

## Tool

**Claude** (Anthropic), in the web chat, free plan. No other AI tool, no AI assistant in the editor.

## What I used it for

| Area | How |
|---|---|
| Reading the brief, architecture | Discussed the no-loss design: persistent MQTT session, manual ACK after commit, idempotence key, what the simulator's documentation implies (`sequence` restarts at 1, messages are not retained). |
| Backend code | First drafts of the MQTT consumer, ingestion service, REST controllers, SSE stream, command validation and confirmation, alarm reconciliation, gap detection. |
| Frontend code | First drafts of the realtime store, the alarm sound engine, the three screens, the acknowledgment dialog and the SVG chart component. |
| Tests | First drafts of the unit tests and of the integration tests on PostgreSQL. |
| Debugging | I pasted terminal output and error messages and asked for a diagnosis. |
| Documentation | Draft of the README structure and of this file. |

## What I did myself

- Set up the environment, ran every command and every test, and read the results.
- Checked behaviour on the real system rather than trusting the generated code: `curl` on each endpoint,
  `psql` on the tables, the simulator's `/monitors` state, the browser for the sound and the screens.
- Decided between options (see below), kept the scope small and ordered the work.
- Kept the repository free of AI-specific files or configuration: this file is the only trace of AI use.
- TODO(before submitting): list here what *you* wrote or changed by hand, and anything you rewrote because
  it was unclear. Be specific (file names). You will be asked about it live.

## Proposals I corrected or rejected

1. **ORM choice.** The first proposal was Prisma, with setup commands written for Prisma 7. The version
   npm installed was Prisma 8, whose workflow is different and the commands failed. I dropped Prisma and used
   `pg` with a plain SQL schema: the data access is a few statements where `ON CONFLICT` and the exact SQL matter,
   and I did not want to spend the time budget on a tool setup.
2. **Failing tests, misleading error.** The database tests failed with `role "starter" does not exist` although
   the schema existed in the container. The first suggestion (credentials) did not fit, so we looked at what was
   really answering on the port: `lsof -iTCP:5432` showed a PostgreSQL of my own machine answering before Docker.
   I moved the container to another port in `.env` and kept the default port in the documented setup, rather than
   stopping a service I use for other work.
3. **Alarms that were never seen.** In the output I pasted, the assistant noticed that three monitors were in
   critical range while the alarm list showed only one alarm, and hypothesised that those alarms started before
   the API subscribed. I did not take it for granted: I ran the comparison between the simulator's `/monitors`
   state and the `alarms` table. It confirmed the hypothesis and also showed a second problem nobody had
   described, an alarm stuck active in the database after the simulator restarted. The fix therefore had to work
   in both directions (create missing alarms, close stale ones).
4. **Navigation not matching the mockups.** The assistant built the patient detail screen as a link from the
   overview cards. Looking back at the Figma, I saw it is a tab of the main navigation. I asked for the change;
   it now opens the patient in alarm, with a selector to switch patient.
5. **Environment variable name.** Generated code read `SIMULATOR_URL`, which does not exist in the starter's
   `.env.example` (`SIMULATOR_HTTP_URL`). Found while reading the starter's configuration, fixed.
6. **Tests broken by a new component.** After adding navigation links, `app.spec.ts` failed (`No provider found
   for ActivatedRoute`). The fix was to provide the router in the test.

7. **Mockups checked against the plan.** The assistant first worked from the brief alone: it cannot open a Figma
   link. I asked whether it had seen the mockups, exported screenshots and shared them. That added requirements
   missing from the first plan: acknowledgment with the person's name, an event journal that also lists commands
   and missing data, commands shown as "pending" until the monitor confirms them, and CSV export of alarms.
8. **Delivery format.** While the clock was running I pushed back on receiving one large file at a time and asked
   for the changes as scripts. They can be run twice without changing anything again and report any edit they
   could not place. I applied each one myself from the repository root and relied on the test suites and manual
   checks to validate it.

9. **A detector that reported holes that were not there.** The first version of the missing-message detection
   compared each message with the previous one in arrival order. My interruption test returned 0 holes in the
   stored sequence numbers, yet the platform had recorded 20 "missing data" events. Reading the ranges together
   showed that after a restart the broker delivered a live message before the backlog, so arrival order is not
   sequence order. I rejected that approach: detection now scans the stored rows ordered by time, with a 30 s
   grace period, and a test reproduces the out-of-order delivery. The false events were removed from my database.
ss

## How I checked generated code

- Every piece of logic that can be pure is a pure function with unit tests (alarm sound priority and mute,
  monitor state, thresholds diff, command validation, gap detection).
- The ingestion guarantees are tested against a real PostgreSQL, not a mock: duplicate message, reused sequence,
  event order, gap across an API restart.
- Manual scenarios in the browser: critical sound loops, technical sound differs, critical wins over technical,
  "mute 2 min" and resume, a new alarm restarts the sound, acknowledgment stops the sound but keeps the alarm,
  server connection lost banner, unplugged sensor shown as a gap in the curve.
- The assistant could not run my code: it had no access to my repository, so compile errors and test failures
  came back through me.

## Limits I am aware of

- The audio playback itself is not automatically tested (no audio in the test environment); only its decision
  logic is.
- The claims about MQTT acknowledgment and persistent sessions rely on the client library's documented behaviour
  and on the interruption test described in the README, not on a formal proof.