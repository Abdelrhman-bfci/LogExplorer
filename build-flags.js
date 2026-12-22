'use strict';

// Build-time switches. The committed values are the normal app.
// `npm run build:win:no-cursor` rewrites this file for a variant build and
// restores it afterwards, so never edit it by hand for a one-off package.
module.exports = {
  // Cursor settings, the "Solve with Cursor" issue action, the issue-fix IPC
  // bridge and the @cursor/sdk dependency. Turning it off removes the feature
  // from the packaged app; the source stays in the repository.
  cursor: true
};
