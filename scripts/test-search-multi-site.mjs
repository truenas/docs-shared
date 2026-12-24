// Checks the multi-site search client without a browser: index registry, the
// standing hub source, and that a missing index (e.g. /docs/nightly/pagefind/
// before it is published) does not break loading.
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = fs.readFileSync(path.join(here, '..', 'static', 'js', 'search-multi-site.js'), 'utf8');

const checked = new Set();
const fakeBox = (id, isChecked) => ({ id, checked: isChecked, dataset: { site: id } });
const ctx = {
  console: { error() {}, log() {}, warn() {} },
  window: {},
  URLSearchParams,
  setTimeout: () => 0,
  document: {
    readyState: 'loading',
    addEventListener() {},
    querySelector: () => null,
    getElementById: (id) => (id === 'docs-main-toggle' ? { checked: ctx.docsToggle } : null),
    querySelectorAll: (sel) => {
      if (sel.includes(':not(#docs-main-toggle)')) return [];
      if (sel.includes('.docs-version-option') && sel.includes(':checked')) return [fakeBox('docs-27', true)];
      return [];
    },
  },
  docsToggle: true,
};
vm.createContext(ctx);
const script = new vm.Script(src + '\n;globalThis.__T = { searchConfig, MultiSiteSearch };', {
  importModuleDynamically: async (spec) => { throw new Error('404 ' + spec); },
});
script.runInContext(ctx);
const { searchConfig, MultiSiteSearch } = ctx.__T;

const eq = (a, b, msg) => { if (a !== b) { console.error(`FAIL ${msg}: got ${a}, want ${b}`); process.exit(1); } };
const idx = searchConfig.indexes;

eq(idx['docs-26'], undefined, 'docs-26 is retired');
eq(idx['docs-hub']?.url, 'https://www.truenas.com/docs/pagefind/', 'hub index url');
eq(idx['docs-hub']?.group, 'hub', 'hub is outside the version group');
eq(idx['docs-28']?.url, 'https://www.truenas.com/docs/nightly/pagefind/', 'nightly index url');
eq(idx['docs-28']?.version, '28 Nightly', 'nightly label');
eq(idx['docs-27']?.url, 'https://www.truenas.com/docs/scale/27/pagefind/', '27 snapshot url');
eq(idx['docs-25.10']?.url, 'https://www.truenas.com/docs/scale/25.10/pagefind/', '25.10 unchanged');
eq(idx.security?.url, undefined, 'security index not registered (disabled on master)');

const s = Object.create(MultiSiteSearch.prototype);
s.loadedIndexes = new Map();
eq(await s.loadIndex('docs-hub'), null, 'a missing index loads as null, not an exception');

ctx.docsToggle = true;
s.updateActiveSites();
eq(s.activeSites.includes('docs-hub'), true, 'hub is searched when Docs is on');
eq(s.activeSites.includes('docs-27'), true, 'selected version is still searched');
ctx.docsToggle = false;
s.updateActiveSites();
eq(s.activeSites.includes('docs-hub'), false, 'hub is not searched when Docs is off');
// /search/ must hand a ?query= over to the hub landing page under the same prefix (the hub lives at /docs/).
for (const [pathname, want] of [['/docs/search/', '/docs/?query=abc'], ['/docs/search', '/docs/?query=abc'], ['/search/', '/?query=abc']]) {
  ctx.window.location = { pathname, search: '?query=abc', href: '' };
  s.checkUrlQueryParameter();
  eq(ctx.window.location.href, want, `search redirect from ${pathname}`);
}
// The version comes from a leading /docs/, /scale/ or bare number segment, never from a page name that starts with digits.
ctx.document.querySelector = () => null;
for (const [pathname, want] of [
  ['/docs/scale/27/apps/', '27'], ['/docs/scale/25.10/', '25.10'], ['/docs/27/shares/', '27'], ['/scale/25.04/x/', '25.04'],
  ['/docs/404.html', null], ['/docs/404error/', null], ['/docs/hardware/notices/1300wpowersupply/', null],
  ['/docs/_archive/corereleasenotes/12.0/12.0beta1/', null], ['/docs/nightly/shares/smb/', null], ['/docs/', null],
]) {
  ctx.window.location = { pathname, search: '', href: '' };
  eq(s.detectCurrentDocsVersionFromUrl(), want, `docs version from ${pathname}`);
}
// DOCS-2737: latest source and bare-URL version detection.
eq(idx['docs-latest']?.url, 'https://www.truenas.com/docs/pagefind-latest/', 'latest index url');
eq(idx['docs-latest']?.group, 'docs', 'latest is a version-group source');
const detect = (pathname) => { ctx.window.location = { pathname, search: '', href: '' }; return s.detectCurrentDocsVersionFromUrl(); };
eq(detect('/docs/shares/smb/'), 'latest', 'bare product page is latest');
eq(detect('/docs/storage/'), 'latest', 'bare section root is latest');
eq(detect('/docs/scale/27/shares/'), '27', 'version snapshot unchanged');
eq(detect('/docs/scale/25.10/shares/'), '25.10', '25.10 snapshot unchanged');
eq(detect('/docs/27/shares/'), '27', 'future bare version root unchanged');
eq(detect('/docs/nightly/shares/'), null, 'nightly is not latest');
eq(detect('/docs/contributing/'), null, 'hub page is not latest');
eq(detect('/docs/software-status/'), null, 'software status is not latest');
eq(detect('/docs/'), null, 'hub landing is not latest');
eq(detect('/docs/hardware/x/'), null, 'hardware is not latest');
eq(detect('/apps/something/'), null, 'other sites are unaffected');
console.log('ok');
