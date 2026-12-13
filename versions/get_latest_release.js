const asyncAuto = require('async/auto');
const {returnResult} = require('asyncjs-util');

const fetchJson = require('./fetch_json');
const {gitHubApi} = require('./constants');

const headers = {accept: 'application/vnd.github+json'};

/** Get the latest release of a GitHub repo, leaving out pre-releases

  {
    fetch: <Fetch Function>
    repo: <GitHub Owner and Repo String>
  }

  @returns via cbk or Promise
  {
    tag: <Release Tag String>
    url: <Release Notes URL String>
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.fetch) {
          return cbk([400, 'ExpectedFetchFunctionToGetLatestRelease']);
        }

        if (!args.repo) {
          return cbk([400, 'ExpectedOwnerAndRepoToGetLatestRelease']);
        }

        return cbk();
      },

      // Get the release, which GitHub picks as the latest that is final
      get: ['validate', ({}, cbk) => {
        return fetchJson({
          headers,
          fetch: args.fetch,
          url: `${gitHubApi}/${args.repo}/releases/latest`,
        },
        cbk);
      }],

      // Pull out the tag and the page of the release notes
      release: ['get', ({get}, cbk) => {
        if (!get.json.tag_name || !get.json.html_url) {
          return cbk([503, 'ExpectedTagAndUrlOfLatestRelease', {
            repo: args.repo,
          }]);
        }

        return cbk(null, {tag: get.json.tag_name, url: get.json.html_url});
      }],
    },
    returnResult({reject, resolve, of: 'release'}, cbk));
  });
};
