const {createServer} = require('node:http');
const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const method = require('./../../eclair/call_eclair_api');

const credentials = Buffer.from(':pass').toString('base64');
const {stringify} = JSON;

// Make a response handler that answers every request the same way
const reply = (code, body) => (req, res) => res.writeHead(code).end(body);

// Start a server that sends requests to a handler
const startServer = respond => {
  const requests = [];

  return new Promise(resolve => {
    const server = createServer((req, res) => {
      const chunks = [];

      req.on('data', chunk => chunks.push(chunk));

      return req.on('end', () => {
        requests.push({
          authorization: req.headers.authorization,
          body: Buffer.concat(chunks).toString(),
          url: req.url,
        });

        return respond(req, res);
      });
    });

    // Stop the server and any connections still open to it
    const kill = () => {
      server.closeAllConnections();

      return server.close();
    };

    return server.listen(0, '127.0.0.1', () => {
      return resolve({kill, requests, port: server.address().port});
    });
  });
};

const tests = [
  {
    args: {method: 'createoffer', params: {description: 'offer'}},
    description: 'An API method is called with its form parameters',
    expected: {
      requests: [{
        authorization: `Basic ${credentials}`,
        body: 'description=offer',
        url: '/createoffer',
      }],
      res: {encoded: 'lno'},
    },
    respond: reply(200, stringify({encoded: 'lno'})),
  },
  {
    args: {method: 'getinfo'},
    description: 'A method is called without parameters',
    expected: {
      requests: [{
        authorization: `Basic ${credentials}`,
        body: '',
        url: '/getinfo',
      }],
      res: {nodeId: 'key'},
    },
    respond: reply(200, stringify({nodeId: 'key'})),
  },
  {
    args: {method: 'payoffer'},
    description: 'An error from the API is returned',
    error: [
      503,
      'UnexpectedErrorFromEclairApi',
      {error: {error: 'failed'}, method: 'payoffer', status: 500},
    ],
    respond: reply(500, stringify({error: 'failed'})),
  },
  {
    args: {method: 'getinfo'},
    description: 'A response that cannot be parsed is an error',
    error: [
      503,
      'FailedToParseEclairApiResponse',
      {method: 'getinfo', status: 401},
    ],
    respond: reply(401, 'The supplied authentication is invalid'),
  },
  {
    args: {method: 'getinfo', timeout: 10},
    description: 'A request that is not answered in time is an error',
    error: [503, 'FailedToGetResponseFromEclairApi'],
    respond: () => {},
  },
  {
    args: {method: undefined},
    description: 'A method name is expected',
    error: [400, 'ExpectedMethodNameToCallEclairApi'],
  },
  {
    args: {method: 'getinfo', pass: undefined},
    description: 'An API password is expected',
    error: [400, 'ExpectedApiPasswordToCallEclairApi'],
  },
  {
    args: {method: 'getinfo', port: undefined},
    description: 'An API port is expected',
    error: [400, 'ExpectedApiPortNumberToCallEclairApi'],
  },
];

tests.forEach(({args, description, error, expected, respond}) => {
  return test(description, async t => {
    const {kill, port, requests} = await startServer(respond);

    t.after(kill);

    const call = method({port, pass: 'pass', ...args});

    if (!!error) {
      return await rejects(call, err => {
        deepEqual(err.slice(0, 2), error.slice(0, 2));

        // Details are checked when they are known ahead of time
        if (!!error[2]) {
          deepEqual(err[2], error[2]);
        }

        return true;
      });
    }

    const res = await call;

    return deepEqual({requests, res}, expected);
  });
});
