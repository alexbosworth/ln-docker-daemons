const {addPeer} = require('lightning');
const asyncAuto = require('async/auto');
const asyncEach = require('async/each');
const asyncEachSeries = require('async/eachSeries');
const asyncMap = require('async/map');
const {broadcastChainTransaction} = require('lightning');
const {createChainAddress} = require('lightning');
const {getChainTransaction} = require('lightning');
const {getChannel} = require('lightning');
const {getChannels} = require('lightning');
const {getPendingChannels} = require('lightning');
const {getUtxos} = require('lightning');
const {openChannel} = require('lightning');
const {returnResult} = require('asyncjs-util');

const retryUnlessStopped = require('./retry_unless_stopped');

const confCount = 6;
const connectRetry = {interval: 100, times: 1500};
const defaultFee = 1e3;
const fundsRetry = {interval: 10, times: 3000};
const maturity = 100;
const minerIndex = 0;
const openRetry = {interval: 100, times: 1500};
const openedRetry = {interval: 20, times: 10000};
const pendingRetry = {interval: 10, times: 20000};
const relayRetry = {interval: 10, times: 3000};
const retryCount = 1;
const retryDelay = 1;

/** Open channels between pairs of cluster nodes at the same time

  {
    channels: [{
      capacity: <Channel Capacity Tokens Number>
      from: <Opening Node Index Number>
      give_tokens: <Tokens to Give to the Partner Number>
      is_private: <Channel Is Not Announced to the Network Bool>
      to: <Partner Node Index Number>
    }]
    generate_address: <Mine Blocks Without Funding a Node to Address String>
    nodes: [{
      chain: {
        generateToAddress: <Generate Blocks Function> ({address, count}, cbk)
      }
      id: <Node Public Key Hex String>
      lnd: <Authenticated LND API Object>
      socket: <Node P2P Socket String>
    }]
  }

  @returns via cbk or Promise
  [{
    capacity: <Channel Capacity Tokens Number>
    from: <Opening Node Index Number>
    give_tokens: <Tokens Given to the Partner Number>
    id: <Standard Format Channel Id String>
    is_private: <Channel Is Not Announced to the Network Bool>
    to: <Partner Node Index Number>
    transaction_id: <Funding Transaction Id Hex String>
    transaction_vout: <Funding Transaction Output Index Number>
  }]
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    const miner = args.nodes[minerIndex];
    const stop = {};

    // Every block is mined on one chain so that the chains never fork
    const mine = (request, cbk) => {
      return miner.chain.generateToAddress(request, err => cbk(err));
    };

    return asyncAuto({
      // Get an address for each opening node to mine its funds to
      addresses: cbk => {
        return asyncMap(args.channels, ({from}, cbk) => {
          return createChainAddress({lnd: args.nodes[from].lnd}, cbk);
        },
        cbk);
      },

      // Connect the nodes of each pair while funds are mined
      connect: cbk => {
        return asyncEach(args.channels, ({from, to}, cbk) => {
          return retryUnlessStopped({
            ...connectRetry,
            stop,
            task: cbk => {
              return addPeer({
                lnd: args.nodes[from].lnd,
                public_key: args.nodes[to].id,
                retry_count: retryCount,
                retry_delay: retryDelay,
                socket: args.nodes[to].socket,
              },
              cbk);
            },
          },
          cbk);
        },
        cbk);
      },

      // Mine one coinbase output to each opening node
      fund: ['addresses', ({addresses}, cbk) => {
        return asyncEachSeries(addresses, ({address}, cbk) => {
          return mine({address, count: 1}, cbk);
        },
        cbk);
      }],

      // Mine once to mature the coinbase outputs of every opening node
      mature: ['fund', ({}, cbk) => {
        return mine({address: args.generate_address, count: maturity}, cbk);
      }],

      // Wait for every opening node to see its funds
      funded: ['mature', ({}, cbk) => {
        return asyncEach(args.channels, ({from}, cbk) => {
          return retryUnlessStopped({
            ...fundsRetry,
            stop,
            task: cbk => {
              return getUtxos({lnd: args.nodes[from].lnd}, (err, res) => {
                if (!!err) {
                  return cbk(err);
                }

                if (!res.utxos.length) {
                  return cbk([503, 'ExpectedFundsToOpenClusterChannel']);
                }

                return cbk();
              });
            },
          },
          cbk);
        },
        cbk);
      }],

      // Open all the channels at the same time
      open: ['connect', 'funded', ({}, cbk) => {
        return asyncMap(args.channels, (channel, cbk) => {
          return retryUnlessStopped({
            ...openRetry,
            stop,
            task: cbk => {
              return openChannel({
                chain_fee_tokens_per_vbyte: defaultFee,
                give_tokens: channel.give_tokens,
                is_private: channel.is_private,
                lnd: args.nodes[channel.from].lnd,
                local_tokens: channel.capacity,
                partner_public_key: args.nodes[channel.to].id,
              },
              (err, res) => {
                if (!!err) {
                  return cbk(err);
                }

                return cbk(null, {
                  capacity: channel.capacity,
                  from: channel.from,
                  give_tokens: channel.give_tokens,
                  is_private: channel.is_private,
                  to: channel.to,
                  transaction_id: res.transaction_id,
                  transaction_vout: res.transaction_vout,
                });
              });
            },
          },
          cbk);
        },
        cbk);
      }],

      // Wait for every channel to be pending
      pending: ['open', ({open}, cbk) => {
        return asyncEach(open, (opening, cbk) => {
          return retryUnlessStopped({
            ...pendingRetry,
            stop,
            task: cbk => {
              return getPendingChannels({
                lnd: args.nodes[opening.from].lnd,
              },
              (err, res) => {
                if (!!err) {
                  return cbk(err);
                }

                const isPending = res.pending_channels.find(n => {
                  return n.transaction_id === opening.transaction_id;
                });

                if (!isPending) {
                  return cbk([503, 'ExpectedPendingClusterChannel']);
                }

                return cbk();
              });
            },
          },
          cbk);
        },
        cbk);
      }],

      // Give each funding transaction to the mining chain so blocks include it
      relay: ['open', 'pending', ({open}, cbk) => {
        // Funding from the node that mines is already on the mining chain
        const relaying = open.filter(n => n.from !== minerIndex);

        return asyncEach(relaying, (opening, cbk) => {
          return retryUnlessStopped({
            ...relayRetry,
            stop,
            task: cbk => {
              return getChainTransaction({
                id: opening.transaction_id,
                lnd: args.nodes[opening.from].lnd,
              },
              (err, res) => {
                if (!!err) {
                  return cbk(err);
                }

                return broadcastChainTransaction({
                  lnd: miner.lnd,
                  transaction: res.transaction,
                },
                err => cbk(err));
              });
            },
          },
          cbk);
        },
        cbk);
      }],

      // Confirm all the channels with one batch of blocks
      confirm: ['relay', ({}, cbk) => {
        return mine({address: args.generate_address, count: confCount}, cbk);
      }],

      // Wait for every channel to be listed as open
      listed: ['confirm', 'open', ({open}, cbk) => {
        return asyncMap(open, (opening, cbk) => {
          return retryUnlessStopped({
            ...openedRetry,
            stop,
            task: cbk => {
              return getChannels({
                lnd: args.nodes[opening.from].lnd,
              },
              (err, res) => {
                if (!!err) {
                  return cbk(err);
                }

                const channel = res.channels.find(n => {
                  const tx = n.transaction_id === opening.transaction_id;

                  return tx && n.transaction_vout === opening.transaction_vout;
                });

                if (!channel) {
                  return cbk([503, 'ExpectedOpenClusterChannel']);
                }

                return cbk(null, {...opening, id: channel.id});
              });
            },
          },
          cbk);
        },
        cbk);
      }],

      // Wait for both nodes of every channel to know the policies of both.
      // A private channel is in the graph of its two nodes only, and each
      // gets the policy of the other sent directly instead of by gossip.
      policies: ['listed', ({listed}, cbk) => {
        const checks = listed.flatMap(channel => [
          {id: channel.id, lnd: args.nodes[channel.from].lnd},
          {id: channel.id, lnd: args.nodes[channel.to].lnd},
        ]);

        return asyncEach(checks, (check, cbk) => {
          return retryUnlessStopped({
            ...openedRetry,
            stop,
            task: cbk => {
              return getChannel({
                id: check.id,
                lnd: check.lnd,
              },
              (err, res) => {
                if (!!err) {
                  return cbk(err);
                }

                if (!!res.policies.find(n => !n.cltv_delta)) {
                  return cbk([503, 'ExpectedClusterChannelPolicies']);
                }

                return cbk();
              });
            },
          },
          cbk);
        },
        cbk);
      }],

      // The channels are ready once both nodes know both policies
      channels: ['listed', 'policies', ({listed}, cbk) => cbk(null, listed)],
    },
    (err, res) => {
      // Stop the retries of other steps so nothing keeps running
      stop.is_stopped = !!err;

      return returnResult({reject, resolve, of: 'channels'}, cbk)(err, res);
    });
  });
};
