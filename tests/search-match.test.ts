import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  matchesSearch,
  normalizeSearch,
  searchFieldRank,
  gaSearchFields,
} from '../client/src/searchMatch.ts';
import type { EnrichedGA } from '../shared/types.ts';

describe('shared search matching', () => {
  const name = 'kazanhaz mennyezet sw';
  it('finds non-contiguous terms, in either order', () => {
    for (const q of [
      'kazanhaz sw',
      'sw kazanhaz',
      '  SW   KAZANHAZ  ',
      'kazánház sw',
    ]) {
      assert.equal(matchesSearch(q, name), true);
    }
  });
  it('requires all words in one record, not OR', () => {
    assert.equal(matchesSearch('kazanhaz sw unknown', name), false);
    assert.equal(matchesSearch('sw kazanhaz', 'kazanhaz mennyezet fb'), false);
  });
  it('matches across fields and preserves KNX address syntax', () => {
    assert.equal(matchesSearch('sw 1/2/3', name, '1/2/3'), true);
    assert.equal(matchesSearch('2/3', '1/2/3'), true);
    assert.equal(matchesSearch('1.2.3', '1.2.3'), true);
    assert.equal(matchesSearch('1/2/3', '1.2.3'), false);
  });
  it('handles Hungarian double accents and decomposed input', () => {
    assert.equal(normalizeSearch('ÁRVÍZTŰRŐ TÜKÖRFÚRÓ'), 'arvizturo tukorfuro');
    assert.equal(matchesSearch('turo arvi', 'árvíztűrő'), true);
  });
  it('matches blank query and safely handles missing values', () => {
    assert.equal(matchesSearch(' \t ', undefined, null), true);
    assert.equal(matchesSearch('sw', undefined, null), false);
    assert.equal(matchesSearch('12', 12), true);
  });
  it('ranks exact and phrase matches ahead of unordered ones', () => {
    assert.ok(
      searchFieldRank('kazanhaz sw', 'kazanhaz sw') >
        searchFieldRank('kazanhaz sw', name),
    );
    assert.equal(searchFieldRank('foo', name), 0);
  });
  it('includes all GA metadata fields', () => {
    const ga = {
      name,
      address: '1/2/3',
      dpt: '1.001',
      description: 'relay 4D',
      comment: 'test note',
      main_group_name: 'lighting',
      middle_group_name: 'ground floor',
    } as EnrichedGA;
    assert.equal(
      matchesSearch('4d kazanhaz sw lighting', ...gaSearchFields(ga)),
      true,
    );
    assert.deepEqual(gaSearchFields(undefined), []);
  });
});
