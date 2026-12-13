const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const fakeDocker = require('./fake_docker');
const method = require('./../../docker/create_network');

// Create a network, describe it, then remove it twice
const create = async args => {
  const res = await method({});

  const [network] = args.fake.networks;
  const created = !network.is_removed;

  await res.remove({});
  await res.remove({});

  return {
    created,
    is_named: res.network === network.Name,
    is_prefixed: res.network.startsWith('ln-docker-daemons-'),
    removed: args.fake.networks.filter(n => !!n.is_removed).length,
  };
};

// Create a network, then fail to remove it
const failRemoving = async () => {
  const res = await method({});

  return await res.remove({});
};

const tests = [
  {
    description: 'A network is created, and removing it again does nothing',
    docker: {},
    expected: {created: true, is_named: true, is_prefixed: true, removed: 1},
  },
  {
    description: 'A network is removed once its containers have detached',
    docker: {fail: {used: 2}},
    expected: {created: true, is_named: true, is_prefixed: true, removed: 1},
  },
  {
    description: 'A failure to create a network is returned',
    docker: {fail: {networks: 'create'}},
    error: [503, 'UnexpectedErrorCreatingDockerNetwork'],
  },
  {
    description: 'A failure to remove a network is returned',
    docker: {fail: {networks: 'remove'}},
    error: [503, 'UnexpectedErrorRemovingNetwork'],
    run: failRemoving,
  },
];

tests.forEach(({description, docker, error, expected, run}) => {
  return test(description, async t => {
    const fake = await fakeDocker(docker);

    t.after(fake.kill);

    const call = (run || create)({fake});

    if (!!error) {
      return await rejects(call, error);
    }

    return deepEqual(await call, expected);
  });
});
