import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('application HTML excludes the external design capture executable', async () => {
  const html=await readFile(new URL('../index.html',import.meta.url),'utf8');
  assert.doesNotMatch(html,/mcp\.figma\.com|html-to-design\/capture\.js/i);
  assert.match(html,/<div id="root"><\/div>/);
  assert.match(html,/<script type="module" src="\/src\/main\.tsx"><\/script>/);
});
