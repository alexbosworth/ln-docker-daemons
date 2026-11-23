const addPeer = require('./add_peer');
const createWallet = require('./create_wallet');
const generateToAddress = require('./generate_to_address');
const getAddedNodeInfo = require('./get_added_node_info');
const getBlockInfo = require('./get_block_info');
const getBlockchainInfo = require('./get_blockchain_info');
const getPeerInfo = require('./get_peer_info');

module.exports = {
  addPeer,
  createWallet,
  generateToAddress,
  getAddedNodeInfo,
  getBlockInfo,
  getBlockchainInfo,
  getPeerInfo,
};
