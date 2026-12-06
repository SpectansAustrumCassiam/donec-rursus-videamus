import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { CUP_JOURNEY_KEY, createCupJourney } from '../src/cup-journey.js';

function saved(initial) {
  const entries = new Map([[CUP_JOURNEY_KEY, JSON.stringify(initial)]]);
  return {
    getItem: (key) => entries.get(key),
    setItem: (key, value) => entries.set(key, value),
  };
}

test('a finished game stays finished in its own tab and reopens as a new run', () => {
  const storage = saved({ colors: ['red', 'purple', 'blue'], scene: 'storm_island' });
  const current = createCupJourney({ storage });
  current.finish();
  assert.equal(current.resumeAct, 'ending');
  assert.deepEqual(current.colors, ['red', 'purple', 'blue']);
  const reopened = createCupJourney({ storage });
  assert.equal(reopened.resumeAct, null);
  assert.deepEqual(reopened.colors, []);
  reopened.enter('kongshui');
  assert.equal(reopened.select('red'), 'beach_jiangan');
});

test('unfinished saves preserve all selected cups and their current scene', () => {
  for (const data of [
    { colors: ['red'], scene: 'an' },
    { colors: ['red', 'blue'], scene: 'snow' },
    { colors: ['blue', 'red'], scene: 'kongshui' },
    { colors: ['blue', 'red', 'purple'], scene: 'garden' },
    { colors: ['blue', 'red', 'purple'], scene: 'storm_island' },
  ]) {
    const journey = createCupJourney({ storage: saved(data) });
    assert.deepEqual(journey.colors, data.colors);
    assert.equal(journey.resumeAct, data.scene);
  }
});

test('all six cup orders offer the ending only after the third unique cup', () => {
  const colors = ['red', 'blue', 'purple'];
  const scenes = { red: 'beach_jiangan', blue: 'snow', purple: 'garden' };
  for (const first of colors) {
    for (const second of colors.filter((color) => color !== first)) {
      const order = [first, second, colors.find((color) => color !== first && color !== second)];
      const storage = saved({ colors: [], scene: 'kongshui' });
      let journey = createCupJourney({ storage });
      for (const [i, color] of order.entries()) {
        journey.enter('kongshui');
        assert.equal(journey.select(color), scenes[color]);
        assert.equal(journey.select(color), null);
        if (color === 'red') journey.enter('an');
        journey = createCupJourney({ storage });
        const branch = color === 'red' ? 'an' : scenes[color];
        assert.deepEqual(journey.colors, order.slice(0, i + 1));
        assert.equal(journey.resumeAct, branch);
        assert.equal(journey.isFinalAt(color, branch), i === 2);
        assert.equal(journey.canReturnAt(color, branch), i !== 2);
      }
    }
  }
});
