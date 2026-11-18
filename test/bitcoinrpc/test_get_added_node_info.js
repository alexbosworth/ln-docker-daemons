const {createServer} = require('node:http');
const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const method = require('./../../bitcoinrpc/get_added_node_info');

const credentials = {pass: 'pass', user: 'user'};
const node = '172.17.0.2';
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
    description: 'The connected addresses of an added node are returned',
    expected: {addresses: ['172.17.0.2:18444']},
    respond: reply(200, stringify({
      error: null,
      result: [{
        addednode: node,
        addresses: [{address: '172.17.0.2:18444', connected: 'outbound'}],
        connected: true,
      }],
    })),
  },
  {
    args: {},
    description: 'Addresses without an address are left out',
    expected: {addresses: []},
    respond: reply(200, stringify({
      error: null,
      result: [{addednode: node, addresses: [{}], connected: true}],
    })),
  },
  {
    args: {},
    description: 'A connected node without addresses has no addresses',
    expected: {addresses: []},
    respond: reply(200, stringify({
      error: null,
      result: [{addednode: node, connected: true}],
    })),
  },
  {
    args: {},
    description: 'A node that is not connected has no addresses',
    expected: {addresses: []},
    respond: reply(200, stringify({
      error: null,
      result: [{addednode: node, connected: false}],
    })),
  },
  {
    args: {},
    description: 'An empty result has no addresses',
    expected: {addresses: []},
    respond: reply(200, stringify({error: null, result: null})),
  },
  {
    args: {pass: undefined},
    description: 'An RPC password is expected',
    error: [400, 'ExpectedRpcPasswordToGetAddedNodeInfo'],
  },
  {
    args: {port: undefined},
    description: 'An RPC port is expected',
    error: [400, 'ExpectedRpcPortToGetAddedNodeInfo'],
  },
  {
    args: {socket: undefined},
    description: 'A node socket is expected',
    error: [400, 'ExpectedSocketToGetAddedNodeInfo'],
  },
  {
    args: {user: undefined},
    description: 'An RPC username is expected',
    error: [400, 'ExpectedRpcUserToGetAddedNodeInfo'],
  },
];

// The test time limit is under the default RPC timeout, so it is passed on
tests.forEach(({args, description, error, expected, respond}) => {
  return test(description, {timeout: testTimeout}, async t => {
    const {kill, port} = await startServer(respond);

    t.after(kill);

    const call = method({port, socket: node, ...credentials, ...args});

    if (!!error) {
      return await rejects(call, err => {
        deepEqual(err, error);

        return true;
      });
    }

    return deepEqual(await call, expected);
  });
});
