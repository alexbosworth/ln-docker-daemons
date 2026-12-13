const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

/** Get a JSON document over HTTP

  {
    fetch: <Fetch Function>
    [headers]: <Request Headers Object>
    url: <URL String>
  }

  @returns via cbk or Promise
  {
    json: <JSON Document Object>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.fetch) {
          return cbk([400, 'ExpectedFetchFunctionToGetJson']);
        }

        if (!args.url) {
          return cbk([400, 'ExpectedUrlToGetJson']);
        }

        return cbk();
      },

      // Make the request, which rejects when the host cannot be reached
      response: ['validate', ({}, cbk) => {
        return args.fetch(args.url, {headers: args.headers}).then(
          response => cbk(null, response),
          err => cbk([503, 'FailedToConnectToGetJson', {err, url: args.url}]),
        );
      }],

      // Read the body as JSON, which rejects when it is not JSON
      json: ['response', ({response}, cbk) => {
        if (!response.ok) {
          return cbk([503, 'UnexpectedStatusGettingJson', {
            status: response.status,
            url: args.url,
          }]);
        }

        return response.json().then(
          json => cbk(null, {json}),
          err => cbk([503, 'ExpectedJsonResponse', {err, url: args.url}]),
        );
      }],
    },
    returnResult({reject, resolve, of: 'json'}, cbk));
  });
};
