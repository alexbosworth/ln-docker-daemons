const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const {getAddedNodeInfo} = require('./../bitcoinrpc');
const {getBlockchainInfo} = require('./../bitcoinrpc');
const {getPeerInfo} = require('./../bitcoinrpc');

const {isSafeInteger} = Number;
const timeout = 1000 * 5;

/** Check that a Bitcoin Core has the blocks of the headers a peer gave it

  {
    pass: <RPC Password String>
    port: <RPC Port Number>
    socket: <Peer Socket String>
    user: <RPC Username String>
  }

  @returns via cbk or Promise
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.pass) {
          return cbk([400, 'ExpectedRpcPasswordToCheckChainSynced']);
        }

        if (!args.port) {
          return cbk([400, 'ExpectedRpcPortToCheckChainSynced']);
        }

        if (!args.socket) {
          return cbk([400, 'ExpectedPeerSocketToCheckChainSynced']);
        }

        if (!args.user) {
          return cbk([400, 'ExpectedRpcUserToCheckChainSynced']);
        }

        return cbk();
      },

      // Get the actual address of the configured peer
      getAddedNode: ['validate', ({}, cbk) => {
        return getAddedNodeInfo({
          timeout,
          pass: args.pass,
          port: args.port,
          socket: args.socket,
          user: args.user,
        },
        cbk);
      }],

      // Get the height of the chain
      getInfo: ['validate', ({}, cbk) => {
        return getBlockchainInfo({
          timeout,
          pass: args.pass,
          port: args.port,
          user: args.user,
        },
        cbk);
      }],

      // Get the heights of the headers that the peers gave
      getPeers: ['getAddedNode', ({getAddedNode}, cbk) => {
        if (!getAddedNode.addresses.length) {
          return cbk([503, 'ExpectedPeerToSyncChainWith']);
        }

        return getPeerInfo({
          timeout,
          pass: args.pass,
          port: args.port,
          user: args.user,
        },
        cbk);
      }],

      // The chain has to have the blocks of the headers the peer gave
      check: [
        'getAddedNode',
        'getInfo',
        'getPeers',
        ({getAddedNode, getInfo, getPeers}, cbk) =>
      {
        const {addresses} = getAddedNode;

        // Bitcoin Core can report the original addnode argument in getpeerinfo
        const peer = getPeers.peers.find(n => {
          return n.socket === args.socket || addresses.includes(n.socket);
        });

        // Exit early when the peer has not connected yet
        if (!peer) {
          return cbk([503, 'ExpectedPeerToSyncChainWith']);
        }

        // Bitcoin Core 32 has no starting height of a peer, so its synced
        // headers are used, which are at least that height once synced
        const height = peer.synced_headers;

        // Bitcoin Core shows -1 until the peer has given it headers
        if (!isSafeInteger(height) || height < 0) {
          return cbk([503, 'ExpectedPeerToAdvertiseItsChainHeight']);
        }

        if (getInfo.blocks < height) {
          return cbk([503, 'ExpectedChainToHaveTheBlocksOfItsPeer']);
        }

        return cbk();
      }],
    },
    returnResult({reject, resolve}, cbk));
  });
};
