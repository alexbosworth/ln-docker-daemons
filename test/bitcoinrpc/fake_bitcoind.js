const {createHmac} = require('node:crypto');
const {createServer} = require('node:http');

const deriveHmac = (s, p) => createHmac('sha256', s).update(p).digest('hex');
const hashAt = height => height.toString(16).padStart(64, '0');
const infoCalls = calls => calls.filter(n => n === 'getblockchaininfo').length;
const peerCalls = calls => calls.filter(n => n === 'getpeerinfo').length;
const localhost = '127.0.0.1';
const {parse} = JSON;
const pauseMs = 150;
const {stringify} = JSON;

// Check credentials against an rpcauth the way Bitcoin Core does
const isAuthorized = args => {
  const [, encoded] = args.authorization.split(' ');
  const [user, pass] = Buffer.from(encoded, 'base64').toString().split(':');
  const [, salt] = args.auth.split(/[:$]/);

  return args.auth === `${user}:${salt}$${deriveHmac(salt, pass)}`;
};

/** Start a fake bitcoind JSON-RPC server with a chain of blocks

  {
    addresses: [<Coinbase Address of Block at Height Index + 1 String>]
    [added_nodes]: {
      <Added Node Socket String>: <Connected Socket String or Null>
    }
    [auth]: <Only Answer Credentials Matching RPC Auth String>
    [failing_count]: <Reject Requests to Mine This Many Blocks Number>
    [generate]: <First Generate Call Behavior String>
    [is_failing_info]: <Fail Chain Info Calls After the First Bool>
    [is_refusing_peers]: <Fail Requests to Add a Peer Bool>
    [is_refusing_wallets]: <Fail Requests to Create a Wallet Bool>
    [is_unsynced]: <Peers Are Ahead of the Chain Bool>
    [port]: <Listen Port Number>
    [unadvertised_calls]: <Show Peer Heights as -1 For This Many Calls Number>
  }

  Generate behaviors are:
  error: return a JSON-RPC error
  lose: drop the connection without mining
  mine_error: mine all but the last block, then return a JSON-RPC error
  mine_garble: mine, then return an unparseable response
  mine_lose: mine, then drop the connection
  refuse: refuse connections for a moment after the first chain info call
  unauthorized: return an empty 401 response

  @returns via Promise
  {
    addresses: [<Coinbase Address String>]
    calls: [<Called Method String>]
    [is_paused]: <Stopped Listening After First Chain Info Call Bool>
    kill: <Stop Server Function> () => {}
    peers: [<Added Peer Socket String>]
    port: <Listen Port Number>
    wallets: [<Created Wallet Name String>]
  }
*/
module.exports = args => {
  const addresses = [...args.addresses];
  const calls = [];
  const peers = [];
  const wallets = [];
  const started = {addresses, calls, peers, wallets};

  // Mine blocks onto the chain and return their hashes
  const mine = ([count, address]) => [...Array(count)].map(() => {
    addresses.push(address);

    return hashAt(addresses.length);
  });

  // Make the result or error for a method
  const execute = ({method, params}) => {
    switch (method) {
    case 'addnode':
      if (!!args.is_refusing_peers) {
        return {error: {code: -1, message: 'Cannot add the peer'}};
      }

      peers.push(params[0]);

      return {result: null};

    case 'createwallet':
      if (!!args.is_refusing_wallets) {
        return {error: {code: -4, message: 'Cannot create the wallet'}};
      }

      wallets.push(params[0]);

      return {result: {name: params[0]}};

    case 'getaddednodeinfo': {
      const [node] = params;
      const address = (args.added_nodes || {})[node];

      if (address === undefined && !peers.includes(node)) {
        return {error: {code: -24, message: 'Node has not been added'}};
      }

      if (address === null) {
        return {result: [{addednode: node, connected: false}]};
      }

      return {
        result: [{
          addednode: node,
          addresses: [{address: address || node, connected: 'outbound'}],
          connected: true,
        }],
      };
    }

    case 'getblock': {
      const height = parseInt(params[0], 16);
      const vout = [{scriptPubKey: {address: addresses[height - 1]}}];

      return {result: {hash: params[0], tx: [{vout}]}};
    }

    case 'getblockchaininfo':
      // Exit early when chain info fails after the first call
      if (!!args.is_failing_info && infoCalls(calls) > 1) {
        return {error: {code: -1, message: 'Cannot get chain info'}};
      }

      return {result: {blocks: addresses.length}};

    case 'getpeerinfo': {
      // Unsynced peers had more blocks than the chain when they connected
      const synced = addresses.length + (!!args.is_unsynced ? 1 : 0);

      // Bitcoin Core shows -1 until a peer has said what its height is
      const unadvertised = args.unadvertised_calls || 0;

      const height = peerCalls(calls) <= unadvertised ? -1 : synced;

      return {result: peers.map(addr => ({addr, startingheight: height}))};
    }

    case 'getblockhash':
      if (params[0] > addresses.length) {
        return {error: {code: -8, message: 'Block height out of range'}};
      }

      return {result: hashAt(params[0])};

    case 'generatetoaddress':
      return {result: mine(params)};

    default:
      return {error: {code: -32601, message: 'Method not found'}};
    }
  };

  const server = createServer((req, res) => {
    const chunks = [];

    req.on('data', chunk => chunks.push(chunk));

    return req.on('end', () => {
      const {authorization} = req.headers;

      // Close each connection after answering so no idle connection lingers
      res.setHeader('Connection', 'close');

      // Bitcoin Core refuses requests without the credentials of its rpcauth
      if (!!args.auth && !isAuthorized({authorization, auth: args.auth})) {
        return res.writeHead(401).end();
      }

      const {method, params} = parse(Buffer.concat(chunks).toString());

      calls.push(method);

      const isFirstGenerate = method === 'generatetoaddress' &&
        calls.filter(n => n === 'generatetoaddress').length === 1;

      const isFirstInfo = method === 'getblockchaininfo' &&
        calls.filter(n => n === 'getblockchaininfo').length === 1;

      // Stop listening so the next call is refused
      if (isFirstInfo && args.generate === 'refuse') {
        started.is_paused = true;

        server.close(() => {
          return setTimeout(() => {
            // Stay closed when the server was closed while paused
            if (!!started.is_closed) {
              return;
            }

            return server.listen(started.port, localhost);
          },
          pauseMs);
        });
      }

      // Reject requests to mine a particular number of blocks
      if (method === 'generatetoaddress' && params[0] === args.failing_count) {
        const error = {code: -1, message: 'Cannot mine that many blocks'};

        return res.writeHead(500).end(stringify({error, result: null}));
      }

      // Fail the first generate call in the requested way
      if (isFirstGenerate && args.generate === 'error') {
        const error = {code: -5, message: 'Invalid address'};

        return res.writeHead(500).end(stringify({error, result: null}));
      }

      if (isFirstGenerate && args.generate === 'lose') {
        return res.socket.destroy();
      }

      if (isFirstGenerate && args.generate === 'mine_error') {
        const error = {
          code: -32603,
          message: 'ProcessNewBlock, block not accepted',
        };

        mine([params[0] - 1, params[1]]);

        return res.writeHead(500).end(stringify({error, result: null}));
      }

      if (isFirstGenerate && args.generate === 'mine_garble') {
        mine(params);

        return res.writeHead(200).end('{"result": [');
      }

      if (isFirstGenerate && args.generate === 'unauthorized') {
        return res.writeHead(401).end();
      }

      if (isFirstGenerate && args.generate === 'mine_lose') {
        mine(params);

        return res.socket.destroy();
      }

      const {error, result} = execute({method, params});

      const code = !!error ? 500 : 200;

      return res.writeHead(code).end(stringify({error, result}));
    });
  });

  return new Promise(resolve => {
    return server.listen(args.port || 0, localhost, () => {
      started.kill = () => {
        started.is_closed = true;

        server.closeAllConnections();

        return server.close();
      };
      started.port = server.address().port;

      return resolve(started);
    });
  });
};

module.exports.hashAt = hashAt;
module.exports.pauseMs = pauseMs;
