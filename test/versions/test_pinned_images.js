const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const {dockerBitcoindImage} = require('./../../bitcoind/constants');
const {dockerEclairBitcoindImage} = require('./../../eclair/constants');
const {dockerEclairImage} = require('./../../eclair/constants');
const {dockerLndImage} = require('./../../lnd/constants');
const {dockerLoopServerImage} = require('./../../loop/constants');
const pinnedImages = require('./../../versions/pinned_images');

test('Every default image is checked', () => {
  const {images} = pinnedImages({});

  return deepEqual(images.map(n => n.image), [
    dockerLndImage,
    dockerBitcoindImage,
    dockerEclairImage,
    dockerEclairBitcoindImage,
    dockerLoopServerImage,
  ]);
});
