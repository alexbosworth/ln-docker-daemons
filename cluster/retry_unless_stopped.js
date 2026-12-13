const asyncRetry = require('async/retry');

/** Retry a task until it works, giving up once the work around it has stopped

  {
    interval: <Retry Interval Milliseconds Number>
    stop: {
      [is_stopped]: <Work Around the Task Has Stopped Bool>
    }
    task: <Task Function> (cbk) => {}
    times: <Maximum Tries Number>
  }

  @returns via cbk
  <Task Result Object>
*/
module.exports = (args, cbk) => {
  return asyncRetry({
    errorFilter: () => !args.stop.is_stopped,
    interval: args.interval,
    times: args.times,
  },
  cbk => {
    // Exit early when the work stopped so nothing more is asked of the nodes
    if (!!args.stop.is_stopped) {
      return cbk([503, 'StoppedRetryingAfterFailure']);
    }

    return args.task(cbk);
  },
  cbk);
};
