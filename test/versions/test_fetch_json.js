const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const fakeApis = require('./fake_apis');
const fetchJson = require('./../../versions/fetch_json');

const url = 'https://example.com/json';

const tests = [
  {
    args: {url},
    description: 'A fetch function is expected',
    error: [400, 'ExpectedFetchFunctionToGetJson'],
  },
  {
    args: {fetch: fakeApis({}).fetch},
    description: 'A URL is expected',
    error: [400, 'ExpectedUrlToGetJson'],
  },
  {
    args: {url, fetch: async () => { throw new Error('Refused'); }},
    description: 'A host that cannot be reached is an error',
    error: [503, 'FailedToConnectToGetJson'],
  },
  {
    args: {url, fetch: async () => ({ok: false, status: 429})},
    description: 'A failure status is an error',
    error: [503, 'UnexpectedStatusGettingJson', {status: 429, url}],
  },
  {
    args: {
      url,
      fetch: async () => ({
        json: async () => { throw new Error('Unexpected token'); },
        ok: true,
      }),
    },
    description: 'A body that is not JSON is an error',
    error: [503, 'ExpectedJsonResponse'],
  },
];

tests.forEach(({args, description, error}) => {
  return test(description, async () => rejects(fetchJson(args), error));
});

test('JSON is got with the headers given', async () => {
  const requests = [];

  const {json} = await fetchJson({
    url,
    fetch: async (url, options) => {
      requests.push({url, headers: options.headers});

      return {json: async () => ({is_json: true}), ok: true};
    },
    headers: {accept: 'application/json'},
  });

  deepEqual(requests, [{url, headers: {accept: 'application/json'}}]);

  return deepEqual(json, {is_json: true});
});
