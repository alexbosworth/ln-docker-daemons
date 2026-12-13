const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const compareTags = require('./compare_tags');
const getImageTags = require('./get_image_tags');
const getLatestRelease = require('./get_latest_release');
const {platforms} = require('./constants');
const tagPattern = require('./tag_pattern');

const isNewer = (a, b) => compareTags({a, b}).order > 0;
const newestOf = tags => tags.reduce((a, b) => isNewer(b, a) ? b : a);

/** Check a pinned image against the newest tag of its repo and the latest
  release of its daemon

  {
    [daemon]: <Daemon Description String>
    fetch: <Fetch Function>
    image: <Pinned Image Name String>
    [upstream]: <GitHub Releases Owner and Repo String>
  }

  @returns via cbk or Promise
  {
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
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.fetch) {
          return cbk([400, 'ExpectedFetchFunctionToCheckImage']);
        }

        if (!args.image || args.image.split(':').length !== 2) {
          return cbk([400, 'ExpectedTaggedImageNameToCheckImage']);
        }

        return cbk();
      },

      // Get the tags of the image repo
      getTags: ['validate', ({}, cbk) => {
        const [repo] = args.image.split(':');

        return getImageTags({repo, fetch: args.fetch}, cbk);
      }],

      // Get the latest release of the daemon
      getRelease: ['validate', ({}, cbk) => {
        // Exit early when there are no releases to check
        if (!args.upstream) {
          return cbk();
        }

        return getLatestRelease({fetch: args.fetch, repo: args.upstream}, cbk);
      }],

      // Compare the pinned tag with the tags of the same shape
      check: ['getRelease', 'getTags', ({getRelease, getTags}, cbk) => {
        const [, pinned] = args.image.split(':');

        const {pattern} = tagPattern({tag: pinned});

        const shaped = getTags.tags.filter(n => pattern.test(n.tag));

        // Only a tag with every platform can be a new default
        const ready = shaped.filter(n => {
          return platforms.every(platform => n.platforms.includes(platform));
        });

        const newest = newestOf([pinned].concat(ready.map(n => n.tag)));
        const latest = newestOf([newest].concat(shaped.map(n => n.tag)));

        const upstream = getRelease;

        return cbk(null, {
          newest,
          pinned,
          upstream,
          daemon: args.daemon,
          image: args.image,
          is_behind: isNewer(newest, pinned),
          is_upstream_ahead: !!upstream && isNewer(upstream.tag, latest),
          newest_missing_platforms: isNewer(latest, newest) ? latest : null,
        });
      }],
    },
    returnResult({reject, resolve, of: 'check'}, cbk));
  });
};
