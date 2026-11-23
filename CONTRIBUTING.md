# Contributing

## Changelog

- When a bullet wraps, indent its 2nd and later lines by 4 spaces.

## Code

- A method that takes `args` reads them as `args.amount`. It does not
  destructure `args` into variables.
- Never name a variable `name`.
- Code that can throw goes in its own `asyncAuto` step, wrapped in
  `asyncify`, so that a throw is returned as an error:

  ```js
  archive: ['validate', asyncify(({}) => makeTar({files: args.files}).tar)],
  ```
