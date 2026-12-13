const {equal} = require('node:assert').strict;
const {notEqual} = require('node:assert').strict;
const test = require('node:test');

const templateKey = require('./../../cluster/template_key');

const key = args => templateKey(args).key;

// Tests use the default image versions, whatever is set for the shell
delete process.env.DOCKER_BITCOIND_VERSION;
delete process.env.DOCKER_LND_VERSION;

test('A capacity and the same channels one by one share a template', () => {
  const channels = [{capacity: 1e6}, {capacity: 1e6}];

  return equal(key({capacity: 1e6, size: 3}), key({channels, size: 3}));
});

test('Channel settings left out are the same as their defaults', () => {
  const given = [{capacity: 1e6, give_tokens: 0, is_private: false}];

  return equal(key({channels: given, size: 2}), key({capacity: 1e6, size: 2}));
});

const different = [
  {
    description: 'Channels that give to their partner have their own template',
    channels: [{capacity: 1e6, give_tokens: 1e5}],
  },
  {
    description: 'Private channels have their own template',
    channels: [{capacity: 1e6, is_private: true}],
  },
  {
    description: 'Channels of another capacity have their own template',
    channels: [{capacity: 2e6}],
  },
  {
    description: 'A cluster without channels has its own template',
    channels: [],
  },
];

different.forEach(({channels, description}) => {
  return test(description, () => {
    return notEqual(key({channels, size: 2}), key({capacity: 1e6, size: 2}));
  });
});

test('Channels in another order have their own template', () => {
  const first = [{capacity: 1e6, is_private: true}, {capacity: 1e6}];
  const second = [{capacity: 1e6}, {capacity: 1e6, is_private: true}];

  const size = 3;

  return notEqual(key({size, channels: first}), key({size, channels: second}));
});

test('A single node asked for no channels is a single node', () => {
  return equal(key({channels: []}), key({}));
});

test('Another Bitcoin Core version has its own template', t => {
  const usual = key({});

  t.after(() => delete process.env.DOCKER_BITCOIND_VERSION);

  process.env.DOCKER_BITCOIND_VERSION = '29.0';

  return notEqual(key({}), usual);
});
