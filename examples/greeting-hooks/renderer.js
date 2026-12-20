// SPDX-License-Identifier: MIT
// @ts-check
/// <reference path="../page-api.d.ts" />
// Page side: renderer.js runs as the body of a function with `api` in scope.

api.hooks.define('greeting.lines', {
  type: 'collect',
  description: 'Extra lines after the greeting. Handlers get (name) and return a string or a list of strings.',
});
