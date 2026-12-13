const childProcess = require('node:child_process');

const fakeApis = require('./fake_apis');
const fakeNpm = require('./fake_npm');

const scenario = process.env.LN_DOCKER_DAEMONS_FAKE_VERSIONS;

// What the fake npm and APIs answer in each scenario
const scenarios = {
  current: {apis: {}, npm: {}},
  fails: {apis: {}, is_down: true, npm: {}},
  outdated: {
    apis: {},
    npm: {outdated: {lightning: {current: '14.2.0', latest: '14.3.0'}}},
  },
};

// Loaded with --require, so the check versions script uses the fakes. Exit
// early when the test runner runs this file on its own
if (!!scenarios[scenario]) {
  const {apis} = scenarios[scenario];
  const {npm} = fakeNpm(scenarios[scenario].npm);

  globalThis.fetch = fakeApis(apis).fetch;

  // The npm runner calls execFile with the working directory option
  childProcess.execFile = (file, list, options, cbk) => npm(list, cbk);

  // When the APIs are down, connecting fails
  if (!!scenarios[scenario].is_down) {
    globalThis.fetch = async () => {
      throw new Error('ConnectionRefused');
    };
  }
}
