const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const fakeBitcoind = require('./../bitcoinrpc/fake_bitcoind');
const method = require('./../../loop/check_chain_synced');

const credentials = {pass: 'pass', socket: '172.17.0.2', user: 'user'};
const hostname = 'bitcoin:18444';
const ipv6Socket = '[fd00::2]:18444';
const never = Infinity;
const otherPort = '172.17.0.2:28444';
const peerSocket = '172.17.0.2:18444';

// Check a fake chain that has peers, then stop the chain
const checkChain = async args => {
  const rpc = {...credentials, ...args.rpc};
  const connected = args.connected === undefined ? peerSocket : args.connected;

  const bitcoind = await fakeBitcoind({
    added_nodes: {[rpc.socket]: connected},
    addresses: ['genesis'],
    is_unsynced: args.is_unsynced,
    unadvertised_calls: args.unadvertised_calls,
  });

  args.context.after(bitcoind.kill);

  bitcoind.peers.push(...args.peers);

  return await method({port: bitcoind.port, ...rpc});
};

const tests = [
  {
    args: {peers: [peerSocket]},
    description: 'A bare IP matches the connected peer at the assigned port',
  },
  {
    args: {peers: [peerSocket], rpc: {socket: hostname}},
    description: 'A hostname matches the address reported by Bitcoin Core',
  },
  {
    args: {peers: [hostname], rpc: {socket: hostname}},
    description: 'Bitcoin Core can report the configured hostname as the peer',
  },
  {
    args: {
      connected: ipv6Socket,
      peers: [ipv6Socket],
      rpc: {socket: '[FD00:0:0:0:0:0:0:2]:18444'},
    },
    description: 'Bitcoin Core supplies the canonical IPv6 peer address',
  },
  {
    args: {connected: otherPort, peers: [otherPort], rpc: {socket: otherPort}},
    description: 'A peer on a custom port matches its connected address',
  },
  {
    args: {peers: [otherPort]},
    description: 'A bare IP does not match another peer on the same host',
    error: [503, 'ExpectedPeerToSyncChainWith'],
  },
  {
    args: {peers: [otherPort], rpc: {socket: peerSocket}},
    description: 'A peer on the host at another port is not the given peer',
    error: [503, 'ExpectedPeerToSyncChainWith'],
  },
  {
    args: {connected: null, peers: [otherPort]},
    description: 'The configured peer is required to be connected',
    error: [503, 'ExpectedPeerToSyncChainWith'],
  },
  {
    args: {is_unsynced: true, peers: [peerSocket]},
    description: 'A chain without the blocks of its peer is not synced',
    error: [503, 'ExpectedChainToHaveTheBlocksOfItsPeer'],
  },
  {
    args: {peers: [peerSocket], unadvertised_calls: never},
    description: 'A peer that has not given its headers is not synced with',
    error: [503, 'ExpectedPeerToAdvertiseItsChainHeight'],
  },
  {
    args: {peers: []},
    description: 'A chain without peers is not synced',
    error: [503, 'ExpectedPeerToSyncChainWith'],
  },
  {
    args: {peers: ['172.17.0.5']},
    description: 'A chain without the given peer is not synced',
    error: [503, 'ExpectedPeerToSyncChainWith'],
  },
  {
    args: {peers: [undefined]},
    description: 'A peer without an address is not the given peer',
    error: [503, 'ExpectedPeerToSyncChainWith'],
  },
  {
    args: {peers: [], rpc: {pass: undefined}},
    description: 'An RPC password is expected',
    error: [400, 'ExpectedRpcPasswordToCheckChainSynced'],
  },
  {
    args: {peers: [], rpc: {port: undefined}},
    description: 'An RPC port is expected',
    error: [400, 'ExpectedRpcPortToCheckChainSynced'],
  },
  {
    args: {peers: [], rpc: {socket: undefined}},
    description: 'A peer socket is expected',
    error: [400, 'ExpectedPeerSocketToCheckChainSynced'],
  },
  {
    args: {peers: [], rpc: {user: undefined}},
    description: 'An RPC user is expected',
    error: [400, 'ExpectedRpcUserToCheckChainSynced'],
  },
];

tests.forEach(({args, description, error}) => {
  return test(description, async t => {
    if (!!error) {
      return await rejects(checkChain({...args, context: t}), error);
    }

    return deepEqual(await checkChain({...args, context: t}), undefined);
  });
});
