import { describe, expect, it } from 'vitest';
import { parse } from 'node-html-parser';
import { formatTime, listLines } from '../server/wiki.ts';
import { ordinal } from '../shared/format.ts';

describe('Wikidata time formatting', () => {
  it('uses correct English ordinals', () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal)).toEqual(
      ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th'],
    );
  });
  it('formats each precision', () => {
    expect(formatTime({ time: '-0300-00-00T00:00:00Z', precision: 7 })).toBe('3rd century BCE');
    expect(formatTime({ time: '+1900-00-00T00:00:00Z', precision: 7 })).toBe('19th century CE');
    expect(formatTime({ time: '-3000-00-00T00:00:00Z', precision: 6 })).toBe('3rd millennium BCE');
    expect(formatTime({ time: '+1990-00-00T00:00:00Z', precision: 8 })).toBe('1990s');
    expect(formatTime({ time: '-0027-01-16T00:00:00Z', precision: 11 })).toBe('27 BCE');
    expect(formatTime({ time: '+0476-09-04T00:00:00Z', precision: 11 })).toBe('476 CE');
  });
});

describe('listLines', () => {
  it('renders nested lists once, indented, without merging text', () => {
    const ul = parse('<ul><li>one<ul><li>two</li></ul></li><li>three [1]</li></ul>').querySelector('ul')!;
    expect(listLines(ul)).toEqual(['• one', '  • two', '• three']);
  });
});
