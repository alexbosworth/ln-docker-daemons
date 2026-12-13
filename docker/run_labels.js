const {runLabel} = require('./constants');
const {runVariable} = require('./constants');

/** Labels that mark Docker objects as made during a test run

  {}

  @returns
  {
    labels: {
      [ln-docker-daemons.run]: <Test Run Id String>
    }
  }
*/
module.exports = args => {
  const run = process.env[runVariable];

  return {labels: !run ? {} : {[runLabel]: run}};
};
