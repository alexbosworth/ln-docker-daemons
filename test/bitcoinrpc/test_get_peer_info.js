const {createServer} = require('node:http');
const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const method = require('./../../bitcoinrpc/get_peer_info');

const credentials = {pass: 'pass', user: 'user'};
const {stringify} = JSON;
const testTimeout = 1000 * 5;

// Make a JSON-RPC response handler
const reply = (code, body) => (req, res) => res.writeHead(code).end(body);

// Start a server that answers every request the same way
const startServer = respond => {
  return new Promise(resolve => {
    const server = createServer(respond);

    // Stop the server and any connections still open to it
    const kill = () => {
      server.closeAllConnections();

      return server.close();
    };

    return server.listen(0, '127.0.0.1', () => {
      return resolve({kill, port: server.address().port});
    });
  });
};

const tests = [
  {
    args: {},
    description: 'Peers are returned with addresses and starting heights',
    expected: {
      peers: [{socket: '172.17.0.2:18444', starting_height: 3000}],
    },
    respond: reply(200, stringify({
      error: null,
      result: [{addr: '172.17.0.2:18444', startingheight: 3000}],
    })),
  },
  {
    args: {},
    description: 'No peers are returned when there are none',
    expected: {peers: []},
    respond: reply(200, stringify({error: null, result: []})),
  },
  {
    args: {},
    description: 'No peers are returned when the result is empty',
    expected: {peers: []},
    respond: reply(200, stringify({error: null, result: null})),
  },
  {
    args: {timeout: 50},
    description: 'A request that takes longer than the timeout is an error',
    error: [503, 'TimedOutWaitingForRpcResponse', {cmd: 'getpeerinfo'}],
    respond: () => {},
  },
  {
    args: {pass: undefined},
    description: 'An RPC password is expected',
    error: [400, 'ExpectedRpcPasswordToGetPeerInfo'],
  },
  {
    args: {port: undefined},
    description: 'An RPC port is expected',
    error: [400, 'ExpectedRpcPortNumberToGetPeerInfo'],
  },
  {
    args: {user: undefined},
    description: 'An RPC username is expected',
    error: [400, 'ExpectedRpcUsernameToGetPeerInfo'],
  },
];

// The test time limit is under the default RPC timeout, so it is passed on
tests.forEach(({args, description, error, expected, respond}) => {
  return test(description, {timeout: testTimeout}, async t => {
    const {kill, port} = await startServer(respond);

    t.after(kill);

    const call = method({port, ...credentials, ...args});

    if (!!error) {
      return await rejects(call, err => {
        deepEqual(err, error);

        return true;
      });
    }

    return deepEqual(await call, expected);
  });
});
