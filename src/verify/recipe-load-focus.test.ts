import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import test from 'node:test';

const html = fs.readFileSync(new URL('../../public/index.html', import.meta.url), 'utf8');
const loaderSource = html.slice(html.indexOf('function createRecipeLoader('), html.indexOf("fetch('data/growth-pages.json')"));

function recipeLoader(responses: Array<() => unknown>) {
  const requests: Array<{ cache?: string } | undefined> = [];
  const context = vm.createContext({
    fetch: async (_url: string, options?: { cache?: string }) => {
      requests.push(options);
      const next = responses.shift();
      assert.ok(next, 'unexpected fetch');
      return next();
    },
  });
  vm.runInContext(loaderSource, context);
  const loader = context.createRecipeLoader('data/recipes.json', (r: { id: unknown }) => typeof r.id === 'string');
  return { loader, requests };
}

test('recipe data starts on demand and shares an in-flight request and a successful empty result', async () => {
  let release!: (value: unknown) => void;
  const response = new Promise(resolve => { release = resolve; });
  const { loader, requests } = recipeLoader([() => response]);
  assert.equal(loader.data, null);
  assert.equal(requests.length, 0);
  const first = loader.load();
  assert.equal(loader.load(), first);
  release({ ok: true, json: async () => [] });
  assert.deepEqual(await first, []);
  assert.equal(await loader.load(), loader.data);
  assert.equal(requests.length, 1);
});

test('a failed or malformed result can be retried and a failed refresh preserves valid data', async () => {
  const recipes = [{ id: 'rcp-0001', cards: [] }];
  const { loader, requests } = recipeLoader([
    () => ({ ok: false }),
    () => ({ ok: true, json: async () => [{ id: 'rcp-0001', cards: null }] }),
    () => ({ ok: true, json: async () => recipes }),
    () => ({ ok: true, json: async () => { throw new SyntaxError(); } }),
  ]);
  await assert.rejects(loader.load(), /request failed/);
  await assert.rejects(loader.load({ reload: true }), /Invalid recipe data/);
  assert.equal(loader.data, null);
  assert.equal(await loader.load({ reload: true }), recipes);
  await assert.rejects(loader.load({ reload: true }), SyntaxError);
  assert.equal(await loader.load(), recipes);
  assert.deepEqual(requests.map(options => options?.cache), [undefined, 'reload', 'reload', 'reload']);
});
