const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {returnResult} = require('asyncjs-util');

const defaultTimeout = 1000 * 30;
const {isInteger} = Number;
const isPositiveInteger = n => isInteger(n) && n > 0;
const isSuccess = code => code >= 200 && code < 300;
const isTimeout = err => ['AbortError', 'TimeoutError'].includes(err.name);
const lostCodes = ['ECONNRESET', 'EPIPE', 'UND_ERR_CLOSED', 'UND_ERR_SOCKET'];
const {parse} = JSON;
let requests = 0;
const {stringify} = JSON;
const timedOut = 'TimeoutError';
const timeoutMessage = 'The operation was aborted due to timeout';
const unsentCodes = ['ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT'];

/** Call JSON RPC

  {
    cmd: <Command String>
    host: <Host Name String>
    params: [<Parameter Object>]
    pass: <Password String>
    port: <Port Number>
    [timeout]: <Request Timeout Milliseconds Number>
    user: <Username String>
  }

  @returns via cbk or Promise
  <Result Object>
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.cmd) {
          return cbk([400, 'ExpectedCommandNameToExecuteRpcCall']);
        }

        if (!args.host) {
          return cbk([400, 'ExpectedRpcHostToExecuteRpcCall']);
        }

        if (!args.params) {
          return cbk([400, 'ExpectedCommandParametersToExecuteRpcCall']);
        }

        if (!args.pass) {
          return cbk([400, 'ExpectedRpcPasswordToExecuteRpcCall']);
        }

        if (args.timeout !== undefined && !isPositiveInteger(args.timeout)) {
          return cbk([400, 'ExpectedPositiveTimeoutToExecuteRpcCall']);
        }

        if (!args.user) {
          return cbk([400, 'ExpectedRpcUsernameToExecuteRpcCall']);
        }

        return cbk();
      },

      // Send request to the server, failures are returned rather than thrown
      request: ['validate', async ({}) => {
        const controller = new AbortController();
        const credentials = Buffer.from(`${args.user}:${args.pass}`);

        // Unlike AbortSignal.timeout, this timer keeps the process alive
        const timer = setTimeout(() => {
          return controller.abort(new DOMException(timeoutMessage, timedOut));
        },
        args.timeout || defaultTimeout);

        try {
          const response = await fetch(`http://${args.host}:${args.port}/`, {
            body: stringify({
              id: `${++requests}`,
              method: args.cmd,
              params: args.params,
            }),
            headers: {
              'Authorization': `Basic ${credentials.toString('base64')}`,
              'Content-Type': 'application/json',
            },
            method: 'POST',
            signal: controller.signal,
          });

          const body = await response.text();

          clearTimeout(timer);

          return {body, statusCode: response.status};
        } catch (err) {
          clearTimeout(timer);

          return {err};
        }
      }],

      // Check for a failure to get a response from the server
      checkRequest: ['request', ({request}, cbk) => {
        const {err} = request;

        // Exit early when there is a response
        if (!err) {
          return cbk();
        }

        // The request timed out so the command may have been executed
        if (isTimeout(err)) {
          return cbk([503, 'TimedOutWaitingForRpcResponse', {cmd: args.cmd}]);
        }

        // Undici puts the underlying failure reason into the error cause
        const cause = err.cause || {};
        const code = cause.code || err.code;

        // Failing to connect to every address of a host groups the failures
        const [failure] = cause.errors || [];
        const reason = failure || cause;

        const details = {
          cmd: args.cmd,
          code,
          err,
          message: reason.message || err.message,
        };

        // The connection was never made so the command was not executed
        if (unsentCodes.includes(code)) {
          return cbk([503, 'ConnectionToBitcoindRpcServiceFailed', details]);
        }

        // The connection broke so the command may have been executed
        if (lostCodes.includes(code)) {
          return cbk([503, 'ConnectionToBitcoindRpcServiceLost', details]);
        }

        return cbk([503, 'UnexpectedErrorFromRpcService', details]);
      }],

      // Parse the response body as a JSON-RPC response object
      parseBody: ['checkRequest', 'request', asyncify(({request}) => {
        const details = {cmd: args.cmd, status: request.statusCode};

        try {
          const body = parse(request.body);

          if (!!body && typeof body === 'object') {
            return body;
          }
        } catch (err) {
          throw [503, 'FailedToParseRpcServiceResponse', details];
        }

        // The body is JSON but not an object, such as null or a number
        throw [503, 'UnexpectedRpcServiceResponse', details];
      })],

      // Check the response for a command failure and pull out the result
      result: ['parseBody', 'request', ({parseBody, request}, cbk) => {
        const {error} = parseBody;

        // A JSON-RPC command failure is reported in the error attribute
        if (error !== undefined && error !== null) {
          return cbk([
            503,
            'UnexpectedErrorFromRpcCommand',
            {cmd: args.cmd, code: error.code, message: error.message},
          ]);
        }

        // Without a command failure the HTTP response should be a success
        if (!isSuccess(request.statusCode)) {
          return cbk([
            503,
            'UnexpectedRpcServiceResponse',
            {cmd: args.cmd, status: request.statusCode},
          ]);
        }

        return cbk(null, parseBody.result);
      }],
    },
    returnResult({reject, resolve, of: 'result'}, cbk));
  });
};
