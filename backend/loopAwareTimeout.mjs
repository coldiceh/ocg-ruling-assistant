// AbortSignal.timeout for calls to a store that answers in milliseconds, in a process that can hold itself up for
// seconds.
//
// On a cold instance the card snapshot and the evidence indexes are built on the main loop; one stretch of that
// work takes 5–8 s (ragRulingPipeline.mjs preloadRagRequestAssets). A store call in flight when it starts gets its
// answer within milliseconds, but nothing can read it until the loop is free again, and then Node runs timers
// before sockets: AbortSignal.timeout(3000) fires first and the call fails with a TimeoutError (code 23) although
// the store had answered. 2026-12-05/06, the first 11 questions after a release: all 4 whose cards were recognised
// before the data had loaded lost their engine section that way (its per-minute counter has a 3 s limit), and 2 of
// them the whole answer (errorCode answer_failed).
//
// So when the time is up the call still gets half a second of a loop that is free, in which an answer that came in
// meanwhile is read. Nothing is sent again, so a command that must not run twice is as safe as before. A store that
// really does not answer fails half a second later than it did.

const GRACE_MS = 500;
const LATE_MS = 100;       // a grace timer later than this: the loop was held up again, the half second was not a free one
const MAX_GRACES = 8;      // a loop that is held up again and again ends in a timeout all the same

export function loopAwareTimeout(ms) {
  const timeout = AbortSignal.timeout(ms);
  const controller = new AbortController();
  let graces = 0;
  const grace = () => {
    graces += 1;
    const startedAt = performance.now();
    setTimeout(() => {
      if (performance.now() - startedAt - GRACE_MS > LATE_MS && graces < MAX_GRACES) grace();
      else controller.abort(timeout.reason);
    }, GRACE_MS);
  };
  if (timeout.aborted) grace();
  else timeout.addEventListener("abort", grace, { once: true });
  return controller.signal;
}
