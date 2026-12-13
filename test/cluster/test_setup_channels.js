const {deepEqual} = require('node:assert').strict;
const {fail} = require('node:assert').strict;
const test = require('node:test');

const fakeLnd = require('./../setup/fake_lnd');
const fastForward = require('./../docker/fast_forward');
const method = require('./../../cluster/setup_channels');

const {address} = fakeLnd;
const {channel} = fakeLnd;
const failure = [503, 'GenerateFailure'];
const generateAddress = 'generate_address';
const nodeId = i => `02${String(i).padStart(64, '0')}`;
const normal = {listed: [true], pending: [true], policies: [true]};
const opened = n => ({...channel, ...n});
const publicOpen = {capacity: 1e6, is_private: false, push: 0};
const settleMs = 10000;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Public channels with nothing given, from each node to the next
const line = [
  {capacity: 1e6, from: 0, give_tokens: 0, is_private: false, to: 1},
  {capacity: 1e6, from: 1, give_tokens: 0, is_private: false, to: 2},
];

// A public channel, then a private channel that gives some to its partner
const mixed = [
  {capacity: 1e6, from: 0, give_tokens: 0, is_private: false, to: 1},
  {capacity: 2e6, from: 1, give_tokens: 5e5, is_private: true, to: 2},
];

// Make nodes with fake LNDs, where only the first node can mine
const makeNodes = args => {
  const fakes = [...Array(args.size)].map(() => {
    return fakeLnd({...normal, ...args.lnd});
  });

  const generated = [];

  const generateToAddress = (request, cbk) => {
    generated.push(request);

    if (request.count === args.failing_count) {
      return cbk(failure);
    }

    return cbk(null, []);
  };

  const nodes = fakes.map((fake, i) => ({
    chain: {generateToAddress: !i ? generateToAddress : fail},
    id: nodeId(i),
    lnd: fake.lnd,
    socket: `172.17.0.${i + 2}:9735`,
  }));

  return {fakes, generated, nodes};
};

// Set up channels, then let the clock run on to see what is asked after
const setup = async args => {
  const {fakes, generated, nodes} = makeNodes(args);

  const requests = () => fakes.flatMap(n => n.requests);

  const res = await method({
    nodes,
    channels: args.channels,
    generate_address: generateAddress,
  })
  .then(channels => ({channels}), error => ({error}));

  const asked = requests().length;

  await wait(settleMs);

  return {
    ...res,
    generated,
    late: requests().length - asked,
    methods: [...new Set(requests().map(n => n.method))].sort(),
    opened: fakes.map(({requests}) => requests
      .filter(n => n.method === 'openChannel')
      .map(n => n.request.node_pubkey.toString('hex'))),
    opens: fakes.flatMap(({requests}) => requests
      .filter(n => n.method === 'openChannel')
      .map(n => ({
        capacity: Number(n.request.local_funding_amount),
        is_private: n.request.private,
        push: Number(n.request.push_sat || 0),
      }))),
    policies: fakes.map(({requests}) => {
      return requests.filter(n => n.method === 'getChanInfo').length;
    }),
  };
};

const tests = [
  {
    args: {channels: line, size: 3},
    description: 'Channels open at the same time after mining once',
    expected: {
      channels: [opened(line[0]), opened(line[1])],
      generated: [
        {address, count: 1},
        {address, count: 1},
        {address: generateAddress, count: 100},
        {address: generateAddress, count: 6},
      ],
      late: 0,
      methods: [
        'connectPeer',
        'getChanInfo',
        'getTransaction',
        'listChannels',
        'listUnspent',
        'newAddress',
        'openChannel',
        'pendingChannels',
        'publishTransaction',
      ],
      opened: [[nodeId(1)], [nodeId(2)], []],
      opens: [publicOpen, publicOpen],
      policies: [1, 2, 1],
    },
  },
  {
    args: {
      lnd: {
        connects: [null, true],
        listed: [null, false, true],
        opens: [null, true],
        pending: [null, false, true],
        policies: [null, false, true],
        transactions: [null, true],
        utxos: [null, null, false, true],
      },
      channels: line,
      size: 3,
    },
    description: 'Nodes that are not ready yet are waited for',
    expected: {
      channels: [opened(line[0]), opened(line[1])],
      generated: [
        {address, count: 1},
        {address, count: 1},
        {address: generateAddress, count: 100},
        {address: generateAddress, count: 6},
      ],
      late: 0,
      methods: [
        'connectPeer',
        'getChanInfo',
        'getTransaction',
        'listChannels',
        'listUnspent',
        'newAddress',
        'openChannel',
        'pendingChannels',
        'publishTransaction',
      ],
      opened: [[nodeId(1), nodeId(1)], [nodeId(2), nodeId(2)], []],
      opens: [publicOpen, publicOpen, publicOpen, publicOpen],
      policies: [3, 4, 3],
    },
  },
  {
    args: {
      failing_count: 100,
      lnd: {connects: [null]},
      channels: line,
      size: 3,
    },
    description: 'A failure stops the retries of every step',
    expected: {
      error: failure,
      generated: [
        {address, count: 1},
        {address, count: 1},
        {address: generateAddress, count: 100},
      ],
      late: 0,
      methods: ['connectPeer', 'newAddress'],
      opened: [[], [], []],
      opens: [],
      policies: [0, 0, 0],
    },
  },
  {
    args: {channels: mixed, size: 3},
    description: 'Each channel opens with its own settings',
    expected: {
      channels: [opened(mixed[0]), opened(mixed[1])],
      generated: [
        {address, count: 1},
        {address, count: 1},
        {address: generateAddress, count: 100},
        {address: generateAddress, count: 6},
      ],
      late: 0,
      methods: [
        'connectPeer',
        'getChanInfo',
        'getTransaction',
        'listChannels',
        'listUnspent',
        'newAddress',
        'openChannel',
        'pendingChannels',
        'publishTransaction',
      ],
      opened: [[nodeId(1)], [nodeId(2)], []],
      opens: [
        {capacity: 1e6, is_private: false, push: 0},
        {capacity: 2e6, is_private: true, push: 5e5},
      ],
      // Both nodes of each channel check that they know both policies
      policies: [1, 2, 1],
    },
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, async t => {
    const run = () => setup(args);

    return deepEqual(await fastForward({run, context: t}), expected);
  });
});
