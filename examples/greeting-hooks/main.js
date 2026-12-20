// SPDX-License-Identifier: MIT
// @ts-check
'use strict';

// The anchor is matched as text against the game bundle; real anchors come from the
// minified game code and should be made of things a minifier keeps (strings, property names).
const ANCHOR = 'return ["Hello, "+name];';

/** @type {import('../../types/index').MainMod} */
module.exports = {
  register(api) {
    const group = api.patch.group('greeting-lines', {
      edits: [{ find: ANCHOR, replace: `return ["Hello, "+name].concat(${api.patch.hookExpr('collect', 'greeting.lines', 'name')});` }],
      provides: ['greeting.lines'],
    });
    group.onChange((status, reason) => {
      if (status === 'failed') api.log.warn(`greeting lines are off on game build ${api.game.build}: ${reason}`);
    });
  },
};
