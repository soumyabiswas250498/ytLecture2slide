# OPFS memory acceptance — user-operated Chrome only

Before reloading the new extension, record the existing build with its current 1 GiB budget.
A copy of the pre-change `extension/dist` is available for this session at
`/tmp/ytlecture-opfs-baseline-extension.zip`; retain it elsewhere if needed beyond temporary-file cleanup.
The matching OPFS build is `/tmp/ytlecture-opfs-extension.zip`. These are temporary local artifacts;
keep copies elsewhere if needed. To compare reliably, extract each build in turn into the **same**
unpacked extension directory and reload its existing Chrome entry. Restore the OPFS build after
baseline measurements. Do not remove the extension, clear extension storage or change pairing.
Wait for active jobs to finish or cancel disposable jobs before changing builds.

Use the same authorized media, Chrome profile, backend settings, worker counts and machine for
three baseline and three OPFS runs. Begin with one worker, then repeat with four distinct media
whose combined size fits 1 GiB. Use Chrome Task Manager to record the offscreen/extension process
memory footprint and JavaScript memory, browser-process memory, elapsed download/upload times and
bytes. Record idle, peak download, completed-download-before-upload, peak upload and after-cleanup
measurements. RAM figures are browser measurements, not the popup's browser-storage byte counter.
Record OS memory/cache and disk usage separately when available. Backend-directed pause can hold a
complete downloaded video before upload; preserve the same procedure in both variants.

Repeat with a slower local disk or controlled I/O contention and monitor for SDK-side buffering,
write/stall failures and unbounded growth. Do not change SABR/QUIC settings to improve a result.
Compare medians across matched runs, verify backend size/SHA-256 and successful PDF generation,
and confirm cancellation/receipt cleanup plus cold-offscreen startup removal. Service-worker-only
wake must preserve active-session files. Simulate unavailable/quota-exhausted storage separately.

Release requires lower matched peak memory and completed-download retention memory, no accumulating
resources, intact checksums and acceptable measured throughput. No fixed percentage improvement is
claimed. If buffering moves upstream into SABR or regressions occur, stop rollout and retain the
baseline build. Automated filesystem fixtures cannot establish real Chrome RSS or disk performance.
