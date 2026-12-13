const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const method = require('./../../docker/proxy_address');

const tests = [
  {
    args: {directory: '/tmp/ldd-abc', platform: 'darwin'},
    description: 'The proxy is a socket in its private directory',
    expected: {
      host: 'unix:///tmp/ldd-abc/d.sock',
      is_too_long: false,
      path: '/tmp/ldd-abc/d.sock',
    },
  },
  {
    args: {directory: `/${'a'.repeat(90)}/ldd-abc`, platform: 'linux'},
    description: 'A socket path past the length limit is too long',
    expected: {
      host: `unix:///${'a'.repeat(90)}/ldd-abc/d.sock`,
      is_too_long: true,
      path: `/${'a'.repeat(90)}/ldd-abc/d.sock`,
    },
  },
  {
    args: {directory: 'C:\\Temp\\ldd-abc', platform: 'win32'},
    description: 'The proxy is a named pipe on Windows',
    expected: {
      host: 'npipe:////./pipe/ldd-abc',
      is_too_long: false,
      path: '\\\\.\\pipe\\ldd-abc',
    },
  },
];

tests.forEach(({args, description, expected}) => {
  return test(description, () => deepEqual(method(args), expected));
});
