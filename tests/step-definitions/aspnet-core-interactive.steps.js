'use strict';

// The interactive parts of a Blazor Web App, and the page handling every page of one gets:
//
//   - interactive parts: a component that runs in a live session with the server, or in the browser, is drawn on the
//     server first and answers clicks only once its session has started. Until then a click does nothing, which is
//     the first cause of flaky tests of such an app. The steps wait for the framework's own signs: the markers of the
//     parts still to start (`<!--Blazor:{...}-->`, `<!--Blazor-Server-Component-State:...-->`,
//     `<!--Blazor-WebAssembly-Component-State:...-->`) are gone, and the elements carry the event handlers of the
//     framework (the `_blazorEvents_<n>` property its event delegation sets on an element with a handler);
//   - enhanced navigation and enhanced form posts: a link or a form of the app is followed by a fetch that patches the
//     page instead of loading it in full. The steps wait for that fetch to end (the response streams, so it ends when
//     the last part arrived), and, from release 11, for the framework's `enhancednavigationend` event; they count the
//     page's full loads to tell the two apart;
//   - streaming rendering: a page answers at once with a placeholder ("Loading...") and streams the rest in
//     `<blazor-ssr>` blocks after the end of the document;
//   - the live connection: the reconnect dialog (`#components-reconnect-modal`) while the session with the server is
//     lost, and the page once it is back;
//   - the notice of an unhandled error (`#blazor-error-ui`), with its Reload link and its dismiss button;
//   - the state classes of an interactive form's fields (`valid`, `invalid`, `modified`).
//
// No step sleeps: each waits on one of those signs, within the wait budget.

const { When, Then } = require('@cucumber/cucumber');
const { friendly, onNewPage } = require('webship-js/tests/step-definitions/webship');
const h = require('./aspnet-core-helpers');

// The page's full loads, counted per page, and the framework's events of enhanced navigation, recorded in the page
// from its first script on.
const FULL_LOADS = new WeakMap();
// The page changes the app made without a full page load: its fetches that ask for an enhanced page.
const ENHANCED = new WeakMap();

function recorder() {
  if (window.__webshipEnhanced) return;
  const rec = { hooked: false, starts: 0, ends: 0, loads: 0, navigationEvents: false };
  window.__webshipEnhanced = rec;
  const hook = () => {
    const framework = window.Blazor;
    if (rec.hooked || !framework || typeof framework.addEventListener !== 'function') return;
    rec.hooked = true;
    framework.addEventListener('enhancedload', () => { rec.loads += 1; });
    try {
      framework.addEventListener('enhancednavigationstart', () => { rec.starts += 1; rec.navigationEvents = true; });
      framework.addEventListener('enhancednavigationend', () => { rec.ends += 1; });
    } catch { /* a release without these events: the fetch of the page change is the sign */ }
  };
  document.addEventListener('DOMContentLoaded', hook);
  window.addEventListener('load', hook);
}

if (typeof onNewPage === 'function') {
  onNewPage(async (world, page) => {
    FULL_LOADS.set(page, 0);
    page.on('domcontentloaded', () => FULL_LOADS.set(page, (FULL_LOADS.get(page) || 0) + 1));
    ENHANCED.set(page, 0);
    page.on('request', (request) => {
      if (request.resourceType() === 'fetch' && /blazor-enhanced-nav/.test(request.headers().accept || '')) ENHANCED.set(page, (ENHANCED.get(page) || 0) + 1);
    });
    await page.addInitScript(recorder).catch(() => {});
    world.page = world.page || page;
    h.requests({ page });
  });
}

/** What the page says about its interactive parts and its enhanced page changes. */
async function readState(world) {
  await world.page.evaluate(() => {
    const rec = window.__webshipEnhanced;
    const framework = window.Blazor;
    if (rec && !rec.hooked && framework && typeof framework.addEventListener === 'function') {
      rec.hooked = true;
      framework.addEventListener('enhancedload', () => { rec.loads += 1; });
      try {
        framework.addEventListener('enhancednavigationstart', () => { rec.starts += 1; rec.navigationEvents = true; });
        framework.addEventListener('enhancednavigationend', () => { rec.ends += 1; });
      } catch { /* older release */ }
    }
  }).catch(() => {});
  return world.page.evaluate(() => {
    const pending = [];
    const walker = document.createTreeWalker(document, NodeFilter.SHOW_COMMENT);
    while (walker.nextNode()) {
      const text = walker.currentNode.nodeValue || '';
      // A marker of an interactive part the framework has not taken up yet. (The state comment a page carries,
      // Blazor-Server-Component-State, stays on a page rendered on the server only, so it is no sign.)
      if (/^Blazor:\{/.test(text)) pending.push(text);
    }
    let live = 0;
    for (const el of document.querySelectorAll('body *')) {
      if (Object.keys(el).some((key) => key.startsWith('_blazorEvents_'))) live += 1;
    }
    const rec = window.__webshipEnhanced || { starts: 0, ends: 0, loads: 0, navigationEvents: false };
    return {
      framework: !!window.Blazor,
      ready: document.readyState,
      pending: pending.length,
      server: pending.some((t) => /"type":"server"|Server-Component-State/.test(t)),
      live,
      starts: rec.starts,
      ends: rec.ends,
      loads: rec.loads,
      streaming: document.querySelectorAll('blazor-ssr').length,
    };
  }).catch(() => ({ framework: false, ready: 'loading', pending: 0, live: 0, starts: 0, ends: 0, loads: 0, streaming: 0 }));
}

/** Wait until the page is loaded, its enhanced page change (if any) has ended and no fetch of it is running. */
async function finished(world) {
  await h.eventually(world, () => readState(world), (s) => s.ready === 'complete' && s.starts === s.ends && s.streaming === 0, (s) => ({
    message: `The page at ${h.currentPath(world)} did not finish loading: ${s.ready !== 'complete' ? `the document is still "${s.ready}"` : s.starts !== s.ends ? 'a page change of the app has not ended' : 'streamed parts are still arriving'}.`,
    hint: 'A page that streams its content ends when its last part arrives; look for a part that never comes (an exception in the app, a slow service).',
  }));
  await h.settle(world);
  await h.eventually(world, () => readState(world), (s) => s.starts === s.ends, () => ({ message: 'A page change of the app has not ended.', hint: 'Look at the app\'s log for the request of the page.' }));
}

/** Note what the page is now, so a later step can tell an enhanced page change from a full load. */
async function noteBaseline(world) {
  const s = await readState(world);
  world.enhancedBaseline = { page: world.page, fullLoads: FULL_LOADS.get(world.page) || 0, enhanced: ENHANCED.get(world.page) || 0, loads: s.loads, url: world.page.url() };
}

function baselineOf(world) {
  const base = world.enhancedBaseline;
  if (!base || base.page !== world.page) {
    throw friendly({
      message: 'No step noted the page before it changed, so there is nothing to compare with.',
      hint: 'Say "Then the page should have finished loading" (or "the page should be interactive") before the link or the form that changes the page.',
    });
  }
  return base;
}

/** Wait until the page's interactive parts have started. */
async function interactive(world) {
  await finished(world);
  await h.eventually(world, () => readState(world), (s) => s.framework && s.pending === 0 && s.live > 0, (s) => ({
    message: !s.framework
      ? `The page at ${h.currentPath(world)} does not load the framework's script, so nothing on it can be interactive.`
      : s.pending > 0
        ? `${s.pending} interactive part(s) of the page at ${h.currentPath(world)} did not start${s.server ? ' (their live session with the server did not come up)' : ''}.`
        : `The page at ${h.currentPath(world)} has no interactive part: no element answers events of its own.`,
    hint: s.pending > 0
      ? 'Look at the browser console and the app\'s log: a part that runs on the server needs its live connection (WebSockets through the proxy), a part that runs in the browser needs its files.'
      : 'A page rendered on the server only has no interactive part; the page or the component needs a render mode (InteractiveServer, InteractiveWebAssembly, InteractiveAuto).',
  }));
  await noteBaseline(world);
}

/**
 * Wait until the page has finished loading: the document is loaded, a page change of the app (a link or a form
 * followed without a full page load) has ended, and the content it streams has all arrived. It also notes the page,
 * for "the page should have changed without a full page load".
 *
 * Example #1: Then the page should have finished loading
 * Example #2: And the page should have finished loading
 * Example #3: Given the page should have finished loading
 * Example #4: When the page should have finished loading
 * Example #5: But the page should have finished loading
 */
Then(/^the page should have finished loading$/, async function () {
  await finished(this);
  await noteBaseline(this);
});

/**
 * Wait until the interactive parts of the page have started, so a click on them is not lost: no part is still
 * waiting for its live session (or its code in the browser), and the page has elements that answer events.
 *
 * Example #1: When I wait for the page to be interactive
 * Example #2: And I wait for the page to be interactive
 * Example #3: Given I wait for the page to be interactive
 * Example #4: When we wait for the page to be interactive
 * Example #5: Then I wait for the page to be interactive
 */
When(/^(I |we )*wait for the page to be interactive$/, async function (pronounCase) {
  await interactive(this);
});

/**
 * Assert that the interactive parts of the page have started (waiting for them, within the wait budget).
 *
 * Example #1: Then the page should be interactive
 * Example #2: And the page should be interactive
 * Example #3: Given the page should be interactive
 * Example #4: But the page should be interactive
 * Example #5: When the page should be interactive
 */
Then(/^the page should be interactive$/, async function () {
  await interactive(this);
});

/**
 * Assert that the page is rendered on the server only: no element of it answers events of its own (its links and
 * forms are still followed by the app's page handling).
 *
 * Example #1: Then the page should have no interactive parts
 * Example #2: And the page should have no interactive parts
 * Example #3: But the page should have no interactive parts
 * Example #4: Given the page should have no interactive parts
 * Example #5: When the page should have no interactive parts
 */
Then(/^the page should have no interactive parts$/, async function () {
  await finished(this);
  const s = await readState(this);
  if (s.pending > 0 || s.live > 0) {
    throw friendly({
      message: `The page at ${h.currentPath(this)} has interactive parts: ${s.live} element(s) answer events of their own${s.pending ? `, ${s.pending} part(s) are still starting` : ''}.`,
      hint: 'A page rendered on the server only has none; look for a render mode on the page or on a component of it.',
    });
  }
  await noteBaseline(this);
});

/**
 * Assert that a button (found by its words) answers clicks of its own: the framework has attached its handler. With
 * "not", that it has none (yet): a click on it would be lost or sent as a form.
 *
 * Example #1: Then the "Click me" button should be interactive
 * Example #2: And the "Break the page" button should be interactive
 * Example #3: Then the "Place order" button should be interactive
 * Example #4: But the "Send" button should not be interactive
 * Example #5: And the "Log in" button should not be interactive
 */
Then(/^the "([^"]*)" button should (not )?be interactive$/, async function (words, notCase) {
  const button = await h.buttonNamed(this, words);
  const has = () => button.evaluate((el) => {
    // A submit button of an interactive form answers through its form.
    const own = (node) => !!node && Object.keys(node).some((key) => key.startsWith('_blazorEvents_'));
    return own(el) || (el.type === 'submit' && own(el.form));
  }).catch(() => false);
  if (notCase) {
    await finished(this);
    if (await has()) {
      throw friendly({ message: `The "${words}" button answers clicks of its own: the framework attached a handler to it.`, hint: 'The button belongs to an interactive part of the page.' });
    }
    return;
  }
  await h.eventually(this, has, Boolean, () => ({
    message: `The "${words}" button does not answer clicks of its own on ${h.currentPath(this)}: the framework attached no handler to it.`,
    hint: 'Its part of the page did not start (see "the page should be interactive"), or the button is rendered on the server only.',
  }));
});

/**
 * Assert that the page changed (a link followed, a form sent) without a full page load: the app patched the page it
 * shows, after the step that last noted it.
 *
 * Example #1: Then the page should have changed without a full page load
 * Example #2: And the page should have changed without a full page load
 * Example #3: But the page should have changed without a full page load
 * Example #4: Given the page should have changed without a full page load
 * Example #5: When the page should have changed without a full page load
 */
Then(/^the page should have changed without a full page load$/, async function () {
  const base = baselineOf(this);
  await finished(this);
  const s = await readState(this);
  const fullLoads = (FULL_LOADS.get(this.page) || 0) - base.fullLoads;
  if (fullLoads > 0) {
    throw friendly({
      message: `The page was loaded in full ${fullLoads} time(s) since it was noted at ${base.url}; it is now ${h.currentPath(this)}.`,
      hint: 'The link or the form left the app\'s page handling: a link with data-enhance-nav="false", a form without enhancement, another site, or a page the app answered with an error.',
    });
  }
  if ((ENHANCED.get(this.page) || 0) <= base.enhanced && s.loads <= base.loads) {
    throw friendly({ message: `The page at ${h.currentPath(this)} did not change since it was noted.`, hint: 'Follow a link or send a form between the two steps.' });
  }
  await noteBaseline(this);
});

/**
 * Assert that the page was loaded in full since the step that last noted it (a link that leaves the app's page
 * handling, a form sent the classic way).
 *
 * Example #1: Then the page should have been loaded in full
 * Example #2: And the page should have been loaded in full
 * Example #3: But the page should have been loaded in full
 * Example #4: Given the page should have been loaded in full
 * Example #5: When the page should have been loaded in full
 */
Then(/^the page should have been loaded in full$/, async function () {
  const base = baselineOf(this);
  await finished(this);
  if ((FULL_LOADS.get(this.page) || 0) <= base.fullLoads) {
    throw friendly({
      message: `The page was not loaded in full since it was noted at ${base.url}; it is now ${h.currentPath(this)}.`,
      hint: 'The app patched the page instead (its enhanced page handling); a link opts out with data-enhance-nav="false".',
    });
  }
  await noteBaseline(this);
});

/** The answer of the app for a path, read with the browser's own session (a fetch of the page). */
async function answerOf(world, path) {
  if (!/^https?:/.test(world.page.url())) await h.open(world, h.siteUrl(world, '/'));
  const url = h.siteUrl(world, path);
  const answer = await world.page.evaluate(async (target) => {
    const response = await fetch(target, { headers: { accept: 'text/html' }, credentials: 'same-origin' });
    return { status: response.status, body: await response.text() };
  }, url).catch((err) => ({ status: 0, body: '', error: String(err && err.message || err) }));
  if (!answer.status) throw friendly({ message: `The app did not answer ${path}: ${answer.error}.`, hint: 'Check LAUNCH_URL and that the app runs.' });
  return answer;
}

/** The part of a page sent first (before its streamed parts), as text. */
function firstPart(body) {
  return h.clean(String(body.split('<blazor-ssr>')[0]).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, '\'').replace(/&amp;/g, '&'));
}

/**
 * Assert that the app streams the content of a page: it sends the page at once and the rest of its content after it,
 * in streamed parts. With "not", that the page comes in one piece.
 *
 * Example #1: Then the page "/weather" should stream its content
 * Example #2: And the page "/counter" should not stream its content
 * Example #3: Then the page "/" should not stream its content
 * Example #4: But the page "/order" should not stream its content
 * Example #5: And the page "/weather" should stream its content
 */
Then(/^the page "([^"]*)" should (not )?stream its content$/, async function (path, notCase) {
  const answer = await answerOf(this, path);
  const streams = answer.body.includes('<blazor-ssr>');
  if (!notCase && !streams) {
    throw friendly({ message: `The app sent the page ${path} in one piece (HTTP ${answer.status}): no streamed part follows it.`, hint: 'A page streams when it has the StreamRendering attribute and loads data after its first render.' });
  }
  if (notCase && streams) {
    throw friendly({ message: `The app streams parts of the page ${path} after sending it (HTTP ${answer.status}).`, hint: 'A component of the page has the StreamRendering attribute.' });
  }
});

/**
 * Assert what a page that streams its content shows before its content arrives (its placeholder).
 *
 * Example #1: Then the page "/weather" should show "Loading..." while its content streams
 * Example #2: And the page "/weather" should show "Weather" while its content streams
 * Example #3: Then the page "/reports" should show "Loading the report..." while its content streams
 * Example #4: And the page "/orders" should show "Please wait" while its content streams
 * Example #5: Then the page "/weather/2026" should show "Loading..." while its content streams
 */
Then(/^the page "([^"]*)" should show "([^"]*)" while its content streams$/, async function (path, words) {
  const answer = await answerOf(this, path);
  if (!answer.body.includes('<blazor-ssr>')) {
    throw friendly({ message: `The app sent the page ${path} in one piece: it streams nothing, so it shows no placeholder.`, hint: 'See "the page ... should stream its content".' });
  }
  const first = firstPart(answer.body);
  if (!first.includes(h.clean(words))) {
    throw friendly({ message: `Before its content streams, the page ${path} does not show "${words}". It shows: "${first.slice(0, 300)}".`, hint: 'Name the words of the placeholder as the page writes them.' });
  }
});

/** The reconnect dialog of the page, visible or not. */
async function reconnectShown(world) {
  return world.page.evaluate(() => {
    const dialog = document.getElementById('components-reconnect-modal');
    if (!dialog) return { exists: false, shown: false, text: '' };
    const style = getComputedStyle(dialog);
    const shown = (dialog.open !== undefined ? dialog.open : true) && style.display !== 'none' && style.visibility !== 'hidden'
      && dialog.getBoundingClientRect().height > 0;
    return { exists: true, shown, text: (dialog.innerText || '').replace(/\s+/g, ' ').trim(), classes: dialog.className };
  }).catch(() => ({ exists: false, shown: false, text: '' }));
}

/**
 * Cut the live connection of the page to the server, the way a network drop does (the framework's own way of closing
 * it, which its tests use). The page then tries to reconnect.
 *
 * Example #1: When the live connection to the server drops
 * Example #2: And the live connection to the server drops
 * Example #3: Given the live connection to the server drops
 * Example #4: When the live connection to the server is lost
 * Example #5: And the live connection to the server is lost
 */
When(/^the live connection to the server (?:drops|is lost)$/, async function () {
  await interactive(this);
  const result = await this.page.evaluate(async () => {
    const internal = window.Blazor && window.Blazor._internal;
    if (!internal || typeof internal.forceCloseConnection !== 'function') return 'none';
    await internal.forceCloseConnection();
    return 'closed';
  }).catch((err) => String(err && err.message || err));
  if (result !== 'closed') {
    throw friendly({
      message: `The page at ${h.currentPath(this)} has no live connection to the server to cut${result === 'none' ? '' : ` (${result})`}.`,
      hint: 'Only parts that run on the server (InteractiveServer, or Auto before its code is in the browser) keep a live connection.',
    });
  }
});

/**
 * Assert that the page shows its reconnect dialog: the live connection to the server is lost and the page is trying
 * to get it back.
 *
 * Example #1: Then I should see the reconnect dialog
 * Example #2: And I should see the reconnect dialog
 * Example #3: Then we should see the reconnect dialog
 * Example #4: But I should see the reconnect dialog
 * Example #5: Given I should see the reconnect dialog
 */
Then(/^(I |we )*should see the reconnect dialog$/, async function (pronounCase) {
  await h.eventually(this, () => reconnectShown(this), (r) => r.shown, (r) => ({
    message: r.exists ? 'The reconnect dialog of the page did not show.' : `The page at ${h.currentPath(this)} has no reconnect dialog (#components-reconnect-modal).`,
    hint: 'The dialog shows while the live connection to the server is lost; a page without parts that run on the server has none.',
  }));
});

/**
 * Assert that the page got its live connection back: the reconnect dialog is gone and the interactive parts answer
 * again (with the state they had: a session the server kept is taken up again).
 *
 * Example #1: Then the page should be connected again
 * Example #2: And the page should be connected again
 * Example #3: When the page should be connected again
 * Example #4: Given the page should be connected again
 * Example #5: But the page should be connected again
 */
Then(/^the page should be connected again$/, async function () {
  await h.eventually(this, () => reconnectShown(this), (r) => !r.shown, (r) => ({
    message: `The page did not get its live connection back: the reconnect dialog still shows "${r.text}".`,
    hint: 'The server ended the session (an app restart, a session kept too long), or the connection cannot come back through the proxy.',
  }), Math.max(h.budget(this), 20000));
  await interactive(this);
});

/** The notice of an unhandled error, visible or not. */
async function errorNotice(world) {
  return world.page.evaluate(() => {
    const notice = document.getElementById('blazor-error-ui');
    if (!notice) return { exists: false, shown: false, text: '' };
    const style = getComputedStyle(notice);
    return { exists: true, shown: style.display !== 'none' && style.visibility !== 'hidden', text: (notice.innerText || '').replace(/[\s\u{1F5D9}]+/gu, ' ').trim() };
  }).catch(() => ({ exists: false, shown: false, text: '' }));
}

/**
 * Assert that the page shows (or, with "not", does not show) the notice of an unhandled error, which an interactive
 * part shows when its code fails ("An unhandled error has occurred. Reload").
 *
 * Example #1: Then I should see the unhandled error notice
 * Example #2: And I should not see the unhandled error notice
 * Example #3: Then we should see the unhandled error notice
 * Example #4: But I should not see the unhandled error notice
 * Example #5: Given I should not see the unhandled error notice
 */
Then(/^(I |we )*should (not )?see the unhandled error notice$/, async function (pronounCase, notCase) {
  if (notCase) {
    await finished(this);
    const n = await errorNotice(this);
    if (n.shown) throw friendly({ message: `The page shows the notice of an unhandled error: "${n.text}".`, hint: 'Code of an interactive part failed; the app\'s log (or the browser console) holds the exception.' });
    return;
  }
  await h.eventually(this, () => errorNotice(this), (n) => n.shown, (n) => ({
    message: n.exists ? 'The notice of an unhandled error did not show.' : `The page at ${h.currentPath(this)} has no notice of an unhandled error (#blazor-error-ui).`,
    hint: 'The notice shows when code of an interactive part fails; the layout of the app holds it.',
  }));
});

/**
 * Dismiss the notice of an unhandled error with its close button.
 *
 * Example #1: When I dismiss the unhandled error notice
 * Example #2: And I dismiss the unhandled error notice
 * Example #3: When we dismiss the unhandled error notice
 * Example #4: Given I dismiss the unhandled error notice
 * Example #5: Then I dismiss the unhandled error notice
 */
When(/^(I |we )*dismiss the unhandled error notice$/, async function (pronounCase) {
  const close = this.page.locator('#blazor-error-ui .dismiss').first();
  await h.assertPresence(close, false, { label: 'the close button of the unhandled error notice', timeout: h.budget(this), hint: 'The notice shows only after an unhandled error.' });
  await close.click();
  await h.eventually(this, () => errorNotice(this), (n) => !n.shown, () => ({ message: 'The notice of an unhandled error did not close.', hint: 'Its close button is the "dismiss" element of the notice.' }), 3000);
});

/**
 * Load the page again with the Reload link of the notice of an unhandled error: a full page load, a new session.
 *
 * Example #1: When I reload the page from the unhandled error notice
 * Example #2: And I reload the page from the unhandled error notice
 * Example #3: When we reload the page from the unhandled error notice
 * Example #4: Given I reload the page from the unhandled error notice
 * Example #5: Then I reload the page from the unhandled error notice
 */
When(/^(I |we )*reload the page from the unhandled error notice$/, async function (pronounCase) {
  const reload = this.page.locator('#blazor-error-ui a.reload, #blazor-error-ui a').first();
  await h.assertPresence(reload, false, { label: 'the Reload link of the unhandled error notice', timeout: h.budget(this), hint: 'The notice shows only after an unhandled error.' });
  await h.navigating(this, () => reload.click(), { label: 'The Reload link of the notice' });
  await finished(this);
  await noteBaseline(this);
});

/**
 * Assert the state an interactive form gives a field (found by its label) once its value was checked: valid or
 * invalid (the classes `valid` and `invalid`, and `aria-invalid`).
 *
 * Example #1: Then the "Name" field should be marked as invalid
 * Example #2: And the "Quantity" field should be marked as valid
 * Example #3: Then the "Size" field should be marked as invalid
 * Example #4: But the "Name" field should be marked as valid
 * Example #5: And the "Message" field should be marked as invalid
 */
Then(/^the "([^"]*)" field should be marked as (valid|invalid)$/, async function (name, state) {
  const field = await h.findField(this, name);
  const read = () => field.evaluate((el) => ({
    classes: String(el.className || ''),
    aria: el.getAttribute('aria-invalid'),
  })).catch(() => ({ classes: '', aria: null }));
  const isState = (r) => (state === 'invalid'
    ? /(^|\s)invalid(\s|$)/.test(r.classes) || r.aria === 'true'
    : /(^|\s)valid(\s|$)/.test(r.classes) && r.aria !== 'true');
  await h.eventually(this, read, isState, (r) => ({
    message: `The "${name}" field is not marked as ${state}: its classes are "${r.classes}"${r.aria ? `, aria-invalid="${r.aria}"` : ''}.`,
    hint: 'A field of an interactive form is marked once its value changed (the cursor left it) or the form was sent.',
  }), 5000);
});
