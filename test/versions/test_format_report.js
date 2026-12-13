const {deepEqual} = require('node:assert').strict;
const test = require('node:test');

const formatReport = require('./../../versions/format_report');

const eclairNotes = 'https://github.com/ACINQ/eclair/releases/tag/v0.14.9';
const lndNotes = 'https://github.com/lightningnetwork/lnd/releases/tag/' +
  'v0.22.0-beta';

const release = {
  has_changelog_heading: true,
  is_consistent: true,
  lock_package_version: '9.2.0',
  lock_version: '9.2.0',
  version: '9.2.0',
};

test('An up to date report is short', () => {
  const {lines} = formatReport({
    report: {
      release,
      dependencies: [],
      images: [{
        daemon: 'LND',
        is_behind: false,
        is_upstream_ahead: false,
        newest: 'v0.21.8-beta',
        newest_missing_platforms: null,
        pinned: 'v0.21.8-beta',
        upstream: {tag: 'v0.21.8-beta', url: lndNotes},
      }],
      is_up_to_date: true,
      vulnerabilities: 0,
    },
  });

  return deepEqual(lines, [
    'Daemon images',
    '',
    '  Daemon  Pinned        Newest image  Release       Status',
    '  LND     v0.21.8-beta  v0.21.8-beta  v0.21.8-beta  Up to date',
    '',
    'Dependencies',
    '',
    '  All up to date',
    '  Known vulnerabilities: 0',
    '',
    'Package version',
    '',
    '  9.2.0, the same everywhere',
    '',
    'Up to date',
  ]);
});

test('A report of what needs updating says what to do', () => {
  const {lines} = formatReport({
    report: {
      dependencies: [{
        current: '14.2.0',
        dependency: 'lightning',
        latest: '14.3.0',
      }],
      images: [
        {
          daemon: 'LND',
          is_behind: true,
          is_upstream_ahead: false,
          newest: 'v0.22.0-beta',
          newest_missing_platforms: null,
          pinned: 'v0.21.8-beta',
          upstream: {tag: 'v0.22.0-beta', url: lndNotes},
        },
        {
          daemon: 'Eclair',
          is_behind: false,
          is_upstream_ahead: true,
          newest: '0.13.1',
          newest_missing_platforms: '0.14.0',
          pinned: '0.13.1',
          upstream: {tag: 'v0.14.9', url: eclairNotes},
        },
        {
          daemon: 'Loop server',
          is_behind: false,
          is_upstream_ahead: false,
          newest: 'v0.1.1',
          newest_missing_platforms: null,
          pinned: 'v0.1.1',
        },
      ],
      is_up_to_date: false,
      release: {
        has_changelog_heading: false,
        is_consistent: false,
        lock_package_version: '9.1.0',
        lock_version: '9.2.0',
        version: '9.2.0',
      },
      vulnerabilities: 1,
    },
  });

  return deepEqual(lines, [
    'Daemon images',
    '',
    '  Daemon       Pinned        Newest image  Release       Status',
    '  LND          v0.21.8-beta  v0.22.0-beta  v0.22.0-beta  ' +
      'Update to v0.22.0-beta',
    '  Eclair       0.13.1        0.13.1        v0.14.9       ' +
      'v0.14.9 has no image yet',
    '  Loop server  v0.1.1        v0.1.1        -             Up to date',
    '',
    'Release notes to read',
    '',
    `  LND: ${lndNotes}`,
    `  Eclair: ${eclairNotes}`,
    '',
    'Newer tags without amd64 and arm64',
    '',
    '  Eclair: 0.14.0',
    '',
    'Dependencies',
    '',
    '  lightning 14.2.0 -> 14.3.0',
    '  Known vulnerabilities: 1',
    '',
    'Package version',
    '',
    '  package.json: 9.2.0',
    '  package-lock.json: 9.2.0',
    '  package-lock.json root: 9.1.0',
    '  CHANGELOG.md heading: false',
    '',
    'Something needs updating',
  ]);
});
