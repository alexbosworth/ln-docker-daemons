const {createServer} = require('node:http');
const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const method = require('./../../bitcoinrpc/create_wallet');

const credentials = {pass: 'pass', user: 'user'};
const wallet = 'wallet';
const {stringify} = JSON;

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
    description: 'A wallet is created',
    respond: reply(200, stringify({
      error: null,
      result: {name: 'wallet'},
    })),
  },
  {
    description: 'JSON-RPC errors are returned',
    error: [
      503,
      'UnexpectedErrorFromRpcCommand',
      {cmd: 'createwallet', code: -4, message: 'Wallet already exists'},
    ],
    respond: reply(500, stringify({
      error: {code: -4, message: 'Wallet already exists'},
      result: null,
    })),
  },
  {
    args: {pass: undefined},
    description: 'An RPC password is expected',
    error: [400, 'ExpectedRpcPasswordToCreateWallet'],
  },
  {
    args: {port: undefined},
    description: 'An RPC port is expected',
    error: [400, 'ExpectedRpcPortNumberToCreateWallet'],
  },
  {
    args: {user: undefined},
    description: 'An RPC username is expected',
    error: [400, 'ExpectedRpcUsernameToCreateWallet'],
  },
  {
    args: {wallet: undefined},
    description: 'A wallet name is expected',
    error: [400, 'ExpectedWalletNameToCreateWallet'],
  },
];

tests.forEach(({args, description, error, respond}) => {
  return test(description, async t => {
    const {kill, port} = await startServer(respond);

    t.after(kill);

    const call = method({port, wallet, ...credentials, ...args});

    if (!!error) {
      return await rejects(call, err => {
        deepEqual(err, error);

        return true;
      });
    }

    return deepEqual(await call, undefined);
  });
});
