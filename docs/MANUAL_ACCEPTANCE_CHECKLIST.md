# User-assisted Chrome acceptance

Status: **Pending**. Phase 8.2F automated fixtures do not accept Phase 8.2D or establish
production readiness. The coding agent must not operate regular Chrome for these tests.
Keep production concurrency at **1** until the relevant capacity tests pass.

Use authorized lectures, the existing installation/profile and http://127.0.0.1:8080.
Reload the existing `extension/dist` build without clearing its storage or pairing. Keep
historical captures and verification evidence. Use explicit **Recapture** for new evidence.
Record build/commit identifier, Chrome/OS version, video ID, job ID, timestamp schedule,
start/end times, screenshots, backend failure reasons and any interventions for every run.
Never include administrator or installation secrets in evidence.

1. **Automatic mute and quality**
   - Preconditions: paired extension, concurrency 1, one authorized queued lecture.
   - Actions: Start workers; inspect the player without changing its selection. Repeat with
     an authorized lecture that offers only 360p.
   - Expected: playback is muted; 480p selected when available, otherwise native 360p;
     JPEG85 screenshots preserve native dimensions without upscaling.
   - Evidence: player mute/quality screenshots, worker job ID, screenshot dimensions.
   - Pass: both available-quality cases behave correctly and no unsupported frame is accepted.

2. **Background tab capture**
   - Preconditions: fresh job and a visible foreground reference at at least five distributed
     timestamps, including static slides and a slide transition.
   - Actions: start capture, switch to an unrelated tab and leave the worker inactive for
     the entire lecture. Compare saved frames with the reference timestamps.
   - Expected: every expected timestamp has the correct decoded educational content;
     missing rendering evidence causes a bounded failure, never a fabricated successful frame.
   - Evidence: completed count/PDF, reference comparisons and failures/interventions.
   - Pass: complete capture without foreground assistance and zero stale/misaligned frames.

3. **Collapsed Lecture Capture group**
   - Preconditions: running workers in their native blue group; retain unrelated user tabs.
   - Actions: collapse the group and use another tab through the complete capture.
   - Expected: collapse and focus remain unchanged; group membership stays confined to owned tabs.
   - Evidence: group screenshots before/during/after and capture completion records.
   - Pass: all expected frames succeed without expansion or focus changes; unrelated tabs remain.

4. **Minimized Chrome**
   - Preconditions: paired worker, fresh complete-lecture schedule and foreground references.
   - Actions: start capture, minimize Chrome through completion, then restore it.
   - Expected: decoded-frame checks remain enforced; missing compositor callbacks fail safely.
   - Evidence: elapsed time, saved frame references, failure reasons and completed PDF.
   - Pass: full correct capture while minimized. Safe timeout alone proves safety, not reliability.

5. **Decoded-frame accuracy**
   - Preconditions: authorized lecture with annotations/transitions and static intervals.
   - Actions: compare 20 distributed scheduled screenshots, including zero, final timestamp,
     repeated-looking slides and resumed first-missing timestamps, against paused foreground views.
   - Expected: requested content/time matches; equal legitimate slides remain separate pages.
   - Evidence: frame pairs, timestamps, decoded media times and dimensions from job metrics.
   - Pass: zero stale/wrong frames, all deviations within configured tolerance (default 0.3s).

6. **Sustained four-worker capture**
   - Preconditions: tests 1–5 accepted, backup made, four distinct authorized lectures queued;
     temporarily set dashboard capacity 4 and select four extension workers.
   - Actions: capture four full lectures simultaneously; include a second batch.
   - Expected: one assignment and at most one unacknowledged JPEG per worker; backend owns
     retries; PDF generation remains serial; every expected frame/PDF completes.
   - Evidence: jobs/worker snapshots, timestamps, frame checks, failures and resource recordings.
   - Pass: both batches complete accurately without manual intervention or duplicate execution.
     Restore capacity 1 after the experiment until final selection is approved.

7. **Chrome restart recovery**
   - Preconditions: a partially captured job with committed frames and unrelated user tabs.
   - Actions: close Chrome normally, reopen the same profile with tabs restored; reopen popup
     if needed. Do not clear extension storage. Resolve an ownership warning explicitly.
   - Expected: pairing survives; committed frames remain; only missing timestamps are assigned;
     proven owned tabs are reused. Missing ownership proof preserves tabs and reports the issue.
   - Evidence: before/after counts, pairing state, ownership warnings and tab/group inventory.
   - Pass: accurate completion without duplicated owned tabs or modified unrelated tabs.

8. **Extension suspension recovery**
   - Preconditions: partial active job; Chrome extension service-worker inspection available.
   - Actions: suspend/stop the service worker using Chrome's extension tools, then wake it
     through the existing popup. Keep installation storage intact.
   - Expected: recover durable ownership/pool state, respect backend leases/generation and
     resume missing frames only; report missing proof without adopting unrelated tabs.
   - Evidence: service-worker lifecycle, lease/generation values, counts and final PDF.
   - Pass: no lost committed frame, duplicate worker assignment or unbounded retry loop.

9. **Network interruption**
   - Preconditions: partial capture and recorded screenshot count.
   - Actions: disconnect the network briefly, restore it and inspect the dashboard; explicitly
     resume intervention-required work after resolving the cause.
   - Expected: bounded backend retry/backoff or visible intervention state; accepted images persist.
   - Evidence: network times, retry reasons/deadlines and counts before/after.
   - Pass: accurate completion after recovery, no skipped timestamps or false completion.

10. **Upload interruption**
    - Preconditions: local test deployment/profile or authorized maintenance window; partial job.
    - Actions: temporarily interrupt backend connectivity during an upload, restore connectivity
      and let the backend reconcile/reassign missing frames. Do not erase pairing.
    - Expected: only acknowledged uploads count; duplicate delivery is idempotent; superseded
      assignment generations are rejected; no extension screenshot outbox accumulates.
    - Evidence: upload status, generation, missing list, accepted hashes and final PDF.
    - Pass: complete, correct PDF with one committed record per timestamp and no lost evidence.

11. **Live 1/2/4-worker benchmark**
    - Preconditions: accuracy/recovery tests accepted; same authorized lecture set and schedule
      for each run, separate recapture jobs, comparable network/player conditions.
    - Actions: complete full workloads at 1, 2 and 4 workers; repeat each configuration.
    - Expected: comparable completion times include retries and PDF publication.
    - Evidence: per-job start/end time, makespan, completed frames/pages and interventions.
    - Pass: all compared workloads finish correctly. Partial frame counts establish no speedup.

12. **CPU, RAM and playback bandwidth**
    - Preconditions: benchmark runs 11, idle baseline, Chrome Task Manager and host/container
      process/network monitoring available.
    - Actions: sample CPU/RSS and network bytes at a fixed interval through each full run;
      record Chrome, backend and total-host values and sampling interval.
    - Expected: actual YouTube playback traffic is distinguished from JPEG upload bytes;
      resource use settles after completion.
    - Evidence: time-series exports/screenshots, idle/peak/mean values and transferred bytes.
    - Pass: resource use stays within the user's server/workstation budget without stalls,
      accumulating memory or degraded screenshot accuracy. Record the budget before testing.

13. **Final production concurrency selection**
    - Preconditions: completed correctness, recovery and live benchmark evidence above.
    - Actions: compare sustained throughput, failure rate and resource budget; approve a capacity
      of 1–4, save it in Settings, and select the corresponding extension worker count.
    - Expected: only the tested reliable capacity becomes the operating configuration.
    - Evidence: explicit user decision linked to completed benchmark runs and saved settings.
    - Pass: selected capacity has repeatable full-lecture evidence; otherwise retain 1 and keep
      production acceptance pending.

Automatic screenshot deletion remains disabled independently of this checklist. Approving a
retention period for manual cleanup does not enable a scheduler or automatic deletion.
