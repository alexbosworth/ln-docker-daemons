const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const fakeDocker = require('./fake_docker');

test('A request the fake does not know is not found', async t => {
  const docker = await fakeDocker({});

  t.after(docker.kill);

  const url = process.env.DOCKER_HOST.replace('tcp://', 'http://');

  const res = await fetch(`${url}/unknown`);

  return deepEqual(res.status, 404);
});

test('An archive with a header that is not valid is refused', async t => {
  const docker = await fakeDocker({});

  t.after(docker.kill);

  const url = process.env.DOCKER_HOST.replace('tcp://', 'http://');

  const created = await fetch(`${url}/containers/create`, {
    body: JSON.stringify({HostConfig: {}, Image: 'image'}),
    method: 'POST',
  });

  const {Id} = await created.json();

  const res = await fetch(`${url}/containers/${Id}/archive?path=/`, {
    body: Buffer.alloc(1024, 'a'),
    method: 'PUT',
  });

  return deepEqual(res.status, 400);
});
