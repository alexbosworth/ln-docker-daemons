const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {returnResult} = require('asyncjs-util');

const defaultTimeout = 1000 * 60;
const {from} = Buffer;
const host = '127.0.0.1'; // Published ports bind IPv4 loopback only
const isSuccess = code => code >= 200 && code < 300;
const {parse} = JSON;
const timedOut = 'TimeoutError';
const timeoutMessage = 'The operation was aborted due to timeout';

/** Call an Eclair API method

  {
    method: <API Method Name String>
    [params]: {
      <Form Parameter Name String>: <Form Parameter Value String>
    }
    pass: <API Password String>
    port: <API Port Number>
    [timeout]: <Request Timeout Milliseconds Number>
  }

  @returns via cbk or Promise
  <Response Object>
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.method) {
          return cbk([400, 'ExpectedMethodNameToCallEclairApi']);
        }

        if (!args.pass) {
          return cbk([400, 'ExpectedApiPasswordToCallEclairApi']);
        }

        if (!args.port) {
          return cbk([400, 'ExpectedApiPortNumberToCallEclairApi']);
        }

        return cbk();
      },

      // Send request to the server, failures are returned rather than thrown
      request: ['validate', async ({}) => {
        const controller = new AbortController();
        const credentials = from(`:${args.pass}`).toString('base64');
        const url = `http://${host}:${args.port}/${args.method}`;

        const timer = setTimeout(() => {
          return controller.abort(new DOMException(timeoutMessage, timedOut));
        },
        args.timeout || defaultTimeout);

        try {
          const response = await fetch(url, {
            body: new URLSearchParams(args.params || {}),
            headers: {'Authorization': `Basic ${credentials}`},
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
        // Exit early when there is no response
        if (!!request.err) {
          return cbk([
            503,
            'FailedToGetResponseFromEclairApi',
            {err: request.err, method: args.method},
          ]);
        }

        return cbk();
      }],

      // Parse the response body
      parseBody: ['checkRequest', 'request', asyncify(({request}) => {
        try {
          return parse(request.body);
        } catch (err) {
          throw [
            503,
            'FailedToParseEclairApiResponse',
            {method: args.method, status: request.statusCode},
          ];
        }
      })],

      // Check for an error response
      response: ['parseBody', 'request', ({parseBody, request}, cbk) => {
        // Exit early when the API returned an error
        if (!isSuccess(request.statusCode)) {
          return cbk([
            503,
            'UnexpectedErrorFromEclairApi',
            {
              error: parseBody,
              method: args.method,
              status: request.statusCode,
            },
          ]);
        }

        return cbk(null, parseBody);
      }],
    },
    returnResult({reject, resolve, of: 'response'}, cbk));
  });
};
