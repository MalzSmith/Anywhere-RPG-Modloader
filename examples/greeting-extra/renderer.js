// SPDX-License-Identifier: MIT
// @ts-check
/// <reference path="../page-api.d.ts" />

api.hooks.on('greeting.lines', () => api.config.get('line'));
