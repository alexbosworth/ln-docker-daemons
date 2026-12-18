const {globSync} = require('node:fs');
const {run} = require('node:test');
const {spec} = require('node:test/reporters');

const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');

const cleanUpLightningClusters = require('./clean_up_lightning_clusters');
const {clusterSpecs} = require('./constants');
const {lowscryptVariable} = require('./constants');
const prepareLightningClusters = require('./prepare_lightning_clusters');

const concurrencyFlag = '--concurrency=';
const failureExitCode = 1;
const isConcurrency = n => isInteger(n) && n > 0;
const {isInteger} = Number;
const {keys} = Object;
const signalExitCodes = {SIGINT: 130, SIGTERM: 143};

// Fail the run with an error, after removing anything that was made
const fail = err => cleanUpLightningClusters({}, () => {
  console.error(err);

  process.exitCode = failureExitCode;
});

/** Run node:test files after preparing cluster templates once

  Usage: node run_tests.js [--concurrency=<Files at Once>] <Glob Pattern>...

  The cluster shapes are a JSON array in LN_DOCKER_DAEMONS_CLUSTERS. Set
  LN_DOCKER_DAEMONS_LOWSCRYPT to 1 for template wallets that unlock quickly.
*/
const options = process.argv.slice(2);
const started = {abort: new AbortController()};

const option = options.find(n => n.startsWith(concurrencyFlag));

// Remove the templates and Docker objects of the run when it is interrupted
keys(signalExitCodes).forEach(signal => {
  return process.once(signal, () => {
    const exit = () => cleanUpLightningClusters({}, () => {
      return process.exit(signalExitCodes[signal]);
    });

    started.is_interrupted = true;

    // Exit early when no test files were started
    if (!started.tests) {
      return exit();
    }

    // The test files stop, and their processes are all gone at beforeExit
    process.once('beforeExit', exit);

    return started.abort.abort();
  });
});

asyncAuto({
  // Read the cluster shapes, which are a JSON array
  specs: asyncify(() => {
    try {
      return JSON.parse(process.env[clusterSpecs] || '[]');
    } catch (err) {
      throw [400, 'ExpectedJsonArrayOfClusterSpecs', {err}];
    }
  }),

  // Node 22 before 22.6 ignores glob patterns given to run, so expand them
  files: asyncify(() => globSync(options.filter(n => !n.startsWith('--')))),

  // Check arguments
  validate: ['files', ({files}, cbk) => {
    const concurrency = option && Number(option.slice(concurrencyFlag.length));

    if (!!option && !isConcurrency(concurrency)) {
      return cbk([400, 'ExpectedPositiveIntegerConcurrency']);
    }

    if (!files.length) {
      return cbk([400, 'ExpectedTestFilesMatchingGlobPatterns']);
    }

    // The test runner picks the concurrency when it is not specified
    return cbk(null, {concurrency: !option ? true : concurrency});
  }],

  // Prepare the cluster templates
  prepare: ['specs', 'validate', ({specs}, cbk) => {
    return prepareLightningClusters({
      specs,
      is_lowscrypt: process.env[lowscryptVariable] === '1',
      log: console.log, // Say when a slow image build starts
    },
    cbk);
  }],

  // Start the test files, which throws for options it does not accept
  tests: ['files', 'prepare', 'validate', asyncify(({files, validate}) => {
    started.tests = run({
      files,
      concurrency: validate.concurrency,
      signal: started.abort.signal,
    });

    return started.tests;
  })],

  // Wait for the test files to finish
  finish: ['tests', ({tests}, cbk) => {
    tests.on('test:fail', () => process.exitCode = failureExitCode);

    tests.compose(spec).pipe(process.stdout);

    return tests.once('end', () => {
      // Exit early when interrupted, the interruption cleans up afterwards
      if (!!started.is_interrupted) {
        return;
      }

      return cbk();
    });
  }],

  // Remove the templates and Docker objects of the run
  cleanUp: ['finish', ({}, cbk) => cleanUpLightningClusters({}, cbk)],
},
err => {
  // Exit early when the run went through
  if (!err) {
    return;
  }

  return fail(err);
});
