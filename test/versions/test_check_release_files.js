const {deepEqual} = require('node:assert').strict;
const {join} = require('node:path');
const {mkdtempSync} = require('node:fs');
const {rmSync} = require('node:fs');
const {throws} = require('node:assert').strict;
const test = require('node:test');
const {tmpdir} = require('node:os');
const {writeFileSync} = require('node:fs');

const checkReleaseFiles = require('./../../versions/check_release_files');

// Write package files to a directory that is removed after the test
const packageFiles = (t, files) => {
  const directory = mkdtempSync(join(tmpdir(), 'check-versions-test-'));

  t.after(() => rmSync(directory, {force: true, recursive: true}));

  Object.keys(files).forEach(file => {
    return writeFileSync(join(directory, file), files[file]);
  });

  return directory;
};

test('The versions in the package files are read', t => {
  const directory = packageFiles(t, {
    'CHANGELOG.md': '# Versions\n\n## 9.2.0\n\n- Change\n',
    'package-lock.json': JSON.stringify({
      packages: {'': {version: '9.1.0'}},
      version: '9.2.0',
    }),
    'package.json': JSON.stringify({version: '9.2.0'}),
  });

  return deepEqual(checkReleaseFiles({directory}), {
    has_changelog_heading: true,
    lock_package_version: '9.1.0',
    lock_version: '9.2.0',
    version: '9.2.0',
  });
});

test('A CHANGELOG without a heading for the version is noted', t => {
  const directory = packageFiles(t, {
    'CHANGELOG.md': '# Versions\n\n## 9.2.0-beta\n',
    'package-lock.json': JSON.stringify({
      packages: {'': {version: '9.2.0'}},
      version: '9.2.0',
    }),
    'package.json': JSON.stringify({version: '9.2.0'}),
  });

  const {has_changelog_heading} = checkReleaseFiles({directory});

  return deepEqual(has_changelog_heading, false);
});

test('Missing package files are an error', t => {
  const directory = packageFiles(t, {});

  return throws(() => checkReleaseFiles({directory}));
});
