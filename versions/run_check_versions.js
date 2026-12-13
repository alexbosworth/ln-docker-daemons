const checkVersions = require('./check_versions');
const formatReport = require('./format_report');

const failureExitCode = 1;

/** Check the default daemon images, dependencies and package version are
  up to date, and print what needs updating

  Usage: node versions/run_check_versions.js

  Exits with 1 when something needs updating or the check fails
*/
checkVersions({}, (err, report) => {
  if (!!err) {
    console.error(err);

    return process.exitCode = failureExitCode;
  }

  formatReport({report}).lines.forEach(line => console.log(line));

  // Exit early when nothing needs updating
  if (!!report.is_up_to_date) {
    return;
  }

  return process.exitCode = failureExitCode;
});
