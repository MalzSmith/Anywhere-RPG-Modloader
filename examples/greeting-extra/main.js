// SPDX-License-Identifier: MIT
// @ts-check
'use strict';

/** @type {import('../../types/index').MainMod} */
module.exports = {
  register(api) {
    api.config.define({
      options: [{ key: 'line', type: 'string', label: 'Extra line', default: 'Nice weather today.' }],
    });
  },
};
