const {deepEqual} = require('node:assert').strict;
const {rejects} = require('node:assert').strict;
const test = require('node:test');

const createNetwork = require('./../../docker/create_network');
const fakeDocker = require('./fake_docker');
const fastForward = require('./fast_forward');
const method = require('./../../docker/remove_run_dockers');
const {runVariable} = require('./../../docker/constants');
const spawnDockerImage = require('./../../docker/spawn_docker_image');

const image = 'example/daemon:1.0';
const run = 'ln-docker-daemons-run';

// Make a container and a network in the run, and a container outside of it
const makeDockers = async () => {
  process.env[runVariable] = run;

  await spawnDockerImage({image, arguments: [], ports: {}});
  await createNetwork({});

  delete process.env[runVariable];

  return await spawnDockerImage({image, arguments: [], ports: {}});
};

// Remove the run's Docker objects, then describe what is left
const remove = async args => {
  await makeDockers();

  await method({run});

  return {
    containers: args.fake.containers.filter(n => !n.is_removed).length,
    networks: args.fake.networks.filter(n => !n.is_removed).length,
  };
};

const tests = [
  {
    description: 'Containers and networks of the run are removed',
    docker: {},
    expected: {containers: 1, networks: 0},
  },
  {
    description: 'Containers that are already being removed are waited for',
    docker: {fail: {removes: 'conflict', removing: 3}},
    expected: {containers: 1, networks: 0},
  },
  {
    description: 'A network is removed once its containers have detached',
    docker: {fail: {used: 2}},
    expected: {containers: 1, networks: 0},
  },
  {
    description: 'A container that is never removed is an error in the end',
    docker: {fail: {removes: 'stuck'}},
    error: [503, 'UnexpectedErrorRemovingRunDocker'],
  },
  {
    description: 'A network that stays in use is an error in the end',
    docker: {fail: {used: Infinity}},
    error: [503, 'UnexpectedErrorRemovingRunNetwork'],
  },
  {
    description: 'A failure to list containers is returned',
    docker: {fail: {lists: 'containers'}},
    error: [503, 'UnexpectedErrorListingRunContainers'],
  },
  {
    description: 'A failure to remove a container is returned',
    docker: {fail: {removes: 'error'}},
    error: [503, 'UnexpectedErrorRemovingRunDocker'],
  },
  {
    description: 'A failure to list networks is returned',
    docker: {fail: {lists: 'networks'}},
    error: [503, 'UnexpectedErrorListingRunNetworks'],
  },
  {
    description: 'A failure to remove a network is returned',
    docker: {fail: {networks: 'remove'}},
    error: [503, 'UnexpectedErrorRemovingRunNetwork'],
  },
];

tests.forEach(({description, docker, error, expected}) => {
  return test(description, async t => {
    const fake = await fakeDocker({images: [image], ...docker});

    t.after(fake.kill);

    const run = () => remove({fake});

    if (!!error) {
      return await rejects(fastForward({run, context: t}), error);
    }

    return deepEqual(await fastForward({run, context: t}), expected);
  });
});

test('A run is expected', async () => {
  return await rejects(method({}), [400, 'ExpectedRunIdToRemoveRunDockers']);
});
