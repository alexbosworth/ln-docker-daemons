const {join} = require('node:path');
const {readFileSync} = require('node:fs');

const changelogFile = 'CHANGELOG.md';
const lockFile = 'package-lock.json';
const packageFile = 'package.json';

/** Check the package version is the same everywhere it is written

  {
    directory: <Package Directory Path String>
  }

  @throws
  <Error Object>

  @returns
  {
    has_changelog_heading: <CHANGELOG Has a Heading for the Version Bool>
    lock_package_version: <Lockfile Root Package Version String>
    lock_version: <Lockfile Version String>
    version: <package.json Version String>
  }
*/
module.exports = args => {
  const read = file => readFileSync(join(args.directory, file), 'utf8');

  const changelog = read(changelogFile).split('\n');
  const lock = JSON.parse(read(lockFile));
  const {version} = JSON.parse(read(packageFile));

  return {
    version,
    has_changelog_heading: changelog.includes(`## ${version}`),
    lock_package_version: lock.packages[''].version,
    lock_version: lock.version,
  };
};
