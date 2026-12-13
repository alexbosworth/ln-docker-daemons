const digitRuns = /\d+/g;
const {from} = Array;
const {max} = Math;

// The numbers in a tag, like [0, 21, 8] for v0.21.8-beta
const numbersOf = tag => (tag.match(digitRuns) || []).map(Number);

/** Compare the version numbers in two tags

  {
    a: <Tag String>
    b: <Tag String>
  }

  @returns
  {
    order: <Negative When A Is Older, 0 When Same, Positive When Newer Number>
  }
*/
module.exports = args => {
  const a = numbersOf(args.a);
  const b = numbersOf(args.b);

  // A missing number counts as 0, so 32 is the same as 32.0
  const length = max(a.length, b.length);

  const index = from({length}, (_, i) => i).find(i => {
    return (a[i] || 0) !== (b[i] || 0);
  });

  // Exit early when every number is the same
  if (index === undefined) {
    return {order: 0};
  }

  return {order: (a[index] || 0) - (b[index] || 0)};
};
