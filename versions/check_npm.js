const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const {returnResult} = require('asyncjs-util');

const auditArguments = ['audit', '--json'];
const {keys} = Object;
const outdatedArguments = ['outdated', '--json'];

// npm exits with an error when it finds something, so read what it printed
const parse = ({err, stdout}) => {
  try {
    return JSON.parse(stdout.trim() || '{}');
  } catch (parseError) {
    throw [503, 'ExpectedJsonOutputFromNpm', {err: err || parseError}];
  }
};

/** Check the dependencies for newer versions and known vulnerabilities

  {
    npm: (<Arguments Array>, (<Exit Error Object>, <Stdout String>) => {})
  }

  @returns via cbk or Promise
  {
    dependencies: [{
      current: <Installed Version String>
      dependency: <Package String>
      latest: <Latest Version String>
    }]
    vulnerabilities: <Known Vulnerabilities Count Number>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.npm) {
          return cbk([400, 'ExpectedNpmRunnerToCheckDependencies']);
        }

        return cbk();
      },

      // List the dependencies that have newer versions
      outdated: ['validate', ({}, cbk) => {
        return args.npm(outdatedArguments, (err, stdout) => {
          return cbk(null, {err, stdout});
        });
      }],

      // Audit the installed packages
      audit: ['validate', ({}, cbk) => {
        return args.npm(auditArguments, (err, stdout) => {
          return cbk(null, {err, stdout});
        });
      }],

      // Pull out the newer versions, which can throw on bad output
      dependencies: ['outdated', asyncify(({outdated}) => {
        const packages = parse(outdated);

        return keys(packages).sort().map(dependency => ({
          dependency,
          current: packages[dependency].current,
          latest: packages[dependency].latest,
        }));
      })],

      // Pull out the count of vulnerabilities, which can throw on bad output
      vulnerabilities: ['audit', asyncify(({audit}) => {
        const {metadata} = parse(audit);

        if (!metadata || !metadata.vulnerabilities) {
          throw [503, 'ExpectedVulnerabilityCountsFromNpmAudit', {
            err: audit.err,
          }];
        }

        return metadata.vulnerabilities.total;
      })],

      // Both checks are done
      checked: [
        'dependencies',
        'vulnerabilities',
        ({dependencies, vulnerabilities}, cbk) =>
      {
        return cbk(null, {dependencies, vulnerabilities});
      }],
    },
    returnResult({reject, resolve, of: 'checked'}, cbk));
  });
};
