/** Retry a method until it works or until a time limit is up

  A try is never started after the time limit, even when the event loop runs
  a wait late, and a wait between tries ends early when the time limit is
  reached during it. Time is measured on a monotonic clock, so changes to the
  system time do not move the time limit

  {
    interval: <Wait Between Tries Milliseconds Number>
    method: <Method to Try Function> (cbk) => {}
    ms: <Time Limit Milliseconds Number>
  }

  @returns via cbk
  <Method Result Object>
*/
module.exports = (args, cbk) => {
  const startedAt = performance.now();
  const state = {};

  // The time is up once the time limit has passed since retrying started
  const isLate = () => performance.now() - startedAt >= args.ms;

  // The callback is only called once, however the retrying ends
  const done = (err, res) => {
    // Exit early when the retrying is already over
    if (!!state.is_done) {
      return;
    }

    state.is_done = true;

    clearTimeout(state.deadline);
    clearTimeout(state.wait);

    return cbk(err, res);
  };

  // Try the method, and wait to try again when it fails in time
  const attempt = () => {
    return args.method((err, res) => {
      // Exit early when the method worked or when the time is up
      if (!err || isLate()) {
        return done(err, res);
      }

      state.last_error = err;

      return state.wait = setTimeout(() => {
        state.wait = undefined;

        // A wait can run late, so the time is checked right before a try
        if (isLate()) {
          return done(state.last_error);
        }

        return attempt();
      },
      args.interval);
    });
  };

  // When the time is up during a wait, the wait ends with the last failure,
  // while a try that is running is left to finish
  state.deadline = setTimeout(() => {
    return !!state.wait && done(state.last_error);
  },
  args.ms);

  return attempt();
};
