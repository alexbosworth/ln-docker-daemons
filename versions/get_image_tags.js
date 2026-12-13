const asyncAuto = require('async/auto');
const asyncWhilst = require('async/whilst');
const {returnResult} = require('asyncjs-util');

const {dockerHubApi} = require('./constants');
const fetchJson = require('./fetch_json');
const {maxTagPages} = require('./constants');
const {tagPageSize} = require('./constants');

const {isArray} = Array;
const isLinux = image => image.os === 'linux';

/** Get the tags of a Docker Hub image repo, with the platforms of each

  Tags come most recently pushed first, so only the first pages are read

  {
    fetch: <Fetch Function>
    repo: <Docker Hub Namespace and Repo String>
  }

  @returns via cbk or Promise
  {
    tags: [{
      platforms: [<Linux Architecture String>]
      tag: <Tag String>
    }]
  }
*/
module.exports = (args, cbk) => {
  return new Promise((resolve, reject) => {
    return asyncAuto({
      // Check arguments
      validate: cbk => {
        if (!args.fetch) {
          return cbk([400, 'ExpectedFetchFunctionToGetImageTags']);
        }

        if (!args.repo || args.repo.split('/').length !== 2) {
          return cbk([400, 'ExpectedNamespaceAndRepoToGetImageTags']);
        }

        return cbk();
      },

      // Read the pages of tags, following each page to the next one
      results: ['validate', ({}, cbk) => {
        const [namespace, repo] = args.repo.split('/');
        const results = [];

        const first = `${dockerHubApi}/${namespace}/repositories/${repo}/tags`;

        const page = {count: 0, url: `${first}?page_size=${tagPageSize}`};

        return asyncWhilst(
          // The last page has no next page
          cbk => cbk(null, !!page.url && page.count < maxTagPages),
          cbk => {
            const {url} = page;

            return fetchJson({url, fetch: args.fetch}, (err, res) => {
              if (!!err) {
                return cbk(err);
              }

              if (!isArray(res.json.results)) {
                return cbk([503, 'ExpectedResultsInImageTagsResponse', {url}]);
              }

              results.push(...res.json.results);

              page.count++;
              page.url = res.json.next;

              return cbk();
            });
          },
          err => cbk(err, results)
        );
      }],

      // Note the platforms of each tag, leaving out attestation entries
      tags: ['results', ({results}, cbk) => {
        return cbk(null, {
          tags: results.map(result => ({
            platforms: (result.images || []).filter(isLinux).map(image => {
              return image.architecture;
            }),
            tag: result.name,
          })),
        });
      }],
    },
    returnResult({reject, resolve, of: 'tags'}, cbk));
  });
};
