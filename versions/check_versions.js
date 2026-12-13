const {execFile} = require('node:child_process');
const {join} = require('node:path');

const asyncAuto = require('async/auto');
const asyncify = require('async/asyncify');
const asyncMap = require('async/map');
const {returnResult} = require('asyncjs-util');

const checkImage = require('./check_image');
const checkNpm = require('./check_npm');
const checkReleaseFiles = require('./check_release_files');
const pinnedImages = require('./pinned_images');

const packageDirectory = join(__dirname, '..');

/** Check the default daemon images, dependencies and package version are
  up to date

  {
    [directory]: <Package Directory Path String>
    [fetch]: <Fetch Function>
    [npm]: (<Arguments Array>, (<Exit Error Object>, <Stdout String>) => {})
  }

  @returns via cbk or Promise
  {
    dependencies: [{
      current: <Installed Version String>
      dependency: <Package String>
      latest: <Latest Version String>
    }]
    images: [{
      [daemon]: <Daemon Description String>
      image: <Pinned Image Name String>
      is_behind: <Newer Tag With Every Platform Exists Bool>
      is_upstream_ahead: <Daemon Has a Newer Release Than Any Image Bool>
      newest: <Newest Tag With Every Platform String>
      [newest_missing_platforms]: <Newer Tag Missing a Platform String>
      pinned: <Pinned Tag String>
      [upstream]: {
        tag: <Latest Release Tag String>
        url: <Release Notes URL String>
      }
    }]
    is_up_to_date: <Nothing Needs Changing Bool>
    release: {
      has_changelog_heading: <CHANGELOG Has a Heading for the Version Bool>
      is_consistent: <Version Is the Same Everywhere Bool>
      lock_package_version: <Lockfile Root Package Version String>
      lock_version: <Lockfile Version String>
      version: <package.json Version String>
    }
    vulnerabilities: <Known Vulnerabilities Count Number>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Use the defaults for what was not passed
      defaults: cbk => {
        const directory = args.directory || packageDirectory;

        return cbk(null, {
          directory,
          fetch: args.fetch || fetch,
          npm: args.npm || ((list, cbk) => {
            return execFile('npm', list, {cwd: directory}, cbk);
          }),
        });
      },

      // Check each default image
      images: ['defaults', ({defaults}, cbk) => {
        return asyncMap(pinnedImages({}).images, (image, cbk) => {
          return checkImage({
            daemon: image.daemon,
            fetch: defaults.fetch,
            image: image.image,
            upstream: image.upstream,
          },
          cbk);
        },
        cbk);
      }],

      // Check the dependencies
      npm: ['defaults', ({defaults}, cbk) => {
        return checkNpm({npm: defaults.npm}, cbk);
      }],

      // Check the version is the same everywhere, which can throw
      release: ['defaults', asyncify(({defaults}) => {
        try {
          const files = checkReleaseFiles({directory: defaults.directory});

          const versions = [files.lock_package_version, files.lock_version];

          return {
            has_changelog_heading: files.has_changelog_heading,
            is_consistent: versions.every(n => n === files.version),
            lock_package_version: files.lock_package_version,
            lock_version: files.lock_version,
            version: files.version,
          };
        } catch (err) {
          throw [503, 'FailedToReadPackageVersionFiles', {err}];
        }
      })],

      // Put the checks together
      report: ['images', 'npm', 'release', ({images, npm, release}, cbk) => {
        const isReleaseReady = release.is_consistent &&
          release.has_changelog_heading;

        // A daemon release with no image yet is noted, but cannot be acted on
        const isUpToDate = !images.some(n => n.is_behind) &&
          !npm.dependencies.length &&
          !npm.vulnerabilities &&
          isReleaseReady;

        return cbk(null, {
          images,
          release,
          dependencies: npm.dependencies,
          is_up_to_date: isUpToDate,
          vulnerabilities: npm.vulnerabilities,
        });
      }],
    },
    returnResult({reject, resolve, of: 'report'}, cbk));
  });
};
